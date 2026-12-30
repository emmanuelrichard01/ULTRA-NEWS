"""
Stage-4 Post-Hoc Graph Reconciliation & Two-Level Storyline Assembly (V6).

Fixes the two fundamental mathematical limits of greedy single-pass clustering:

  1. **Order-dependent splits:** When Outlet A ("VIDEO: One dies, three missing
     as plane crashes in Imo") and Outlet C ("Jay-Jay Okocha escapes tragedy as
     plane crashes in Imo; four die") arrive before bridging reports, greedy
     clustering strands them as two separate corroborated stories forever.
     Pass 2 builds a pairwise candidate graph over active story medoids,
     scores edges with Cross-Encoder + optional batched LLM Judge, and merges
     verified duplicate clusters using complete-linkage guards (preventing
     single-link snowballing).

  2. **Centroid drift & topic snowballs:** When a cluster absorbs an off-topic
     outlier (e.g. a truck crash merged with a plane crash, a celebrity insult
     merged into military strikes, or a "Morning recap" digest), Pass 1 checks
     every article's cohesion against the cluster's `report` medoid and ejects
     violating outliers into clean standalone stories (which Pass 2 can then
     re-attach to their true home cluster!).

  3. **Two-level Ontology (`Story` vs `Storyline`):** Separates atomic
     verifiable `Story` clusters (one real-world event with its own claim
     ledger) from macro developing `Storyline` threads (e.g. "U.S.–Cuba
     Military Crisis" linking 8 distinct atomic stories cleanly without
     corrupting claim-level corroboration).
"""
from __future__ import annotations

import logging
import re
import uuid
from collections import Counter
from dataclasses import dataclass, field
from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from django.utils.text import slugify

from core.clustering import (
    _cosine_lists,
    _log_clustering_decision,
    _recount_cluster,
    compute_tier,
    compute_velocity,
    recompute_weighted_centroid,
    refresh_story_topics,
)
from core.event_verifier import (
    classify_content_kind,
    extract_canonical_entities,
    extract_event_frames,
    frames_conflict,
    score_pairs_batch_cross_encoder,
    verify_event_match,
)
from core.models import Article, Story, Storyline

try:
    import numpy as np
except ImportError:
    np = None

logger = logging.getLogger(__name__)

_VIDEO_PREFIX_RE = re.compile(r"^\s*(?:video|watch|photos?|live|breaking)\s*:\s*", re.IGNORECASE)
_TOKEN_RE = re.compile(r"[a-z0-9]{3,}")
_STOP_TOKENS = frozenset({
    "the", "and", "for", "with", "from", "that", "this", "after", "over",
    "into", "amid", "says", "said", "will", "are", "was", "has", "have",
    "its", "their", "about", "more", "than", "new", "not", "but", "who",
})


def _headline_near_match(title_a: str, title_b: str) -> bool:
    """Return True when two headlines are near-identical after stripping wire prefixes."""
    a = _VIDEO_PREFIX_RE.sub("", (title_a or "").strip()).lower()
    b = _VIDEO_PREFIX_RE.sub("", (title_b or "").strip()).lower()
    if not a or not b:
        return False
    if a == b or (len(a) >= 24 and a in b) or (len(b) >= 24 and b in a):
        return True
    toks_a = {t for t in _TOKEN_RE.findall(a) if t not in _STOP_TOKENS}
    toks_b = {t for t in _TOKEN_RE.findall(b) if t not in _STOP_TOKENS}
    if not toks_a or not toks_b:
        return False
    inter = len(toks_a & toks_b)
    union = len(toks_a | toks_b)
    return (inter / union) >= 0.65 or (inter / min(len(toks_a), len(toks_b))) >= 0.80

# Canonical entity display names for deterministic Storyline titles when keyless.
_CANONICAL_DISPLAY: dict[str, str] = {
    "ent:us": "United States",
    "ent:uk": "United Kingdom",
    "ent:eu": "European Union",
    "ent:un": "United Nations",
    "ent:cbn": "Central Bank of Nigeria",
    "ent:fed": "Federal Reserve",
    "ent:ecb": "European Central Bank",
    "ent:boe": "Bank of England",
    "ent:imf": "IMF",
    "ent:who": "WHO",
    "ent:sec": "SEC",
    "ent:ftc": "FTC",
    "ent:opec": "OPEC",
    "ent:nnpc": "NNPC",
    "ent:openai": "OpenAI",
    "ent:anthropic": "Anthropic",
    "ent:google": "Google",
    "ent:meta": "Meta",
    "ent:apple": "Apple",
    "ent:microsoft": "Microsoft",
    "ent:nvidia": "Nvidia",
    "ent:tesla": "Tesla",
    "ent:nigeria": "Nigeria",
    "ent:imo_owerri": "Owerri / Imo",
    "ent:ukraine": "Ukraine",
    "ent:russia": "Russia",
    "ent:finland": "Finland",
    "ent:cuba": "Cuba",
    "ent:china": "China",
    "ent:brazil": "Brazil",
    "ent:israel": "Israel",
    "ent:iran": "Iran",
    "ent:gaza": "Gaza",
    "ent:canada": "Canada",
    "ent:serbia": "Serbia",
    "ent:sudan": "Sudan",
    "ent:india": "India",
    "ent:japan": "Japan",
}

_THEME_LABELS: tuple[tuple[str, str], ...] = (
    ("aviation_crash", "Plane Crash"),
    ("road_crash", "Road Crash"),
    ("maritime_accident", "Maritime Disaster"),
    ("kinetic_attack", "Military Strikes"),
    ("diplomacy_sanction", "Diplomatic Crisis"),
    ("protest_march", "Protests"),
    ("rate_hold", "Interest Rates"),
    ("rate_hike", "Interest Rate Hike"),
    ("rate_cut", "Interest Rate Cut"),
    ("legal_enforcement", "Legal Proceedings"),
    ("product_launch", "AI & Tech Release"),
    ("m_and_a", "Deal & Acquisition"),
    ("natural_disaster", "Disaster Response"),
    ("energy_output", "Oil & Energy"),
    ("naval_military_ops", "Military Operations"),
)


