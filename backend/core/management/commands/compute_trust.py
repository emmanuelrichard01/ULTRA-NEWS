"""
Compute source Trust Graph metrics (`articles_broken_first`, `corroboration_rate`).

Previously `compute_trust_graph()` was wired only to a Celery Beat task
(`core.tasks.compute_trust_metrics`). On the worker-less ($0) deployment no
Celery Beat process exists, so those columns stayed at 0 / 0.0% forever while
the Source Directory displayed them as live trust metrics.

Exposing this as a management command lets `maintenance.yml` (and local
operators) run it synchronously without a broker.
"""
from django.core.management.base import BaseCommand

from core.trust import compute_trust_graph


class Command(BaseCommand):
    help = "Recompute Trust Graph metrics (articles_broken_first, corroboration_rate) for all sources."

    def handle(self, *args, **options):
        compute_trust_graph()
        self.stdout.write(self.style.SUCCESS("Trust graph metrics updated."))
