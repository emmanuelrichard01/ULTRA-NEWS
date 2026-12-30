"""
Batch re-embed active articles and recompute story centroids after an
embedding model upgrade (e.g. `bge-small-en-v1.5` -> `multilingual-e5-small`).

Runs in bounded chunks with single-statement `unnest` UPDATEs so it works
cleanly against remote Neon PostgreSQL without N+1 round trips.

Usage:
    python manage.py reembed_corpus --days 14 --batch-size 128
"""
from __future__ import annotations

import time
from datetime import timedelta

from django.core.management.base import BaseCommand
from django.db import connection, transaction
from django.utils import timezone
from psycopg import sql


class Command(BaseCommand):
    help = "Re-embed recent articles with the active 384-d embedding model and refresh story centroids."

    def add_arguments(self, parser):
        parser.add_argument(
            "--days",
            type=int,
            default=14,
            help="Re-embed articles published within the last N days (default: 14).",
        )
        parser.add_argument(
            "--batch-size",
            type=int,
            default=128,
            help="Articles per ONNX + SQL update batch (default: 128).",
        )
        parser.add_argument(
            "--max-articles",
            type=int,
            default=0,
            help="Optional cap on total articles processed (0 = unlimited).",
        )
        parser.add_argument(
            "--skip-centroids",
            action="store_true",
            help="Skip recomputing Story centroids after article re-embedding.",
        )

    def handle(self, *args, **options):
        import numpy as np

        from core.clustering import get_embedding_model
        from core.embeddings import get_embedding_model_name
        from core.event_verifier import clean_headline_for_embedding
        from core.models import Article, Story

        model = get_embedding_model()
        if model is None:
            raise SystemExit("Embedding model unavailable; cannot re-embed corpus.")

        days = max(1, int(options["days"]))
        batch_size = max(16, int(options["batch_size"]))
        max_articles = max(0, int(options["max_articles"]))
        cutoff = timezone.now() - timedelta(days=days)

        started = time.monotonic()
        self.stdout.write(
            f"Re-embedding articles from last {days}d with {get_embedding_model_name()}…"
        )

        qs = (
            Article.objects.filter(published_date__gte=cutoff)
            .order_by("-published_date", "-id")
            .values_list("id", "title", "excerpt", "story_id")
        )
        if max_articles > 0:
            qs = qs[:max_articles]

        rows = list(qs)
        total = len(rows)
        if total == 0:
            self.stdout.write("No recent articles to re-embed.")
            return

        art_ident = sql.Identifier(Article._meta.db_table)
        update_art_stmt = sql.SQL(
            """
            UPDATE {art} AS a
               SET embedding = u.e::vector
              FROM unnest(%s::bigint[], %s::text[]) AS u(id, e)
             WHERE a.id = u.id
            """
        ).format(art=art_ident)

        story_ids: set[int] = set()
        updated = 0
        for start in range(0, total, batch_size):
            chunk = rows[start : start + batch_size]
            ids: list[int] = []
            texts: list[str] = []
            for aid, title, excerpt, sid in chunk:
                txt = clean_headline_for_embedding(title or "", excerpt or "") or (title or "")
                if not txt.strip():
                    continue
                ids.append(aid)
                texts.append(txt)
                if sid is not None:
                    story_ids.add(sid)

            if not ids:
                continue

            vecs = list(model.embed(texts, batch_size=min(64, len(texts))))
            literals = [
                "[" + ",".join(f"{float(x):.7g}" for x in v) + "]"
                for v in vecs
            ]
            with transaction.atomic(), connection.cursor() as cur:
                cur.execute(update_art_stmt, [ids, literals])
            updated += len(ids)
            if updated % 512 == 0 or updated == total:
                self.stdout.write(
                    f"  articles: {updated}/{total} ({time.monotonic() - started:.1f}s)"
                )

        centroids_updated = 0
        if not options["skip_centroids"] and story_ids:
            story_list = sorted(story_ids)
            story_ident = sql.Identifier(Story._meta.db_table)
            update_story_stmt = sql.SQL(
                """
                UPDATE {story} AS s
                   SET embedding = u.e::vector
                  FROM unnest(%s::bigint[], %s::text[]) AS u(id, e)
                 WHERE s.id = u.id
                """
            ).format(story=story_ident)

            for start in range(0, len(story_list), 200):
                s_chunk = story_list[start : start + 200]
                member_rows = list(
                    Article.objects.filter(story_id__in=s_chunk, embedding__isnull=False)
                    .exclude(content_kind=Article.ContentKind.DIGEST)
                    .values_list("story_id", "embedding")
                )
                grouped: dict[int, list[np.ndarray]] = {}
                for sid, emb in member_rows:
                    grouped.setdefault(sid, []).append(np.asarray(emb, dtype=np.float32))

                s_ids: list[int] = []
                s_lits: list[str] = []
                for sid, vecs in grouped.items():
                    mean = np.mean(np.stack(vecs), axis=0)
                    norm = float(np.linalg.norm(mean))
                    if norm <= 0:
                        continue
                    unit = mean / norm
                    s_ids.append(sid)
                    s_lits.append("[" + ",".join(f"{float(x):.7g}" for x in unit) + "]")

                if s_ids:
                    with transaction.atomic(), connection.cursor() as cur:
                        cur.execute(update_story_stmt, [s_ids, s_lits])
                    centroids_updated += len(s_ids)

        elapsed = time.monotonic() - started
        self.stdout.write(
            self.style.SUCCESS(
                f"Re-embedded {updated} articles and refreshed {centroids_updated} story centroids in {elapsed:.1f}s."
            )
        )