@dataclass
class SplitAction:
    story_id: int
    story_slug: str
    story_title: str
    article_id: int
    article_title: str
    article_source: str
    reason: str
    raw_cosine: float
    cross_encoder_prob: float | None = None


@dataclass
class MergeAction:
    source_story_id: int
    source_slug: str
    source_title: str
    target_story_id: int
    target_slug: str
    target_title: str
    reason: str
    raw_cosine: float
    cross_encoder_prob: float | None = None


@dataclass
class ReconciliationReport:
    hours: int
    dry_run: bool
    stories_inspected: int = 0
    articles_reclassified: int = 0
    splits: list[SplitAction] = field(default_factory=list)
    merges: list[MergeAction] = field(default_factory=list)
    storylines_active: int = 0
    storylines_stories_linked: int = 0


def _recompute_story_full(story: Story, *, update_title_from_medoid: bool = False) -> None:
    """Atomically recompute all denormalised fields, syndication, V7 epistemics, centroid, and topics."""
    from core.lifecycle import record_story_transition
    from core.models import StoryStatusEvent
    from core.services.epistemics import evaluate_story_epistemics
    from core.syndication import refresh_cluster_syndication

    previous_status = story.status
    source_count, independent_count, primary_found = _recount_cluster(story)
    if source_count == 0:
        return
    original_reporting_count = refresh_cluster_syndication(story)
    epistemic = evaluate_story_epistemics(story)
    earliest_pub = (
        story.articles.order_by("published_date", "id")
        .values_list("published_date", flat=True)
        .first()
    )
    if earliest_pub:
        story.first_seen_at = earliest_pub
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
    recompute_weighted_centroid(story)

    update_fields = [
        "first_seen_at",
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
        "embedding",
        "last_updated_at",
    ]
    if update_title_from_medoid:
        arts = list(
            story.articles.select_related("source")
            .defer("content", "search_vector")
            .order_by("published_date", "id")
        )
        medoid = select_cluster_medoid(arts)
        if medoid and medoid.title and (
            classify_content_kind(story.title) == "digest"
            or _VIDEO_PREFIX_RE.match(story.title or "")
            or not story.articles.filter(title=story.title).exists()
        ):
            story.title = medoid.title[:500]
            update_fields.append("title")
            if medoid.excerpt:
                story.summary = medoid.excerpt
                update_fields.append("summary")

    story.save(update_fields=update_fields)
    story.update_primary_source()
    refresh_story_topics(story)

    if story.status != previous_status:
        if story.status == Story.Status.DEVELOPING:
            record_story_transition(
                story,
                StoryStatusEvent.EventType.DEVELOPING,
                from_status=previous_status,
                to_status=story.status,
                note="Confirmed by 2+ independent origins after cluster reconciliation",
            )
        elif story.status == Story.Status.CORROBORATED:
            record_story_transition(
                story,
                StoryStatusEvent.EventType.CORROBORATED,
                from_status=previous_status,
                to_status=story.status,
                note=f"Corroborated by {original_reporting_count} independent origins after reconciliation",
            )


def select_cluster_medoid(articles: list[Article]) -> Article | None:
    """
    Choose the most representative hard-news `report` article in a cluster.

    Prefers non-digest, non-commentary, non-gallery `report` articles with
    highest average cosine affinity to other *distinct* publishers, breaking
    ties toward clean (non-`VIDEO:`) headlines and earliest publication.
    """
    if not articles:
        return None
    if len(articles) == 1:
        return articles[0]

    reports = [
        a for a in articles
        if (a.content_kind or classify_content_kind(a.title, a.excerpt or "", a.url or ""))
        == Article.ContentKind.REPORT
    ]
    pool = reports or [
        a for a in articles
        if (a.content_kind or classify_content_kind(a.title, a.excerpt or "", a.url or ""))
        != Article.ContentKind.DIGEST
    ] or articles

    if len(pool) == 1 or np is None:
        return sorted(
            pool,
            key=lambda a: (bool(_VIDEO_PREFIX_RE.match(a.title or "")), a.published_date, a.id),
        )[0]

    embedded = [a for a in pool if a.embedding is not None]
    if len(embedded) < 2:
        return sorted(
            pool,
            key=lambda a: (bool(_VIDEO_PREFIX_RE.match(a.title or "")), a.published_date, a.id),
        )[0]

    best_art = embedded[0]
    best_score = -1.0
    for cand in embedded:
        cand_dom = (cand.source.publisher_domain or cand.source.url) if cand.source_id else ""
        sims = []
        for other in embedded:
            if other.id == cand.id:
                continue
            other_dom = (other.source.publisher_domain or other.source.url) if other.source_id else ""
            # Weight cross-publisher agreement higher than same-outlet repetition.
            w = 1.0 if (not cand_dom or cand_dom != other_dom) else 0.35
            sims.append(w * _cosine_lists(cand.embedding, other.embedding))
        avg_sim = sum(sims) / max(len(sims), 1)
        if _VIDEO_PREFIX_RE.match(cand.title or ""):
            avg_sim -= 0.04
        if avg_sim > best_score:
            best_score = avg_sim
            best_art = cand
    return best_art


