import logging
import re
import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import Protocol

from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone
from django.utils.text import slugify

from core.models import Article, Story

try:
    import numpy as np
    from fastembed import TextEmbedding
except ImportError:
    TextEmbedding = None
    np = None

logger = logging.getLogger(__name__)

# How many nearest stories pgvector returns for exact re-scoring.
ANN_CANDIDATE_LIMIT = 25
ARTICLE_MAXSIM_LIMIT = 20
LEXICAL_CANDIDATE_LIMIT = 15

# Cosine similarity above which two headlines are treated as the same event in
# the single-stage baseline. Two-stage & V6 hybrid verification uses
# `core.event_verifier`.
EMBEDDING_MATCH_THRESHOLD = 0.80

# Jaccard over-penalises the length asymmetry that is normal between headlines,
# so the lexical fallback uses the overlap coefficient instead. See
# TokenOverlapScorer for the rationale.
TOKEN_MATCH_THRESHOLD = 0.50

# Clustering only ever compares against stories active inside this window.
CANDIDATE_WINDOW = timedelta(days=7)

_embedding_model = None


def get_embedding_model():
    global _embedding_model
    if _embedding_model is None:
        from core.embeddings import load_embedding_model

        # 384-dimensional multilingual-e5-small (SentencePiece + int8 ONNX,
        # ~274 MB RSS, 100 languages); threads=2 bounds ONNX RAM on 512 MB hosts.
        _embedding_model = load_embedding_model(threads=2)
    return _embedding_model


def embed_text(text: str) -> list[float] | None:
    """Embed a single document/passage string, or return None when embeddings are unavailable."""
    model = get_embedding_model()
    if not model or not text or not text.strip():
        return None
    embeddings = list(model.embed([text]))
    if not embeddings:
        return None
    return [float(x) for x in embeddings[0]]


def embed_query(text: str) -> list[float] | None:
    """Embed a search/verification query using E5's asymmetric `query: ` prefix when supported."""
    model = get_embedding_model()
    if not model or not text or not text.strip():
        return None
    fn = model.embed_query if hasattr(type(model), "embed_query") else model.embed
    embeddings = list(fn([text]))
    if not embeddings:
        return None
    return [float(x) for x in embeddings[0]]


def batch_embed_articles(articles: list[Article], batch_size: int = 64) -> int:
    """
    Batch-embed pending articles and populate `content_kind` in one ONNX pass.

    Replaces serial per-article `model.embed([text])` calls inside the
    clustering loop (~4x faster on CPU runners) and strips noisy wrapper tags
    ("VIDEO:", "FULL LIST:", newsletter boilerplate) before embedding.
    """
    from core.event_verifier import classify_content_kind, clean_headline_for_embedding

    if not articles:
        return 0

    for art in articles:
        art.content_kind = classify_content_kind(art.title, art.excerpt or "", art.url or "")

    model = get_embedding_model()
    if not model:
        return 0

    to_embed: list[Article] = []
    texts: list[str] = []
    for art in articles:
        if art.embedding is None:
            txt = clean_headline_for_embedding(art.title, art.excerpt or "")
            if txt:
                to_embed.append(art)
                texts.append(txt)

    if not to_embed:
        return 0

    vectors = list(model.embed(texts, batch_size=batch_size))
    count = 0
    for art, vec in zip(to_embed, vectors, strict=False):
        art.embedding = [float(x) for x in vec]
        count += 1
    return count


def compute_velocity(independent_count: int, first_seen_at) -> float:
    """
    Independent publishers per hour since the story broke.

    Single definition on purpose — this used to be computed two different ways
    (independent_count/hours here, source_count/hours in the Celery task), which
    meant the feed ranking disagreed with the number shown on the story page.
    """
    hours_alive = (timezone.now() - first_seen_at).total_seconds() / 3600.0
    if hours_alive <= 0:
        return float(independent_count)
    return independent_count / hours_alive


STOPWORDS = {
    'i', 'me', 'my', 'myself', 'we', 'our', 'ours', 'ourselves', 'you', 'your', 'yours',
    'yourself', 'yourselves', 'he', 'him', 'his', 'himself', 'she', 'her', 'hers',
    'herself', 'it', 'its', 'itself', 'they', 'them', 'their', 'theirs', 'themselves',
    'what', 'which', 'who', 'whom', 'this', 'that', 'these', 'those', 'am', 'is', 'are',
    'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'having', 'do', 'does',
    'did', 'doing', 'a', 'an', 'the', 'and', 'but', 'if', 'or', 'because', 'as', 'until',
    'while', 'of', 'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into',
    'through', 'during', 'before', 'after', 'above', 'below', 'to', 'from', 'up', 'down',
    'in', 'out', 'on', 'off', 'over', 'under', 'again', 'further', 'then', 'once', 'here',
    'there', 'when', 'where', 'why', 'how', 'all', 'any', 'both', 'each', 'few', 'more',
    'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so',
    'than', 'too', 'very', 's', 't', 'can', 'will', 'just', 'don', 'should', 'now',
    'says', 'said', 'say', 'amid', 'new', 'report', 'reports', 'live', 'video', 'watch',
}


class ClusterScorer(Protocol):
    """Returns 0.0-1.0: how likely `candidate` belongs to the same real-world event as `existing`."""
    def similarity(self, candidate: Article, existing: Story) -> float: ...


