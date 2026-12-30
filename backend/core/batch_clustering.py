"""
Batch event clustering with a fixed number of database round trips.

Why this exists
---------------
Clustering runs on GitHub Actions runners in the US against Neon in
eu-central-1, ~120 ms away. The per-article path (`cluster_article`) issues
~30 queries per article — three ANN/FTS lookups, slug probes, topic writes and
a full evidence refresh for every match — so wall time was latency, not CPU:
~5 s per article, ~70 articles per 7-minute window, against ~350 new articles
per run. The backlog could only grow.

This engine makes the same decisions with the same code
(`decide_cluster_match`, `prepare_origin_story`, `refresh_story_after_additions`)
but restructures the I/O around a chunk of articles:

  1. One UPDATE writes every article's embedding, content kind and topic scores.
  2. Three LATERAL queries fetch, for all articles at once, the story-centroid
     ANN shortlist, the member-article max-sim shortlist and the lexical FTS
     shortlist — returning ids and distances only, so vector egress stays
     near zero (Neon's free tier meters egress).
  3. Decisions run in memory, in publication order. Stories founded or joined
     earlier in the same chunk are visible to later articles through an
     in-memory index, exactly as sequential processing would see them.
  4. New stories are bulk-inserted, articles bulk-updated, topic links
     bulk-created, and each touched story's evidence is recomputed once —
     not once per article that joined it.

Per-chunk cost is ~10 queries plus ~15 per touched existing story, instead of
~30 per article.
"""
from __future__ import annotations

import json
import logging
import re
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

from django.conf import settings
from django.db import connection, transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.text import slugify
from psycopg import sql

from core.models import Article, Story

logger = logging.getLogger(__name__)

try:
    import numpy as np
except ImportError:  # pragma: no cover - numpy ships with fastembed
    np = None

DEFAULT_CHUNK_SIZE = 150
MEMBER_WINDOW_HOURS = 120


@dataclass
class BatchResult:
    processed: int = 0
    created: int = 0
    matched: int = 0
    stopped_early: bool = False
    touched_story_ids: set[int] = field(default_factory=set)
    queries: int = 0
    seconds: float = 0.0


def batch_supported() -> bool:
    """The engine relies on pgvector operators and LATERAL joins."""
    return connection.vendor == "postgresql" and np is not None


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def _vec_literal(vec) -> str | None:
    if vec is None:
        return None
    return "[" + ",".join(f"{float(x):.7g}" for x in vec) + "]"


def _unit(vec) -> np.ndarray | None:
    if vec is None:
        return None
    v = np.asarray(vec, dtype=np.float32)
    n = float(np.linalg.norm(v))
    return v / n if n > 0 else None


_TERM_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9'-]{2,}")


def _distinctive_terms(title: str) -> set[str]:
    from core.clustering import STOPWORDS

    out: set[str] = set()
    for w in _TERM_RE.findall(title or ""):
        low = w.lower().strip("'-")
        if len(low) >= 3 and low not in STOPWORDS:
            out.add(low)
    return out


def _publisher_key(article: Article) -> str:
    src = article.source
    if src is None:
        return f"article:{article.pk}"
    return src.publisher_domain or src.url or f"source:{src.pk}"


@dataclass
class _Member:
    vec: np.ndarray
    title: str
    excerpt: str
    terms: set[str]
    published_date: object


@dataclass
class _StoryState:
    """A story founded or joined during this chunk."""
    story: Story
    is_new: bool
    previous_status: str
    members: list[_Member] = field(default_factory=list)
    articles: list[Article] = field(default_factory=list)
    publishers: set[str] = field(default_factory=set)
    base_independent: int = 0
    centroid: np.ndarray | None = None
    topic_order: list[str] = field(default_factory=list)

    def add(self, article: Article, vec: np.ndarray | None) -> None:
        self.articles.append(article)
        pub = _publisher_key(article)
        if pub not in self.publishers:
            self.publishers.add(pub)
            # Only the temporal window (72 h vs 120 h) reads this mid-batch;
            # refresh_story_after_additions recomputes the real count from rows.
            self.story.independent_count = self.base_independent + len(self.publishers) - (1 if self.is_new else 0)
        if vec is not None:
            self.members.append(_Member(
                vec=vec,
                title=article.title or "",
                excerpt=article.excerpt or "",
                terms=_distinctive_terms(article.title),
                published_date=article.published_date,
            ))
            if self.is_new:
                stack = np.stack([m.vec for m in self.members])
                mean = stack.mean(axis=0)
                n = float(np.linalg.norm(mean))
                self.centroid = mean / n if n > 0 else None


# ---------------------------------------------------------------------------
# Engine
# ---------------------------------------------------------------------------