def _create_standalone_story(article: Article) -> Story:
    """Move an ejected article into its own clean standalone Story cluster."""
    slug = slugify(article.title)[:190] or f"story-{uuid.uuid4().hex[:8]}"
    if Story.objects.filter(slug=slug).exists():
        slug = f"{slug[:180]}-{uuid.uuid4().hex[:6]}"

    has_primary = getattr(article.source, "source_type", "news") == "primary"
    new_story = Story.objects.create(
        title=article.title[:500],
        slug=slug,
        summary=article.excerpt or "",
        first_seen_at=article.published_date,
        source_count=1,
        independent_count=1,
        original_reporting_count=1,
        status=compute_tier(1, 0.0, has_primary),
        velocity_score=0.0,
        embedding=article.embedding,
    )
    article.story = new_story
    article.is_primary_source = True
    article.is_syndicated = False
    article.save(update_fields=["story", "is_primary_source", "is_syndicated"])
    refresh_story_topics(new_story)
    return new_story


def _reconcile_splits(
    stories: list[Story],
    *,
    dry_run: bool,
    use_llm_judge: bool,
) -> tuple[list[SplitAction], int]:
    """
    Pass 1: Detect and eject incoherent outliers, digests, and modality-conflict
    articles from multi-article clusters.
    """
    splits: list[SplitAction] = []
    reclassified = 0

    # Only multi-article clusters can split; load all their articles in ONE query
    # instead of issuing 400 sequential per-story round trips across Neon.
    multi_stories = [s for s in stories if (s.source_count or 0) >= 2]
    if not multi_stories:
        return splits, reclassified

    multi_ids = [s.id for s in multi_stories]
    arts_by_story: dict[int, list[Article]] = {sid: [] for sid in multi_ids}
    for art in (
        Article.objects.filter(story_id__in=multi_ids)
        .select_related("source")
        .defer("content", "search_vector")
        .order_by("story_id", "published_date", "id")
    ):
        arts_by_story[art.story_id].append(art)

    # Gather all candidate (story, medoid, member) checks for one batched ONNX pass.
    check_items: list[tuple[Story, Article, Article, float, bool]] = []
    story_remaining: dict[int, int] = {}
    reclassified_articles: list[Article] = []
    for story in multi_stories:
        arts = arts_by_story.get(story.id, [])
        story_remaining[story.id] = len(arts)
        if len(arts) < 2:
            continue

        # Backfill content_kind for historical articles created prior to V6.
        for a in arts:
            detected = classify_content_kind(a.title, a.excerpt or "", a.url or "")
            if a.content_kind != detected:
                a.content_kind = detected
                reclassified += 1
                reclassified_articles.append(a)

        medoid = select_cluster_medoid(arts)
        if medoid is None:
            continue

        for art in arts:
            if art.id == medoid.id:
                continue
            if (
                art.content_kind != Article.ContentKind.DIGEST
                and _headline_near_match(medoid.title, art.title)
            ):
                continue
            has_vec = (
                art.embedding is not None
                and medoid.embedding is not None
                and len(art.embedding) > 0
                and len(medoid.embedding) > 0
            )
            # `_cosine_lists` already applies `calibrate_cosine` for E5 models.
            cos = _cosine_lists(art.embedding, medoid.embedding) if has_vec else 0.0
            check_items.append((story, medoid, art, cos, has_vec))

    if not dry_run and reclassified_articles:
        Article.objects.bulk_update(reclassified_articles, ["content_kind"], batch_size=200)

    if not check_items:
        return splits, reclassified

    ce_pairs = [
        (
            f"{medoid.title}. {(medoid.excerpt or '')[:160]}".strip(" ."),
            f"{art.title}. {(art.excerpt or '')[:160]}".strip(" ."),
        )
        for _, medoid, art, _, _ in check_items
    ]
    ce_logits = score_pairs_batch_cross_encoder(ce_pairs)

    # First pass: deterministic + cross-encoder evaluation; collect borderline
    # split candidates for batched LLM Judge calls.
    evaluated: list[tuple[Story, Article, Article, float, bool, object]] = []
    llm_candidates: list[tuple[int, Story, Article, Article, float, object]] = []

    for idx, ((story, medoid, art, cos, has_vec), ce_logit) in enumerate(
        zip(check_items, ce_logits, strict=False)
    ):
        delta_h = abs((art.published_date - medoid.published_date).total_seconds()) / 3600.0
        verdict = verify_event_match(
            medoid.title,
            art.title,
            cos if has_vec else 0.75,
            excerpt_a=medoid.excerpt or "",
            excerpt_b=art.excerpt or "",
            url_a=medoid.url or "",
            url_b=art.url or "",
            delta_hours=delta_h,
            lexical_hit=True,
            cross_encoder_logit=ce_logit,
        )
        evaluated.append((story, medoid, art, cos, has_vec, verdict))

        # Queue genuinely questionable members (commentary/gallery or low-cohesion
        # reports) for LLM adjudication before ejecting.
        if (
            use_llm_judge
            and art.content_kind != Article.ContentKind.DIGEST
            and not verdict.matched
            and verdict.stage not in ("digest_isolation_guard", "modality_conflict_guard", "non_latin_guard")
            and (
                verdict.needs_llm_judge
                or art.content_kind in ("commentary", "gallery", "live_blog")
                or cos < 0.80
            )
        ):
            llm_candidates.append((idx, story, medoid, art, cos, verdict))

    llm_verdicts = {}
    if llm_candidates:
        from core.services.event_judge import EventJudgePair, judge_event_pairs

        # Prioritize lowest-cohesion outliers within batch budget.
        llm_candidates.sort(key=lambda item: item[4])
        llm_verdicts = judge_event_pairs([
            EventJudgePair(
                pair_id=str(idx),
                title_a=medoid.title,
                title_b=art.title,
                excerpt_a=medoid.excerpt or "",
                excerpt_b=art.excerpt or "",
            )
            for idx, _, medoid, art, _, _ in llm_candidates[:64]
        ])

    touched_stories: dict[int, Story] = {}
    split_events: dict[int, list[tuple[Article, str, str]]] = {}

    for idx, (story, medoid, art, cos, has_vec, verdict) in enumerate(evaluated):
        if story_remaining.get(story.id, 0) <= 1:
            continue

        should_eject = False
        eject_reason = ""
        llm_bool: bool | None = None

        if art.content_kind == Article.ContentKind.DIGEST:
            should_eject = True
            eject_reason = "digest_roundup_isolated"
        elif verdict.stage in ("modality_conflict_guard", "non_latin_guard"):
            should_eject = True
            eject_reason = ",".join(verdict.reasons)
        elif str(idx) in llm_verdicts:
            jv = llm_verdicts[str(idx)]
            llm_bool = jv.same_event
            if not jv.same_event and jv.confidence >= 0.75:
                should_eject = True
                eject_reason = f"llm_judge_{jv.relation}:{jv.rationale}"
        else:
            # Conservative deterministic fallbacks when LLM did not adjudicate:
            # eject clearly off-topic commentary/galleries or extreme cohesion
            # outliers, but never blindly split hard-news reports on raw MS-MARCO
            # negative passage logits alone.
            if (
                (
                    art.content_kind == Article.ContentKind.GALLERY
                    or (art.content_kind == Article.ContentKind.COMMENTARY and cos < 0.78)
                )
                and not verdict.matched
                and verdict.adjusted_score < 0.76
            ):
                should_eject = True
                eject_reason = f"{art.content_kind}_outlier:{','.join(verdict.reasons)}"
            elif has_vec and cos < 0.60 and not verdict.matched:
                should_eject = True
                eject_reason = f"low_cohesion:{cos:.2f}"

        if not should_eject:
            continue

        splits.append(SplitAction(
            story_id=story.id,
            story_slug=story.slug,
            story_title=story.title,
            article_id=art.id,
            article_title=art.title,
            article_source=art.source.name if art.source_id else "",
            reason=eject_reason,
            raw_cosine=round(cos, 4),
            cross_encoder_prob=verdict.cross_encoder_prob,
        ))
        story_remaining[story.id] -= 1

        if not dry_run:
            prev_status = story.status
            with transaction.atomic():
                new_story = _create_standalone_story(art)
                touched_stories[story.id] = story
                split_events.setdefault(story.id, []).append((art, prev_status, eject_reason))
                _log_clustering_decision(
                    source="reconciler_split",
                    title_a=medoid.title,
                    title_b=art.title,
                    excerpt_a=medoid.excerpt or "",
                    excerpt_b=art.excerpt or "",
                    raw_cosine=cos,
                    cross_encoder_score=verdict.cross_encoder_prob,
                    llm_verdict=llm_bool,
                    final_matched=False,
                    final_score=verdict.adjusted_score,
                    stage="reconciler_split",
                    reasons=[eject_reason],
                    story_slug_a=story.slug,
                    story_slug_b=new_story.slug,
                )

    if not dry_run and touched_stories:
        from core.invalidation import invalidate_story
        from core.lifecycle import record_story_transition
        from core.models import StoryStatusEvent

        for story in touched_stories.values():
            with transaction.atomic():
                _recompute_story_full(story, update_title_from_medoid=True)
                for ejected_art, prev_status, reason_str in split_events.get(story.id, []):
                    record_story_transition(
                        story,
                        StoryStatusEvent.EventType.SPLIT,
                        from_status=prev_status,
                        to_status=story.status,
                        trigger_article=ejected_art,
                        note=f"Reconciler ejected outlier ({reason_str})"[:240],
                    )
            invalidate_story(story.slug)

    return splits, reclassified