# A shorter headline must still share this many content words to count as a match,
# which stops two-word titles scoring 1.0 off a single incidental token.
MIN_SHARED_TOKENS = 2


class TokenOverlapScorer:
    """
    Lexical fallback for when embeddings are unavailable. No ML infra, no
    dependency, no API cost. Compares stemmed titles within a 72-hour window.

    Scored with the overlap coefficient — |A n B| / min(|A|, |B|) — rather than
    Jaccard.
    """

    def _token_set(self, text: str) -> set:
        words = re.findall(r'\b\w+\b', text.lower())
        tokens = set()
        for w in words:
            if w not in STOPWORDS:
                if w.endswith('s') and len(w) > 3:
                    w = w[:-1]
                tokens.add(w)
        return tokens

    def similarity(self, candidate: Article, existing: Story) -> float:
        window = timedelta(hours=72)
        if abs(candidate.published_date - existing.first_seen_at) > window:
            return 0.0

        a = self._token_set(candidate.title)
        b = self._token_set(existing.title)

        if not a or not b:
            return 0.0

        shared = len(a & b)
        if shared < MIN_SHARED_TOKENS:
            return 0.0

        return shared / min(len(a), len(b))


class EmbeddingScorer:
    """Phase 3+: Semantic embedding clustering via multilingual-e5-small."""
    def similarity(self, candidate: Article, existing: Story) -> float:
        window = timedelta(hours=72)
        if abs(candidate.published_date - existing.first_seen_at) > window:
            return 0.0

        if candidate.embedding is None or existing.embedding is None:
            return 0.0

        return _cosine_lists(candidate.embedding, existing.embedding)


def compute_tier(
    independent_count: int,
    velocity: float,
    has_primary_source: bool,
    *,
    original_reporting_count: int | None = None,
    effective_origins: float | None = None,
    conflict_k: float = 0.0,
) -> str:
    """
    Compute the Tier (Status) of a Story gated on independent original
    reporting origins rather than raw syndicated wire-reprint counts.

    Rules:
      - 3+ independent original origins (or `effective_origins >= 2.6`) with
        `conflict_k < 0.35` -> CORROBORATED (Reporting feed)
      - 2+ independent original origins (or `effective_origins >= 1.5`, or
        3+ origins held under active dispute `conflict_k >= 0.35`) -> DEVELOPING
      - 1 origin (including 3+ newspapers reprinting one AP wire) -> WIRE

    Backward compatibility: 3-argument callers omitting both
    `original_reporting_count` and `effective_origins` evaluate
    `independent_count` directly.
    """
    if original_reporting_count is None and effective_origins is None:
        if independent_count >= 3:
            return Story.Status.CORROBORATED
        if independent_count >= 2:
            return Story.Status.DEVELOPING
        return Story.Status.WIRE

    orig = independent_count if original_reporting_count is None else int(original_reporting_count)
    eff = float(orig) if effective_origins is None else float(effective_origins)

    if (orig >= 3 or eff >= 2.6) and float(conflict_k or 0.0) < 0.35:
        return Story.Status.CORROBORATED

    if orig >= 2 or eff >= 1.5:
        return Story.Status.DEVELOPING

    return Story.Status.WIRE


def _cosine_lists(a, b) -> float:
    if np is None or a is None or b is None:
        return 0.0
    from core.embeddings import calibrate_cosine

    va = np.asarray(a, dtype=float)
    vb = np.asarray(b, dtype=float)
    if va.shape != vb.shape:
        return 0.0
    denom = float(np.linalg.norm(va) * np.linalg.norm(vb))
    return calibrate_cosine(float(np.dot(va, vb) / denom)) if denom > 0 else 0.0


def _set_hnsw_search_params() -> None:
    """
    Prevent pgvector HNSW post-filtering recall drop.

    By default pgvector visits only `hnsw.ef_search = 40` global neighbors
    BEFORE applying `WHERE last_updated_at >= recent_window`. On a multi-week
    archive, historical stories can consume all 40 slots and silently drop
    recent matches. Raising `ef_search` and enabling `hnsw.iterative_scan`
    (pgvector 0.8+) fixes this at negligible query cost.
    """
    if connection.vendor != "postgresql":
        return
    try:
        with transaction.atomic(), connection.cursor() as cursor:
            cursor.execute("SET LOCAL hnsw.ef_search = 100")
    except Exception:
        pass
    try:
        with transaction.atomic(), connection.cursor() as cursor:
            cursor.execute("SET LOCAL hnsw.iterative_scan = strict_order")
    except Exception:
        # pgvector < 0.8 does not expose hnsw.iterative_scan; ef_search=100 still applies.
        pass


def _build_lexical_query_string(title: str) -> str:
    """
    Build a high-signal OR websearch query from a headline's distinctive tokens
    for Stage-1 sparse GIN lexical recall (`article_search_gin_idx`).
    """
    words = re.findall(r"[A-Za-z0-9][A-Za-z0-9'-]{2,}", title or "")
    scored: list[tuple[int, str]] = []
    seen: set[str] = set()
    for w in words:
        low = w.lower().strip("'-")
        if len(low) < 3 or low in STOPWORDS or low in seen:
            continue
        seen.add(low)
        # Prioritize numbers, acronyms, and capitalized proper nouns.
        weight = 3 if (any(c.isdigit() for c in w) or w.isupper()) else (2 if w[0].isupper() else 1)
        scored.append((weight, low))
    scored.sort(key=lambda item: (-item[0], -len(item[1])))
    top_terms = [tok for _, tok in scored[:6]]
    if len(top_terms) < 2:
        return ""
    return " OR ".join(top_terms)


