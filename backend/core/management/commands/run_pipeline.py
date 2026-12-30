"""
Run the whole ingestion pipeline synchronously, in one process.

Exists for deployments with no Celery worker — the $0 path runs this on a
GitHub Actions cron, where the runner has 7 GB and four cores for free while the
API host has 512 MB and a fraction of a core. Batch work belongs on the runner.

`ingest_news` cannot serve this case: it calls `.delay()`, so without a worker it
enqueues into nothing and reports success.

Two things make this one command rather than three:

  - **One model load.** The embedding model takes ~11 s to load. Three separate
    `manage.py` invocations pay that three times; one pays it once.
  - **Ordering is not optional.** Clustering must see the articles ingestion just
    wrote, and momentum must see the clusters. Separate scheduled jobs would race.
"""
import contextlib
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

from django.core.management.base import BaseCommand
from django.db import connections


class Command(BaseCommand):
    help = "Ingest, cluster and refresh momentum in a single synchronous run."

    def add_arguments(self, parser):
        parser.add_argument(
            '--workers', type=int, default=8,
            help='Concurrent feed fetches. Kept modest to stay polite to '
                 'publishers and inside the database connection limit.',
        )
        parser.add_argument(
            '--skip-ingest', action='store_true',
            help='Cluster and refresh what is already stored, fetching nothing.',
        )
        parser.add_argument(
            '--cluster-seconds', type=int, default=900, metavar='S',
            help='Time budget for clustering. It stops cleanly at the deadline '
                 'and the next run resumes — far better than being killed by a '
                 'job timeout, which loses the run without keeping the progress.',
        )
        parser.add_argument(
            '--synthesize', type=int, default=10, metavar='N',
            help='Generate briefs for up to N stories, most-corroborated first. '
                 '0 disables. This is the real spend ceiling for a one-shot run '
                 '— see the note in the source.',
        )
        parser.add_argument(
            '--skip-audio', action='store_true',
            help='Skip briefing audio synthesis during run_pipeline (useful when '
                 'a dedicated generate_briefing_audio --force step runs right after).',
        )
        parser.add_argument(
            '--story-audio', type=int, default=3, metavar='N',
            help='Pre-generate cached studio MP3s for up to N top corroborated briefing stories '
                 'using the configured TTS provider chain (0 disables).',
        )
        parser.add_argument(
            '--trajectory-max-stories', type=int, default=150, metavar='N',
            help='Bounded fast incremental V7 trajectory backfill over the last 7 days '
                 '(4 scalar SQL queries, 0 disables).',
        )
        parser.add_argument(
            '--run-retention', action='store_true',
            help='Run Neon 512 MB tiered retention cleanup after ingestion/clustering.',
        )
        parser.add_argument(
            '--lazy-deep-fetch', action='store_true',
            help='Skip per-article HTML deep-fetch during feed scrape and lazily '
                 'enrich only promoted (2+ outlet) and primary stories after clustering.',
        )
        parser.add_argument(
            '--skip-reconcile', action='store_true',
            help='Skip post-clustering reconciliation & storyline assembly (useful for fast drain runs).',
        )

    def handle(self, *args, **options):
        import os

        from django.conf import settings

        from core.models import Source

        # This command synthesises in-process, so queueing the same work for a
        # worker is pure waste — and on the deployment this command exists for,
        # there is no worker and no broker. Each `.delay()` then blocks on
        # connection retries (~39s on a CI runner) before failing, once per
        # promoted story. Left enabled, that alone exhausted the job timeout.
        settings.CELERY_DISPATCH_ENABLED = False

        # This command ends with a full momentum refresh, so refreshing per
        # matched story on the way there recomputes the same values repeatedly.
        settings.MOMENTUM_REFRESH_ON_CLUSTER = False

        lazy_deep_fetch = bool(options.get('lazy_deep_fetch')) or (
            os.environ.get("LAZY_DEEP_FETCH_ENABLED", "").strip().lower() in ("1", "true", "yes")
        )
        if lazy_deep_fetch:
            os.environ["LAZY_DEEP_FETCH_ENABLED"] = "1"

        started = time.monotonic()
        ingested = 0
        failed_sources = []
        source_ids = []

        if not options['skip_ingest']:
            # Self-seed an empty database OR apply source_registry.py updates
            # once after a deploy (tracked by a hash in CorpusState so ordinary
            # runs never reset circuit-broken feeds or OPML imports).
            from core.seeding import sync_registry_if_changed

            summary = sync_registry_if_changed()
            if summary is not None:
                self.stdout.write(
                    f"Synced source registry ({len(summary['sources'])} sources, "
                    f"{summary['deactivated_count']} deactivated)"
                )

            # Feeds the circuit breaker switched off because OUR database was
            # failing are restored before anything else. Cheap: one query
            # over inactive sources.
            from core.storage import (
                is_database_capacity_error,
                reactivate_sources_disabled_by_our_database,
            )
            try:
                restored = reactivate_sources_disabled_by_our_database()
            except Exception as e:
                # Even this small write fails at the cap — go straight to
                # recovery rather than scraping 41 feeds into a full database.
                if not is_database_capacity_error(e):
                    raise
                self._capacity_error = e
                self._recover_capacity()
            if restored:
                self.stdout.write(f"Reactivated {len(restored)} feeds disabled by database errors")

            source_ids = list(
                Source.objects.filter(is_active=True).values_list('id', flat=True)
            )
            self.stdout.write(f"Ingesting {len(source_ids)} active sources…")
            ingested, failed_sources = self._ingest(source_ids, options['workers'])
            self.stdout.write(
                f"  {ingested} new articles, {len(failed_sources)} sources failed"
            )

            if self._capacity_error:
                self._recover_capacity()

        self.stdout.write("Clustering…")
        from core.models import Article
        from core.tasks import cluster_pending_articles, enrich_promoted_stories

        # Drain across multiple 500-article batches while time budget remains so
        # a post-outage backlog reaches today's newest articles in a single run.
        cluster_deadline = time.monotonic() + options['cluster_seconds']
        total_clustered = 0
        clustered = "Clustered 0 articles"
        for _ in range(20):
            remaining = int(cluster_deadline - time.monotonic())
            if remaining <= 10:
                break
            before_pending = Article.objects.filter(story__isnull=True).count()
            if before_pending == 0:
                break
            clustered = cluster_pending_articles(deadline_seconds=remaining)
            after_pending = Article.objects.filter(story__isnull=True).count()
            delta = max(0, before_pending - after_pending)
            total_clustered += delta
            if after_pending == 0 or delta == 0:
                break

        final_pending = Article.objects.filter(story__isnull=True).count()
        pending_suffix = f" ({final_pending} still queued)" if final_pending else ""
        clustered = f"Clustered {total_clustered} articles{pending_suffix}"

        enrich_note = ""
        if lazy_deep_fetch:
            try:
                enriched = enrich_promoted_stories(max_articles=60)
                if enriched:
                    enrich_note = f", lazily enriched {enriched} promoted/primary articles"
            except Exception as e:  # noqa: BLE001 - lazy enrichment must never abort pipeline
                self.stderr.write(f"  lazy enrichment skipped: {str(e)[:140]}")

        reconcile_note = ""
        if not options.get('skip_reconcile'):
            self.stdout.write("Reconciling clusters & assembling storylines…")
            try:
                from core.reconciliation import reconcile_active_clusters

                rec = reconcile_active_clusters(hours=72, dry_run=False, build_storylines=True)
                reconcile_note = (
                    f", reconciled ({len(rec.splits)} split, {len(rec.merges)} merged, "
                    f"{rec.storylines_active} storylines)"
                )
                self.stdout.write(
                    f"  inspected {rec.stories_inspected} stories: "
                    f"{len(rec.splits)} splits, {len(rec.merges)} merges, "
                    f"{rec.storylines_active} storylines ({rec.storylines_stories_linked} linked)"
                )
            except Exception as e:  # noqa: BLE001 - reconciliation failure must never abort ingest
                self.stderr.write(f"  reconciliation skipped: {str(e)[:160]}")

        self.stdout.write("Refreshing momentum…")
        from core.momentum import refresh_momentum
        momentum = refresh_momentum()

        synthesized = self._synthesize(options['synthesize'])

        # Bounded incremental V7 trajectory backfill (4 scalar SQL queries,
        # <1s, zero TOAST/vector egress) so every active story carries complete
        # corroboration milestones even after migrations or reconciler merges.
        traj_cap = max(0, int(options.get('trajectory_max_stories') or 0))
        traj_note = ""
        if traj_cap > 0:
            try:
                from core.lifecycle import backfill_story_trajectories

                traj = backfill_story_trajectories(days=7, max_stories=traj_cap)
                if traj.get("events_created"):
                    traj_note = f", {traj['events_created']} trajectory events synced"
                self.stdout.write(
                    f"  trajectories: scanned {traj['stories_scanned']} stories, "
                    f"created {traj['events_created']} events"
                )
            except Exception as e:  # noqa: BLE001 - trajectory sync must never break ingestion
                self.stderr.write(f"  trajectory sync skipped: {str(e)[:140]}")

        # The Briefing is derived from the clusters just written; building it
        # here means the $0 cron deployment (no Celery beat) still has one.
        from core.services.briefing import get_briefing_optional
        briefing = get_briefing_optional()
        audio_note = ""
        if briefing and not options.get('skip_audio'):
            try:
                from core.services.briefing_audio import ensure_briefing_audio

                audio = ensure_briefing_audio(briefing)
                if audio and audio.get("url"):
                    audio_note = f", briefing audio ready ({audio['duration_sec']:.0f}s)"
            except Exception as e:  # noqa: BLE001 - audio failure must never break ingestion
                self.stderr.write(f"  briefing audio skipped: {str(e)[:140]}")

        # Pre-generate studio MP3s for top corroborated briefing stories using
        # the runner's TTS chain (Gemini -> $0 Kokoro-82M) so readers clicking
        # "Listen to brief" on top story pages get instant cached R2 playback.
        story_audio_cap = max(0, int(options.get('story_audio') or 0))
        if briefing and story_audio_cap > 0 and not options.get('skip_audio'):
            story_audio_ready = self._warm_story_audio(briefing, story_audio_cap)
            if story_audio_ready:
                audio_note += f", {story_audio_ready} story briefs voiced"

        retention_note = ""
        if options.get('run_retention'):
            self.stdout.write("Applying tiered retention policy…")
            try:
                from core.retention import RetentionIncomplete, run_retention

                ret = run_retention(dry_run=False)
                retention_note = (
                    f", retention pruned {ret.get('raw_documents_purged', 0)} raw docs"
                )
            except RetentionIncomplete as e:
                self.stderr.write(f"  retention partial: {e.result}")
            except Exception as e:  # noqa: BLE001 - retention must never fail a healthy ingest
                self.stderr.write(f"  retention skipped: {str(e)[:140]}")

        elapsed = time.monotonic() - started
        self.stdout.write(self.style.SUCCESS(
            f"Pipeline complete in {elapsed:.1f}s — "
            f"ingested {ingested} articles, {clustered.lower()}{enrich_note}{reconcile_note}, "
            f"momentum updated on {momentum['updated']} stories "
            f"({momentum['zeroed']} decayed to zero), "
            f"{synthesized} briefs written{traj_note}{audio_note}{retention_note}"
        ))

        # Exit non-zero when *every* source failed. Without a metrics scraper on
        # the $0 path, a red workflow run is the alerting channel — but a single
        # publisher having a bad afternoon must not page anyone, so only total
        # failure counts.
        if failed_sources and len(failed_sources) == len(source_ids):
            self.stderr.write(self.style.ERROR(
                f"Every source failed ({len(failed_sources)}). "
                "Check network egress and the source registry."
            ))
            raise SystemExit(1)

    def _synthesize(self, limit):
        """
        Write story briefs in-process.

        Without this, briefs never appear on a deployment with no Celery worker.
        Clustering dispatches synthesis with `.delay()`, and that dispatch is
        wrapped in a try/except that logs and moves on — so with no broker it
        fails silently on every story, forever. The pipeline looks healthy and
        the feature is simply absent.

        **The limit is the spend ceiling here, not the daily budget.** The task's
        `MAX_SYNTHESIS_DAILY_REQUESTS` counter lives in the cache, and a one-shot
        process using locmem starts with an empty cache every run — so that
        ceiling counts to zero each time and never trips. In this context the
        only thing actually bounding inference spend is this argument.
        """
        if limit <= 0:
            return 0

        from datetime import timedelta

        from django.db.models import F, Q
        from django.utils import timezone

        from core.clustering import (
            NEW_OUTLETS_BEFORE_RESYNTHESIS,
            RESYNTHESIS_COOLDOWN,
            _should_resynthesize,
        )
        from core.models import Story
        from core.services.llm import is_configured
        from core.tasks import synthesize_story_brief

        if not is_configured():
            # Keyless still produces extractive briefs, which are worth having —
            # but say so, because "0 briefs written" otherwise looks like a fault.
            self.stdout.write("Synthesising (keyless — briefs will be extractive)…")
        else:
            self.stdout.write(f"Synthesising up to {limit} briefs…")

        # Filter eligibility in SQL BEFORE slicing.
        #
        # Previously this sliced the top `limit * 4` stories across the ENTIRE
        # archive by `-independent_count` and checked `_should_resynthesize` in
        # Python. Once 16 historical mega-stories were already COMPLETED, all 16
        # returned False and every new story was permanently starved (observed as
        # `0 briefs written` across consecutive production runs).
        cooldown_cutoff = timezone.now() - RESYNTHESIS_COOLDOWN
        # Prioritise recent stories (last 14 days) so newly developing events
        # aren't drowned out by ancient backfills, while still catching anything
        # that gained fresh corroboration.
        fresh_cutoff = timezone.now() - timedelta(days=14)
        eligible = (
            Q(synthesis_status=Story.SynthesisStatus.IDLE)
            | (
                Q(independent_count__gte=F('synthesis_independent_count') + NEW_OUTLETS_BEFORE_RESYNTHESIS)
                & (Q(synthesized_at__isnull=True) | Q(synthesized_at__lte=cooldown_cutoff))
            )
        )

        # Most-corroborated first among ACTUALLY eligible stories.
        candidates = (
            Story.objects
            .filter(
                status__in=[Story.Status.DEVELOPING, Story.Status.CORROBORATED],
                last_updated_at__gte=fresh_cutoff,
            )
            .exclude(synthesis_status=Story.SynthesisStatus.PENDING)
            .filter(eligible)
            .defer('embedding', 'cascade_dag', 'framing_matrix')
            .order_by('-independent_count', '-last_updated_at')[:limit * 4]
        )

        written = 0
        for story in candidates:
            if written >= limit:
                break
            if not _should_resynthesize(story):
                continue
            try:
                synthesize_story_brief(story.id)
                written += 1
            except Exception as e:  # noqa: BLE001 - one bad story must not end the run
                self.stderr.write(f"  story {story.slug}: {str(e)[:120]}")

        return written

    def _warm_story_audio(self, briefing: dict, limit: int) -> int:
        """
        Pre-generate cached R2 studio MP3s for top corroborated stories from the
        current briefing so story-page 'Listen to brief' clicks stream instantly.

        Prefers Apache-2.0 Kokoro-82M ($0 unlimited CPU on CI runners) ahead of
        rate-limited hosted TTS so hourly briefing quota is never cannibalised.
        """
        from core.models import Story
        from core.services.briefing_audio import ensure_story_audio
        from core.services.tts import get_tts_providers

        slugs = [item["slug"] for item in (briefing.get("items") or []) if item.get("slug")][:limit]
        if not slugs:
            return 0

        providers = sorted(
            get_tts_providers(),
            key=lambda p: 0 if getattr(p, "name", "") == "kokoro" else 1,
        )
        if not providers:
            return 0

        voiced = 0
        stories_by_slug = {
            s.slug: s
            for s in Story.objects.filter(slug__in=slugs).defer(
                'embedding', 'cascade_dag', 'framing_matrix'
            )
        }
        for slug in slugs:
            story = stories_by_slug.get(slug)
            if not story:
                continue
            try:
                audio = ensure_story_audio(story, provider=providers)
                if audio and audio.get("url"):
                    voiced += 1
            except Exception as exc:  # noqa: BLE001
                self.stderr.write(f"  story audio skipped for {slug}: {str(exc)[:120]}")
        return voiced

    _capacity_error = None

    def _recover_capacity(self):
        """
        The database refused writes for want of space. Clustering and synthesis
        would fail the same way, so run retention now — it is ordered to work
        at the cap (see core.retention.run_retention) — and end the run red
        with a message that names the actual problem.
        """
        from core.retention import RetentionIncomplete, run_retention
        from core.storage import database_report

        self.stderr.write(self.style.ERROR(
            f"Database at capacity: {str(self._capacity_error)[:200]}\n"
            "Running retention now rather than waiting for the maintenance job."
        ))
        try:
            result = run_retention(dry_run=False)
            self.stdout.write(f"  retention: {result}")
        except RetentionIncomplete as e:
            self.stderr.write(f"  retention incomplete: {e.result}")
        # Reporting must not mask the cause.
        with contextlib.suppress(Exception):
            self.stdout.write(f"  database now: {database_report(top=5)}")
        raise SystemExit(
            "Pipeline stopped: the database is at its storage limit. Retention has "
            "run; the next pipeline run should succeed if it freed enough space. "
            "See docs/incidents/2026-09-neon-capacity.md."
        )

    def _ingest(self, source_ids, workers):
        from core.storage import is_database_capacity_error
        from core.tasks import scrape_single_source

        def scrape(source_id):
            try:
                return source_id, scrape_single_source(source_id), None
            except Exception as e:  # noqa: BLE001 - one bad feed must not stop the run
                return source_id, 0, e
            finally:
                # Database connections are thread-local. Without this each pool
                # thread leaks one for the life of the process, which a small
                # Postgres tier notices.
                connections.close_all()

        total, failures = 0, []
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(scrape, sid) for sid in source_ids]
            for future in as_completed(futures):
                source_id, count, error = future.result()
                total += count
                if error is not None:
                    failures.append(source_id)
                    self.stderr.write(f"  source {source_id}: {str(error)[:120]}")
                    if self._capacity_error is None and is_database_capacity_error(error):
                        self._capacity_error = error

        return total, failures