def _canonical_merge_target(stories: list[Story]) -> Story:
    """Pick the best canonical target story when merging a verified component."""
    def _rank(s: Story):
        is_video = bool(_VIDEO_PREFIX_RE.match(s.title or ""))
        is_digest = classify_content_kind(s.title or "") == "digest"
        return (
            not is_digest,
            s.independent_count,
            not is_video,
            s.source_count,
            -s.first_seen_at.timestamp(),
        )
    return max(stories, key=_rank)


def _reconcile_merges(
    stories: list[Story],
    *,
    dry_run: bool,
    use_llm_judge: bool,
) -> list[MergeAction]:
    """
    Pass 2: Order-independent post-hoc graph merge using complete-linkage guards.

    Heals greedy arrival-order splits (e.g., two corroborated clusters covering
    the same plane crash or same expert drone assessment) while complete-linkage
    cohesion checks guarantee zero single-link snowballing.
    """
    from core.embeddings import calibrate_cosine

    merges: list[MergeAction] = []
    if np is None or len(stories) < 2:
        return merges

    # Pre-filter digest stories and fetch member articles for all candidate
    # stories in ONE query instead of 450 sequential per-story round trips.
    non_digest = [
        s for s in stories
        if classify_content_kind(s.title, s.summary or "") != "digest"
    ]
    if len(non_digest) < 2:
        return merges

    non_digest_ids = [s.id for s in non_digest]
    arts_by_story: dict[int, list[Article]] = {sid: [] for sid in non_digest_ids}
    for art in (
        Article.objects.filter(story_id__in=non_digest_ids)
        .select_related("source")
        .defer("content", "search_vector")
        .order_by("story_id", "published_date", "id")
    ):
        bucket = arts_by_story[art.story_id]
        if len(bucket) < 12:
            bucket.append(art)

    # Anchor similarity on each cluster's hard-news `medoid.embedding` (falling
    # back to `s.embedding`) so drifted historical mega-cluster mean centroids
    # cannot falsely pull in distinct sub-events from the same crisis.
    eligible: list[tuple[Story, Article | None, np.ndarray, set[str], set[str]]] = []
    for s in non_digest:
        arts = arts_by_story.get(s.id, [])
        medoid = select_cluster_medoid(arts)
        if medoid and medoid.content_kind == Article.ContentKind.DIGEST:
            continue
        raw_vec = (
            medoid.embedding
            if (medoid is not None and medoid.embedding is not None)
            else s.embedding
        )
        if raw_vec is None:
            continue
        vec = np.asarray(raw_vec, dtype=float)
        norm = float(np.linalg.norm(vec))
        if norm <= 0:
            continue
        vec = vec / norm
        rep_title = medoid.title if medoid else s.title
        ents = extract_canonical_entities(f"{rep_title} {s.title}")
        frames = extract_event_frames(rep_title)
        eligible.append((s, medoid, vec, ents, frames))

    n = len(eligible)
    if n < 2:
        return merges

    mat = np.vstack([row[2] for row in eligible])
    sim_mat = mat @ mat.T

    # Build sparse candidate edge list (fast vectorized filter on calibrated cosines).
    candidate_edges: list[tuple[int, int, float, bool]] = []
    for i in range(n):
        si, mi, _, ents_i, frames_i = eligible[i]
        for j in range(i + 1, n):
            sj, mj, _, ents_j, frames_j = eligible[j]
            cos = calibrate_cosine(float(sim_mat[i, j]))
            if cos < 0.64:
                continue
            delta_h = abs((si.first_seen_at - sj.first_seen_at).total_seconds()) / 3600.0
            if delta_h > 96.0:
                continue
            # Fast modality conflict prune (ignoring mutually shared frames)
            if frames_conflict(frames_i, frames_j):
                continue
            shared_e = ents_i & ents_j
            if cos >= 0.72 or (cos >= 0.64 and shared_e):
                candidate_edges.append((i, j, cos, bool(shared_e)))

    if not candidate_edges:
        return merges

    # Cap edge list by descending cosine so massive waves stay bounded.
    candidate_edges.sort(key=lambda e: e[2], reverse=True)
    candidate_edges = candidate_edges[:250]

    # Single batched ONNX Cross-Encoder pass across all candidate edges.
    ce_pairs = []
    for i, j, _, _ in candidate_edges:
        si, mi, _, _, _ = eligible[i]
        sj, mj, _, _, _ = eligible[j]
        ta = mi.title if mi else si.title
        ea = (mi.excerpt if mi else si.summary) or ""
        tb = mj.title if mj else sj.title
        eb = (mj.excerpt if mj else sj.summary) or ""
        ce_pairs.append((
            f"{ta}. {ea[:160]}".strip(" ."),
            f"{tb}. {eb[:160]}".strip(" ."),
        ))
    ce_logits = score_pairs_batch_cross_encoder(ce_pairs)

    verified_edges: list[tuple[int, int, float, float | None, str, bool | None]] = []
    llm_queue: list[tuple[int, int, int, float, object, str, str, str, str]] = []

    for edge_idx, ((i, j, cos, shared_e), ce_logit) in enumerate(
        zip(candidate_edges, ce_logits, strict=False)
    ):
        si, mi, _, _, _ = eligible[i]
        sj, mj, _, _, _ = eligible[j]
        ta = mi.title if mi else si.title
        ea = (mi.excerpt if mi else si.summary) or ""
        tb = mj.title if mj else sj.title
        eb = (mj.excerpt if mj else sj.summary) or ""
        delta_h = abs((si.first_seen_at - sj.first_seen_at).total_seconds()) / 3600.0

        verdict = verify_event_match(
            ta, tb, cos,
            excerpt_a=ea, excerpt_b=eb,
            delta_hours=delta_h,
            lexical_hit=shared_e,
            cross_encoder_logit=ce_logit,
        )
        has_disjoint_q = "disjoint_quantities" in verdict.reasons
        has_shared_frame = any(r.startswith("shared_frame:") for r in verdict.reasons)

        if use_llm_judge:
            # Auto-accept only near-duplicate wire matches (>= 0.94 medoid cosine
            # with entity alignment and no numeric discrepancy); verify ALL other
            # candidate merges (including breaking casualty count updates) via
            # batched Gemini Flash-Lite adjudication.
            if verdict.matched and cos >= 0.94 and shared_e and not has_disjoint_q:
                verified_edges.append((
                    i, j, cos, verdict.cross_encoder_prob,
                    ",".join(verdict.reasons), None,
                ))
            elif (verdict.matched or verdict.needs_llm_judge) and verdict.stage not in (
                "modality_conflict_guard",
                "digest_isolation_guard",
                "non_latin_guard",
            ):
                llm_queue.append((edge_idx, i, j, cos, verdict, ta, tb, ea, eb))
        else:
            # Keyless precision-first merge rule: high medoid similarity + shared
            # entity, allowing casualty count updates ONLY on a matching event
            # frame with very high vector cohesion (>= 0.90).
            if (
                verdict.matched
                and cos >= 0.84
                and shared_e
                and (not has_disjoint_q or (has_shared_frame and cos >= 0.90))
            ):
                verified_edges.append((
                    i, j, cos, verdict.cross_encoder_prob,
                    ",".join(verdict.reasons), None,
                ))

    if llm_queue:
        from core.services.event_judge import EventJudgePair, judge_event_pairs

        # Prioritize highest-cosine merge candidates within call budget.
        llm_queue.sort(key=lambda item: item[3], reverse=True)
        llm_res = judge_event_pairs([
            EventJudgePair(
                pair_id=str(edge_idx),
                title_a=ta, title_b=tb, excerpt_a=ea, excerpt_b=eb,
            )
            for edge_idx, _, _, _, _, ta, tb, ea, eb in llm_queue[:96]
        ])
        for edge_idx, i, j, cos, verdict, _, _, _, _ in llm_queue:
            jv = llm_res.get(str(edge_idx))
            if jv and jv.same_event and jv.confidence >= 0.78:
                verified_edges.append((
                    i, j, cos, verdict.cross_encoder_prob,
                    f"llm_judge_same_event:{jv.rationale}", True,
                ))

    if not verified_edges:
        return merges

    # Complete-linkage union-find: merge two groups ONLY if every cross-group
    # medoid pair satisfies calibrated sim >= 0.78 and zero modality conflict.
    parent = list(range(n))
    members: dict[int, list[int]] = {i: [i] for i in range(n)}

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    verified_edges.sort(key=lambda e: e[2], reverse=True)
    edge_meta: dict[tuple[int, int], tuple[float, float | None, str, bool | None]] = {}

    for i, j, cos, ce_p, reason, llm_bool in verified_edges:
        ri, rj = find(i), find(j)
        if ri == rj:
            continue
        # Complete-linkage guard
        ok = True
        for a in members[ri]:
            for b in members[rj]:
                if calibrate_cosine(float(sim_mat[a, b])) < 0.78:
                    ok = False
                    break
                if frames_conflict(eligible[a][4], eligible[b][4]):
                    ok = False
                    break
            if not ok:
                break
        if not ok:
            continue

        # Merge smaller component into larger
        if len(members[ri]) < len(members[rj]):
            ri, rj = rj, ri
        parent[rj] = ri
        members[ri].extend(members[rj])
        del members[rj]
        edge_meta[(min(i, j), max(i, j))] = (cos, ce_p, reason, llm_bool)

    from core.invalidation import invalidate_story

    for comp_indices in members.values():
        if len(comp_indices) < 2:
            continue
        comp_stories = [eligible[idx][0] for idx in comp_indices]
        target = _canonical_merge_target(comp_stories)
        target_idx = next(idx for idx in comp_indices if eligible[idx][0].id == target.id)

        for idx in comp_indices:
            src = eligible[idx][0]
            if src.id == target.id:
                continue
            key = (min(idx, target_idx), max(idx, target_idx))
            cos, ce_p, reason, llm_bool = edge_meta.get(
                key, (calibrate_cosine(float(sim_mat[idx, target_idx])), None, "complete_linkage_component", None)
            )
            merges.append(MergeAction(
                source_story_id=src.id,
                source_slug=src.slug,
                source_title=src.title,
                target_story_id=target.id,
                target_slug=target.slug,
                target_title=target.title,
                reason=reason,
                raw_cosine=round(cos, 4),
                cross_encoder_prob=ce_p,
            ))

            if not dry_run:
                from core.lifecycle import record_story_transition
                from core.models import StoryStatusEvent

                src_slug = src.slug
                src_title = src.title
                src_summary = src.summary or ""
                prev_status = target.status
                with transaction.atomic():
                    src.articles.update(story=target)
                    src.delete()
                    _recompute_story_full(target, update_title_from_medoid=True)
                    record_story_transition(
                        target,
                        StoryStatusEvent.EventType.MERGED,
                        from_status=prev_status,
                        to_status=target.status,
                        note=f"Merged duplicate cluster '{src_title[:140]}' ({reason[:60]})"[:240],
                    )
                    _log_clustering_decision(
                        source="reconciler_merge",
                        title_a=target.title,
                        title_b=src_title,
                        excerpt_a=target.summary or "",
                        excerpt_b=src_summary,
                        raw_cosine=cos,
                        cross_encoder_score=ce_p,
                        llm_verdict=llm_bool,
                        final_matched=True,
                        final_score=max(cos, 0.82),
                        stage="reconciler_merge",
                        reasons=[reason],
                        story_slug_a=target.slug,
                        story_slug_b=src_slug,
                    )
                invalidate_story(src_slug)
                invalidate_story(target.slug)

    return merges