@dataclass
class _HybridCandidate:
    story: Story
    raw_cosine: float
    lexical_hit: bool = False
    best_member_title: str = ""
    best_member_excerpt: str = ""


_STORY_ONLY_FIELDS = (
    'id', 'title', 'slug', 'summary', 'first_seen_at', 'last_updated_at',
    'source_count', 'independent_count', 'original_reporting_count',
    'synthesis_status', 'synthesis_source_count', 'synthesis_independent_count',
    'synthesized_at', 'status', 'belief', 'disbelief', 'uncertainty',
    'conflict_k', 'effective_origins', 'embedding',
)

_STORY_NO_EMBEDDING_FIELDS = tuple(f for f in _STORY_ONLY_FIELDS if f != 'embedding')


def _candidate_stories(article: Article, use_ann: bool):
    """
    Shortlist the stories worth scoring against this article (legacy single-channel
    helper retained for callers/tests inspecting ANN candidates directly).
    """
    recent_window = article.published_date - CANDIDATE_WINDOW
    qs = Story.objects.filter(first_seen_at__gte=recent_window)

    if use_ann and article.embedding is not None:
        from pgvector.django import CosineDistance

        _set_hnsw_search_params()
        return (
            qs.filter(embedding__isnull=False)
            .annotate(_distance=CosineDistance('embedding', article.embedding))
            .only(*_STORY_ONLY_FIELDS)
            .order_by('_distance')[:ANN_CANDIDATE_LIMIT]
        )

    return qs.only(*_STORY_NO_EMBEDDING_FIELDS)


def _candidate_stories_hybrid(article: Article) -> list[_HybridCandidate]:
    """
    Stage-1 Multi-Channel Hybrid Candidate Generation (V6):

      Channel A1: Story centroid HNSW (top-25 active stories, `ef_search=100`
                  + `iterative_scan=strict_order`).
      Channel A2: Recent clustered Article Max-Sim HNSW (top-20 member articles
                  within ±5 days) → catches multi-angle / drifted stories where
                  an incoming report closely matches a specific member article
                  even if the cluster mean shifted.
      Channel B:  Sparse lexical GIN FTS over `Article.search_vector` (already
                  indexed by `article_search_gin_idx`) → surfaces vocabulary-
                  divergent or rare-entity pairs that score 0.58–0.70 dense
                  cosine so Stage-2/3 can inspect them.
    """
    from pgvector.django import CosineDistance

    _set_hnsw_search_params()
    recent_window = article.published_date - CANDIDATE_WINDOW
    article_lo = article.published_date - timedelta(hours=120)
    article_hi = article.published_date + timedelta(hours=120)

    by_story_id: dict[int, _HybridCandidate] = {}

    from core.embeddings import calibrate_cosine

    # Channel A1: Story centroid HNSW
    centroid_qs = (
        Story.objects.filter(first_seen_at__gte=recent_window, embedding__isnull=False)
        .annotate(_distance=CosineDistance('embedding', article.embedding))
        .only(*_STORY_ONLY_FIELDS)
        .order_by('_distance')[:ANN_CANDIDATE_LIMIT]
    )
    for story in centroid_qs:
        cos = calibrate_cosine(1.0 - float(story._distance))
        by_story_id[story.id] = _HybridCandidate(
            story=story,
            raw_cosine=cos,
            lexical_hit=False,
        )

    if not getattr(settings, "CLUSTERING_HYBRID_RECALL_ENABLED", True):
        return sorted(by_story_id.values(), key=lambda c: c.raw_cosine, reverse=True)

    # Channel A2: Recent clustered Article Max-Sim HNSW
    extra_story_ids: dict[int, tuple[float, bool, str, str]] = {}
    try:
        member_rows = (
            Article.objects.filter(
                story__isnull=False,
                embedding__isnull=False,
                published_date__gte=article_lo,
                published_date__lte=article_hi,
            )
            .exclude(content_kind=Article.ContentKind.DIGEST)
            .annotate(_distance=CosineDistance('embedding', article.embedding))
            .values_list('story_id', '_distance', 'title', 'excerpt')
            .order_by('_distance')[:ARTICLE_MAXSIM_LIMIT]
        )
        for sid, dist, m_title, m_excerpt in member_rows:
            if sid is None:
                continue
            cos = calibrate_cosine(1.0 - float(dist))
            if sid in by_story_id:
                cand = by_story_id[sid]
                if cos > cand.raw_cosine:
                    cand.raw_cosine = cos
                    cand.best_member_title = m_title or ""
                    cand.best_member_excerpt = m_excerpt or ""
            else:
                prev = extra_story_ids.get(sid)
                if prev is None or cos > prev[0]:
                    extra_story_ids[sid] = (cos, False, m_title or "", m_excerpt or "")
    except Exception as e:
        logger.debug("Channel A2 (Article Max-Sim HNSW) skipped: %s", e)

    # Channel B: Sparse lexical GIN FTS via Article.search_vector
    if connection.vendor == "postgresql":
        lex_q = _build_lexical_query_string(article.title)
        if lex_q:
            try:
                from django.contrib.postgres.search import SearchQuery, SearchRank
                from django.db.models import F

                sq = SearchQuery(lex_q, config='english', search_type='websearch')
                lex_rows = (
                    Article.objects.filter(
                        story__isnull=False,
                        published_date__gte=article_lo,
                        published_date__lte=article_hi,
                        search_vector=sq,
                    )
                    .exclude(content_kind=Article.ContentKind.DIGEST)
                    .annotate(_rank=SearchRank(F('search_vector'), sq))
                    .values_list('story_id', 'title', 'excerpt', 'embedding')
                    .order_by('-_rank')[:LEXICAL_CANDIDATE_LIMIT]
                )
                for sid, m_title, m_excerpt, m_emb in lex_rows:
                    if sid is None:
                        continue
                    cos = _cosine_lists(article.embedding, m_emb)
                    if sid in by_story_id:
                        cand = by_story_id[sid]
                        cand.lexical_hit = True
                        if cos > cand.raw_cosine:
                            cand.raw_cosine = cos
                            cand.best_member_title = m_title or ""
                            cand.best_member_excerpt = m_excerpt or ""
                    else:
                        prev = extra_story_ids.get(sid)
                        if prev is None or cos > prev[0]:
                            extra_story_ids[sid] = (cos, True, m_title or "", m_excerpt or "")
                        else:
                            extra_story_ids[sid] = (prev[0], True, prev[2], prev[3])
            except Exception as e:
                logger.debug("Channel B (Lexical GIN FTS) skipped: %s", e)

    if extra_story_ids:
        fetched = Story.objects.filter(id__in=extra_story_ids.keys()).only(*_STORY_ONLY_FIELDS)
        for story in fetched:
            cos, is_lex, m_title, m_excerpt = extra_story_ids[story.id]
            centroid_cos = _cosine_lists(article.embedding, story.embedding)
            best_cos = max(cos, centroid_cos)
            by_story_id[story.id] = _HybridCandidate(
                story=story,
                raw_cosine=best_cos,
                lexical_hit=is_lex,
                best_member_title=m_title if cos >= centroid_cos else "",
                best_member_excerpt=m_excerpt if cos >= centroid_cos else "",
            )

    return sorted(by_story_id.values(), key=lambda c: c.raw_cosine, reverse=True)


