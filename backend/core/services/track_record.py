"""
Rolling Public Track Record & Empirical-Bayes Publisher Break-First Ledger.

Provides transparent, proper-scoring reporting telemetry across rolling windows
(`7d`, `30d`, `90d`, up to `365d`) without introducing a single auxiliary table:
  1. **Corroboration Funnel**: conversion from single-source wire items to 2+
     confirmed and 3+ corroborated multi-origin clusters, wire-reprint share,
     primary-source backing, disputed-story rate, logged corrections, and
     post-corroboration stability (`0` retractions and `conflict_k < 0.35`).
  2. **Latency Quantiles (`p25`, `p50`, `p75`, `p90`)**: minutes from 1st to 2nd
     independent original desk (`confirm_minutes`) and 1st to 3rd independent
     original desk (`corroborate_minutes`), computed cleanly in Python over
     compact scalar lists for 100% PostgreSQL 16 (Neon) and SQLite parity.
  3. **Publisher Break-First Ledger**: grouped strictly by registrable
     `publisher_domain` (never splitting multi-feed newsrooms like BBC, NYT, or
     The Guardian), crediting `broken_first` solely to the earliest
     non-syndicated, non-`secondary_citation` original report in each cluster,
     with Empirical-Bayes shrinkage (`tau = 15`), Wilson 95% confidence
     intervals, and an explicit epistemic sample-size guard (`low_sample`).

All queries project compact scalar `.values(...)` / `.values_list(...)` rows only
— zero `Article.content`, `Article.embedding`, `Article.search_vector`,
`Story.embedding`, or `RawDocument.raw_content` columns are ever loaded.
"""
from __future__ import annotations

import contextlib
import math
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any

from django.core.cache import cache
from django.db.models import Count, Q
from django.utils import timezone

from core.models import (
    Article,
    ArticleVersion,
    Source,
    Story,
    StoryClaim,
    StoryStatusEvent,
    derive_publisher_domain,
)
from core.services.answer_cache import current_generation
from core.services.briefing import REGION_KEYWORDS
from core.services.evidence import METHODOLOGY_VERSION, SUPPORTED_REGIONS

TRACK_RECORD_CACHE_TTL_SECONDS = 900
EMPIRICAL_BAYES_TAU = 15.0
WILSON_Z_95 = 1.959963984540054

NON_ORIGINAL_CASCADE_ROLES: frozenset[str] = frozenset(
    {
        "syndicated_wire_copy",
        "secondary_citation",
        "retracted",
    }
)

_FEED_SECTION_WORDS: frozenset[str] = frozenset(
    {
        "world",
        "global",
        "international",
        "tech",
        "technology",
        "business",
        "economy",
        "markets",
        "politics",
        "science",
        "climate",
        "environment",
        "health",
        "culture",
        "arts",
        "sports",
        "africa",
        "europe",
        "asia",
        "americas",
        "us",
        "uk",
        "middle",
        "east",
        "oceania",
        "top",
        "stories",
        "latest",
        "homepage",
        "rss",
        "feed",
    }
)

TRACK_RECORD_DISCLAIMER = (
    "Break-first confirmation rate measures subsequent independent newsroom "
    "corroboration within the monitored corpus — NOT absolute truth. Niche-beat, "
    "specialist, and regional exclusives naturally experience lower cross-outlet "
    "pickup rates than global breaking events. Publishers below the minimum "
    "break-first sample threshold are flagged `low_sample` and shrunk toward the "
    "corpus baseline via Empirical-Bayes estimation (tau = 15)."
)


def compute_quantiles(values: list[float]) -> dict[str, float | int | None]:
    """
    Compute continuous linear-interpolation quantiles (`p25`, `p50`, `p75`, `p90`)
    matching SQL `PERCENTILE_CONT`, identically across PostgreSQL and SQLite.
    """
    cleaned = sorted(float(v) for v in values if v is not None and v >= 0.0)
    n = len(cleaned)
    if n == 0:
        return {
            "p25": None,
            "p50": None,
            "p75": None,
            "p90": None,
            "sample_size": 0,
        }

    def _interp(q: float) -> float:
        pos = q * (n - 1)
        lo = math.floor(pos)
        hi = math.ceil(pos)
        frac = pos - lo
        return round(cleaned[lo] + frac * (cleaned[hi] - cleaned[lo]), 1)

    return {
        "p25": _interp(0.25),
        "p50": _interp(0.50),
        "p75": _interp(0.75),
        "p90": _interp(0.90),
        "sample_size": n,
    }


