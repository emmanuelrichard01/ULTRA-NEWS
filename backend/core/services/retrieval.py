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

# Headlines shown per story in default synthesis mode, to convey how outlets
# framed it without flooding the prompt.
HEADLINES_PER_STORY = 3

# Framing mode compares newsroom word choice side by side, so collect and
# surface more distinct outlet headlines per cluster.
FRAMING_HEADLINES_PER_STORY = 6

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


def _normalize_region_filter(region: Optional[str]) -> Optional[str]:
    clean = (region or "").strip().lower()
    if not clean or clean in ("all", "global"):
        return None
    return clean


def _region_article_q(region: str) -> Q:
    if region == "nigeria":
        return (
            Q(source__country__iexact="NG")
            | Q(source__country__icontains="nigeria")
            | Q(source__region__iexact="nigeria")
        )
    return Q(source__region__iexact=region)


def _region_story_q(region: str) -> Q:
    if region == "nigeria":
        return (
            Q(articles__source__country__iexact="NG")
            | Q(articles__source__country__icontains="nigeria")
            | Q(articles__source__region__iexact="nigeria")
        )
    return Q(articles__source__region__iexact=region)


def _cosine(a, b) -> float:
    if a is None or b is None:
        return 0.0
    import numpy as np

    from core.embeddings import calibrate_cosine

    va = np.asarray(a, dtype=float)
    vb = np.asarray(b, dtype=float)
    denom = float(np.linalg.norm(va) * np.linalg.norm(vb))
    return calibrate_cosine(float(va @ vb / denom)) if denom else 0.0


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
    # Wire Room v2 evidence-audit & mode-specific metadata (populated from
    # Story.ai_summary and already-fetched articles with zero N+1 queries).
    original_reporting_count: Optional[int] = None
    wire_reprints: Optional[int] = None
    regions: list[str] = field(default_factory=list)
    discrepancies: list[str] = field(default_factory=list)
    open_questions: list[str] = field(default_factory=list)
    timeline_events: list[dict] = field(default_factory=list)
    article_timestamps: list[tuple[str, str, str]] = field(default_factory=list)
    claim_lines: list[str] = field(default_factory=list)
    articles: list[dict] = field(default_factory=list)
    last_updated_at: object = None
    # V7 Subjective Logic epistemic consensus & cryptographic receipt metadata
    # (read directly from already-fetched Story scalar columns; 0 extra SQL).
    status: str = "wire"
    belief: Optional[float] = None
    disbelief: Optional[float] = None
    uncertainty: Optional[float] = None
    conflict_k: Optional[float] = None
    effective_origins: Optional[float] = None
    proof_hash: str = ""
    has_primary_source: bool = False

    def __post_init__(self) -> None:
        ind = max(int(self.independent_count or 0), 0)
        if self.original_reporting_count is None:
            self.original_reporting_count = ind
        else:
            self.original_reporting_count = max(0, min(int(self.original_reporting_count), ind))
        if self.wire_reprints is None:
            self.wire_reprints = max(ind - self.original_reporting_count, 0)
        else:
            self.wire_reprints = max(0, int(self.wire_reprints))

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


def _story_origin_counts(story) -> tuple[int, int]:
    """Return (original_reporting_count, wire_reprints) clamped to independent_count."""
    ind = max(int(getattr(story, "independent_count", 0) or 0), 0)
    raw_orig = getattr(story, "original_reporting_count", None)
    orig = ind if raw_orig is None else max(0, min(int(raw_orig), ind))
    return orig, max(ind - orig, 0)