def _recount_cluster(story: Story) -> tuple[int, int, bool]:
    """
    Recompute (source_count, independent_count, has_primary_source) from the DB.

    independent_count is the number of distinct *publishers*, not distinct feed
    URLs, excluding retracted articles (`cascade_role='retracted'`).
    """
    rows = story.articles.values_list(
        'source__publisher_domain', 'source__url', 'source__source_type', 'cascade_role'
    )
    publishers = set()
    has_primary = False
    total = 0
    for domain, url, source_type, cascade_role in rows:
        total += 1
        if (cascade_role or "") == "retracted":
            continue
        publishers.add(domain or url)
        if source_type == 'primary':
            has_primary = True
    return total, len(publishers), has_primary


def recompute_weighted_centroid(story: Story) -> list[float] | None:
    """
    Recompute a Story's L2-normalized centroid giving **equal weight (1.0) per
    unique independence group / publisher**, excluding multi-topic digests and
    photo galleries so a single prolific outlet or wire syndicate cannot pull
    the cluster vector away from original international reporting.
    """
    if np is None:
        return story.embedding

    rows = list(
        story.articles.filter(embedding__isnull=False).values_list(
            'embedding',
            'independence_group_id',
            'source__publisher_domain',
            'source__url',
            'content_kind',
        )
    )
    if not rows:
        return story.embedding

    # Prefer hard-news reports over commentary/galleries when computing centroid.
    report_rows = [r for r in rows if (r[4] or 'report') == Article.ContentKind.REPORT]
    selected = report_rows if report_rows else [
        r for r in rows if (r[4] or 'report') != Article.ContentKind.DIGEST
    ] or rows

    by_group: dict[str, list] = {}
    for emb, indep_id, pub_domain, src_url, _kind in selected:
        key = indep_id or pub_domain or src_url or "unknown"
        by_group.setdefault(key, []).append(np.asarray(emb, dtype=float))

    group_means = []
    for vecs in by_group.values():
        mean_v = np.mean(vecs, axis=0)
        norm = float(np.linalg.norm(mean_v))
        if norm > 0:
            group_means.append(mean_v / norm)

    if not group_means:
        return story.embedding

    merged = np.mean(group_means, axis=0)
    norm = float(np.linalg.norm(merged))
    if norm > 0:
        merged = merged / norm
    story.embedding = [float(x) for x in merged]
    return story.embedding


def _update_centroid(story: Story, article: Article) -> None:
    """
    Update the story's centroid using independence-group weighting so wire
    syndicates and single-outlet follow-up bursts cannot dominate the centroid.
    """
    if np is None or article.embedding is None:
        return
    if story.embedding is None:
        story.embedding = article.embedding
        return

    recompute_weighted_centroid(story)


