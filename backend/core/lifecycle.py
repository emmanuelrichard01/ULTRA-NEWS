"""
Living Corroboration Trajectory & Story Lifecycle Ledger.

Every story cluster evolves through observable epistemic transitions:
initial wire capture -> second independent newsroom confirmation (`developing`) ->
third+ independent newsroom corroboration (`corroborated`), alongside official
primary documents (`primary_added`), cross-desk factual disputes
(`dispute_detected`), archived publisher corrections/retractions (`correction`),
and cluster reconciliation actions (`merged`, `split`).

Design invariants:
  1. Idempotent milestone recording: repeated clustering, syndication, or backfill
     passes never duplicate `(story_id, event_type, to_status)` milestones, while
     discrete repeatable events (`correction`, `merged`, `split`) append cleanly.
  2. Zero TOAST / vector egress: every query projects explicit scalar columns via
     `.values(...)` or `.only(...)`, never touching `Article.content`,
     `Article.embedding`, `Article.search_vector`, `Story.embedding`, or
     `RawDocument.raw_content`.
  3. Honest complete trajectories: even legacy stories created before `StoryStatusEvent`
     existed synthesize their initial `created` point from `Story.first_seen_at`
     and earliest original article so readers and MCP agents never hit an empty log.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta
from typing import Any

from django.db.models import Q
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

# Milestone transitions that happen at most once per `(story_id, event_type, to_status)`
# state. Discrete editorial/reconciler events (`correction`, `merged`, `split`) can
# legitimately occur multiple times over a story's life.
MILESTONE_EVENT_TYPES: frozenset[str] = frozenset(
    {
        StoryStatusEvent.EventType.CREATED,
        StoryStatusEvent.EventType.DEVELOPING,
        StoryStatusEvent.EventType.CORROBORATED,
        StoryStatusEvent.EventType.PRIMARY_ADDED,
        StoryStatusEvent.EventType.DISPUTE_DETECTED,
    }
)

NON_ORIGINAL_CASCADE_ROLES: frozenset[str] = frozenset(
    {
        "syndicated_wire_copy",
        "secondary_citation",
        "retracted",
    }
)

VALID_EVENT_TYPES: frozenset[str] = frozenset(
    choice[0] for choice in StoryStatusEvent.EventType.choices
)


def _resolve_article_domain(row: dict[str, Any]) -> str:
    """Resolve a canonical registrable publisher domain from a projected Article row."""
    domain = (
        row.get("source__publisher_domain")
        or derive_publisher_domain(row.get("source__url") or "")
        or derive_publisher_domain(row.get("url") or "")
        or row.get("source__url")
        or ""
    )
    return domain.strip().lower()


def _is_original_report(row: dict[str, Any]) -> bool:
    """Return True when an article row represents non-syndicated original reporting."""
    if row.get("is_syndicated"):
        return False
    return (row.get("cascade_role") or "") not in NON_ORIGINAL_CASCADE_ROLES


def _is_primary_institution_row(row: dict[str, Any]) -> bool:
    """Return True when an article row originates from an official primary institution."""
    return (
        row.get("source__source_type") == Source.SourceType.PRIMARY
        or row.get("source__source_role") == Source.SourceRole.PRIMARY_INSTITUTION
        or row.get("cascade_role") == "primary_origin"
    )


def _extract_trigger_metadata(
    trigger_article: Article | None,
    *,
    trigger_domain: str = "",
    trigger_outlet: str = "",
) -> tuple[int | None, str, str]:
    """
    Extract `(article_id, domain, outlet_name)` without hydrating TOAST/vector columns.
    """
    if trigger_article is None:
        return None, (trigger_domain or "").strip().lower()[:255], (trigger_outlet or "").strip()[:120]

    art_id = getattr(trigger_article, "pk", None)
    domain = (trigger_domain or "").strip().lower()
    outlet = (trigger_outlet or "").strip()

    if not domain or not outlet:
        cached_source = trigger_article._state.fields_cache.get("source")
        if cached_source is not None:
            domain = domain or (
                cached_source.publisher_domain
                or derive_publisher_domain(cached_source.url or "")
                or ""
            )
            outlet = outlet or (cached_source.name or "")
        elif getattr(trigger_article, "source_id", None):
            src_row = (
                Source.objects.filter(pk=trigger_article.source_id)
                .values("name", "publisher_domain", "url")
                .first()
            )
            if src_row:
                domain = domain or (
                    src_row["publisher_domain"]
                    or derive_publisher_domain(src_row["url"] or "")
                    or ""
                )
                outlet = outlet or (src_row["name"] or "")

    if not domain:
        domain = derive_publisher_domain(getattr(trigger_article, "url", "") or "")

    return art_id, domain.strip().lower()[:255], outlet.strip()[:120]


def record_story_transition(
    story: Story | None,
    event_type: str,
    *,
    from_status: str = "",
    to_status: str = "",
    trigger_article: Article | None = None,
    note: str = "",
    created_at: datetime | None = None,
    independent_count: int | None = None,
    original_reporting_count: int | None = None,
    belief: float | None = None,
    conflict_k: float | None = None,
    trigger_article_id: int | None = None,
    trigger_domain: str = "",
    trigger_outlet: str = "",
) -> StoryStatusEvent | None:
    """
    Persist a `StoryStatusEvent` transition idempotently.

    Returns the newly created `StoryStatusEvent`, or `None` when `story` is
    unsaved, `event_type` is unrecognized, or an identical milestone
    `(story_id, event_type, to_status)` has already been recorded.
    """
    if story is None or not getattr(story, "pk", None):
        return None

    clean_type = (event_type or "").strip().lower()
    if clean_type not in VALID_EVENT_TYPES:
        return None

    clean_from = (from_status or "").strip()[:20]
    clean_to = (to_status or "").strip()[:20]

    if clean_type in MILESTONE_EVENT_TYPES and StoryStatusEvent.objects.filter(
        story_id=story.pk,
        event_type=clean_type,
        to_status=clean_to,
    ).exists():
        return None

    resolved_art_id, resolved_domain, resolved_outlet = _extract_trigger_metadata(
        trigger_article,
        trigger_domain=trigger_domain,
        trigger_outlet=trigger_outlet,
    )
    if resolved_art_id is None and trigger_article_id is not None:
        resolved_art_id = int(trigger_article_id)

    ind_count = (
        int(independent_count)
        if independent_count is not None
        else int(getattr(story, "independent_count", 0) or 0)
    )
    orig_count = (
        int(original_reporting_count)
        if original_reporting_count is not None
        else int(getattr(story, "original_reporting_count", 0) or 0)
    )
    belief_val = (
        float(belief)
        if belief is not None
        else float(getattr(story, "belief", 0.0) or 0.0)
    )
    conflict_val = (
        float(conflict_k)
        if conflict_k is not None
        else float(getattr(story, "conflict_k", 0.0) or 0.0)
    )

    event = StoryStatusEvent.objects.create(
        story_id=story.pk,
        event_type=clean_type,
        from_status=clean_from,
        to_status=clean_to,
        independent_count=max(0, min(32767, ind_count)),
        original_reporting_count=max(0, min(32767, orig_count)),
        belief=round(belief_val, 4),
        conflict_k=round(conflict_val, 4),
        trigger_article_id=resolved_art_id,
        trigger_domain=resolved_domain,
        trigger_outlet=resolved_outlet,
        note=(note or "").strip()[:240],
    )

    if created_at is not None:
        # `auto_now_add=True` overwrites `created_at` on `.create()`; explicit
        # `.update()` stamps the historical publication timestamp accurately.
        StoryStatusEvent.objects.filter(pk=event.pk).update(created_at=created_at)
        event.created_at = created_at

    return event


def _serialize_event_row(row: dict[str, Any]) -> dict[str, Any]:
    ts = row.get("created_at")
    created_iso = ts.isoformat() if isinstance(ts, datetime) else str(ts or "")
    return {
        "id": int(row["id"]),
        "event_type": row["event_type"],
        "from_status": row.get("from_status") or "",
        "to_status": row.get("to_status") or "",
        "independent_count": int(row.get("independent_count") or 0),
        "original_reporting_count": int(row.get("original_reporting_count") or 0),
        "belief": round(float(row.get("belief") or 0.0), 4),
        "conflict_k": round(float(row.get("conflict_k") or 0.0), 4),
        "trigger_domain": row.get("trigger_domain") or "",
        "trigger_outlet": row.get("trigger_outlet") or "",
        "note": row.get("note") or "",
        "created_at": created_iso,
    }


def get_story_trajectory(story: Story) -> dict[str, Any]:
    """
    Build the complete corroboration trajectory for `story`.

    Reads persisted `StoryStatusEvent` rows ordered by monotonic `id` and
    gracefully synthesizes the initial `created` point if absent, using a compact
    scalar projection over `Article` (zero `content`, `embedding`, or
    `search_vector` columns touched).
    """
    persisted_rows = list(
        story.status_events.order_by("id").values(
            "id",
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
        )
    )

    article_rows = list(
        Article.objects.filter(story_id=story.pk)
        .order_by("published_date", "id")
        .values(
            "id",
            "published_date",
            "is_syndicated",
            "cascade_role",
            "url",
            "source__name",
            "source__publisher_domain",
            "source__url",
            "source__source_type",
            "source__source_role",
        )
    )

    events = [_serialize_event_row(r) for r in persisted_rows]
    has_persisted_created = any(
        e["event_type"] == StoryStatusEvent.EventType.CREATED for e in events
    )

    if not has_persisted_created:
        lead_row = next((r for r in article_rows if _is_original_report(r)), None)
        if lead_row is None and article_rows:
            lead_row = article_rows[0]

        lead_domain = _resolve_article_domain(lead_row) if lead_row else ""
        lead_outlet = ((lead_row.get("source__name") or "").strip()[:120]) if lead_row else ""
        lead_ts = (
            lead_row["published_date"]
            if lead_row and lead_row.get("published_date")
            else story.first_seen_at
        )
        if story.first_seen_at and lead_ts and story.first_seen_at < lead_ts:
            lead_ts = story.first_seen_at
        created_iso = lead_ts.isoformat() if isinstance(lead_ts, datetime) else str(lead_ts or "")

        synthesized_created = {
            "id": 0,
            "event_type": StoryStatusEvent.EventType.CREATED,
            "from_status": "",
            "to_status": Story.Status.WIRE,
            "independent_count": 1 if (article_rows or story.independent_count) else 0,
            "original_reporting_count": (
                1 if (lead_row and _is_original_report(lead_row)) or not article_rows else 0
            ),
            "belief": (
                round(float(getattr(story, "belief", 0.0) or 0.0), 4)
                if (getattr(story, "independent_count", 1) or 1) <= 1
                else 0.0
            ),
            "conflict_k": 0.0,
            "trigger_domain": lead_domain,
            "trigger_outlet": lead_outlet,
            "note": "Initial report captured on wire",
            "created_at": created_iso,
        }
        events.insert(0, synthesized_created)

    # Chronological distinct independent original-reporting domains determine
    # true confirmation (1st -> 2nd) and corroboration (1st -> 3rd) latencies.
    origin_times: list[datetime] = []
    seen_orig_domains: set[str] = set()
    for r in article_rows:
        if not _is_original_report(r):
            continue
        dom = _resolve_article_domain(r) or f"article:{r['id']}"
        if dom not in seen_orig_domains:
            seen_orig_domains.add(dom)
            if r.get("published_date") is not None:
                origin_times.append(r["published_date"])

    time_to_confirm_minutes: float | None = None
    time_to_corroborate_minutes: float | None = None

    if len(origin_times) >= 2:
        delta_sec = (origin_times[1] - origin_times[0]).total_seconds()
        time_to_confirm_minutes = round(max(0.0, delta_sec / 60.0), 1)
    if len(origin_times) >= 3:
        delta_sec = (origin_times[2] - origin_times[0]).total_seconds()
        time_to_corroborate_minutes = round(max(0.0, delta_sec / 60.0), 1)

    # Event-only fallback when a story has persisted status events but no
    # currently attached Article rows (e.g. archived clusters or unit fixtures).
    if not article_rows and persisted_rows:
        created_ts = next(
            (
                r["created_at"]
                for r in persisted_rows
                if r["event_type"] == StoryStatusEvent.EventType.CREATED
                and isinstance(r.get("created_at"), datetime)
            ),
            story.first_seen_at,
        )
        if created_ts is not None:
            dev_ts = next(
                (
                    r["created_at"]
                    for r in persisted_rows
                    if r["event_type"] == StoryStatusEvent.EventType.DEVELOPING
                    and isinstance(r.get("created_at"), datetime)
                ),
                None,
            )
            cor_ts = next(
                (
                    r["created_at"]
                    for r in persisted_rows
                    if r["event_type"] == StoryStatusEvent.EventType.CORROBORATED
                    and isinstance(r.get("created_at"), datetime)
                ),
                None,
            )
            if dev_ts is not None:
                time_to_confirm_minutes = round(
                    max(0.0, (dev_ts - created_ts).total_seconds() / 60.0), 1
                )
            if cor_ts is not None:
                time_to_corroborate_minutes = round(
                    max(0.0, (cor_ts - created_ts).total_seconds() / 60.0), 1
                )

    event_types_present = {e["event_type"] for e in events}

    has_primary_source = (
        StoryStatusEvent.EventType.PRIMARY_ADDED in event_types_present
        or any(_is_primary_institution_row(r) for r in article_rows)
    )

    has_dispute = (
        StoryStatusEvent.EventType.DISPUTE_DETECTED in event_types_present
        or float(getattr(story, "conflict_k", 0.0) or 0.0) >= 0.25
        or StoryClaim.objects.filter(
            story_id=story.pk,
            expanded_status__in=[
                StoryClaim.ExpandedStatus.DISPUTED,
                StoryClaim.ExpandedStatus.CONTRADICTED,
            ],
        ).exists()
    )

    has_correction = (
        StoryStatusEvent.EventType.CORRECTION in event_types_present
        or ArticleVersion.objects.filter(
            article__story_id=story.pk,
            version_reason__in=[
                ArticleVersion.VersionReason.CORRECTION,
                ArticleVersion.VersionReason.RETRACTION,
            ],
        ).exists()
    )

    return {
        "story_slug": story.slug,
        "current_status": story.status,
        "time_to_confirm_minutes": time_to_confirm_minutes,
        "time_to_corroborate_minutes": time_to_corroborate_minutes,
        "has_primary_source": bool(has_primary_source),
        "has_dispute": bool(has_dispute),
        "has_correction": bool(has_correction),
        "events": events,
    }


def backfill_story_trajectories(
    *,
    days: int = 30,
    max_stories: int = 500,
) -> dict[str, Any]:
    """
    Idempotently reconstruct historical `StoryStatusEvent` rows for stories in
    the last `days` window from chronological `Article` rows, disputed
    `StoryClaim`s, and `ArticleVersion` corrections/retractions.

    Stamps each event's `created_at` with the triggering article or revision
    timestamp via `.update(created_at=...)`. Zero `content`, `embedding`, or
    `search_vector` columns are loaded.
    """
    clamped_days = max(1, min(365, int(days)))
    clamped_max = max(1, min(5000, int(max_stories)))
    cutoff = timezone.now() - timedelta(days=clamped_days)

    stories = list(
        Story.objects.filter(Q(first_seen_at__gte=cutoff) | Q(last_updated_at__gte=cutoff))
        .only(
            "id",
            "slug",
            "status",
            "first_seen_at",
            "last_updated_at",
            "independent_count",
            "original_reporting_count",
            "belief",
            "conflict_k",
        )
        .order_by("-last_updated_at", "-id")[:clamped_max]
    )

    if not stories:
        return {
            "days": clamped_days,
            "stories_scanned": 0,
            "stories_updated": 0,
            "events_created": 0,
            "by_type": {},
        }

    story_ids = [s.id for s in stories]

    existing_by_story: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for ev in StoryStatusEvent.objects.filter(story_id__in=story_ids).values(
        "id",
        "story_id",
        "event_type",
        "to_status",
        "trigger_article_id",
        "note",
    ):
        existing_by_story[ev["story_id"]].append(ev)

    articles_by_story: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for art in (
        Article.objects.filter(story_id__in=story_ids)
        .order_by("story_id", "published_date", "id")
        .values(
            "id",
            "story_id",
            "published_date",
            "is_syndicated",
            "cascade_role",
            "url",
            "source__name",
            "source__publisher_domain",
            "source__url",
            "source__source_type",
            "source__source_role",
        )
    ):
        articles_by_story[art["story_id"]].append(art)

    disputes_by_story: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for cl in (
        StoryClaim.objects.filter(
            story_id__in=story_ids,
            expanded_status__in=[
                StoryClaim.ExpandedStatus.DISPUTED,
                StoryClaim.ExpandedStatus.CONTRADICTED,
            ],
        )
        .order_by("story_id", "created_at", "id")
        .values("story_id", "claim_text", "expanded_status", "conflict_k", "created_at")
    ):
        disputes_by_story[cl["story_id"]].append(cl)

    versions_by_story: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for ver in (
        ArticleVersion.objects.filter(
            article__story_id__in=story_ids,
            version_reason__in=[
                ArticleVersion.VersionReason.CORRECTION,
                ArticleVersion.VersionReason.RETRACTION,
            ],
        )
        .order_by("captured_at", "id")
        .values(
            "id",
            "article_id",
            "article__story_id",
            "version_reason",
            "correction_note",
            "captured_at",
            "source_updated_at",
            "article__url",
            "article__source__name",
            "article__source__publisher_domain",
            "article__source__url",
        )
    ):
        versions_by_story[ver["article__story_id"]].append(ver)

    stories_updated = 0
    events_created = 0
    counts_by_type: Counter[str] = Counter()

    for story in stories:
        s_id = story.id
        art_rows = articles_by_story.get(s_id, [])
        existing = existing_by_story.get(s_id, [])
        existing_types = {e["event_type"] for e in existing}
        existing_corrections = {
            (e["trigger_article_id"], e["note"])
            for e in existing
            if e["event_type"] == StoryStatusEvent.EventType.CORRECTION
        }

        # Collect candidate events as `(timestamp, phase_rank, kwargs)` so newly
        # inserted `BigAutoField` IDs strictly follow chronological event order.
        planned: list[tuple[datetime, int, dict[str, Any]]] = []

        seen_all_domains: set[str] = set()
        seen_orig_domains: set[str] = set()
        current_tier = Story.Status.WIRE
        created_planned = StoryStatusEvent.EventType.CREATED in existing_types
        developing_planned = StoryStatusEvent.EventType.DEVELOPING in existing_types
        corroborated_planned = StoryStatusEvent.EventType.CORROBORATED in existing_types
        primary_planned = StoryStatusEvent.EventType.PRIMARY_ADDED in existing_types

        for art in art_rows:
            pub_ts = art["published_date"] or story.first_seen_at
            dom = _resolve_article_domain(art) or f"article:{art['id']}"
            outlet = (art.get("source__name") or "").strip()[:120]
            seen_all_domains.add(dom)
            is_orig = _is_original_report(art)
            if is_orig:
                seen_orig_domains.add(dom)

            ind_so_far = len(seen_all_domains)
            orig_so_far = len(seen_orig_domains)

            has_any_original = any(_is_original_report(a) for a in art_rows)
            if not created_planned and (is_orig or (art is art_rows[0] and not has_any_original)):
                # Prefer earliest original article for `created`; fall back to
                # earliest article only when every article in cluster is syndicated.
                created_planned = True
                planned.append(
                    (
                        pub_ts,
                        0,
                        {
                            "event_type": StoryStatusEvent.EventType.CREATED,
                            "from_status": "",
                            "to_status": Story.Status.WIRE,
                            "trigger_article_id": art["id"],
                            "trigger_domain": dom[:255],
                            "trigger_outlet": outlet,
                            "independent_count": max(1, ind_so_far),
                            "original_reporting_count": max(1 if is_orig else 0, orig_so_far),
                            "belief": (
                                round(float(story.belief or 0.0), 4)
                                if (story.independent_count or 1) <= 1
                                else 0.0
                            ),
                            "conflict_k": 0.0,
                            "note": f"Initial report by {outlet or dom}",
                        },
                    )
                )

            if is_orig and orig_so_far == 2 and not developing_planned:
                developing_planned = True
                prev_tier = current_tier
                current_tier = Story.Status.DEVELOPING
                planned.append(
                    (
                        pub_ts,
                        1,
                        {
                            "event_type": StoryStatusEvent.EventType.DEVELOPING,
                            "from_status": prev_tier,
                            "to_status": Story.Status.DEVELOPING,
                            "trigger_article_id": art["id"],
                            "trigger_domain": dom[:255],
                            "trigger_outlet": outlet,
                            "independent_count": ind_so_far,
                            "original_reporting_count": orig_so_far,
                            "belief": round(float(story.belief or 0.0), 4),
                            "conflict_k": round(float(story.conflict_k or 0.0), 4),
                            "note": f"2nd independent origin confirmed ({outlet or dom})",
                        },
                    )
                )
            elif is_orig and orig_so_far >= 2 and current_tier == Story.Status.WIRE:
                current_tier = Story.Status.DEVELOPING

            if is_orig and orig_so_far == 3 and not corroborated_planned:
                corroborated_planned = True
                prev_tier = current_tier
                current_tier = Story.Status.CORROBORATED
                planned.append(
                    (
                        pub_ts,
                        2,
                        {
                            "event_type": StoryStatusEvent.EventType.CORROBORATED,
                            "from_status": prev_tier,
                            "to_status": Story.Status.CORROBORATED,
                            "trigger_article_id": art["id"],
                            "trigger_domain": dom[:255],
                            "trigger_outlet": outlet,
                            "independent_count": ind_so_far,
                            "original_reporting_count": orig_so_far,
                            "belief": round(float(story.belief or 0.0), 4),
                            "conflict_k": round(float(story.conflict_k or 0.0), 4),
                            "note": f"3rd independent origin corroborated ({outlet or dom})",
                        },
                    )
                )
            elif is_orig and orig_so_far >= 3:
                current_tier = Story.Status.CORROBORATED

            if _is_primary_institution_row(art) and not primary_planned:
                primary_planned = True
                planned.append(
                    (
                        pub_ts,
                        3,
                        {
                            "event_type": StoryStatusEvent.EventType.PRIMARY_ADDED,
                            "from_status": current_tier,
                            "to_status": current_tier,
                            "trigger_article_id": art["id"],
                            "trigger_domain": dom[:255],
                            "trigger_outlet": outlet,
                            "independent_count": ind_so_far,
                            "original_reporting_count": orig_so_far,
                            "belief": round(float(story.belief or 0.0), 4),
                            "conflict_k": round(float(story.conflict_k or 0.0), 4),
                            "note": f"Primary institutional source added ({outlet or dom})",
                        },
                    )
                )

        # Disputed claims or elevated Dempster conflict K.
        disputed_claims = disputes_by_story.get(s_id, [])
        story_conflict = float(story.conflict_k or 0.0)
        if (
            (disputed_claims or story_conflict >= 0.25)
            and StoryStatusEvent.EventType.DISPUTE_DETECTED not in existing_types
        ):
            latest_art_ts = art_rows[-1]["published_date"] if art_rows else story.last_updated_at
            if disputed_claims:
                lead_claim = disputed_claims[0]
                claim_snippet = (lead_claim["claim_text"] or "").strip()[:140]
                dispute_note = f"Disputed claim ({lead_claim['expanded_status']}): {claim_snippet}"
                dispute_conflict = max(story_conflict, float(lead_claim["conflict_k"] or 0.25))
            else:
                dispute_note = f"Cross-desk conflict detected (K={story_conflict:.2f})"
                dispute_conflict = story_conflict

            dispute_ts = latest_art_ts or story.first_seen_at
            planned.append(
                (
                    dispute_ts,
                    4,
                    {
                        "event_type": StoryStatusEvent.EventType.DISPUTE_DETECTED,
                        "from_status": current_tier,
                        "to_status": story.status or current_tier,
                        "independent_count": len(seen_all_domains) or story.independent_count,
                        "original_reporting_count": (
                            len(seen_orig_domains) or story.original_reporting_count
                        ),
                        "belief": round(float(story.belief or 0.0), 4),
                        "conflict_k": round(dispute_conflict, 4),
                        "note": dispute_note[:240],
                    },
                )
            )

        # Corrections & retractions archived in ArticleVersion.
        for ver in versions_by_story.get(s_id, []):
            reason = ver["version_reason"]
            raw_note = (ver.get("correction_note") or "").strip()
            ver_outlet = (ver.get("article__source__name") or "").strip()[:120]
            ver_domain = (
                ver.get("article__source__publisher_domain")
                or derive_publisher_domain(ver.get("article__source__url") or "")
                or derive_publisher_domain(ver.get("article__url") or "")
                or ""
            ).strip().lower()[:255]
            note_text = (
                raw_note
                if raw_note
                else f"Editorial {reason} captured ({ver_outlet or ver_domain})"
            )[:240]
            dedup_key = (ver["article_id"], note_text)
            if dedup_key in existing_corrections:
                continue
            existing_corrections.add(dedup_key)

            ver_ts = ver.get("source_updated_at") or ver.get("captured_at") or story.last_updated_at
            planned.append(
                (
                    ver_ts,
                    5,
                    {
                        "event_type": StoryStatusEvent.EventType.CORRECTION,
                        "from_status": current_tier,
                        "to_status": story.status or current_tier,
                        "trigger_article_id": ver["article_id"],
                        "trigger_domain": ver_domain,
                        "trigger_outlet": ver_outlet,
                        "independent_count": len(seen_all_domains) or story.independent_count,
                        "original_reporting_count": (
                            len(seen_orig_domains) or story.original_reporting_count
                        ),
                        "belief": round(float(story.belief or 0.0), 4),
                        "conflict_k": round(story_conflict, 4),
                        "note": note_text,
                    },
                )
            )

        planned.sort(key=lambda item: (item[0], item[1]))

        story_added = 0
        for ev_ts, _rank, kwargs in planned:
            ev_type = kwargs.pop("event_type")
            ev = record_story_transition(
                story,
                ev_type,
                created_at=ev_ts,
                **kwargs,
            )
            if ev is not None:
                story_added += 1
                events_created += 1
                counts_by_type[ev_type] += 1

        if story_added:
            stories_updated += 1

    return {
        "days": clamped_days,
        "stories_scanned": len(stories),
        "stories_updated": stories_updated,
        "events_created": events_created,
        "by_type": dict(counts_by_type),
    }