def compute_empirical_bayes_rate(
    confirmed: int,
    total: int,
    prior_rate: float,
    *,
    tau: float = EMPIRICAL_BAYES_TAU,
) -> float:
    """
    Beta-Binomial Empirical-Bayes shrunken rate `(c + tau * p0) / (n + tau)` in `[0.0, 1.0]`.
    """
    p0 = max(0.0, min(1.0, float(prior_rate)))
    n = max(0, int(total))
    c = max(0, min(n, int(confirmed)))
    return (c + tau * p0) / (n + tau)


def compute_wilson_ci(
    confirmed: int,
    total: int,
    *,
    z: float = WILSON_Z_95,
) -> tuple[float | None, float | None]:
    """
    Wilson score 95% confidence interval `(low, high)` in `[0.0, 1.0]`.
    Returns `(None, None)` when `total == 0`.
    """
    n = int(total)
    if n <= 0:
        return None, None
    c = max(0, min(n, int(confirmed)))
    p_hat = c / n
    z2 = z * z
    denom = 1.0 + z2 / n
    center = (p_hat + z2 / (2.0 * n)) / denom
    radicand = max(0.0, (p_hat * (1.0 - p_hat) / n) + (z2 / (4.0 * n * n)))
    half_width = (z * math.sqrt(radicand)) / denom
    return max(0.0, center - half_width), min(1.0, center + half_width)


def _canonical_publisher_name(names: list[str], domain: str) -> str:
    """
    Choose one clean masthead name for a publisher domain backed by 1+ RSS feeds
    (e.g. `["BBC World", "BBC Tech"] -> "BBC"`, `["The New York Times", "NYT World"] -> "The New York Times"`).
    """
    cleaned = [n.strip() for n in names if n and n.strip()]
    if not cleaned:
        return domain
    if len(cleaned) == 1:
        return cleaned[0]

    # Prefer a feed name without section qualifiers if one exists.
    non_section = [
        n
        for n in cleaned
        if not (set(n.lower().replace("—", " ").replace("-", " ").split()) & _FEED_SECTION_WORDS)
    ]
    if non_section:
        return min(non_section, key=len)

    # Otherwise extract shared leading word prefix (e.g. "The Guardian World" &
    # "The Guardian Tech" -> "The Guardian").
    split_words = [n.split() for n in cleaned]
    prefix: list[str] = []
    for token_tuple in zip(*split_words, strict=False):
        first = token_tuple[0]
        if all(tok.lower() == first.lower() for tok in token_tuple):
            prefix.append(first)
        else:
            break
    if prefix:
        candidate = " ".join(prefix).rstrip("—-:| ")
        if len(candidate) >= 2:
            return candidate

    return min(cleaned, key=len)


def _source_matches_region(src: dict[str, Any], region_norm: str) -> bool:
    if region_norm == "global":
        return True
    if region_norm == "nigeria":
        country = (src.get("country") or "").strip().lower()
        return country == "ng" or "nigeria" in country
    return (src.get("region") or "").strip().lower() == region_norm


def _story_region_q(region_norm: str) -> Q:
    reg_source_q = Q()
    if region_norm == "nigeria":
        reg_source_q |= Q(articles__source__country__iexact="NG")
        reg_source_q |= Q(articles__source__country__icontains="nigeria")
    else:
        reg_source_q |= Q(articles__source__region__iexact=region_norm)

    reg_kw_q = Q()
    for kw in REGION_KEYWORDS.get(region_norm, ()):
        reg_kw_q |= Q(title__icontains=kw) | Q(summary__icontains=kw)
    return reg_source_q | reg_kw_q