def _assign_topics(article: Article) -> None:
    """
    Classify the article and attach the matching Category rows.
    """
    try:
        from core.models import Category
        from core.topics import editorial_hints, pick_topics, topic_evidence

        source = article.source
        hints = editorial_hints(
            article_url=article.url,
            feed_url=source.url if source else "",
            tags=article.feed_tags or (),
            publisher_domain=(source.publisher_domain or "") if source else "",
        )
        from core.services.scraper import is_commerce

        evidence = (
            {}
            if is_commerce(article.url, article.title)
            else topic_evidence(article.embedding, hints, title=article.title)
        )
        article.topic_scores = evidence or None
        article.save(update_fields=['topic_scores'])

        slugs = pick_topics(evidence)
        article.categories.set(Category.objects.filter(slug__in=slugs) if slugs else [])
    except Exception as e:
        logger.warning("Topic classification failed for article %s: %s", article.pk, e)


def refresh_story_topics(story: Story) -> None:
    """
    Re-decide a story's topics from every article in it, one vote per publisher.
    """
    try:
        from core.models import Category
        from core.topics import story_topics

        rows = story.articles.values_list(
            'topic_scores', 'source__publisher_domain', 'source__name',
        )
        votes = [(domain or name or '?', scores) for scores, domain, name in rows if scores]
        slugs = story_topics(votes)
        by_slug = {c.slug: c for c in Category.objects.filter(slug__in=slugs)}
        ordered = [by_slug[s] for s in slugs if s in by_slug]
        story.categories.set(ordered)
        primary = ordered[0] if ordered else None
        if story.primary_category_id != (primary.pk if primary else None):
            story.primary_category = primary
            story.save(update_fields=['primary_category'])
    except Exception as e:
        logger.warning("Story topic refresh failed for story %s: %s", story.pk, e)


NEW_OUTLETS_BEFORE_RESYNTHESIS = 2
RESYNTHESIS_COOLDOWN = timedelta(minutes=20)


def _should_resynthesize(story: Story) -> bool:
    """
    Decide whether a story's intelligence brief is worth regenerating.
    """
    if story.status not in (Story.Status.DEVELOPING, Story.Status.CORROBORATED):
        return False

    if story.synthesis_status == Story.SynthesisStatus.IDLE:
        return True

    if story.synthesis_status == Story.SynthesisStatus.PENDING:
        return False

    if story.synthesized_at and timezone.now() - story.synthesized_at < RESYNTHESIS_COOLDOWN:
        return False

    new_outlets = story.independent_count - story.synthesis_independent_count
    return new_outlets >= NEW_OUTLETS_BEFORE_RESYNTHESIS


def _dispatch_synthesis(story_id: int) -> None:
    """Queue AI synthesis once the surrounding transaction commits."""
    from core.dispatch import dispatch, dispatch_enabled

    if not dispatch_enabled():
        return

    def _send():
        from core.tasks import synthesize_story_brief
        dispatch(
            synthesize_story_brief, story_id,
            description=f"synthesis for story {story_id}",
        )

    transaction.on_commit(_send)


def _log_clustering_decision(
    *,
    source: str,
    title_a: str,
    title_b: str,
    excerpt_a: str,
    excerpt_b: str,
    raw_cosine: float,
    cross_encoder_score: float | None,
    llm_verdict: bool | None,
    final_matched: bool,
    final_score: float,
    stage: str,
    reasons: tuple[str, ...] | list[str],
    story_slug_a: str = "",
    story_slug_b: str = "",
) -> None:
    """Persist a compact borderline/override decision row without ever breaking clustering."""
    if not getattr(settings, "CLUSTERING_DECISION_LOG_ENABLED", True):
        return
    try:
        from core.models import ClusteringDecisionLog

        ClusteringDecisionLog.objects.create(
            source=source,
            title_a=(title_a or "")[:500],
            title_b=(title_b or "")[:500],
            excerpt_a=(excerpt_a or "")[:260],
            excerpt_b=(excerpt_b or "")[:260],
            raw_cosine=round(float(raw_cosine), 4),
            cross_encoder_score=cross_encoder_score,
            llm_verdict=llm_verdict,
            final_matched=bool(final_matched),
            final_score=round(float(final_score), 4),
            stage=(stage or "")[:48],
            reasons=list(reasons or []),
            story_slug_a=(story_slug_a or "")[:200],
            story_slug_b=(story_slug_b or "")[:200],
        )
    except Exception:
        pass