_BROAD_COUNTRY_ENTS = frozenset({
    "ent:us", "ent:uk", "ent:nigeria", "ent:india", "ent:china", "ent:eu",
})
_THEME_LABEL_MAP = dict(_THEME_LABELS)
_MAX_STORYLINE_STORIES = 16


def _build_storyline_title(stories: list[Story]) -> str:
    """
    Generate a clean, deterministic editorial title for a developing Storyline
    from shared canonical entities, dominant (most frequent) event theme, and
    top proper nouns.
    """
    entity_counts: Counter[str] = Counter()
    pn_counts: Counter[str] = Counter()
    frame_counts: Counter[str] = Counter()

    for s in stories:
        ents = extract_canonical_entities(s.title)
        for e in ents:
            if e.startswith("ent:"):
                entity_counts[e] += 1
            elif e.startswith("pn:"):
                pn_counts[e[3:]] += 1
        for f in extract_event_frames(s.title):
            frame_counts[f] += 1

    min_ent_support = max(2, (len(stories) + 1) // 2)
    top_entities = [
        _CANONICAL_DISPLAY[e]
        for e, cnt in entity_counts.most_common(3)
        if e in _CANONICAL_DISPLAY and cnt >= min_ent_support
    ]
    if not top_entities:
        top_entities = [
            _CANONICAL_DISPLAY[e]
            for e, _ in entity_counts.most_common(2)
            if e in _CANONICAL_DISPLAY
        ]
    if not top_entities:
        top_entities = [p.title() for p, _ in pn_counts.most_common(2)]

    # Pick the MOST FREQUENT event frame with support >= max(2, len/3) rather
    # than the first key in `_THEME_LABELS`.
    theme = ""
    if frame_counts:
        top_frame, top_frame_cnt = frame_counts.most_common(1)[0]
        if top_frame in _THEME_LABEL_MAP and (
            top_frame_cnt >= 2 or len(stories) <= 3
        ):
            theme = _THEME_LABEL_MAP[top_frame]

    if top_entities and theme:
        prefix = "–".join(top_entities[:2]) if len(top_entities) >= 2 else top_entities[0]
        return f"{prefix}: {theme}"[:280]
    if top_entities:
        # Pair single country entity with dominant proper noun if available
        # (e.g. "Nigeria: Stampede Coverage" or "Nigeria: Tinubu & 2027 Budget").
        if len(top_entities) == 1 and pn_counts:
            top_pn, pn_cnt = pn_counts.most_common(1)[0]
            if pn_cnt >= 2 and top_pn.lower() not in top_entities[0].lower():
                return f"{top_entities[0]}: {top_pn.title()} Developments"[:280]
        prefix = " & ".join(top_entities[:2])
        return f"{prefix}: Developing Coverage"[:280]

    lead = max(stories, key=lambda s: (s.independent_count, s.source_count))
    return lead.title[:280]


def refresh_storylines(*, days: int = 7, dry_run: bool = False) -> tuple[int, int]:
    """
    P2: Assemble focused macro `Storyline` threads grouping related DISTINCT
    atomic `Story` clusters (`independent_count >= 2`) from the last `days`.

    Prevents broad country buckets (e.g. grouping all Nigerian stories regardless
    of topic) by requiring higher semantic cohesion (`cos >= 0.68`) when stories
    only share a broad country tag, while linking tight developing sagas
    (e.g. U.S.–Cuba strikes, Owerri plane crash, Nigeria charity stampedes)
    under capped, high-cohesion threads (`<= 16` stories per storyline).

    Returns `(active_storylines, total_linked_stories)`.
    """
    if np is None:
        return 0, 0

    from core.embeddings import calibrate_cosine

    cutoff = timezone.now() - timedelta(days=days)
    stories = list(
        Story.objects.filter(
            first_seen_at__gte=cutoff,
            independent_count__gte=2,
            embedding__isnull=False,
        )
        .select_related("primary_category", "storyline")
        .defer("ai_summary", "cascade_dag", "framing_matrix")
        .order_by("-independent_count", "-first_seen_at")[:250]
    )
    stories = [s for s in stories if classify_content_kind(s.title) != "digest"]
    if len(stories) < 2:
        if not dry_run:
            retired_ids = list(
                Storyline.objects.filter(is_active=True).values_list("id", flat=True)
            )
            if retired_ids:
                Story.objects.filter(storyline_id__in=retired_ids).update(storyline=None)
                Storyline.objects.filter(id__in=retired_ids).update(
                    is_active=False,
                    story_count=0,
                    independent_outlet_count=0,
                )
        return 0, 0

    vecs = []
    ent_sets = []
    frame_sets = []
    for s in stories:
        v = np.asarray(s.embedding, dtype=float)
        n = float(np.linalg.norm(v))
        vecs.append(v / n if n > 0 else v)
        ent_sets.append(extract_canonical_entities(s.title))
        frame_sets.append(extract_event_frames(s.title))

    mat = np.vstack(vecs)
    sim_mat = mat @ mat.T
    count = len(stories)

    edges: list[tuple[float, int, int]] = []
    for i in range(count):
        ci_canon = {e for e in ent_sets[i] if e.startswith("ent:")}
        for j in range(i + 1, count):
            cos = calibrate_cosine(float(sim_mat[i, j]))
            if cos < 0.55:
                continue
            cj_canon = {e for e in ent_sets[j] if e.startswith("ent:")}
            shared_canon = ci_canon & cj_canon
            shared_specific = shared_canon - _BROAD_COUNTRY_ENTS
            shared_pn = {e for e in (ent_sets[i] & ent_sets[j]) if e.startswith("pn:")}
            shared_frames = frame_sets[i] & frame_sets[j]

            if (
                (shared_specific and cos >= 0.55)
                or (shared_pn and cos >= 0.62)
                or (shared_canon and shared_frames and cos >= 0.62)
                or (shared_canon and cos >= 0.70)
            ):
                edges.append((cos, i, j))

    edges.sort(reverse=True)
    parent = list(range(count))
    groups: dict[int, list[int]] = {i: [i] for i in range(count)}

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for _cos, i, j in edges:
        ri, rj = find(i), find(j)
        if ri == rj:
            continue
        if len(groups[ri]) + len(groups[rj]) > _MAX_STORYLINE_STORIES:
            continue
        cross = [
            calibrate_cosine(float(sim_mat[a, b]))
            for a in groups[ri]
            for b in groups[rj]
        ]
        if not cross:
            continue
        # Require tight average AND minimum cross-group cohesion so distinct
        # sagas in the same country never chain into a giant catch-all bucket.
        if (sum(cross) / len(cross)) < 0.56 or min(cross) < 0.50:
            continue
        if len(groups[ri]) < len(groups[rj]):
            ri, rj = rj, ri
        parent[rj] = ri
        groups[ri].extend(groups[rj])
        del groups[rj]

    multi_groups = [idxs for idxs in groups.values() if len(idxs) >= 2]
    if dry_run:
        return len(multi_groups), sum(len(g) for g in multi_groups)

    # Batch-fetch distinct publisher domains for all storyline member stories in ONE query.
    pubs_by_story: dict[int, set[str]] = {}
    if multi_groups:
        all_group_story_ids = [stories[idx].id for idxs in multi_groups for idx in idxs]
        for sid, pub_dom in Article.objects.filter(
            story_id__in=all_group_story_ids
        ).values_list("story_id", "source__publisher_domain"):
            if pub_dom:
                pubs_by_story.setdefault(sid, set()).add(pub_dom)

    active_ids: list[int] = []
    linked_story_ids: set[int] = set()
    linked_total = 0

    for idxs in multi_groups:
        group_stories = [stories[idx] for idx in idxs]
        title = _build_storyline_title(group_stories)
        base_slug = slugify(title.replace("–", "-").replace("—", "-"))[:180] or f"storyline-{uuid.uuid4().hex[:8]}"

        existing_counts = Counter(
            s.storyline_id for s in group_stories if s.storyline_id is not None
        )
        storyline = None
        if existing_counts:
            best_sl_id = existing_counts.most_common(1)[0][0]
            if best_sl_id not in active_ids:
                storyline = Storyline.objects.filter(pk=best_sl_id).first()

        centroid = np.mean([vecs[idx] for idx in idxs], axis=0)
        c_norm = float(np.linalg.norm(centroid))
        centroid_list = [float(x) for x in (centroid / c_norm)] if c_norm > 0 else None

        story_ids = [s.id for s in group_stories]
        distinct_pubs: set[str] = set()
        for sid in story_ids:
            distinct_pubs.update(pubs_by_story.get(sid, ()))

        cat_counts = Counter(
            s.primary_category_id for s in group_stories if s.primary_category_id is not None
        )
        primary_cat_id = cat_counts.most_common(1)[0][0] if cat_counts else None
        first_seen = min(s.first_seen_at for s in group_stories)
        lead_story = max(group_stories, key=lambda s: (s.independent_count, s.source_count))
        summary = (
            f"{len(group_stories)} distinct corroborated developments tracked across "
            f"{max(len(distinct_pubs), lead_story.independent_count)} independent newsrooms, "
            f"led by: {lead_story.title}"
        )[:600]

        with transaction.atomic():
            if storyline is None:
                slug = base_slug
                counter = 1
                while Storyline.objects.filter(slug=slug).exists():
                    slug = f"{base_slug}-{counter}"
                    counter += 1
                storyline = Storyline.objects.create(
                    title=title,
                    slug=slug,
                    summary=summary,
                    primary_category_id=primary_cat_id,
                    embedding=centroid_list,
                    story_count=len(group_stories),
                    independent_outlet_count=max(len(distinct_pubs), lead_story.independent_count),
                    first_seen_at=first_seen,
                    is_active=True,
                )
            else:
                storyline.title = title
                if storyline.slug != base_slug and not Storyline.objects.filter(slug=base_slug).exclude(pk=storyline.pk).exists():
                    storyline.slug = base_slug
                storyline.summary = summary
                storyline.primary_category_id = primary_cat_id
                storyline.embedding = centroid_list
                storyline.story_count = len(group_stories)
                storyline.independent_outlet_count = max(
                    len(distinct_pubs), lead_story.independent_count
                )
                storyline.first_seen_at = min(storyline.first_seen_at, first_seen)
                storyline.is_active = True
                storyline.save()

            Story.objects.filter(id__in=story_ids).update(storyline=storyline)
            active_ids.append(storyline.id)
            linked_story_ids.update(story_ids)
            linked_total += len(group_stories)

    # Detach window stories no longer in a cohesive storyline & retire superseded sagas.
    # Zero `story_count=0` and detach stories on retired storylines so retention
    # (`core.retention.prune_empty_storylines`) actually reclaims retired rows + vectors.
    window_story_ids = [s.id for s in stories]
    unlinked_ids = [sid for sid in window_story_ids if sid not in linked_story_ids]
    if unlinked_ids:
        Story.objects.filter(id__in=unlinked_ids, storyline__isnull=False).update(storyline=None)

    retired_ids = list(
        Storyline.objects.exclude(id__in=active_ids)
        .filter(is_active=True)
        .values_list("id", flat=True)
    )
    if retired_ids:
        Story.objects.filter(storyline_id__in=retired_ids).update(storyline=None)
        Storyline.objects.filter(id__in=retired_ids).update(
            is_active=False,
            story_count=0,
            independent_outlet_count=0,
        )

    return len(active_ids), linked_total


def reconcile_active_clusters(
    *,
    hours: int = 72,
    dry_run: bool = False,
    use_llm_judge: bool | None = None,
    build_storylines: bool = True,
) -> ReconciliationReport:
    """
    Execute the complete Stage-4 Graph Reconciliation & Storyline pass:
      1. Pass 1: Eject digests, modality conflicts, and incoherent outliers.
      2. Pass 2: Merge order-dependent duplicate clusters with complete-linkage guard.
      3. Pass 3: Assemble two-level `Storyline` developing sagas across atomic stories.
    """
    from core.services.event_judge import is_judge_enabled, reset_judge_budget

    reset_judge_budget()
    judge_active = is_judge_enabled() if use_llm_judge is None else bool(use_llm_judge)

    report = ReconciliationReport(hours=hours, dry_run=dry_run)
    cutoff = timezone.now() - timedelta(hours=hours)

    stories = list(
        Story.objects.filter(first_seen_at__gte=cutoff)
        .defer("ai_summary", "cascade_dag", "framing_matrix")
        .order_by("-independent_count", "-first_seen_at")[:400]
    )
    report.stories_inspected = len(stories)
    if not stories:
        return report

    # Pass 1: Cohesion outlier ejection (splits)
    splits, reclassified = _reconcile_splits(
        stories, dry_run=dry_run, use_llm_judge=judge_active
    )
    report.splits = splits
    report.articles_reclassified = reclassified

    # Reload active stories after splits so newly ejected singletons (e.g. BBC
    # plane crash ejected from Truck crash!) can cleanly re-attach in Pass 2!
    if not dry_run and splits:
        stories = list(
            Story.objects.filter(first_seen_at__gte=cutoff)
            .defer("ai_summary", "cascade_dag", "framing_matrix")
            .order_by("-independent_count", "-first_seen_at")[:450]
        )

    # Pass 2: Order-independent graph merge
    report.merges = _reconcile_merges(
        stories, dry_run=dry_run, use_llm_judge=judge_active
    )

    # Pass 3: Macro Storyline assembly
    if build_storylines:
        sl_count, linked_count = refresh_storylines(
            days=max(7, (hours + 23) // 24), dry_run=dry_run
        )
        report.storylines_active = sl_count
        report.storylines_stories_linked = linked_count

    if not dry_run and (report.splits or report.merges):
        from core.services.answer_cache import invalidate_all
        invalidate_all()

    return report