def _is_original_article(row: dict[str, Any]) -> bool:
    if row.get("is_syndicated"):
        return False
    return (row.get("cascade_role") or "") not in NON_ORIGINAL_CASCADE_ROLES


def _select_break_first_article(
    ordered_articles: list[dict[str, Any]],
) -> dict[str, Any] | None:
    """
    Select the earliest non-syndicated, non-`secondary_citation` original article
    that broke the story, preferring DAG-verified `true_origin` / `primary_origin`
    when present. Returns `None` if the cluster has zero eligible original reports.
    """
    eligible = [a for a in ordered_articles if _is_original_article(a)]
    if not eligible:
        return None
    dag_origin = next(
        (a for a in eligible if a.get("cascade_role") in ("true_origin", "primary_origin")),
        None,
    )
    return dag_origin if dag_origin is not None else eligible[0]


def get_wire_track_record(
    *,
    days: int = 30,
    region: str = "global",
    min_sample: int = 5,
) -> dict[str, Any]:
    """
    Compute the rolling public corroboration track record and publisher break-first
    confirmation ledger across the last `days` window.

    Cached under `track_record:v1:{current_generation()}:{days}:{region}:{min_sample}`
    (TTL 900s) so live traffic pays zero DB queries between pipeline generations.
    """
    clamped_days = 30 if days is None else max(1, min(365, int(days)))
    raw_region = (region or "global").strip().lower()
    region_norm = raw_region if raw_region in SUPPORTED_REGIONS else "global"
    clamped_min_sample = 5 if min_sample is None else max(1, min(50, int(min_sample)))

    gen = current_generation()
    cache_key = f"track_record:v1:{gen}:{clamped_days}:{region_norm}:{clamped_min_sample}"
    with contextlib.suppress(Exception):
        cached = cache.get(cache_key)
        if cached is not None:
            return cached

    now = timezone.now()
    cutoff = now - timedelta(days=clamped_days)

    # 1. Source registry metadata grouped strictly by registrable publisher_domain.
    source_rows = list(
        Source.objects.values(
            "id",
            "name",
            "url",
            "publisher_domain",
            "parent_organization",
            "region",
            "country",
            "source_type",
            "source_role",
            "is_active",
        )
    )

    source_to_domain: dict[int, str] = {}
    source_by_id: dict[int, dict[str, Any]] = {}
    domain_sources: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for src in source_rows:
        dom = (
            src["publisher_domain"]
            or derive_publisher_domain(src["url"] or "")
            or src["url"]
            or f"source:{src['id']}"
        ).strip().lower()
        source_to_domain[src["id"]] = dom
        source_by_id[src["id"]] = src
        domain_sources[dom].append(src)

    # 2. Stories in window (compact scalar columns only).
    story_qs = Story.objects.filter(first_seen_at__gte=cutoff)
    if region_norm != "global":
        story_qs = story_qs.filter(_story_region_q(region_norm)).distinct()

    story_rows = list(
        story_qs.values(
            "id",
            "status",
            "source_count",
            "independent_count",
            "original_reporting_count",
            "conflict_k",
            "belief",
            "first_seen_at",
        )
    )
    story_id_set = {s["id"] for s in story_rows}

    # 3. Chronological articles belonging to window stories (scalar projection only).
    articles_by_story: dict[int, list[dict[str, Any]]] = defaultdict(list)
    if story_id_set:
        art_qs = Article.objects.filter(story__first_seen_at__gte=cutoff).order_by(
            "story_id", "published_date", "id"
        )
        for art in art_qs.values(
            "id",
            "story_id",
            "source_id",
            "published_date",
            "is_syndicated",
            "cascade_role",
            "url",
        ):
            if art["story_id"] in story_id_set:
                articles_by_story[art["story_id"]].append(art)

    # 4. Disputed claims & correction/retraction revisions in window.
    disputed_claim_story_ids: set[int] = set()
    if story_id_set:
        for sid in (
            StoryClaim.objects.filter(
                story__first_seen_at__gte=cutoff,
                expanded_status__in=[
                    StoryClaim.ExpandedStatus.DISPUTED,
                    StoryClaim.ExpandedStatus.CONTRADICTED,
                ],
            )
            .values_list("story_id", flat=True)
            .distinct()
        ):
            if sid in story_id_set:
                disputed_claim_story_ids.add(sid)

    dispute_event_story_ids: set[int] = set()
    if story_id_set:
        for sid in (
            StoryStatusEvent.objects.filter(
                story__first_seen_at__gte=cutoff,
                event_type=StoryStatusEvent.EventType.DISPUTE_DETECTED,
            )
            .values_list("story_id", flat=True)
            .distinct()
        ):
            if sid in story_id_set:
                dispute_event_story_ids.add(sid)

    version_rows = list(
        ArticleVersion.objects.filter(
            Q(captured_at__gte=cutoff) | Q(article__story__first_seen_at__gte=cutoff),
            version_reason__in=[
                ArticleVersion.VersionReason.CORRECTION,
                ArticleVersion.VersionReason.RETRACTION,
            ],
        ).values(
            "id",
            "version_reason",
            "captured_at",
            "article_id",
            "article__source_id",
            "article__story_id",
        )
    )

    retracted_story_ids: set[int] = set()
    correction_count_by_domain: dict[str, int] = defaultdict(int)
    retraction_count_by_domain: dict[str, int] = defaultdict(int)
    corrections_logged_count = 0

    for ver in version_rows:
        sid = ver["article__story_id"]
        src_id = ver["article__source_id"]
        dom = source_to_domain.get(src_id, "")
        reason = ver["version_reason"]

        if reason == ArticleVersion.VersionReason.RETRACTION and sid in story_id_set:
            retracted_story_ids.add(sid)

        if ver["captured_at"] is not None and ver["captured_at"] >= cutoff:
            if dom:
                if reason == ArticleVersion.VersionReason.CORRECTION:
                    correction_count_by_domain[dom] += 1
                elif reason == ArticleVersion.VersionReason.RETRACTION:
                    retraction_count_by_domain[dom] += 1

            src_meta = source_by_id.get(src_id)
            in_region = (
                region_norm == "global"
                or sid in story_id_set
                or (src_meta is not None and _source_matches_region(src_meta, region_norm))
            )
            if in_region:
                corrections_logged_count += 1

    # 5. Per-source article volume in window (1 compact GROUP BY query, <= ~103 rows).
    window_volume_rows = list(
        Article.objects.filter(published_date__gte=cutoff)
        .values("source_id")
        .annotate(
            total_window=Count("id"),
            clustered_window=Count("id", filter=Q(story__isnull=False)),
            original_clustered_window=Count(
                "id",
                filter=Q(story__isnull=False, is_syndicated=False)
                & ~Q(cascade_role__in=("syndicated_wire_copy", "retracted")),
            ),
        )
    )
    total_articles_by_domain: dict[str, int] = defaultdict(int)
    clustered_articles_by_domain: dict[str, int] = defaultdict(int)
    original_clustered_by_domain: dict[str, int] = defaultdict(int)

    for wrow in window_volume_rows:
        dom = source_to_domain.get(wrow["source_id"])
        if not dom:
            continue
        total_articles_by_domain[dom] += int(wrow["total_window"] or 0)
        clustered_articles_by_domain[dom] += int(wrow["clustered_window"] or 0)
        original_clustered_by_domain[dom] += int(wrow["original_clustered_window"] or 0)

    # 6. Evaluate Corroboration Funnel, Latency Quantiles & Break-First Attribution.
    total_stories = len(story_rows)
    single_source_count = 0
    confirmed_count = 0
    corroborated_count = 0
    primary_backed_count = 0
    disputed_stories_count = 0
    stable_corroborated_count = 0
    total_clustered_articles = 0
    syndicated_clustered_articles = 0

    confirm_lags: list[float] = []
    corroborate_lags: list[float] = []

    broken_first_total_by_domain: dict[str, int] = defaultdict(int)
    broken_first_confirmed_by_domain: dict[str, int] = defaultdict(int)
    broken_first_corroborated_by_domain: dict[str, int] = defaultdict(int)
    lead_minutes_by_domain: dict[str, list[float]] = defaultdict(list)
    domains_in_regional_stories: set[str] = set()

    for s in story_rows:
        sid = s["id"]
        arts = articles_by_story.get(sid, [])
        total_clustered_articles += len(arts)

        orig_domain_times: list[tuple[str, datetime | None]] = []
        seen_orig_domains: set[str] = set()
        has_reprint_or_citation = False
        story_has_primary = False
        story_has_retracted_article = False

        for art in arts:
            src_id = art["source_id"]
            src_meta = source_by_id.get(src_id)
            dom = (
                source_to_domain.get(src_id)
                or derive_publisher_domain(art.get("url") or "")
                or f"article:{art['id']}"
            )
            domains_in_regional_stories.add(dom)

            if art.get("is_syndicated") or art.get("cascade_role") == "syndicated_wire_copy":
                syndicated_clustered_articles += 1
            if art.get("cascade_role") == "retracted":
                story_has_retracted_article = True

            if (
                (src_meta and (
                    src_meta.get("source_type") == Source.SourceType.PRIMARY
                    or src_meta.get("source_role") == Source.SourceRole.PRIMARY_INSTITUTION
                ))
                or art.get("cascade_role") == "primary_origin"
            ):
                story_has_primary = True

            if _is_original_article(art):
                if dom not in seen_orig_domains:
                    seen_orig_domains.add(dom)
                    orig_domain_times.append((dom, art.get("published_date")))
            else:
                has_reprint_or_citation = True

        # Determine effective independent original reporting origins.
        if arts:
            if has_reprint_or_citation:
                eff_origins = len(seen_orig_domains)
            else:
                eff_origins = max(len(seen_orig_domains), int(s["original_reporting_count"] or 0))
        else:
            stored_orig = int(s["original_reporting_count"] or 0)
            stored_ind = int(s["independent_count"] or 0)
            eff_origins = stored_orig if stored_orig >= 2 else stored_ind

        if eff_origins >= 2:
            confirmed_count += 1
        else:
            single_source_count += 1

        if eff_origins >= 3:
            corroborated_count += 1
            is_retracted = sid in retracted_story_ids or story_has_retracted_article
            if not is_retracted and float(s["conflict_k"] or 0.0) < 0.35:
                stable_corroborated_count += 1

        if story_has_primary:
            primary_backed_count += 1

        if (
            float(s["conflict_k"] or 0.0) >= 0.25
            or sid in disputed_claim_story_ids
            or sid in dispute_event_story_ids
        ):
            disputed_stories_count += 1

        # Latency quantiles (1st -> 2nd and 1st -> 3rd independent original desk).
        if (
            len(orig_domain_times) >= 2
            and orig_domain_times[0][1] is not None
            and orig_domain_times[1][1] is not None
        ):
            lag_2 = max(
                0.0,
                (orig_domain_times[1][1] - orig_domain_times[0][1]).total_seconds() / 60.0,
            )
            confirm_lags.append(lag_2)

        if (
            len(orig_domain_times) >= 3
            and orig_domain_times[0][1] is not None
            and orig_domain_times[2][1] is not None
        ):
            lag_3 = max(
                0.0,
                (orig_domain_times[2][1] - orig_domain_times[0][1]).total_seconds() / 60.0,
            )
            corroborate_lags.append(lag_3)

        # Break-first attribution: strictly non-syndicated, non-secondary_citation
        # earliest original article in the cluster.
        breaker_art = _select_break_first_article(arts)
        if breaker_art is not None:
            breaker_dom = (
                source_to_domain.get(breaker_art["source_id"])
                or derive_publisher_domain(breaker_art.get("url") or "")
                or ""
            )
            if breaker_dom:
                broken_first_total_by_domain[breaker_dom] += 1
                if eff_origins >= 2:
                    broken_first_confirmed_by_domain[breaker_dom] += 1
                    second_ts = next(
                        (
                            ts
                            for dom, ts in orig_domain_times
                            if dom != breaker_dom and ts is not None
                        ),
                        None,
                    )
                    breaker_ts = breaker_art.get("published_date")
                    if breaker_ts is not None and second_ts is not None:
                        lead_min = max(0.0, (second_ts - breaker_ts).total_seconds() / 60.0)
                        lead_minutes_by_domain[breaker_dom].append(lead_min)
                if eff_origins >= 3:
                    broken_first_corroborated_by_domain[breaker_dom] += 1

    confirm_quantiles = compute_quantiles(confirm_lags)
    corroborate_quantiles = compute_quantiles(corroborate_lags)

    confirmed_conversion_pct = (
        round((confirmed_count / total_stories) * 100.0, 1) if total_stories else 0.0
    )
    corroborated_conversion_pct = (
        round((corroborated_count / total_stories) * 100.0, 1) if total_stories else 0.0
    )
    wire_reprint_share_pct = (
        round((syndicated_clustered_articles / total_clustered_articles) * 100.0, 1)
        if total_clustered_articles
        else 0.0
    )
    primary_backed_pct = (
        round((primary_backed_count / total_stories) * 100.0, 1) if total_stories else 0.0
    )
    post_corroboration_stability_pct = (
        round((stable_corroborated_count / corroborated_count) * 100.0, 1)
        if corroborated_count
        else 0.0
    )

    funnel = {
        "total_stories": total_stories,
        "single_source_count": single_source_count,
        "confirmed_count": confirmed_count,
        "corroborated_count": corroborated_count,
        "confirmed_conversion_pct": confirmed_conversion_pct,
        "corroborated_conversion_pct": corroborated_conversion_pct,
        "wire_reprint_share_pct": wire_reprint_share_pct,
        "primary_backed_count": primary_backed_count,
        "primary_backed_pct": primary_backed_pct,
        "disputed_stories_count": disputed_stories_count,
        "corrections_logged_count": corrections_logged_count,
        "post_corroboration_stability_pct": post_corroboration_stability_pct,
        "median_minutes_to_confirm": confirm_quantiles["p50"],
        "median_minutes_to_corroborate": corroborate_quantiles["p50"],
    }

    # 7. Recent Transitions (latest 12 StoryStatusEvent rows, joined only on slug/title).
    recent_qs = StoryStatusEvent.objects.filter(created_at__gte=cutoff)
    if region_norm != "global":
        recent_qs = recent_qs.filter(story_id__in=story_id_set)

    recent_transitions = [
        {
            "id": int(ev["id"]),
            "story_slug": ev["story__slug"],
            "story_title": ev["story__title"],
            "event_type": ev["event_type"],
            "from_status": ev["from_status"] or "",
            "to_status": ev["to_status"] or "",
            "independent_count": int(ev["independent_count"] or 0),
            "original_reporting_count": int(ev["original_reporting_count"] or 0),
            "belief": round(float(ev["belief"] or 0.0), 4),
            "conflict_k": round(float(ev["conflict_k"] or 0.0), 4),
            "trigger_domain": ev["trigger_domain"] or "",
            "trigger_outlet": ev["trigger_outlet"] or "",
            "note": ev["note"] or "",
            "created_at": (
                ev["created_at"].isoformat()
                if isinstance(ev["created_at"], datetime)
                else str(ev["created_at"] or "")
            ),
        }
        for ev in recent_qs.order_by("-created_at", "-id").values(
            "id",
            "story__slug",
            "story__title",
            "event_type",
            "from_status",
            "to_status",
            "independent_count",
            "original_reporting_count",
            "belief",
            "conflict_k",
            "trigger_domain",
            "trigger_outlet",
            "note",
            "created_at",
        )[:12]
    ]

    # 8. Publisher Break-First Confirmation Ledger (grouped strictly by publisher_domain).
    sum_broken_total = sum(broken_first_total_by_domain.values())
    sum_broken_confirmed = sum(broken_first_confirmed_by_domain.values())
    if sum_broken_total > 0:
        corpus_prior_p0 = sum_broken_confirmed / sum_broken_total
    elif total_stories > 0:
        corpus_prior_p0 = confirmed_count / total_stories
    else:
        corpus_prior_p0 = 0.5

    candidate_domains = (
        set(domain_sources.keys())
        | set(broken_first_total_by_domain.keys())
        | set(total_articles_by_domain.keys())
    )

    publishers: list[dict[str, Any]] = []
    for dom in candidate_domains:
        srcs = domain_sources.get(dom, [])
        if region_norm != "global":
            matches_reg = any(_source_matches_region(s, region_norm) for s in srcs)
            if not matches_reg and dom not in domains_in_regional_stories:
                continue

        n_broken = broken_first_total_by_domain.get(dom, 0)
        c_confirmed = broken_first_confirmed_by_domain.get(dom, 0)
        c_corroborated = broken_first_corroborated_by_domain.get(dom, 0)
        total_win = total_articles_by_domain.get(dom, 0)
        clustered_win = clustered_articles_by_domain.get(dom, 0)
        orig_win = original_clustered_by_domain.get(dom, 0)
        corr_cnt = correction_count_by_domain.get(dom, 0)
        retr_cnt = retraction_count_by_domain.get(dom, 0)

        if n_broken == 0 and total_win == 0 and corr_cnt == 0 and retr_cnt == 0:
            continue

        is_low_sample = n_broken < clamped_min_sample
        raw_rate = (
            None
            if is_low_sample or n_broken == 0
            else round((c_confirmed / n_broken) * 100.0, 1)
        )
        eb_prop = compute_empirical_bayes_rate(
            c_confirmed, n_broken, corpus_prior_p0, tau=EMPIRICAL_BAYES_TAU
        )
        eb_rate = round(eb_prop * 100.0, 1)

        ci_lo_prop, ci_hi_prop = compute_wilson_ci(c_confirmed, n_broken)
        ci_low = round(ci_lo_prop * 100.0, 1) if ci_lo_prop is not None else None
        ci_high = round(ci_hi_prop * 100.0, 1) if ci_hi_prop is not None else None

        lead_q = compute_quantiles(lead_minutes_by_domain.get(dom, []))
        median_lead = lead_q["p50"]

        orig_rate = (
            round((orig_win / clustered_win) * 100.0, 1)
            if clustered_win > 0
            else 100.0
        )

        display_name = _canonical_publisher_name([s["name"] for s in srcs], dom)
        parent_org = next(
            (s["parent_organization"] for s in srcs if s.get("parent_organization")),
            None,
        )
        pub_region = next(
            (s["region"] for s in srcs if s.get("region")),
            "global",
        )
        pub_role = next(
            (s["source_role"] for s in srcs if s.get("source_role")),
            Source.SourceRole.MAJOR_NEWSROOM,
        )

        publishers.append(
            {
                "name": display_name,
                "publisher_domain": dom,
                "parent_organization": parent_org,
                "region": pub_region,
                "source_role": pub_role,
                "broken_first_total": n_broken,
                "broken_first_confirmed": c_confirmed,
                "broken_first_corroborated": c_corroborated,
                "break_first_confirmation_rate": raw_rate,
                "eb_confirmation_rate": eb_rate,
                "wilson_ci_low": ci_low,
                "wilson_ci_high": ci_high,
                "low_sample": is_low_sample,
                "median_lead_minutes": median_lead,
                "original_reporting_rate": orig_rate,
                "correction_count": corr_cnt,
                "retraction_count": retr_cnt,
                "total_articles_window": total_win,
                "clustered_articles": clustered_win,
            }
        )

    # Qualified sample-size publishers rank first by Empirical-Bayes confirmation
    # rate; low-sample publishers sit cleanly below so 1/1 = 100% never games rank #1.
    publishers.sort(
        key=lambda p: (
            1 if p["low_sample"] else 0,
            -p["eb_confirmation_rate"],
            -p["broken_first_confirmed"],
            -p["broken_first_total"],
            -p["total_articles_window"],
            p["publisher_domain"],
        )
    )

    payload: dict[str, Any] = {
        "generated_at": now.isoformat(),
        "methodology_version": METHODOLOGY_VERSION,
        "window_days": clamped_days,
        "region": region_norm,
        "min_sample": clamped_min_sample,
        "funnel": funnel,
        "latency": {
            "confirm_minutes": confirm_quantiles,
            "corroborate_minutes": corroborate_quantiles,
        },
        "recent_transitions": recent_transitions,
        "publishers": publishers,
        "disclaimer": TRACK_RECORD_DISCLAIMER,
    }

    with contextlib.suppress(Exception):
        cache.set(cache_key, payload, timeout=TRACK_RECORD_CACHE_TTL_SECONDS)

    return payload