def _extract_ai_metadata(story) -> tuple[list[str], list[str], list[dict], list[str]]:
    """
    Read structured discrepancies, open_questions, timeline events, and claim
    status lines directly from `story.ai_summary` (zero extra DB queries).
    """
    ai = getattr(story, "ai_summary", None)
    if not isinstance(ai, dict):
        return [], [], [], []

    discrepancies = [
        " ".join(str(d).split()).strip()
        for d in (ai.get("discrepancies") or [])
        if isinstance(d, str) and d.strip()
    ][:5]

    open_questions = [
        " ".join(str(q).split()).strip()
        for q in (ai.get("open_questions") or [])
        if isinstance(q, str) and q.strip()
    ][:5]

    timeline_events = [
        {
            "when": " ".join(str(ev.get("when") or "").split()).strip(),
            "event": " ".join(str(ev.get("event") or "").split()).strip(),
            "source": " ".join(str(ev.get("source") or "").split()).strip(),
        }
        for ev in (ai.get("timeline") or [])
        if isinstance(ev, dict) and str(ev.get("event") or "").strip()
    ][:8]

    claim_lines: list[str] = []
    for kf in (ai.get("key_facts") or [])[:5]:
        if isinstance(kf, dict) and kf.get("fact"):
            fact_text = " ".join(str(kf["fact"]).split()).strip()
            srcs = [str(s).strip() for s in (kf.get("sources") or []) if str(s).strip()]
            if srcs:
                status = (
                    "corroborated" if len(srcs) >= 3
                    else "developing" if len(srcs) == 2
                    else "single_source"
                )
                claim_lines.append(
                    f"[{status}] {fact_text} (sources: {', '.join(srcs[:4])})"
                )
            else:
                claim_lines.append(fact_text)
    for oc in (ai.get("outlet_claims") or [])[:4]:
        if isinstance(oc, dict) and oc.get("claim"):
            src = str(oc.get("source") or "").strip()
            claim_text = " ".join(str(oc["claim"]).split()).strip()
            prefix = f"[attributed: {src}] " if src else "[attributed] "
            claim_lines.append(f"{prefix}{claim_text}")

    return discrepancies, open_questions, timeline_events, claim_lines[:8]


def _make_bucket(story=None, similarity: float = 0.0) -> dict:
    return {
        "story": story,
        "similarity": similarity,
        "headlines": [],
        "excerpts": [],
        "image_url": None,
        "image_entries": [],
        "regions": set(),
        "raw_timestamps": [],
        "articles": [],
        "seen_article_ids": set(),
        "seen_headline_keys": set(),
        "fts_matched": False,
        "fts_strict": False,
    }


def _finalize_timestamps(raw_timestamps: list[tuple]) -> list[tuple[str, str, str]]:
    """Sort collected (published_dt, outlet, title) chronologically and format ISO strings."""
    ordered = sorted(
        raw_timestamps,
        key=lambda item: (item[0] is None, item[0] or timezone.now(), item[1]),
    )
    out: list[tuple[str, str, str]] = []
    for dt, outlet, title in ordered[:10]:
        iso = dt.isoformat() if hasattr(dt, "isoformat") else str(dt or "")
        out.append((iso, outlet, title))
    return out


def _build_retrieved_story(
    story,
    bucket: dict,
    *,
    similarity: float,
    score: float,
) -> RetrievedStory:
    from core.services.image_quality import select_story_images

    orig_count, wire_reprints = _story_origin_counts(story)
    discrepancies, open_questions, timeline_events, claim_lines = _extract_ai_metadata(story)
    regions = sorted(r for r in bucket.get("regions", ()) if r)
    best_img, _, _ = select_story_images(bucket.get("image_entries") or [])
    articles = bucket.get("articles", [])
    has_primary = any(
        (a.get("source_type") == "primary" or bool(a.get("is_primary_source")))
        for a in articles
        if isinstance(a, dict)
    )
    return RetrievedStory(
        story_id=story.id,
        slug=story.slug,
        title=story.title,
        summary=story.summary or "",
        independent_count=story.independent_count,
        first_seen_at=story.first_seen_at,
        similarity=similarity,
        score=score,
        headlines=bucket["headlines"],
        excerpts=bucket["excerpts"],
        image_url=best_img or bucket["image_url"],
        original_reporting_count=orig_count,
        wire_reprints=wire_reprints,
        regions=regions,
        discrepancies=discrepancies,
        open_questions=open_questions,
        timeline_events=timeline_events,
        article_timestamps=_finalize_timestamps(bucket.get("raw_timestamps", [])),
        claim_lines=claim_lines,
        articles=articles,
        last_updated_at=getattr(story, "last_updated_at", None),
        status=str(getattr(story, "status", "wire") or "wire"),
        belief=getattr(story, "belief", None),
        disbelief=getattr(story, "disbelief", None),
        uncertainty=getattr(story, "uncertainty", None),
        conflict_k=getattr(story, "conflict_k", None),
        effective_origins=getattr(story, "effective_origins", None),
        proof_hash=str(getattr(story, "proof_hash", "") or ""),
        has_primary_source=has_primary,
    )


