"""
Populate categories and the source registry.

This logic lived inside the `/admin/seed-db` HTTP handler, which meant a
database could only be seeded by an already-running API. That is backwards for
a deployment whose whole pipeline runs on a CI runner: the runner has the
database, the code and the registry, and no reason to make an authenticated
round trip to a web server to write rows it could write directly.

Extracted here so three callers share one implementation:

  - `POST /admin/seed-db`  — unchanged, for an operator with a key
  - `manage.py seed_registry` — for CI and for local setup
  - `run_pipeline` — self-seeds an empty database, so a fresh deploy needs
    no manual step at all
"""
import contextlib
import hashlib
import json
import logging

logger = logging.getLogger(__name__)

REGISTRY_STATE_KEY = "source_registry_hash"


def registry_fingerprint() -> int:
    """
    Deterministic 60-bit integer fingerprint of `core.source_registry.SOURCES`.

    Stored in `CorpusState.generation` so `run_pipeline` automatically applies
    registry additions/renames/removals ONCE after a deploy without resetting
    circuit-broken sources or wiping user-imported OPML feeds on every cron run.
    """
    from core.source_registry import SOURCES

    canonical = json.dumps(SOURCES, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return int(hashlib.sha256(canonical).hexdigest()[:15], 16)


def seed_database() -> dict:
    """
    Idempotent. Safe to run on every deploy.

    Returns a summary dict; the API handler serialises it directly.
    """
    from core.categorization import seed_all_categories
    from core.models import CorpusState, Source, derive_publisher_domain
    from core.source_registry import SOURCES, get_source_metadata

    categories = [
        f"{name}: {'Created' if created else 'Exists'}"
        for name, created in seed_all_categories()
    ]

    sources = []
    registry_urls = {s["url"] for s in SOURCES}

    for s in SOURCES:
        # An explicit publisher_domain wins over deriving one from the feed
        # host — needed when a feed is served by a syndication host that isn't
        # the newsroom that wrote the articles.
        publisher = s.get("publisher_domain") or derive_publisher_domain(s["url"])
        meta = get_source_metadata(publisher, s)

        raw_tier = s.get("fetch_tier")
        if raw_tier not in ("wire", "newsroom", "primary"):
            if s.get("source_type") == "primary" or s.get("tier") == 0:
                raw_tier = Source.FetchTier.PRIMARY
            elif s.get("tier") == 1 or meta.get("source_role") == Source.SourceRole.WIRE_SERVICE:
                raw_tier = Source.FetchTier.WIRE
            else:
                raw_tier = Source.FetchTier.NEWSROOM
        default_interval = 5 if raw_tier == Source.FetchTier.WIRE else (60 if raw_tier == Source.FetchTier.PRIMARY else 15)

        obj, created = Source.objects.get_or_create(
            url=s["url"],
            defaults={
                "name": s["name"],
                "scraper_type": s["scraper_type"],
                "source_type": s.get("source_type", "news"),
                "publisher_domain": publisher,
                "region": meta["region"],
                "country": meta["country"],
                "language": meta["language"],
                "parent_organization": meta["parent_organization"],
                "source_role": meta["source_role"],
                "fetch_tier": raw_tier,
                "fetch_interval_minutes": default_interval,
                "trust_tier": Source.TrustTier.AUTO_PUBLISH,
                "is_active": True,
                "skip_deep_fetch": bool(s.get("skip_deep_fetch", False)),
            },
        )

        if not created:
            # `trust_tier` and `publisher_domain` were once assigned but omitted
            # from update_fields, so those writes were silently discarded and
            # re-seeding never actually promoted a source out of the review
            # queue. Diff every field that the registry owns.
            desired = {
                "scraper_type": s["scraper_type"],
                "source_type": s.get("source_type", "news"),
                "trust_tier": Source.TrustTier.AUTO_PUBLISH,
                "name": s["name"],
                "is_active": True,
                "publisher_domain": publisher,
                "region": meta["region"],
                "country": meta["country"],
                "language": meta["language"],
                "parent_organization": meta["parent_organization"],
                "source_role": meta["source_role"],
                "fetch_tier": raw_tier,
                "fetch_interval_minutes": default_interval,
                "skip_deep_fetch": bool(s.get("skip_deep_fetch", False)),
            }
            changed = [f for f, v in desired.items() if getattr(obj, f) != v]
            if changed:
                for field in changed:
                    setattr(obj, field, desired[field])
                obj.save(update_fields=changed)

        sources.append(f"{s['name']}: {'Created' if created else 'Exists'}")

    # A source dropped from the registry is deactivated rather than deleted, so
    # the articles it already contributed keep their attribution.
    stale = Source.objects.filter(is_active=True).exclude(url__in=registry_urls)
    stale_names = list(stale.values_list("name", flat=True))
    stale_count = stale.update(is_active=False)

    with contextlib.suppress(Exception):
        CorpusState.objects.update_or_create(
            key=REGISTRY_STATE_KEY,
            defaults={"generation": registry_fingerprint()},
        )

    return {
        "status": "completed",
        "categories": categories,
        "sources": sources,
        "deactivated": stale_names,
        "deactivated_count": stale_count,
    }


def sync_registry_if_changed() -> dict | None:
    """
    Run `seed_database()` if the DB is empty or `source_registry.py` changed
    since the last sync. Returns the seed summary when it ran, else None.
    """
    from core.models import CorpusState, Source

    target = registry_fingerprint()
    if Source.objects.exists():
        stored = (
            CorpusState.objects.filter(key=REGISTRY_STATE_KEY)
            .values_list("generation", flat=True)
            .first()
        )
        if stored == target:
            return None
    return seed_database()