def decide_cluster_match(
    article: Article,
    hybrid_candidates: list[_HybridCandidate],
) -> tuple[Story | None, float, list[dict]]:
    """
    Stages 2–3 of V6 event resolution for one article against a shortlist.

    Shared by the per-article path (`cluster_article`) and the batch engine
    (`core.batch_clustering`) so both make identical decisions. Candidates may
    be unsaved `Story` placeholders created earlier in the same batch; only
    `title`, `summary`, `slug`, `first_seen_at` and `independent_count` are read.

    Returns `(best_story_or_None, best_score, borderline_log_entries)`.
    """
    from core.event_verifier import (
        AUTO_MERGE_THRESHOLD,
        GRAY_ZONE_FLOOR,
        HYBRID_LEXICAL_FLOOR,
        VERIFIED_SCORE_THRESHOLD,
        score_pairs_batch_cross_encoder,
        verify_event_match,
    )

    best_match = None
    best_score = 0.0
    borderline_to_log: list[dict] = []

    # Pre-filter to candidates inside the temporal ceiling and above the hybrid
    # floor before running the batched ONNX cross-encoder. Anchored on
    # `first_seen_at` (never `auto_now` `last_updated_at`) so metadata
    # refreshes never resurrect stale archived stories.
    eligible: list[tuple[_HybridCandidate, float, str, str]] = []
    for cand in hybrid_candidates:
        story = cand.story
        delta_hours = abs((article.published_date - story.first_seen_at).total_seconds()) / 3600.0
        max_hours = 120.0 if (story.independent_count or 0) >= 2 else 72.0
        if delta_hours > max_hours:
            continue
        if cand.raw_cosine < HYBRID_LEXICAL_FLOOR:
            continue
        cmp_title = cand.best_member_title or story.title
        cmp_excerpt = cand.best_member_excerpt or getattr(story, "summary", "") or ""
        eligible.append((cand, delta_hours, cmp_title, cmp_excerpt))

    if not eligible:
        return None, 0.0, borderline_to_log

    # Single batched ONNX cross-encoder pass ONLY across candidates in the true
    # gray zone `[floor, AUTO_MERGE_THRESHOLD)`. Below `floor` (e.g. dense-only
    # `[0.58, 0.71)`), `verify_event_match` auto-rejects without consulting the
    # cross-encoder; above `AUTO_MERGE_THRESHOLD` (`0.85`), auto-merge or frame
    # guards decide directly (and rare fall-throughs compute lazily on demand).
    ce_indices: list[int] = []
    ce_pairs: list[tuple[str, str]] = []
    for idx, (cand, _, cmp_title, cmp_excerpt) in enumerate(eligible):
        floor = HYBRID_LEXICAL_FLOOR if cand.lexical_hit else GRAY_ZONE_FLOOR
        if floor <= cand.raw_cosine < AUTO_MERGE_THRESHOLD:
            ce_indices.append(idx)
            ce_pairs.append((
                f"{article.title}. {(article.excerpt or '')[:160]}".strip(" ."),
                f"{cmp_title}. {cmp_excerpt[:160]}".strip(" ."),
            ))

    ce_logits: list[float | None] = [None] * len(eligible)
    if ce_pairs:
        scored_logits = score_pairs_batch_cross_encoder(ce_pairs)
        for idx, logit in zip(ce_indices, scored_logits, strict=False):
            ce_logits[idx] = logit

    evaluated: list[tuple[_HybridCandidate, object, str, str]] = []
    llm_queue: list[tuple[int, _HybridCandidate, object, str, str]] = []

    for idx, ((cand, delta_hours, cmp_title, cmp_excerpt), ce_logit) in enumerate(
        zip(eligible, ce_logits, strict=False)
    ):
        verdict = verify_event_match(
            article.title,
            cmp_title,
            cand.raw_cosine,
            excerpt_a=article.excerpt or "",
            excerpt_b=cmp_excerpt,
            url_a=article.url or "",
            delta_hours=delta_hours,
            lexical_hit=cand.lexical_hit,
            cross_encoder_logit=ce_logit,
        )
        evaluated.append((cand, verdict, cmp_title, cmp_excerpt))
        if verdict.needs_llm_judge and len(llm_queue) < 4:
            llm_queue.append((idx, cand, verdict, cmp_title, cmp_excerpt))

    # Stage-3 batched LLM Event Judge ONLY on top uncertain candidates.
    llm_verdicts = {}
    if llm_queue:
        from core.services.event_judge import EventJudgePair, judge_event_pairs

        judge_pairs = [
            EventJudgePair(
                pair_id=str(idx),
                title_a=article.title,
                title_b=cmp_title,
                excerpt_a=article.excerpt or "",
                excerpt_b=cmp_excerpt,
            )
            for idx, _, _, cmp_title, cmp_excerpt in llm_queue
        ]
        llm_verdicts = judge_event_pairs(judge_pairs)

    for idx, (cand, verdict, cmp_title, cmp_excerpt) in enumerate(evaluated):
        matched = verdict.matched
        score = verdict.adjusted_score
        reasons = list(verdict.reasons)
        llm_bool: bool | None = None
        stage = verdict.stage

        if str(idx) in llm_verdicts:
            jv = llm_verdicts[str(idx)]
            llm_bool = jv.same_event
            if jv.same_event and jv.confidence >= 0.65:
                matched = True
                score = max(score, 0.84)
                stage = "llm_judge_verified"
                reasons.append(f"llm_judge_same_event:{jv.confidence:.2f}")
            elif not jv.same_event and jv.confidence >= 0.65:
                matched = False
                score = min(score, 0.72)
                stage = f"llm_judge_{jv.relation}"
                reasons.append(f"llm_judge_{jv.relation}:{jv.confidence:.2f}")

        # Log genuinely informative borderline decisions for offline evals.
        if (
            0.66 <= cand.raw_cosine <= 0.87
            or llm_bool is not None
            or stage in ("modality_conflict_guard", "digest_isolation_guard")
        ) and len(borderline_to_log) < 2:
            borderline_to_log.append({
                "title_a": article.title,
                "title_b": cmp_title,
                "excerpt_a": article.excerpt or "",
                "excerpt_b": cmp_excerpt,
                "raw_cosine": cand.raw_cosine,
                "cross_encoder_score": verdict.cross_encoder_prob,
                "llm_verdict": llm_bool,
                "final_matched": matched,
                "final_score": score,
                "stage": stage,
                "reasons": reasons,
                "story_slug_b": cand.story.slug,
            })

        if matched and score > best_score and score >= VERIFIED_SCORE_THRESHOLD:
            best_score = score
            best_match = cand.story

    return best_match, best_score, borderline_to_log