def _retrieve_meta_briefing(
    terms: list[str],
    limit: int,
    *,
    min_outlets: int = 1,
    region: Optional[str] = None,
) -> list[RetrievedStory]:
    """
    Ground broad meta-questions ("What happened today that several outlets
    confirm?", "What is still unconfirmed?") in today's actual top wire stories
    instead of letting low-similarity vector noise pick arbitrary articles.
    """
    from core.models import Article, Source, Story

    min_outlets = max(1, int(min_outlets or 1))
    clean_region = _normalize_region_filter(region)

    cutoff = timezone.now() - timedelta(hours=36)
    asks_unconfirmed = "unconfirmed" in terms or "single" in terms or "alone" in terms

    base_stories = Story.objects.all()
    if min_outlets > 1:
        base_stories = base_stories.filter(independent_count__gte=min_outlets)
    if clean_region:
        base_stories = base_stories.filter(_region_story_q(clean_region)).distinct()

    qs = base_stories.filter(first_seen_at__gte=cutoff)
    if asks_unconfirmed and min_outlets == 1:
        # Pair the biggest corroborated story with the oldest unconfirmed ones
        # so questions like "What is still unconfirmed about the biggest story?"
        # have real context for both.
        top = list(qs.order_by("-independent_count", "-first_seen_at")[:max(1, limit // 2)])
        single = list(
            qs.filter(independent_count=1).order_by("first_seen_at")[: max(1, limit - len(top))]
        )
        selected_stories = top + [s for s in single if s.id not in {t.id for t in top}]
    else:
        floor = max(2, min_outlets)
        selected_stories = list(
            qs.filter(independent_count__gte=floor).order_by("-independent_count", "-first_seen_at")[:limit]
        )
        if len(selected_stories) < limit:
            seen_ids = {s.id for s in selected_stories}
            extras = list(
                qs.exclude(id__in=seen_ids).order_by("-independent_count", "-first_seen_at")[: limit - len(selected_stories)]
            )
            selected_stories.extend(extras)

    if not selected_stories:
        selected_stories = list(
            base_stories.order_by("-independent_count", "-first_seen_at")[:limit]
        )

    selected_stories = selected_stories[:limit]
    if not selected_stories:
        return []

    # Single batched query across all selected stories (zero N+1 queries).
    story_ids = [s.id for s in selected_stories]
    buckets: dict[int, dict] = {s.id: _make_bucket(s, similarity=1.0) for s in selected_stories}
    batched_articles = (
        Article.objects.filter(
            story_id__in=story_ids,
            source__trust_tier=Source.TrustTier.AUTO_PUBLISH,
        )
        .select_related("source")
        .order_by("story_id", "published_date", "id")
    )
    for article in batched_articles:
        bucket = buckets.get(article.story_id)
        if bucket is None:
            continue
        if len(bucket["articles"]) >= FRAMING_HEADLINES_PER_STORY * 2:
            continue
        _collect(bucket, article, FRAMING_HEADLINES_PER_STORY)

    results: list[RetrievedStory] = []
    for rank, story in enumerate(selected_stories):
        results.append(
            _build_retrieved_story(
                story,
                buckets[story.id],
                similarity=1.0,
                score=float(limit - rank),
            )
        )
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
    min_outlets: int = 1,
    region: Optional[str] = None,
) -> list[RetrievedStory]:
    """
    Find the stories most worth grounding an answer in.

    Runs hybrid retrieval when `query` is provided: combines dense vector search
    (pgvector) with Postgres GIN full-text + title matching so exact proper
    nouns and version identifiers ("Claude", "Opus 5.6", "Gemini") are never
    buried by semantic neighbours, and drops unrelated low-similarity noise.

    Optional `min_outlets` enforces a minimum independent-outlet corroboration
    floor, and `region` restricts retrieval to sources matching that region.
    """
    from pgvector.django import CosineDistance

    from core.models import Article, Source

    min_outlets = max(1, int(min_outlets or 1))
    clean_region = _normalize_region_filter(region)

    terms = extract_query_terms(query)
    if _is_meta_briefing_query(terms):
        return _retrieve_meta_briefing(
            terms, limit, min_outlets=min_outlets, region=clean_region,
        )

    base_qs = Article.objects.filter(
        story__isnull=False,
        source__trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    if min_outlets > 1:
        base_qs = base_qs.filter(story__independent_count__gte=min_outlets)
    if clean_region:
        base_qs = base_qs.filter(_region_article_q(clean_region))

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
        bucket = grouped.setdefault(story.id, _make_bucket(story, similarity=similarity))
        bucket['similarity'] = max(bucket['similarity'], similarity)
        if fts_matched:
            bucket['fts_matched'] = True
        if fts_strict:
            bucket['fts_strict'] = True
        if article.id not in bucket['seen_article_ids']:
            bucket['seen_article_ids'].add(article.id)
            _collect(bucket, article, FRAMING_HEADLINES_PER_STORY)

    from core.embeddings import calibrate_cosine

    for article in dense_candidates:
        _add_candidate(article, calibrate_cosine(1.0 - float(article._distance)))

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
        retrieved.append(
            _build_retrieved_story(
                story,
                bucket,
                similarity=bucket['similarity'],
                score=score,
            )
        )

    retrieved.sort(key=lambda r: -r.score)
    return retrieved[:limit]


def _collect(bucket: dict, article, max_headlines: int) -> None:
    """
    Add one already-fetched article's headline, excerpt, region, timestamp,
    image, and lightweight verification dict to a story bucket (zero DB queries).
    """
    src = article.source
    outlet = src.name
    headline_key = (outlet, article.title)
    seen_hk = bucket.setdefault("seen_headline_keys", set())
    if len(bucket['headlines']) < max_headlines and headline_key not in seen_hk:
        seen_hk.add(headline_key)
        bucket['headlines'].append((outlet, article.title))

    excerpt = (article.excerpt or "").strip()
    if (
        excerpt
        and len(bucket['excerpts']) < max_headlines
        and outlet not in {o for o, _ in bucket['excerpts']}
    ):
        bucket['excerpts'].append((outlet, _trim(excerpt, EXCERPT_CHARS)))

    raw_img = getattr(article, 'image_url', None)
    if raw_img:
        bucket.setdefault("image_entries", []).append({
            "image_url": raw_img,
            "credit": outlet,
            "is_syndicated": bool(getattr(article, "is_syndicated", False)),
        })
        if bucket['image_url'] is None:
            from core.services.image_quality import normalize_image_url

            norm = normalize_image_url(raw_img)
            if norm:
                bucket['image_url'] = norm

    region_val = (getattr(src, "region", "") or "").strip().lower()
    if region_val:
        bucket.setdefault("regions", set()).add(region_val)

    pub_dt = getattr(article, "published_date", None)
    if pub_dt is not None and len(bucket.setdefault("raw_timestamps", [])) < 12:
        bucket["raw_timestamps"].append((pub_dt, outlet, article.title))

    if len(bucket.setdefault("articles", [])) < 12:
        bucket["articles"].append({
            "id": getattr(article, "id", None),
            "outlet": outlet,
            "publisher_domain": getattr(src, "publisher_domain", "") or getattr(src, "independence_key", "") or outlet,
            "parent_organization": getattr(src, "parent_organization", "") or "",
            "region": region_val or "global",
            "source_type": getattr(src, "source_type", "news") or "news",
            "source_role": getattr(src, "source_role", "major_newsroom") or "major_newsroom",
            "title": article.title,
            "excerpt": (article.excerpt or "")[:400],
            "url": getattr(article, "url", ""),
            "canonical_url": getattr(article, "canonical_url", "") or getattr(article, "url", ""),
            "author": getattr(article, "author", "") or "",
            "published_date": pub_dt,
            "source_updated_at": getattr(article, "source_updated_at", None),
            "is_syndicated": bool(getattr(article, "is_syndicated", False)),
            "wire_credit": getattr(article, "wire_credit", "") or "",
            "independence_group_id": getattr(article, "independence_group_id", "") or "",
        })


def _trim(text: str, limit: int) -> str:
    text = " ".join(text.split())
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0]
    return cut.rstrip(",;:—-") + "…"


def retrieve_for_story(
    story_slug: str,
    query_vector,
    *,
    query: str = "",
    min_outlets: int = 1,
    region: Optional[str] = None,
) -> list[RetrievedStory]:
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
        .defer('content', 'embedding', 'search_vector')
        .order_by('published_date', 'id')
    )
    bucket = _make_bucket(story, similarity=1.0)
    for article in articles:
        _collect(bucket, article, SCOPED_HEADLINES)

    scoped = _build_retrieved_story(
        story,
        bucket,
        similarity=1.0,
        score=float('inf'),
    )

    neighbours = [
        s for s in retrieve_stories(
            query_vector,
            limit=SCOPED_RELATED + 1,
            query=query,
            min_outlets=min_outlets,
            region=region,
        )
        if s.story_id != story.id
    ][:SCOPED_RELATED]
    return [scoped, *neighbours]


def citations(stories: list[RetrievedStory]) -> list[dict]:
    """
    The citation table sent to the client alongside an answer.

    Numbered to match the `[n]` markers in the context and therefore in the
    answer, so every `[2]` the reader sees resolves to a real story they can
    open — with its corroboration count, reporting-origin breakdown, V7
    Subjective Logic consensus `(b, d, u, K)`, proof_hash, regions, and noted
    discrepancies/open questions attached.
    """
    out: list[dict] = []
    for i, s in enumerate(stories, start=1):
        epistemic = None
        if s.belief is not None:
            epistemic = {
                "belief": round(float(s.belief), 4),
                "disbelief": round(float(s.disbelief or 0.0), 4),
                "uncertainty": round(
                    float(s.uncertainty if s.uncertainty is not None else 1.0), 4
                ),
                "conflict_k": round(float(s.conflict_k or 0.0), 4),
                "effective_origins": round(
                    float(
                        s.effective_origins
                        if s.effective_origins is not None
                        else (s.original_reporting_count or 0)
                    ),
                    2,
                ),
            }
        out.append({
            "n": i,
            "slug": s.slug,
            "title": s.title,
            "status": s.status,
            "independent_count": s.independent_count,
            "original_reporting_count": s.original_reporting_count,
            "wire_reprints": s.wire_reprints,
            "outlets": s.outlets[:6],
            "regions": list(s.regions),
            "discrepancies": list(s.discrepancies[:3]),
            "open_questions": list(s.open_questions[:3]),
            "first_seen_at": s.first_seen_at.isoformat() if s.first_seen_at else None,
            "image_url": s.image_url,
            "has_primary_source": bool(s.has_primary_source),
            "proof_hash": s.proof_hash or None,
            "epistemic": epistemic,
        })
    return out


def build_extractive_answer(stories: list[RetrievedStory], mode: str = "synthesize") -> str:
    """
    An answer assembled from retrieved stories, with no model involved.

    This is the floor the feature never drops below. It's used when no API key
    is configured, and — more importantly — when the model call fails: hosted
    models return transient 503s, and by that point retrieval has already
    succeeded, so we are holding everything needed to give a useful answer.
    Supports all four Wire Room v2 modes (`synthesize`, `verify`, `framing`, `timeline`).
    """
    if not stories:
        return "Nothing on the wire matches that question yet."

    clean_mode = (mode or "synthesize").strip().lower()

    if clean_mode == "framing":
        lines = ["How newsrooms are framing this coverage on the wire:\n"]
        for n, story in enumerate(stories, start=1):
            lines.append(f"**{story.title}** ({story.independent_count} independent outlets) [{n}]")
            for outlet, headline in story.headlines[:FRAMING_HEADLINES_PER_STORY]:
                lines.append(f"- **{outlet}**: {headline} [{n}]")
            if story.discrepancies:
                lines.append(f"_Noted discrepancy: {story.discrepancies[0]}_")
            lines.append("")
        return "\n".join(lines).strip()

    if clean_mode == "timeline":
        lines = ["Chronological coverage sequence on the wire:\n"]
        for n, story in enumerate(stories, start=1):
            first_ts = (
                story.first_seen_at.strftime("%Y-%m-%d %H:%M UTC")
                if hasattr(story.first_seen_at, "strftime")
                else str(story.first_seen_at or "Unknown time")
            )
            lines.append(f"**{story.title}** — first reported {first_ts} [{n}]")
            if story.timeline_events:
                for ev in story.timeline_events[:4]:
                    when = ev.get("when") or "Reported"
                    src = f" ({ev['source']})" if ev.get("source") else ""
                    lines.append(f"- **{when}** — {ev['event']}{src} [{n}]")
            elif story.article_timestamps:
                for ts, outlet, headline in story.article_timestamps[:4]:
                    short_ts = ts[:16].replace("T", " ") + " UTC" if len(ts) >= 16 else ts
                    lines.append(f"- **{short_ts}** — {outlet}: {headline} [{n}]")
            elif story.summary and story.summary != story.title:
                lines.append(f"- {story.summary} [{n}]")
            lines.append("")
        return "\n".join(lines).strip()

    if clean_mode == "verify":
        lines = ["Verification check from current wire coverage:\n"]
        for n, story in enumerate(stories, start=1):
            orig = story.original_reporting_count
            reprints = story.wire_reprints
            reprint_note = (
                f", {reprints} wire reprint{'s' if reprints != 1 else ''} collapsed"
                if reprints else ""
            )
            lines.append(
                f"**{story.title}** — {orig} independent original origin"
                f"{'s' if orig != 1 else ''}{reprint_note}. [{n}]"
            )
            if story.summary and story.summary != story.title:
                lines.append(story.summary)
            if story.discrepancies:
                lines.append(f"- Disputed detail: {story.discrepancies[0]} [{n}]")
            if story.outlets:
                lines.append(f"_Sources: {', '.join(story.outlets[:5])}_")
            lines.append("")
        return "\n".join(lines).strip()

    # Default: synthesize mode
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


def _distinctive_framing_terms(headlines: list[tuple[str, str]]) -> list[tuple[str, list[str]]]:
    """Identify headline terms unique to each outlet to ground framing comparisons."""
    if len(headlines) < 2:
        return []
    per_outlet: dict[str, set[str]] = {}
    doc_freq: dict[str, int] = {}
    for outlet, headline in headlines:
        toks = {
            t for t in extract_query_terms(headline)
            if len(t) >= 4 and t not in _META_BRIEFING_WORDS
        }
        if outlet in per_outlet:
            per_outlet[outlet] |= toks
        else:
            per_outlet[outlet] = set(toks)
    for toks in per_outlet.values():
        for t in toks:
            doc_freq[t] = doc_freq.get(t, 0) + 1
    out: list[tuple[str, list[str]]] = []
    for outlet, toks in per_outlet.items():
        unique = sorted([t for t in toks if doc_freq.get(t, 0) == 1])[:4]
        if unique:
            out.append((outlet, unique))
    return out


def build_context(stories: list[RetrievedStory], mode: str = "synthesize") -> str:
    """
    Render retrieved stories as grounding context tailored to the active
    analytical mode (`synthesize`, `verify`, `framing`, `timeline`).

    Corroboration and age are stated explicitly so the model can qualify its
    answer — "one outlet reports" versus "six independent outlets agree" is
    exactly the distinction this product exists to make, and it can only be drawn
    if the evidence reaches the prompt.
    """
    blocks = []
    now = timezone.now()
    clean_mode = (mode or "synthesize").strip().lower()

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

        first_iso = (
            story.first_seen_at.strftime("%Y-%m-%d %H:%M UTC")
            if hasattr(story.first_seen_at, "strftime")
            else str(story.first_seen_at or "")
        )
        first_line = (
            f"  First reported: {age_text} ({first_iso})"
            if clean_mode == "timeline" and first_iso
            else f"  First reported: {age_text}"
        )

        lines = [
            f"[{i}] {story.title}",
            first_line,
            f"  Corroboration: {confidence}",
        ]
        if story.belief is not None:
            k_val = float(story.conflict_k or 0.0)
            dispute_flag = " — DISPUTED (active cross-newsroom contradiction)" if k_val >= 0.25 else ""
            primary_flag = " · primary institutional source present" if story.has_primary_source else ""
            lines.append(
                f"  Epistemic consensus (Subjective Logic): "
                f"b={float(story.belief):.2f}, d={float(story.disbelief or 0.0):.2f}, "
                f"u={float(story.uncertainty if story.uncertainty is not None else 1.0):.2f}, "
                f"K={k_val:.2f}{primary_flag}{dispute_flag}"
            )
        if story.regions:
            lines.append(f"  Regions: {', '.join(story.regions)}")

        if clean_mode == "verify":
            lines.append(
                f"  Syndication breakdown: {story.original_reporting_count} original reporting "
                f"origin(s), {story.wire_reprints} wire reprint(s) out of {story.independent_count} publisher(s)"
            )
            if story.claim_lines:
                lines.append("  Claim & attribution status lines:")
                lines.extend(f"    - {cl}" for cl in story.claim_lines[:6])
            if story.discrepancies:
                lines.append("  Disputed details:")
                lines.extend(f"    - {d}" for d in story.discrepancies)
            if story.open_questions:
                lines.append("  Open / unresolved questions:")
                lines.extend(f"    - {q}" for q in story.open_questions)

        if story.summary:
            lines.append(f"  Summary: {story.summary}")

        if clean_mode == "framing":
            lines.append(
                f"  Reporting origins: {story.original_reporting_count} original, "
                f"{story.wire_reprints} wire reprint(s)"
            )
            if story.headlines:
                lines.append("  Side-by-side outlet headlines (compare framing and word choice):")
                lines.extend(
                    f"    - {outlet}: {headline}"
                    for outlet, headline in story.headlines[:SCOPED_HEADLINES]
                )
            framing_diffs = _distinctive_framing_terms(story.headlines[:SCOPED_HEADLINES])
            if framing_diffs:
                lines.append("  Distinctive framing terms by outlet:")
                lines.extend(
                    f"    - {outlet}: {', '.join(terms)}"
                    for outlet, terms in framing_diffs[:6]
                )
            if story.discrepancies:
                lines.append("  Reported factual discrepancies (distinct from emphasis):")
                lines.extend(f"    - {d}" for d in story.discrepancies)
            if story.excerpts:
                lines.append("  What the coverage says:")
                lines.extend(f"    - {outlet}: {excerpt}" for outlet, excerpt in story.excerpts[:FRAMING_HEADLINES_PER_STORY])

        elif clean_mode == "timeline":
            if story.timeline_events:
                lines.append("  Reported event timeline:")
                for ev in story.timeline_events:
                    when = ev.get("when") or "Reported"
                    src = f" [{ev['source']}]" if ev.get("source") else ""
                    lines.append(f"    - {when}: {ev['event']}{src}")
            if story.article_timestamps:
                lines.append("  Chronological publication timestamps:")
                for ts, outlet, headline in story.article_timestamps:
                    lines.append(f"    - {ts} | {outlet}: {headline}")
            elif story.headlines:
                lines.append("  How outlets headlined it:")
                lines.extend(f"    - {outlet}: {headline}" for outlet, headline in story.headlines[:HEADLINES_PER_STORY])
            if story.excerpts:
                lines.append("  What the coverage says:")
                lines.extend(f"    - {outlet}: {excerpt}" for outlet, excerpt in story.excerpts[:HEADLINES_PER_STORY])

        else:
            # synthesize & verify standard headlines + excerpts
            headline_cap = SCOPED_HEADLINES if story.score == float("inf") else HEADLINES_PER_STORY
            if story.headlines:
                lines.append("  How outlets headlined it:")
                lines.extend(f"    - {outlet}: {headline}" for outlet, headline in story.headlines[:headline_cap])
            if story.excerpts:
                lines.append("  What the coverage says:")
                lines.extend(f"    - {outlet}: {excerpt}" for outlet, excerpt in story.excerpts[:headline_cap])
            if clean_mode == "synthesize" and story.discrepancies:
                lines.append("  Noted discrepancies:")
                lines.extend(f"    - {d}" for d in story.discrepancies[:3])

        blocks.append("\n".join(lines))

    return "\n\n".join(blocks)
