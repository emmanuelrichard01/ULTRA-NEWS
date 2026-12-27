"""
Retrieval for the Wire Room's question answering.

The previous implementation took the five articles nearest the query vector and
fed their headlines and 40-word excerpts to the model. Three problems with that,
all of which show up immediately on real data:

  1. **Article-level retrieval collapses diversity.** A well-covered event has a
     dozen near-identical articles, so all five slots fill with one story and
     everything else the reader might have been asking about is crowded out.
     Retrieval should return five *stories*, not five articles.

  2. **No recency preference.** News answers are time-sensitive; a six-day-old
     article ranked identically to one filed an hour ago.

  3. **Corroboration was ignored.** This product's entire claim is that
     multi-outlet agreement means something — then grounded its answers without
     reference to it, so a single-source report could outrank a story six
     independent outlets agree on.

Retrieval now over-fetches at article level, groups into stories, and reranks on
similarity, corroboration and recency together.
"""
import logging
import math
import re
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Optional

from django.db.models import Q
from django.utils import timezone

logger = logging.getLogger(__name__)

# Articles pulled from the vector index before grouping. Wide enough that a
# heavily-covered event can't crowd out every other story in the shortlist.
ARTICLE_FANOUT = 40

# Articles pulled from the Postgres GIN full-text index when a text query is
# supplied. Catches exact proper nouns, product versions ("Opus 5.6", "GPT-6"),
# and rare names that dense embeddings alone blur into neighbouring concepts.
LEXICAL_FANOUT = 30

# Stories handed to the model as grounding context.
STORY_CONTEXT_LIMIT = 4

# Headlines shown per story, to convey how outlets framed it without flooding
# the prompt.
HEADLINES_PER_STORY = 3

# Excerpt characters per outlet in the grounding context. Enough for the lede
# sentence, which is where wire copy puts the who/what/where.
EXCERPT_CHARS = 280

# A story-scoped question ("Ask about this story") gets the whole cluster rather
# than three headlines: the reader is already looking at the story and wants
# what its coverage says, outlet by outlet.
SCOPED_HEADLINES = 10
SCOPED_RELATED = 2

# Recency half-life. A story twice this old contributes a quarter of the boost.
RECENCY_HALF_LIFE_HOURS = 36.0

# Weights for the rerank. Calibrated for BAAI/bge-small-en-v1.5's narrow
# [0.45, 0.85] cosine cone: lexical entity overlap dominates exact matches while
# corroboration and recency break ties without letting unrelated high-count
# stories bury an exact match.
W_SIMILARITY = 1.0
W_LEXICAL = 0.45
W_CORROBORATION = 0.08
W_RECENCY = 0.08

# Dense-only relevance floor when a specific query has zero lexical hits.
# Empirically, unrelated headlines on bge-small-en-v1.5 cluster in [0.40, 0.56].
MIN_DENSE_SIMILARITY = 0.57

_STOPWORDS = frozenset({
    "a", "an", "and", "any", "are", "as", "at", "be", "been", "being", "but",
    "by", "can", "could", "did", "do", "does", "for", "from", "get", "got",
    "had", "has", "have", "he", "her", "here", "him", "his", "how", "i", "if",
    "in", "into", "is", "it", "its", "just", "me", "more", "most", "my", "no",
    "not", "of", "on", "or", "our", "out", "over", "say", "says", "said",
    "she", "should", "so", "some", "still", "tell", "than", "that", "the",
    "their", "them", "then", "there", "these", "they", "this", "those", "to",
    "too", "up", "us", "very", "was", "we", "were", "what", "whats", "when",
    "where", "which", "who", "why", "will", "with", "would", "you", "your",
    "about", "around",
})

# Words that ask about the wire itself rather than a named topic/entity.
_META_BRIEFING_WORDS = frozenset({
    "today", "tonight", "now", "right", "latest", "recent", "currently",
    "happened", "happening", "going", "breaking", "news", "story", "stories",
    "headline", "headlines", "wire", "briefing", "update", "updates", "top",
    "biggest", "major", "main", "several", "many", "multiple", "independent",
    "outlet", "outlets", "source", "sources", "newsroom", "newsrooms",
    "confirm", "confirmed", "corroborated", "unconfirmed", "developing",
    "single", "alone", "coverage", "report", "reported", "reporting",
})