def refresh_story_after_additions(
    story: Story,
    added_articles: list[Article],
    previous_status: str,
) -> None:
    """
    Recompute a story's evidence after one or more articles joined it.

    Counts, syndication, epistemics, tier, velocity, the independence-weighted
    centroid, summary backfill, primary source, topics, V7 trajectory
    milestones, cache invalidation, promotion and re-synthesis. The batch
    engine calls this once per touched story rather than once per article,
    which is where most of its saving comes from: a story gaining six reports
    in one run used to repeat all of this six times.
    """
    if not added_articles:
        return
    from core.lifecycle import record_story_transition
    from core.models import Source, StoryStatusEvent
    from core.services.epistemics import evaluate_story_epistemics
    from core.services.scraper import is_interstitial_text
    from core.syndication import refresh_cluster_syndication

    last_article = added_articles[-1]

    source_count, independent_count, primary_found = _recount_cluster(story)
    original_reporting_count = refresh_cluster_syndication(story)
    epistemic = evaluate_story_epistemics(story)

    story.source_count = source_count
    story.independent_count = independent_count
    story.original_reporting_count = original_reporting_count
    story.belief = float(epistemic["belief"])
    story.disbelief = float(epistemic["disbelief"])
    story.uncertainty = float(epistemic["uncertainty"])
    story.conflict_k = float(epistemic["conflict_k"])
    story.effective_origins = float(epistemic["effective_origins"])
    story.velocity_score = compute_velocity(independent_count, story.first_seen_at)
    story.status = compute_tier(
        independent_count,
        story.velocity_score,
        primary_found,
        original_reporting_count=original_reporting_count,
        effective_origins=story.effective_origins,
        conflict_k=story.conflict_k,
    )
    if any(art.embedding is not None for art in added_articles):
        recompute_weighted_centroid(story)

    update_fields = [
        'source_count', 'independent_count', 'original_reporting_count',
        'belief', 'disbelief', 'uncertainty', 'conflict_k', 'effective_origins',
        'velocity_score', 'status', 'embedding', 'last_updated_at',
    ]
    if not story.summary or is_interstitial_text(story.summary):
        for art in added_articles:
            if art.excerpt and not is_interstitial_text(art.excerpt):
                story.summary = art.excerpt
                update_fields.append('summary')
                break

    story.save(update_fields=update_fields)
    story.update_primary_source()
    refresh_story_topics(story)

    # Record immutable V7 corroboration trajectory transitions.
    outlet_label = getattr(last_article.source, "name", "") or "independent outlet"
    if story.status == Story.Status.DEVELOPING and previous_status != Story.Status.DEVELOPING:
        record_story_transition(
            story,
            StoryStatusEvent.EventType.DEVELOPING,
            from_status=previous_status,
            to_status=Story.Status.DEVELOPING,
            trigger_article=last_article,
            note=f"2nd independent origin confirmed ({outlet_label})",
        )
    elif story.status == Story.Status.CORROBORATED and previous_status != Story.Status.CORROBORATED:
        record_story_transition(
            story,
            StoryStatusEvent.EventType.CORROBORATED,
            from_status=previous_status,
            to_status=Story.Status.CORROBORATED,
            trigger_article=last_article,
            note=f"Corroborated by {original_reporting_count} independent origins ({outlet_label})",
        )

    for art in added_articles:
        is_primary_article = (
            getattr(art.source, "source_type", "") == Source.SourceType.PRIMARY
            or getattr(art.source, "source_role", "") == Source.SourceRole.PRIMARY_INSTITUTION
        )
        if is_primary_article:
            record_story_transition(
                story,
                StoryStatusEvent.EventType.PRIMARY_ADDED,
                from_status=previous_status,
                to_status=story.status,
                trigger_article=art,
                note=f"Primary institutional source added ({getattr(art.source, 'name', '') or 'primary institution'})",
            )

    if story.conflict_k >= 0.25:
        record_story_transition(
            story,
            StoryStatusEvent.EventType.DISPUTE_DETECTED,
            from_status=previous_status,
            to_status=story.status,
            trigger_article=last_article,
            note=f"Cross-desk conflict detected (K={story.conflict_k:.2f})",
        )

    if getattr(settings, "MOMENTUM_REFRESH_ON_CLUSTER", True):
        from core.momentum import refresh_momentum
        refresh_momentum([story.pk])

    from core.invalidation import invalidate_story, publish_promotion
    invalidate_story(story.slug)

    if previous_status != story.status and story.status != Story.Status.WIRE:
        publish_promotion(story)

    if _should_resynthesize(story):
        _dispatch_synthesis(story.id)


def is_primary_institution_article(article: Article) -> bool:
    from core.models import Source

    return (
        getattr(article.source, 'source_type', 'news') == Source.SourceType.PRIMARY
        or getattr(article.source, 'source_role', '') == Source.SourceRole.PRIMARY_INSTITUTION
    )


