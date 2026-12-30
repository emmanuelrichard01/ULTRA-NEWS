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
from dataclasses import dataclass, field

from django.conf import settings
from django.db import connection, transaction
from django.db.models import Q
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

    def _persist(self, articles: list[Article], assignment: dict[int, _StoryState], states: dict,
                 new_states: list[_StoryState], topic_slugs: dict[int, list[str]], borderline: list) -> None:
        from core.clustering import (
            _log_clustering_decision,
            record_origin_primary_milestone,
            refresh_story_after_additions,
        )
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

            # 4. Evidence refresh, once per touched story.
            for st in new_states:
                origin = st.articles[0]
                record_origin_primary_milestone(st.story, origin)
                if len(st.articles) > 1:
                    refresh_story_after_additions(st.story, st.articles[1:], st.previous_status)
            for st in states.values():
                if st.articles:
                    refresh_story_after_additions(st.story, st.articles, st.previous_status)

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