_TOKEN_RE = re.compile(r"[A-Za-z0-9]+(?:[.\-'][A-Za-z0-9]+)*")


def extract_query_terms(query: str) -> list[str]:
    """Return meaningful search tokens, preserving version strings like '5.6'."""
    if not query:
        return []
    seen: set[str] = set()
    terms: list[str] = []
    for match in _TOKEN_RE.findall(query):
        low = match.lower().strip(".-'")
        if len(low) < 2 or low in _STOPWORDS:
            continue
        if low not in seen:
            seen.add(low)
            terms.append(low)
    return terms


def _is_meta_briefing_query(terms: list[str]) -> bool:
    """True when the reader asks for a general wire summary rather than a topic."""
    if not terms:
        return False
    return all(t in _META_BRIEFING_WORDS for t in terms)


def _cosine(a, b) -> float:
    if a is None or b is None:
        return 0.0
    import numpy as np

    va = np.asarray(a, dtype=float)
    vb = np.asarray(b, dtype=float)
    denom = float(np.linalg.norm(va) * np.linalg.norm(vb))
    return float(va @ vb / denom) if denom else 0.0


def _term_present(term: str, text_lower: str) -> bool:
    """Boundary-aware substring check that handles version tokens like '5.6'."""
    pattern = r"(?<![a-z0-9])" + re.escape(term) + r"(?![a-z0-9])"
    return bool(re.search(pattern, text_lower))


def _lexical_overlap(terms: list[str], title: str, headlines: list[tuple[str, str]], excerpts: list[tuple[str, str]]) -> float:
    """
    Fraction of specific query terms matched in the story, weighting title and
    headline matches above excerpt-only matches.
    """
    specific = [t for t in terms if t not in _META_BRIEFING_WORDS]
    if not specific:
        return 0.0
    head_text = " ".join([title, *(h for _, h in headlines)]).lower()
    body_text = " ".join(e for _, e in excerpts).lower()
    score = 0.0
    for term in specific:
        if _term_present(term, head_text):
            score += 1.0
        elif _term_present(term, body_text):
            score += 0.65
    return min(1.0, score / len(specific))


@dataclass
class RetrievedStory:
    story_id: int
    slug: str
    title: str
    summary: str
    independent_count: int
    first_seen_at: object
    similarity: float
    score: float
    headlines: list[tuple[str, str]]  # (outlet, headline)
    # One excerpt per outlet, trimmed. Headlines alone tell the model how a story
    # was framed; they rarely carry the number, the name or the place a reader
    # is actually asking about.
    excerpts: list[tuple[str, str]] = field(default_factory=list)
    image_url: Optional[str] = None

    @property
    def outlets(self) -> list[str]:
        seen, ordered = set(), []
        for outlet, _headline in self.headlines:
            if outlet not in seen:
                seen.add(outlet)
                ordered.append(outlet)
        return ordered


def _recency_weight(first_seen_at) -> float:
    """Exponential decay on age, in [0, 1]."""
    age_hours = max((timezone.now() - first_seen_at).total_seconds() / 3600.0, 0.0)
    return math.exp(-age_hours / RECENCY_HALF_LIFE_HOURS)


def _corroboration_weight(independent_count: int) -> float:
    """
    Diminishing returns on outlet count.

    The step from one outlet to three is the meaningful one; three to thirty adds
    little confidence and shouldn't dominate the ranking.
    """
    return math.log1p(max(independent_count, 0)) / math.log(10)