def prepare_origin_story(article: Article, slug: str) -> Story:
    """
    Build (unsaved) the Story an article founds, and stamp the article's
    origin fields. Shared by the per-article and batch paths.
    """
    from core.services.epistemics import evaluate_story_epistemics
    from core.syndication import detect_wire_credit

    has_primary = is_primary_institution_article(article)
    is_retracted = (article.cascade_role or "") == "retracted"
    orig_init = 0 if is_retracted else 1
    status = compute_tier(orig_init, 0.0, has_primary, original_reporting_count=orig_init)

    # Avoid triggering a lazy SQL SELECT on deferred Article.content
    deferred = article.get_deferred_fields() if hasattr(article, "get_deferred_fields") else set()
    art_body = "" if "content" in deferred else (article.content or "")
    article.wire_credit = detect_wire_credit(article.title, article.excerpt, art_body)
    article.is_syndicated = False
    if not is_retracted:
        article.cascade_role = "primary_origin" if has_primary else "true_origin"
    article.is_primary_source = not is_retracted

    epistemic = evaluate_story_epistemics(None, articles=[article], claim_text=article.title)
    return Story(
        title=article.title,
        slug=slug,
        summary=article.excerpt,
        first_seen_at=article.published_date,
        source_count=1,
        independent_count=orig_init,
        original_reporting_count=orig_init,
        belief=float(epistemic["belief"]),
        disbelief=float(epistemic["disbelief"]),
        uncertainty=float(epistemic["uncertainty"]),
        conflict_k=float(epistemic["conflict_k"]),
        effective_origins=float(epistemic["effective_origins"]),
        status=status,
        velocity_score=0.0,
        embedding=article.embedding,
    )


ORIGIN_ARTICLE_FIELDS = (
    'story', 'embedding', 'content_kind',
    'is_primary_source', 'wire_credit', 'is_syndicated', 'cascade_role',
)


def record_origin_primary_milestone(story: Story, article: Article) -> None:
    if not is_primary_institution_article(article) or (article.cascade_role or "") == "retracted":
        return
    from core.lifecycle import record_story_transition
    from core.models import StoryStatusEvent

    outlet_label = getattr(article.source, "name", "") or "primary institution"
    record_story_transition(
        story,
        StoryStatusEvent.EventType.PRIMARY_ADDED,
        from_status=story.status,
        to_status=story.status,
        trigger_article=article,
        note=f"Primary institutional source captured ({outlet_label})",
    )


def cluster_article(article: Article, scorer: ClusterScorer = None) -> Story:
    """
    Assign an Article to an existing Story cluster or create a new one (V6).

    The per-article path. Production batches go through
    `core.batch_clustering.cluster_batch`, which makes the same decisions with
    a fixed number of round trips per batch instead of dozens per article.
    """
    from core.event_verifier import classify_content_kind, clean_headline_for_embedding

    model = get_embedding_model()

    # Classify content kind & compute clean title-weighted embedding if missing.
    article.content_kind = classify_content_kind(
        article.title, article.excerpt or "", article.url or ""
    )
    if model and article.embedding is None:
        embed_input = clean_headline_for_embedding(article.title, article.excerpt or "")
        article.embedding = embed_text(embed_input)

    _assign_topics(article)

    if scorer is None:
        scorer = EmbeddingScorer() if model else TokenOverlapScorer()

    is_digest = article.content_kind == Article.ContentKind.DIGEST

    with transaction.atomic():
        use_ann = isinstance(scorer, EmbeddingScorer) and article.embedding is not None
        best_match = None
        best_score = 0.0
        borderline_to_log: list[dict] = []

        if not is_digest:
            if use_ann:
                best_match, best_score, borderline_to_log = decide_cluster_match(
                    article, _candidate_stories_hybrid(article)
                )
            else:
                candidate_stories = _candidate_stories(article, use_ann=False)
                for story in candidate_stories:
                    score = scorer.similarity(article, story)
                    if score > best_score and score >= TOKEN_MATCH_THRESHOLD:
                        best_score = score
                        best_match = story

        if best_match:
            logger.info(
                "Cluster match: article='%.60s' → story='%.60s' (score=%.3f, scorer=%s)",
                article.title, best_match.title, best_score, type(scorer).__name__,
            )
            if not best_match.articles.filter(id=article.id).exists():
                article.story = best_match
                article.save(update_fields=['story', 'embedding', 'content_kind'])
                refresh_story_after_additions(best_match, [article], best_match.status)

            for entry in borderline_to_log:
                _log_clustering_decision(
                    source="auto_borderline",
                    story_slug_a=best_match.slug,
                    **entry,
                )
            return best_match

        slug = slugify(article.title)[:200] or f"story-{uuid.uuid4().hex[:8]}"
        base_slug = slug
        counter = 1
        while Story.objects.filter(slug=slug).exists():
            slug = f"{base_slug}-{counter}"
            counter += 1

        story = prepare_origin_story(article, slug)
        story.save()

        article.story = story
        article.save(update_fields=list(ORIGIN_ARTICLE_FIELDS))
        refresh_story_topics(story)
        record_origin_primary_milestone(story, article)

        for entry in borderline_to_log:
            _log_clustering_decision(
                source="auto_borderline",
                story_slug_a=story.slug,
                **entry,
            )
        return story
