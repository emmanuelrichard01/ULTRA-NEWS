"""
Export all active Ultra News sources as an OPML 2.0 XML document.

Usage:
    python manage.py export_opml > ultranews-feeds.opml
"""
from django.core.management.base import BaseCommand

from core.opml import export_opml


class Command(BaseCommand):
    help = "Export active sources as an OPML 2.0 XML document to stdout."

    def handle(self, *args, **options):
        self.stdout.write(export_opml())