class _BatchClusterer:
    def __init__(self, deadline_at: float | None):
        self.deadline_at = deadline_at
        self.result = BatchResult()
        self._category_ids: dict[str, int] | None = None
        self.art_ident = sql.Identifier(Article._meta.db_table)
        self.story_ident = sql.Identifier(Story._meta.db_table)

    # -- preparation -------------------------------------------------------

    def _assign_topic_scores(self, articles: list[Article]) -> dict[int, list[str]]:
        """In-memory twin of clustering._assign_topics (minus its two writes)."""
        from core.services.scraper import is_commerce
        from core.topics import editorial_hints, pick_topics, topic_evidence

        picked: dict[int, list[str]] = {}
        for article in articles:
            try:
                source = article.source
                hints = editorial_hints(
                    article_url=article.url,
                    feed_url=source.url if source else "",
                    tags=article.feed_tags or (),
                    publisher_domain=(source.publisher_domain or "") if source else "",
                )
                evidence = (
                    {}
                    if is_commerce(article.url, article.title)
                    else topic_evidence(article.embedding, hints, title=article.title)
                )
                article.topic_scores = evidence or None
                picked[article.pk] = pick_topics(evidence)
            except Exception as e:  # noqa: BLE001 - topics must never block clustering
                logger.warning("Topic classification failed for article %s: %s", article.pk, e)
                picked[article.pk] = []
        return picked

    def _persist_prepared(self, articles: list[Article]) -> None:
        ids, vecs, kinds, topics = [], [], [], []
        for a in articles:
            ids.append(a.pk)
            vecs.append(_vec_literal(a.embedding))
            kinds.append(a.content_kind or Article.ContentKind.REPORT)
            topics.append(json.dumps(a.topic_scores) if a.topic_scores else None)
        stmt = sql.SQL(
            """
            UPDATE {art} AS a
               SET embedding = COALESCE(u.e::vector, a.embedding),
                   content_kind = u.k,
                   topic_scores = u.t::jsonb
              FROM unnest(%s::bigint[], %s::text[], %s::text[], %s::text[]) AS u(id, e, k, t)
             WHERE a.id = u.id
            """
        ).format(art=self.art_ident)
        with connection.cursor() as cur:
            cur.execute(stmt, [ids, vecs, kinds, topics])

    # -- retrieval -----------------------------------------------------------

    def _retrieve(self, articles: list[Article]) -> dict[int, dict]:
        """
        Run the three V6 recall channels for every article in one round trip
        each. Returns per-article raw rows; merging happens in Python so the
        semantics match `_candidate_stories_hybrid` exactly.
        """
        from core.clustering import (
            ANN_CANDIDATE_LIMIT,
            ARTICLE_MAXSIM_LIMIT,
            LEXICAL_CANDIDATE_LIMIT,
            _build_lexical_query_string,
        )

        ids = [a.pk for a in articles]
        rows: dict[int, dict] = {aid: {"a1": [], "a2": [], "b": []} for aid in ids}
        if not ids:
            return rows
        hybrid = getattr(settings, "CLUSTERING_HYBRID_RECALL_ENABLED", True)
        lex_ids, lex_queries = [], []
        if hybrid:
            for a in articles:
                q = _build_lexical_query_string(a.title)
                if q:
                    lex_ids.append(a.pk)
                    lex_queries.append(q)

        stmt_a1 = sql.SQL(
            """
            SELECT u.aid, s.id, s.dist
              FROM unnest(%s::bigint[]) AS u(aid)
              JOIN {art} p ON p.id = u.aid
              CROSS JOIN LATERAL (
                    SELECT st.id, (st.embedding <=> p.embedding) AS dist
                      FROM {story} st
                     WHERE st.embedding IS NOT NULL
                       AND st.first_seen_at >= p.published_date - interval '7 days'
                     ORDER BY st.embedding <=> p.embedding
                     LIMIT %s
              ) s
            """
        ).format(art=self.art_ident, story=self.story_ident)

        stmt_a2 = sql.SQL(
            """
            SELECT u.aid, m.id, m.story_id, m.dist
              FROM unnest(%s::bigint[]) AS u(aid)
              JOIN {art} p ON p.id = u.aid
              CROSS JOIN LATERAL (
                    SELECT a.id, a.story_id, (a.embedding <=> p.embedding) AS dist
                      FROM {art} a
                     WHERE a.story_id IS NOT NULL
                       AND a.embedding IS NOT NULL
                       AND a.published_date BETWEEN p.published_date - make_interval(hours => %s)
                                                AND p.published_date + make_interval(hours => %s)
                       AND a.content_kind IS DISTINCT FROM 'digest'
                     ORDER BY a.embedding <=> p.embedding
                     LIMIT %s
              ) m
            """
        ).format(art=self.art_ident)

        stmt_b = sql.SQL(
            """
            SELECT u.aid, l.id, l.story_id, l.dist
              FROM unnest(%s::bigint[], %s::text[]) AS u(aid, q)
              JOIN {art} p ON p.id = u.aid
              CROSS JOIN LATERAL (
                    SELECT a.id, a.story_id,
                           (a.embedding <=> p.embedding) AS dist,
                           ts_rank(a.search_vector, tq) AS rank
                      FROM {art} a,
                           websearch_to_tsquery('english', u.q) tq
                     WHERE a.story_id IS NOT NULL
                       AND a.search_vector @@ tq
                       AND a.published_date BETWEEN p.published_date - make_interval(hours => %s)
                                                AND p.published_date + make_interval(hours => %s)
                       AND a.content_kind IS DISTINCT FROM 'digest'
                     ORDER BY rank DESC
                     LIMIT %s
              ) l
            ORDER BY u.aid, l.rank DESC
            """
        ).format(art=self.art_ident)

        with transaction.atomic(), connection.cursor() as cur:
            # See clustering._set_hnsw_search_params: avoid HNSW post-filter
            # recall loss on a multi-week archive.
            cur.execute("SET LOCAL hnsw.ef_search = 100")
            try:
                with transaction.atomic():
                    # `relaxed_order` avoids strict priority-queue heap overhead
                    # on filtered LATERAL scans while preserving full recall;
                    # exact distances are returned and re-sorted in Python.
                    cur.execute("SET LOCAL hnsw.iterative_scan = relaxed_order")
            except Exception:  # noqa: BLE001 - pgvector < 0.8
                pass

            cur.execute(stmt_a1, [ids, int(ANN_CANDIDATE_LIMIT)])
            for aid, sid, dist in cur.fetchall():
                rows[aid]["a1"].append((sid, float(dist)))
            self.result.queries += 1

            if hybrid:
                cur.execute(
                    stmt_a2,
                    [ids, MEMBER_WINDOW_HOURS, MEMBER_WINDOW_HOURS, int(ARTICLE_MAXSIM_LIMIT)],
                )
                for aid, mid, sid, dist in cur.fetchall():
                    rows[aid]["a2"].append((mid, sid, float(dist)))
                self.result.queries += 1

            if lex_ids:
                try:
                    with transaction.atomic():
                        cur.execute(
                            stmt_b,
                            [
                                lex_ids,
                                lex_queries,
                                MEMBER_WINDOW_HOURS,
                                MEMBER_WINDOW_HOURS,
                                int(LEXICAL_CANDIDATE_LIMIT),
                            ],
                        )
                        for aid, mid, sid, dist in cur.fetchall():
                            rows[aid]["b"].append((mid, sid, None if dist is None else float(dist)))
                except Exception as e:  # noqa: BLE001 - lexical recall is additive
                    logger.debug("Batch lexical channel skipped: %s", e)
                self.result.queries += 1
        return rows

    def _materialize(self, articles: list[Article], raw: dict[int, dict]):
        """
        Fetch the texts and story rows the shortlists reference (two queries)
        plus centroid distances for stories found only via member/lexical
        channels (one query), then build `_HybridCandidate` lists per article.
        """
        from core.clustering import _STORY_NO_EMBEDDING_FIELDS, _HybridCandidate

        member_ids: set[int] = set()
        story_ids: set[int] = set()
        for r in raw.values():
            story_ids.update(sid for sid, _ in r["a1"])
            for mid, sid, _ in r["a2"]:
                member_ids.add(mid)
                story_ids.add(sid)
            for mid, sid, _ in r["b"]:
                member_ids.add(mid)
                story_ids.add(sid)

        texts: dict[int, tuple[str, str]] = {}
        if member_ids:
            for mid, title, excerpt in Article.objects.filter(id__in=member_ids).values_list("id", "title", "excerpt"):
                texts[mid] = (title or "", excerpt or "")
            self.result.queries += 1

        stories: dict[int, Story] = {}
        if story_ids:
            for s in Story.objects.filter(id__in=story_ids).only(*_STORY_NO_EMBEDDING_FIELDS):
                stories[s.id] = s
            self.result.queries += 1

        # Pass 1: replicate _candidate_stories_hybrid's merge.
        from core.embeddings import calibrate_cosine

        per_article: dict[int, tuple[dict[int, _HybridCandidate], dict[int, tuple]]] = {}
        extra_pairs: list[tuple[int, int]] = []
        for a in articles:
            r = raw.get(a.pk) or {"a1": [], "a2": [], "b": []}
            by_story: dict[int, _HybridCandidate] = {}
            for sid, dist in r["a1"]:
                if sid in stories:
                    by_story[sid] = _HybridCandidate(
                        story=stories[sid],
                        raw_cosine=calibrate_cosine(1.0 - dist),
                    )
            extra: dict[int, tuple[float, bool, str, str]] = {}
            for mid, sid, dist in r["a2"]:
                if sid not in stories:
                    continue
                cos = calibrate_cosine(1.0 - dist)
                m_title, m_excerpt = texts.get(mid, ("", ""))
                if sid in by_story:
                    cand = by_story[sid]
                    if cos > cand.raw_cosine:
                        cand.raw_cosine = cos
                        cand.best_member_title = m_title
                        cand.best_member_excerpt = m_excerpt
                else:
                    prev = extra.get(sid)
                    if prev is None or cos > prev[0]:
                        extra[sid] = (cos, False, m_title, m_excerpt)
            for mid, sid, dist in r["b"]:
                if sid not in stories:
                    continue
                cos = 0.0 if dist is None else calibrate_cosine(1.0 - dist)
                m_title, m_excerpt = texts.get(mid, ("", ""))
                if sid in by_story:
                    cand = by_story[sid]
                    cand.lexical_hit = True
                    if cos > cand.raw_cosine:
                        cand.raw_cosine = cos
                        cand.best_member_title = m_title
                        cand.best_member_excerpt = m_excerpt
                else:
                    prev = extra.get(sid)
                    if prev is None or cos > prev[0]:
                        extra[sid] = (cos, True, m_title, m_excerpt)
                    else:
                        extra[sid] = (prev[0], True, prev[2], prev[3])
            per_article[a.pk] = (by_story, extra)
            extra_pairs.extend((a.pk, sid) for sid in extra)

        centroid_cos: dict[tuple[int, int], float] = {}
        if extra_pairs:
            stmt_centroid = sql.SQL(
                """
                SELECT u.aid, u.sid, (st.embedding <=> p.embedding)
                  FROM unnest(%s::bigint[], %s::bigint[]) AS u(aid, sid)
                  JOIN {art} p ON p.id = u.aid
                  JOIN {story} st ON st.id = u.sid
                """
            ).format(art=self.art_ident, story=self.story_ident)
            with connection.cursor() as cur:
                cur.execute(
                    stmt_centroid,
                    [[p[0] for p in extra_pairs], [p[1] for p in extra_pairs]],
                )
                for aid, sid, dist in cur.fetchall():
                    centroid_cos[(aid, sid)] = 0.0 if dist is None else calibrate_cosine(1.0 - float(dist))
            self.result.queries += 1

        out: dict[int, dict[int, _HybridCandidate]] = {}
        for a in articles:
            by_story, extra = per_article[a.pk]
            for sid, (cos, is_lex, m_title, m_excerpt) in extra.items():
                c_cos = centroid_cos.get((a.pk, sid), 0.0)
                best = max(cos, c_cos)
                by_story[sid] = _HybridCandidate(
                    story=stories[sid],
                    raw_cosine=best,
                    lexical_hit=is_lex,
                    best_member_title=m_title if cos >= c_cos else "",
                    best_member_excerpt=m_excerpt if cos >= c_cos else "",
                )
            out[a.pk] = by_story
        return out, stories

    # -- in-memory overlay ---------------------------------------------------

    def _overlay(self, article: Article, vec: np.ndarray, by_story: dict, states: dict, new_states: list):
        """
        Make stories founded or joined earlier in this chunk visible, with the
        same channel semantics the database would have given them.
        """
        from core.clustering import _HybridCandidate
        from core.embeddings import calibrate_cosine

        terms = _distinctive_terms(article.title)
        lo = article.published_date.timestamp() - MEMBER_WINDOW_HOURS * 3600
        hi = article.published_date.timestamp() + MEMBER_WINDOW_HOURS * 3600

        def best_member(state: _StoryState):
            best_cos, best_m, lex = -1.0, None, False
            for m in state.members:
                ts = m.published_date.timestamp()
                if ts < lo or ts > hi:
                    continue
                cos = calibrate_cosine(float(np.dot(vec, m.vec)))
                if cos > best_cos:
                    best_cos, best_m = cos, m
                if len(terms & m.terms) >= 2:
                    lex = True
            return max(0.0, best_cos), best_m, lex

        for state in list(states.values()) + new_states:
            if not state.members:
                continue
            m_cos, m, lex = best_member(state)
            if state.is_new:
                c_cos = (
                    calibrate_cosine(float(np.dot(vec, state.centroid)))
                    if state.centroid is not None
                    else 0.0
                )
                key = id(state.story)
                best = max(c_cos, m_cos)
                by_story[key] = _HybridCandidate(
                    story=state.story,
                    raw_cosine=best,
                    lexical_hit=lex,
                    best_member_title=m.title if (m is not None and m_cos >= c_cos) else "",
                    best_member_excerpt=m.excerpt if (m is not None and m_cos >= c_cos) else "",
                )
            else:
                sid = state.story.pk
                cand = by_story.get(sid)
                if cand is None:
                    if m is None:
                        continue
                    by_story[sid] = _HybridCandidate(
                        story=state.story, raw_cosine=m_cos, lexical_hit=lex,
                        best_member_title=m.title, best_member_excerpt=m.excerpt,
                    )
                else:
                    if lex:
                        cand.lexical_hit = True
                    if m is not None and m_cos > cand.raw_cosine:
                        cand.raw_cosine = m_cos
                        cand.best_member_title = m.title
                        cand.best_member_excerpt = m.excerpt

    # -- persistence ---------------------------------------------------------

    def _category_map(self) -> dict[str, int]:
        if self._category_ids is None:
            from core.models import Category

            self._category_ids = dict(Category.objects.values_list("slug", "id"))
            self.result.queries += 1
        return self._category_ids

    def _assign_slugs(self, new_states: list[_StoryState]) -> None:
        if not new_states:
            return
        bases = []
        for st in new_states:
            base = slugify(st.story.title)[:200] or f"story-{uuid.uuid4().hex[:8]}"
            bases.append(base)
        unique_bases = sorted(set(bases))
        pattern = r"^(" + "|".join(re.escape(b) for b in unique_bases) + r")-[0-9]+$"
        taken = set(
            Story.objects.filter(Q(slug__in=unique_bases) | Q(slug__regex=pattern)).values_list("slug", flat=True)
        )
        self.result.queries += 1
        for st, base in zip(new_states, bases, strict=True):
            slug, counter = base, 1
            while slug in taken:
                slug = f"{base}-{counter}"
                counter += 1
            taken.add(slug)
            st.story.slug = slug

    def _refresh_touched_stories_bulk(
        self,
        new_states: list[_StoryState],
        states: dict[int, _StoryState],
        cats: dict[str, int],
    ) -> None:
        """
        Chunk-wide fixed-round-trip equivalent of `record_origin_primary_milestone`
        + `refresh_story_after_additions`.

        Running `refresh_story_after_additions` per touched story issued ~18
        sequential SQL queries (plus serial R2 reads) per story — over 100s per
        150-article chunk across US-to-EU Neon RTT. Loading all member articles
        in one query, computing syndication/DAG/epistemics/centroids/topics in
        memory, and writing back in ~6 bulk statements cuts persist time by ~30x
        with identical results.
        """
        from core.cascade import build_story_cascade
        from core.clustering import (
            _dispatch_synthesis,
            _should_resynthesize,
            compute_tier,
            compute_velocity,
            is_primary_institution_article,
        )
        from core.invalidation import invalidate_story, publish_promotion
        from core.lifecycle import (
            MILESTONE_EVENT_TYPES,
            _extract_trigger_metadata,
        )
        from core.models import Source, StoryStatusEvent
        from core.services.epistemics import evaluate_story_epistemics
        from core.services.raw_storage import fetch_raw_text, read_raw_document
        from core.services.scraper import is_interstitial_text
        from core.syndication import analyze_cluster_syndication
        from core.topics import story_topics

        # Pending `(story, event_type, from_status, to_status, trigger_article, note)` specs.
        pending_events: list[tuple[Story, str, str, str, Article | None, str]] = []

        for st in new_states:
            origin = st.articles[0]
            if is_primary_institution_article(origin) and (origin.cascade_role or "") != "retracted":
                outlet_label = getattr(origin.source, "name", "") or "primary institution"
                pending_events.append((
                    st.story,
                    StoryStatusEvent.EventType.PRIMARY_ADDED,
                    st.story.status,
                    st.story.status,
                    origin,
                    f"Primary institutional source captured ({outlet_label})",
                ))

        refresh_entries: list[tuple[_StoryState, list[Article]]] = []
        for st in new_states:
            if len(st.articles) > 1:
                refresh_entries.append((st, st.articles[1:]))
        for st in states.values():
            if st.articles:
                refresh_entries.append((st, st.articles))

        if refresh_entries:
            refresh_ids = [st.story.pk for st, _ in refresh_entries]
            members_by_story: dict[int, list[Article]] = {sid: [] for sid in refresh_ids}
            for art in (
                Article.objects.filter(story_id__in=refresh_ids)
                .select_related("source", "raw_document")
                .defer("content", "search_vector")
                .order_by("story_id", "published_date", "id")
            ):
                members_by_story[art.story_id].append(art)
            self.result.queries += 1

            # Concurrently warm any offloaded R2 raw-doc keys before the pure-Python loop.
            r2_keys: list[str] = []
            seen_r2: set[str] = set()
            for members in members_by_story.values():
                for art in members:
                    cached_raw = art._state.fields_cache.get("raw_document")
                    if cached_raw is None:
                        continue
                    if not (cached_raw.raw_content or "").strip() and (cached_raw.r2_key or "").strip():
                        k = cached_raw.r2_key.strip()
                        if k not in seen_r2:
                            seen_r2.add(k)
                            r2_keys.append(k)
            if len(r2_keys) > 1:
                with ThreadPoolExecutor(max_workers=min(12, len(r2_keys))) as pool:
                    list(pool.map(fetch_raw_text, r2_keys))
            elif len(r2_keys) == 1:
                fetch_raw_text(r2_keys[0])

            now = timezone.now()
            dirty_articles: list[Article] = []
            updated_stories: list[Story] = []
            centroid_ids: list[int] = []
            centroid_vecs: list[str] = []
            story_cat_pairs: list[tuple[int, int]] = []

            for st, added_articles in refresh_entries:
                story = st.story
                members = members_by_story.get(story.pk, [])
                if not members:
                    continue

                before_state = {
                    a.pk: (
                        bool(a.is_syndicated),
                        a.wire_credit or "",
                        a.independence_group_id or "",
                        a.cascade_role or "",
                        a.cascade_parent_id,
                        bool(a.is_primary_source),
                    )
                    for a in members
                }
                retracted_ids = {a.pk for a in members if (a.cascade_role or "") == "retracted"}
                by_id = {a.pk: a for a in members}

                # 1. Syndication & Directed Cascade DAG (exact mirror of refresh_cluster_syndication).
                syn_results, _ = analyze_cluster_syndication(members)
                for res in syn_results:
                    art = by_id[res.article_id]
                    art.is_syndicated = res.is_syndicated
                    art.wire_credit = res.wire_credit
                    art.independence_group_id = res.independence_group_id

                raw_bodies: dict[int, str] = {}
                for art in members:
                    cached_raw = art._state.fields_cache.get("raw_document")
                    body = read_raw_document(cached_raw)
                    if body:
                        raw_bodies[art.pk] = body

                dag = build_story_cascade(story, articles=members, raw_bodies=raw_bodies)
                for node in dag.get("nodes", []):
                    art = by_id.get(node.get("article_id"))
                    if art is None:
                        continue
                    new_role = "retracted" if art.pk in retracted_ids else str(node.get("cascade_role") or "")[:28]
                    raw_parent = node.get("parent_article_id")
                    new_parent_id = (
                        raw_parent
                        if isinstance(raw_parent, int) and raw_parent in by_id and raw_parent != art.pk
                        else None
                    )
                    art.cascade_role = new_role
                    art.cascade_parent_id = new_parent_id
                    if new_role == "secondary_citation":
                        if new_parent_id is not None and by_id[new_parent_id].independence_group_id:
                            art.independence_group_id = by_id[new_parent_id].independence_group_id[:64]
                        elif node.get("external_parent_id"):
                            art.independence_group_id = str(node["external_parent_id"])[:64]

                story.cascade_dag = dag if len(members) >= 2 else None

                origin_domains = {
                    (node.get("domain") or str(node.get("article_id")))
                    for node in dag.get("nodes", [])
                    if node.get("article_id") not in retracted_ids
                    and node.get("cascade_role") in (
                        "primary_origin",
                        "true_origin",
                        "independent_corroborator",
                    )
                }
                non_retracted_count = len(members) - len(retracted_ids)
                if origin_domains:
                    original_reporting_count = len(origin_domains)
                elif non_retracted_count <= 0:
                    original_reporting_count = 0
                elif dag.get("external_origins"):
                    original_reporting_count = len(dag["external_origins"])
                else:
                    original_reporting_count = 1

                # 2. Primary origin selection (exact mirror of Story.update_primary_source).
                chosen = (
                    next(
                        (a for a in members if a.cascade_role in ("primary_origin", "true_origin") and not a.is_syndicated),
                        None,
                    )
                    or next((a for a in members if a.cascade_role in ("primary_origin", "true_origin")), None)
                    or next(
                        (
                            a for a in members
                            if not a.is_syndicated
                            and a.cascade_role not in ("secondary_citation", "syndicated_wire_copy", "retracted")
                        ),
                        None,
                    )
                    or next((a for a in members if not a.is_syndicated), None)
                    or members[0]
                )
                for art in members:
                    art.is_primary_source = art.pk == chosen.pk
                    after = (
                        bool(art.is_syndicated),
                        art.wire_credit or "",
                        art.independence_group_id or "",
                        art.cascade_role or "",
                        art.cascade_parent_id,
                        bool(art.is_primary_source),
                    )
                    if after != before_state[art.pk]:
                        dirty_articles.append(art)

                # 3. Publisher & primary recount (exact mirror of _recount_cluster).
                publishers: set[str] = set()
                primary_found = False
                for art in members:
                    if (art.cascade_role or "") == "retracted":
                        continue
                    src = art.source
                    publishers.add((src.publisher_domain or src.url) if src else f"article:{art.pk}")
                    if src and src.source_type == Source.SourceType.PRIMARY:
                        primary_found = True
                source_count = len(members)
                independent_count = len(publishers)

                # 4. Hierarchical Subjective Logic epistemics (0 SQL).
                epistemic = evaluate_story_epistemics(None, articles=members, claim_text=story.title)

                # 5. Independence-weighted centroid (exact mirror of recompute_weighted_centroid).
                if np is not None and any(art.embedding is not None for art in added_articles):
                    emb_members = [a for a in members if a.embedding is not None]
                    if emb_members:
                        reports = [a for a in emb_members if (a.content_kind or "report") == Article.ContentKind.REPORT]
                        selected = reports or [
                            a for a in emb_members if (a.content_kind or "report") != Article.ContentKind.DIGEST
                        ] or emb_members
                        by_group: dict[str, list] = {}
                        for a in selected:
                            src = a.source
                            key = (
                                a.independence_group_id
                                or (src.publisher_domain if src else "")
                                or (src.url if src else "")
                                or "unknown"
                            )
                            by_group.setdefault(key, []).append(np.asarray(a.embedding, dtype=float))
                        group_means = [np.mean(vecs, axis=0) for vecs in by_group.values()]
                        mean_vec = np.mean(group_means, axis=0)
                        norm = float(np.linalg.norm(mean_vec))
                        if norm > 0:
                            unit_centroid = (mean_vec / norm).tolist()
                            story.embedding = unit_centroid
                            centroid_ids.append(story.pk)
                            centroid_vecs.append(_vec_literal(unit_centroid))

                # 6. Velocity, tier, summary backfill & topics.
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
                story.last_updated_at = now
                if not story.summary or is_interstitial_text(story.summary):
                    for art in added_articles:
                        if art.excerpt and not is_interstitial_text(art.excerpt):
                            story.summary = art.excerpt
                            break
                story.summary = story.summary or ""

                votes = [
                    ((a.source.publisher_domain or a.source.name or "?") if a.source else "?", a.topic_scores)
                    for a in members
                    if a.topic_scores
                ]
                ordered_slugs = [s for s in story_topics(votes) if s in cats] if votes else []
                story.primary_category_id = cats[ordered_slugs[0]] if ordered_slugs else None
                for s in ordered_slugs:
                    story_cat_pairs.append((story.pk, cats[s]))

                updated_stories.append(story)

                # 7. V7 corroboration trajectory transition specs.
                last_article = added_articles[-1]
                outlet_label = getattr(last_article.source, "name", "") or "independent outlet"
                if story.status == Story.Status.DEVELOPING and st.previous_status != Story.Status.DEVELOPING:
                    pending_events.append((
                        story,
                        StoryStatusEvent.EventType.DEVELOPING,
                        st.previous_status,
                        Story.Status.DEVELOPING,
                        last_article,
                        f"2nd independent origin confirmed ({outlet_label})",
                    ))
                elif story.status == Story.Status.CORROBORATED and st.previous_status != Story.Status.CORROBORATED:
                    pending_events.append((
                        story,
                        StoryStatusEvent.EventType.CORROBORATED,
                        st.previous_status,
                        Story.Status.CORROBORATED,
                        last_article,
                        f"Corroborated by {original_reporting_count} independent origins ({outlet_label})",
                    ))

                for art in added_articles:
                    if is_primary_institution_article(art):
                        pending_events.append((
                            story,
                            StoryStatusEvent.EventType.PRIMARY_ADDED,
                            st.previous_status,
                            story.status,
                            art,
                            f"Primary institutional source added ({getattr(art.source, 'name', '') or 'primary institution'})",
                        ))

                if story.conflict_k >= 0.25:
                    pending_events.append((
                        story,
                        StoryStatusEvent.EventType.DISPUTE_DETECTED,
                        st.previous_status,
                        story.status,
                        last_article,
                        f"Cross-desk conflict detected (K={story.conflict_k:.2f})",
                    ))

            # Bulk-persist all Article & Story updates for this chunk in ~5 queries total.
            if dirty_articles:
                Article.objects.bulk_update(
                    dirty_articles,
                    [
                        "is_syndicated",
                        "wire_credit",
                        "independence_group_id",
                        "cascade_role",
                        "cascade_parent_id",
                        "is_primary_source",
                    ],
                    batch_size=200,
                )
                self.result.queries += 1

            if updated_stories:
                Story.objects.bulk_update(
                    updated_stories,
                    [
                        "source_count",
                        "independent_count",
                        "original_reporting_count",
                        "belief",
                        "disbelief",
                        "uncertainty",
                        "conflict_k",
                        "effective_origins",
                        "velocity_score",
                        "status",
                        "cascade_dag",
                        "summary",
                        "primary_category_id",
                        "last_updated_at",
                    ],
                    batch_size=100,
                )
                self.result.queries += 1

                if centroid_ids:
                    stmt_centroids = sql.SQL(
                        """
                        UPDATE {story} AS s
                           SET embedding = u.e::vector
                          FROM unnest(%s::bigint[], %s::text[]) AS u(id, e)
                         WHERE s.id = u.id
                        """
                    ).format(story=self.story_ident)
                    with connection.cursor() as cur:
                        cur.execute(stmt_centroids, [centroid_ids, centroid_vecs])
                    self.result.queries += 1

                story_through = Story.categories.through
                updated_ids = [s.pk for s in updated_stories]
                story_through.objects.filter(story_id__in=updated_ids).delete()
                if story_cat_pairs:
                    story_through.objects.bulk_create(
                        [story_through(story_id=sid, category_id=cid) for sid, cid in story_cat_pairs],
                        ignore_conflicts=True,
                    )
                self.result.queries += 2

        # Bulk-insert idempotent StoryStatusEvent milestones (1 SELECT + 1 INSERT).
        if pending_events:
            ev_story_ids = list({ev[0].pk for ev in pending_events if ev[0].pk})
            existing_milestones = set(
                StoryStatusEvent.objects.filter(
                    story_id__in=ev_story_ids,
                    event_type__in=MILESTONE_EVENT_TYPES,
                ).values_list("story_id", "event_type", "to_status")
            )
            self.result.queries += 1
            to_create: list[StoryStatusEvent] = []
            for story, ev_type, from_st, to_st, trig_art, note in pending_events:
                clean_to = (to_st or "").strip()[:20]
                key = (story.pk, ev_type, clean_to)
                if ev_type in MILESTONE_EVENT_TYPES:
                    if key in existing_milestones:
                        continue
                    existing_milestones.add(key)
                art_id, domain, outlet = _extract_trigger_metadata(trig_art)
                to_create.append(
                    StoryStatusEvent(
                        story_id=story.pk,
                        event_type=ev_type,
                        from_status=(from_st or "").strip()[:20],
                        to_status=clean_to,
                        independent_count=max(0, min(32767, int(story.independent_count or 0))),
                        original_reporting_count=max(0, min(32767, int(story.original_reporting_count or 0))),
                        belief=round(float(story.belief or 0.0), 4),
                        conflict_k=round(float(story.conflict_k or 0.0), 4),
                        trigger_article_id=art_id,
                        trigger_domain=domain,
                        trigger_outlet=outlet,
                        note=(note or "").strip()[:240],
                    )
                )
            if to_create:
                StoryStatusEvent.objects.bulk_create(to_create)
                self.result.queries += 1

        # Post-refresh momentum, local cache invalidation & optional Celery synthesis dispatch.
        if refresh_entries:
            if getattr(settings, "MOMENTUM_REFRESH_ON_CLUSTER", True):
                from core.momentum import refresh_momentum

                refresh_momentum([st.story.pk for st, _ in refresh_entries])
            celery_on = getattr(settings, "CELERY_DISPATCH_ENABLED", False)
            for st, _ in refresh_entries:
                story = st.story
                invalidate_story(story.slug)
                if st.previous_status != story.status and story.status != Story.Status.WIRE:
                    publish_promotion(story)
                if celery_on and _should_resynthesize(story):
                    _dispatch_synthesis(story.id)

    def _persist(self, articles: list[Article], assignment: dict[int, _StoryState], states: dict,
                 new_states: list[_StoryState], topic_slugs: dict[int, list[str]], borderline: list) -> None:
        from core.clustering import _log_clustering_decision
        from core.models import ClusteringDecisionLog
        from core.topics import story_topics

        cats = self._category_map()
        with transaction.atomic():
            # 1. New stories: unique slugs, single-member topics in memory, one INSERT.
            self._assign_slugs(new_states)
            for st in new_states:
                origin = st.articles[0]
                votes = [(_publisher_key(origin), origin.topic_scores)] if origin.topic_scores else []
                st.topic_order = [s for s in story_topics(votes) if s in cats] if votes else []
                st.story.primary_category_id = cats[st.topic_order[0]] if st.topic_order else None
            if new_states:
                Story.objects.bulk_create([st.story for st in new_states])
                self.result.queries += 1
                story_through = Story.categories.through
                links = [
                    story_through(story_id=st.story.pk, category_id=cats[slug])
                    for st in new_states for slug in st.topic_order
                ]
                if links:
                    story_through.objects.bulk_create(links, ignore_conflicts=True)
                    self.result.queries += 1

            # 2. Articles: story + origin fields in one UPDATE.
            done = [a for a in articles if a.pk in assignment]
            for a in done:
                a.story = assignment[a.pk].story
            if done:
                stmt_articles = sql.SQL(
                    """
                    UPDATE {art} AS a
                       SET story_id = u.sid,
                           is_primary_source = u.ps,
                           is_syndicated = u.syn,
                           wire_credit = u.wc,
                           cascade_role = u.cr
                      FROM unnest(%s::bigint[], %s::bigint[], %s::boolean[], %s::boolean[], %s::text[], %s::text[])
                           AS u(id, sid, ps, syn, wc, cr)
                     WHERE a.id = u.id
                    """
                ).format(art=self.art_ident)
                with connection.cursor() as cur:
                    cur.execute(
                        stmt_articles,
                        [
                            [a.pk for a in done],
                            [a.story_id for a in done],
                            [bool(a.is_primary_source) for a in done],
                            [bool(a.is_syndicated) for a in done],
                            [a.wire_credit or "" for a in done],
                            [a.cascade_role or "" for a in done],
                        ],
                    )
                self.result.queries += 1

                # 3. Article topic links (replace, as categories.set() did).
                art_through = Article.categories.through
                art_through.objects.filter(article_id__in=[a.pk for a in done]).delete()
                links = [
                    art_through(article_id=a.pk, category_id=cats[slug])
                    for a in done for slug in topic_slugs.get(a.pk, []) if slug in cats
                ]
                if links:
                    art_through.objects.bulk_create(links, ignore_conflicts=True)
                self.result.queries += 2

            # 4. Fixed-round-trip bulk evidence refresh for all touched stories.
            self._refresh_touched_stories_bulk(new_states, states, cats)

            # 5. Borderline decision log, one INSERT.
            if borderline and getattr(settings, "CLUSTERING_DECISION_LOG_ENABLED", True):
                try:
                    ClusteringDecisionLog.objects.bulk_create([
                        ClusteringDecisionLog(
                            source="auto_borderline",
                            title_a=(e["title_a"] or "")[:500],
                            title_b=(e["title_b"] or "")[:500],
                            excerpt_a=(e["excerpt_a"] or "")[:260],
                            excerpt_b=(e["excerpt_b"] or "")[:260],
                            raw_cosine=round(float(e["raw_cosine"]), 4),
                            cross_encoder_score=e["cross_encoder_score"],
                            llm_verdict=e["llm_verdict"],
                            final_matched=bool(e["final_matched"]),
                            final_score=round(float(e["final_score"]), 4),
                            stage=(e["stage"] or "")[:48],
                            reasons=list(e["reasons"] or []),
                            story_slug_a=(story.slug or "")[:200],
                            story_slug_b=(e["story_slug_b"] or "")[:200],
                        )
                        for story, e in borderline
                    ])
                except Exception:  # noqa: BLE001 - logging must never break clustering
                    for story, e in borderline:
                        _log_clustering_decision(source="auto_borderline", story_slug_a=story.slug, **e)
                self.result.queries += 1

        for st in new_states:
            self.result.touched_story_ids.add(st.story.pk)
        for st in states.values():
            if st.articles:
                self.result.touched_story_ids.add(st.story.pk)

    # -- main loop -------------------------------------------------------------

    def run_chunk(self, articles: list[Article]) -> bool:
        """Cluster one chunk. Returns False when the deadline stopped it early."""
        from core.clustering import decide_cluster_match, prepare_origin_story

        t0 = time.monotonic()
        topic_slugs = self._assign_topic_scores(articles)
        with transaction.atomic():
            self._persist_prepared(articles)
        self.result.queries += 1
        t_prep = time.monotonic() - t0

        searchable = [
            a for a in articles
            if a.embedding is not None and a.content_kind != Article.ContentKind.DIGEST
        ]
        t1 = time.monotonic()
        raw = self._retrieve(searchable)
        t_retrieve = time.monotonic() - t1

        t2 = time.monotonic()
        candidates, _stories = self._materialize(searchable, raw)
        t_mat = time.monotonic() - t2

        states: dict[int, _StoryState] = {}   # existing stories joined this chunk
        new_states: list[_StoryState] = []
        assignment: dict[int, _StoryState] = {}
        borderline: list[tuple[Story, dict]] = []
        completed = True
        t3 = time.monotonic()

        for article in articles:
            if self.deadline_at is not None and time.monotonic() > self.deadline_at:
                self.result.stopped_early = True
                completed = False
                break
            vec = _unit(article.embedding)
            best, best_score, log_entries = None, 0.0, []
            if article.pk in candidates and vec is not None:
                by_story = dict(candidates[article.pk])
                self._overlay(article, vec, by_story, states, new_states)
                ordered = sorted(by_story.values(), key=lambda c: c.raw_cosine, reverse=True)
                best, best_score, log_entries = decide_cluster_match(article, ordered)

            if best is not None:
                state = next((s for s in new_states if s.story is best), None)
                if state is None:
                    state = states.get(best.pk)
                    if state is None:
                        state = _StoryState(
                            story=best, is_new=False, previous_status=best.status,
                            base_independent=best.independent_count or 0,
                        )
                        states[best.pk] = state
                state.add(article, vec)
                self.result.matched += 1
                logger.debug(
                    "Batch cluster match: article='%.60s' → story='%.60s' (score=%.3f)",
                    article.title, best.title, best_score,
                )
            else:
                story = prepare_origin_story(article, slug="")
                state = _StoryState(
                    story=story, is_new=True, previous_status=story.status,
                    base_independent=story.independent_count or 0,
                )
                state.add(article, vec)
                new_states.append(state)
                self.result.created += 1
            assignment[article.pk] = state
            borderline.extend((state.story, e) for e in log_entries)
            self.result.processed += 1

        t_decide = time.monotonic() - t3
        t4 = time.monotonic()
        self._persist(articles, assignment, states, new_states, topic_slugs, borderline)
        t_persist = time.monotonic() - t4
        logger.info(
            "Batch chunk (%d arts -> %d new, %d joined existing): "
            "prep=%.1fs retrieve=%.1fs mat=%.1fs decide=%.1fs persist=%.1fs",
            len(assignment),
            len(new_states),
            len(states),
            t_prep,
            t_retrieve,
            t_mat,
            t_decide,
            t_persist,
        )
        return completed


def cluster_batch(
    articles: list[Article],
    *,
    deadline_at: float | None = None,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
) -> BatchResult:
    """
    Cluster `articles` (already embedded, oldest first) in chunks. Each chunk
    commits independently, so a deadline keeps everything finished so far.
    """
    started = time.monotonic()
    engine = _BatchClusterer(deadline_at)
    for i in range(0, len(articles), max(1, chunk_size)):
        if deadline_at is not None and time.monotonic() > deadline_at:
            engine.result.stopped_early = True
            break
        if not engine.run_chunk(articles[i:i + chunk_size]):
            break
    engine.result.seconds = time.monotonic() - started
    return engine.result