def get_publisher_track_record(
    domain: str,
    *,
    days: int = 90,
) -> dict[str, Any]:
    """
    Return a concise per-domain rolling track-record slice for
    `GET /api/v1/sources/{domain}/profile`.

    Reuses the `CorpusState`-cached global track record so Empirical-Bayes
    shrinkage (`tau = 15`) reflects the true corpus-wide baseline confirmation
    rate `p0` with zero per-profile SQL queries on cache hit.
    """
    clamped_days = 90 if days is None else max(1, min(365, int(days)))
    raw = (domain or "").strip().lower()
    if "://" in raw:
        clean_domain = derive_publisher_domain(raw) or raw
    else:
        clean_domain = derive_publisher_domain(f"https://{raw}") or raw.removeprefix("www.")

    wire_record = get_wire_track_record(days=clamped_days, region="global", min_sample=5)
    min_sample = int(wire_record.get("min_sample", 5))

    for pub in wire_record.get("publishers", []):
        if pub["publisher_domain"] == clean_domain:
            return {
                **pub,
                "window_days": clamped_days,
                "min_sample": min_sample,
                "methodology_version": METHODOLOGY_VERSION,
                "disclaimer": TRACK_RECORD_DISCLAIMER,
            }

    # Quiet or newly registered publisher with 0 window articles: return a
    # well-typed zeroed record rather than None so profile callers never crash.
    srcs = list(
        Source.objects.filter(publisher_domain__iexact=clean_domain).values(
            "name",
            "publisher_domain",
            "parent_organization",
            "region",
            "source_role",
        )
    )
    funnel = wire_record.get("funnel", {})
    total_stories = int(funnel.get("total_stories") or 0)
    confirmed_stories = int(funnel.get("confirmed_count") or 0)
    p0 = (confirmed_stories / total_stories) if total_stories > 0 else 0.5
    eb_baseline = round(
        compute_empirical_bayes_rate(0, 0, p0, tau=EMPIRICAL_BAYES_TAU) * 100.0,
        1,
    )

    display_name = _canonical_publisher_name([s["name"] for s in srcs], clean_domain)
    parent_org = next(
        (s["parent_organization"] for s in srcs if s.get("parent_organization")),
        None,
    )
    pub_region = next((s["region"] for s in srcs if s.get("region")), "global")
    pub_role = next(
        (s["source_role"] for s in srcs if s.get("source_role")),
        Source.SourceRole.MAJOR_NEWSROOM,
    )

    return {
        "name": display_name,
        "publisher_domain": clean_domain,
        "parent_organization": parent_org,
        "region": pub_region,
        "source_role": pub_role,
        "broken_first_total": 0,
        "broken_first_confirmed": 0,
        "broken_first_corroborated": 0,
        "break_first_confirmation_rate": None,
        "eb_confirmation_rate": eb_baseline,
        "wilson_ci_low": None,
        "wilson_ci_high": None,
        "low_sample": True,
        "median_lead_minutes": None,
        "original_reporting_rate": 100.0,
        "correction_count": 0,
        "retraction_count": 0,
        "total_articles_window": 0,
        "clustered_articles": 0,
        "window_days": clamped_days,
        "min_sample": min_sample,
        "methodology_version": METHODOLOGY_VERSION,
        "disclaimer": TRACK_RECORD_DISCLAIMER,
    }