def _retrieve_meta_briefing(terms: list[str], limit: int) -> list[RetrievedStory]:
    """
    Ground broad meta-questions ("What happened today that several outlets
    confirm?", "What is still unconfirmed?") in today's actual top wire stories
    instead of letting low-similarity vector noise pick arbitrary articles.
    """
    from core.models import Article, Source, Story

    cutoff = timezone.now() - timedelta(hours=36)
    asks_unconfirmed = "unconfirmed" in terms or "single" in terms or "alone" in terms

    qs = Story.objects.filter(first_seen_at__gte=cutoff)
    if asks_unconfirmed:
        # Pair the biggest corroborated story with the oldest unconfirmed ones
        # so questions like "What is still unconfirmed about the biggest story?"
        # have real context for both.
        top = list(qs.order_by("-independent_count", "-first_seen_at")[:max(1, limit // 2)])
        single = list(
            qs.filter(independent_count=1).order_by("first_seen_at")[: max(1, limit - len(top))]
        )
        selected_stories = top + [s for s in single if s.id not in {t.id for t in top}]
    else:
        selected_stories = list(
            qs.filter(independent_count__gte=2).order_by("-independent_count", "-first_seen_at")[:limit]
        )
        if len(selected_stories) < limit:
            seen_ids = {s.id for s in selected_stories}
            extras = list(
                qs.exclude(id__in=seen_ids).order_by("-independent_count", "-first_seen_at")[: limit - len(selected_stories)]
            )
            selected_stories.extend(extras)

    if not selected_stories:
        selected_stories = list(Story.objects.order_by("-independent_count", "-first_seen_at")[:limit])

    results: list[RetrievedStory] = []
    for rank, story in enumerate(selected_stories[:limit]):
        bucket = {'headlines': [], 'excerpts': [], 'image_url': None}
        articles = (
            Article.objects.filter(story=story, source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
            .select_related('source')
            .order_by('published_date', 'id')[: HEADLINES_PER_STORY * 2]
        )
        for article in articles:
            _collect(bucket, article, HEADLINES_PER_STORY)
        results.append(RetrievedStory(
            story_id=story.id,
            slug=story.slug,
            title=story.title,
            summary=story.summary or "",
            independent_count=story.independent_count,
            first_seen_at=story.first_seen_at,
            similarity=1.0,
            score=float(limit - rank),
            headlines=bucket['headlines'],
            excerpts=bucket['excerpts'],
            image_url=bucket['image_url'],
        ))
    return results


def _fetch_lexical_candidates(terms: list[str], base_qs) -> tuple[list, bool]:
    """
    Pull articles matching specific query terms via Postgres GIN full-text
    search plus exact title matching for version tokens (e.g. '5.6').
    Returns (articles, is_strict) where is_strict is True when all specific
    terms matched together (AND) rather than falling back to OR.
    """
    from django.contrib.postgres.search import SearchQuery, SearchRank
    from django.db.models import F

    specific = [t for t in terms if t not in _META_BRIEFING_WORDS]
    if not specific:
        return [], False

    def _run(query_str: str, *, require_all: bool) -> list:
        sq = SearchQuery(query_str, config="english", search_type="websearch")
        title_q = Q()
        for term in specific[:5]:
            if require_all:
                title_q &= Q(title__icontains=term)
            else:
                title_q |= Q(title__icontains=term)
        try:
            return list(
                base_qs.filter(Q(search_vector=sq) | title_q)
                .annotate(_lex_rank=SearchRank(F("search_vector"), sq))
                .select_related("story", "source")
                .order_by("-_lex_rank", "-published_date")[:LEXICAL_FANOUT]
            )
        except Exception as exc:
            logger.debug("Lexical retrieval fallback to title icontains: %s", exc)
            return list(
                base_qs.filter(title_q)
                .select_related("story", "source")
                .order_by("-published_date")[:LEXICAL_FANOUT]
            )

    strict = _run(" ".join(specific[:6]), require_all=True)
    if strict or len(specific) <= 1:
        return strict, bool(strict)
    return _run(" OR ".join(specific[:6]), require_all=False), False


def retrieve_stories(
    query_vector,
    limit: int = STORY_CONTEXT_LIMIT,
    *,
    query: str = "",
) -> list[RetrievedStory]:
    """
    Find the stories most worth grounding an answer in.

    Runs hybrid retrieval when `query` is provided: combines dense vector search
    (pgvector) with Postgres GIN full-text + title matching so exact proper
    nouns and version identifiers ("Claude", "Opus 5.6", "Gemini") are never
    buried by semantic neighbours, and drops unrelated low-similarity noise.
    """
    from pgvector.django import CosineDistance

    from core.models import Article, Source

    terms = extract_query_terms(query)
    if _is_meta_briefing_query(terms):
        return _retrieve_meta_briefing(terms, limit)

    base_qs = Article.objects.filter(
        story__isnull=False,
        source__trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )

    dense_candidates = list(
        base_qs.filter(embedding__isnull=False)
        .annotate(_distance=CosineDistance('embedding', query_vector))
        .select_related('story', 'source')
        .order_by('_distance')[:ARTICLE_FANOUT]
    )

    lexical_candidates, lexical_strict = (
        _fetch_lexical_candidates(terms, base_qs) if terms else ([], False)
    )

    if not dense_candidates and not lexical_candidates:
        return []

    grouped: dict[int, dict] = {}

    def _add_candidate(
        article,
        similarity: float,
        *,
        fts_matched: bool = False,
        fts_strict: bool = False,
    ) -> None:
        story = article.story
        bucket = grouped.setdefault(story.id, {
            'story': story,
            'similarity': similarity,   # best-matching article represents the story
            'headlines': [],
            'excerpts': [],
            'image_url': None,
            'seen_article_ids': set(),
            'fts_matched': False,
            'fts_strict': False,
        })
        bucket['similarity'] = max(bucket['similarity'], similarity)
        if fts_matched:
            bucket['fts_matched'] = True
        if fts_strict:
            bucket['fts_strict'] = True
        if article.id not in bucket['seen_article_ids']:
            bucket['seen_article_ids'].add(article.id)
            _collect(bucket, article, HEADLINES_PER_STORY)

    for article in dense_candidates:
        _add_candidate(article, 1.0 - float(article._distance))

    for article in lexical_candidates:
        sim = _cosine(query_vector, getattr(article, 'embedding', None))
        _add_candidate(article, sim, fts_matched=True, fts_strict=lexical_strict)

    has_specific_terms = bool([t for t in terms if t not in _META_BRIEFING_WORDS])

    retrieved = []
    for bucket in grouped.values():
        story = bucket['story']
        lex = (
            _lexical_overlap(terms, story.title, bucket['headlines'], bucket['excerpts'])
            if has_specific_terms else 0.0
        )
        if bucket['fts_matched']:
            # Credit Postgres English-stemmed / body FTS hits even when the exact
            # unstemmed token is outside the title/280-char excerpt window.
            lex = max(lex, 0.55 if bucket['fts_strict'] else 0.25)

        # Drop completely unrelated noise when the reader asked about a named
        # entity/topic and neither lexical terms nor semantic similarity match.
        if has_specific_terms and lex == 0.0 and bucket['similarity'] < MIN_DENSE_SIMILARITY:
            continue

        score = (
            W_SIMILARITY * bucket['similarity']
            + W_LEXICAL * lex
            + W_CORROBORATION * _corroboration_weight(story.independent_count)
            + W_RECENCY * _recency_weight(story.first_seen_at)
        )
        retrieved.append(RetrievedStory(
            story_id=story.id,
            slug=story.slug,
            title=story.title,
            summary=story.summary or "",
            independent_count=story.independent_count,
            first_seen_at=story.first_seen_at,
            similarity=bucket['similarity'],
            score=score,
            headlines=bucket['headlines'],
            excerpts=bucket['excerpts'],
            image_url=bucket['image_url'],
        ))

    retrieved.sort(key=lambda r: -r.score)
    return retrieved[:limit]


def _collect(bucket: dict, article, max_headlines: int) -> None:
    """Add one article's headline, excerpt and image to a story bucket."""
    outlet = article.source.name
    if len(bucket['headlines']) < max_headlines:
        bucket['headlines'].append((outlet, article.title))
    excerpt = (article.excerpt or "").strip()
    if (
        excerpt
        and len(bucket['excerpts']) < max_headlines
        and outlet not in {o for o, _ in bucket['excerpts']}
    ):
        bucket['excerpts'].append((outlet, _trim(excerpt, EXCERPT_CHARS)))
    if bucket['image_url'] is None and getattr(article, 'image_url', None):
        bucket['image_url'] = article.image_url


def _trim(text: str, limit: int) -> str:
    text = " ".join(text.split())
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0]
    return cut.rstrip(",;:—-") + "…"


def retrieve_for_story(story_slug: str, query_vector, *, query: str = "") -> list[RetrievedStory]:
    """
    Grounding for a question asked FROM a story page.

    The scoped story always comes first, with its whole cluster rather than the
    usual three headlines — a reader who opened "Ask about this story" is asking
    about this story, and a better-scoring neighbour must not displace it. A
    couple of nearby stories follow, because the honest answer to "is this
    connected to X?" needs X in the context.

    Returns [] for an unknown slug; the caller falls back to open retrieval.
    """
    from core.models import Article, Source, Story

    story = Story.objects.filter(slug=story_slug).first()
    if story is None:
        return []

    articles = (
        Article.objects.filter(
            story=story, source__trust_tier=Source.TrustTier.AUTO_PUBLISH,
        )
        .select_related('source')
        .order_by('published_date', 'id')
    )
    bucket = {'headlines': [], 'excerpts': [], 'image_url': None}
    for article in articles:
        _collect(bucket, article, SCOPED_HEADLINES)

    scoped = RetrievedStory(
        story_id=story.id,
        slug=story.slug,
        title=story.title,
        summary=story.summary or "",
        independent_count=story.independent_count,
        first_seen_at=story.first_seen_at,
        similarity=1.0,
        score=float('inf'),
        headlines=bucket['headlines'],
        excerpts=bucket['excerpts'],
        image_url=bucket['image_url'],
    )

    neighbours = [
        s for s in retrieve_stories(query_vector, limit=SCOPED_RELATED + 1, query=query)
        if s.story_id != story.id
    ][:SCOPED_RELATED]
    return [scoped, *neighbours]


def citations(stories: list[RetrievedStory]) -> list[dict]:
    """
    The citation table sent to the client alongside an answer.

    Numbered to match the `[n]` markers in the context and therefore in the
    answer, so every `[2]` the reader sees resolves to a real story they can
    open — with its corroboration count attached, because a citation to a
    single unconfirmed report is a different thing from a citation to a story
    eight newsrooms stand behind, and the reader should see which it is.
    """
    return [
        {
            "n": i,
            "slug": s.slug,
            "title": s.title,
            "independent_count": s.independent_count,
            "outlets": s.outlets[:6],
            "first_seen_at": s.first_seen_at.isoformat() if s.first_seen_at else None,
            "image_url": s.image_url,
        }
        for i, s in enumerate(stories, start=1)
    ]


def build_extractive_answer(stories: list[RetrievedStory]) -> str:
    """
    An answer assembled from retrieved stories, with no model involved.

    This is the floor the feature never drops below. It's used when no API key
    is configured, and — more importantly — when the model call fails: hosted
    models return transient 503s, and by that point retrieval has already
    succeeded, so we are holding everything needed to give a useful answer. The
    old behaviour showed "Synthesis is temporarily unavailable" while sitting on
    exactly this data.
    """
    if not stories:
        return "Nothing on the wire matches that question yet."

    lines = ["Here is what the wire currently holds:\n"]
    for n, story in enumerate(stories, start=1):
        outlets = story.independent_count
        confidence = (
            f"corroborated by {outlets} independent outlets" if outlets >= 3
            else f"reported by {outlets} independent outlets" if outlets == 2
            else "single source, not independently confirmed"
        )
        lines.append(f"**{story.title}** — {confidence}. [{n}]")
        if story.summary and story.summary != story.title:
            lines.append(story.summary)
        if story.outlets:
            lines.append(f"_Sources: {', '.join(story.outlets[:5])}_")
        lines.append("")

    return "\n".join(lines).strip()


def build_context(stories: list[RetrievedStory]) -> str:
    """
    Render retrieved stories as grounding context.

    Corroboration and age are stated explicitly so the model can qualify its
    answer — "one outlet reports" versus "six independent outlets agree" is
    exactly the distinction this product exists to make, and it can only be drawn
    if the evidence reaches the prompt.
    """
    blocks = []
    now = timezone.now()

    for i, story in enumerate(stories, start=1):
        age = now - story.first_seen_at
        if age < timedelta(hours=1):
            age_text = "under an hour ago"
        elif age < timedelta(days=1):
            age_text = f"{int(age.total_seconds() // 3600)} hours ago"
        else:
            age_text = f"{age.days} days ago"

        outlets = story.independent_count
        confidence = (
            f"{outlets} independent outlets corroborate this"
            if outlets >= 3 else
            f"{outlets} independent outlets report this"
            if outlets == 2 else
            "SINGLE SOURCE — not independently confirmed"
        )

        lines = [
            f"[{i}] {story.title}",
            f"  First reported: {age_text}",
            f"  Corroboration: {confidence}",
        ]
        if story.summary:
            lines.append(f"  Summary: {story.summary}")
        if story.headlines:
            lines.append("  How outlets headlined it:")
            lines.extend(f"    - {outlet}: {headline}" for outlet, headline in story.headlines)
        if story.excerpts:
            lines.append("  What the coverage says:")
            lines.extend(f"    - {outlet}: {excerpt}" for outlet, excerpt in story.excerpts)
        blocks.append("\n".join(lines))

    return "\n\n".join(blocks)
