"""
Start the Ultra News Model Context Protocol (MCP) server over stdio.

Connect from Claude Desktop, Cursor, Antigravity, or any MCP client:

    {
      "mcpServers": {
        "ultra-news": {
          "command": "python",
          "args": ["backend/manage.py", "run_mcp"],
          "env": { "DATABASE_URL": "postgresql://..." }
        }
      }
    }
"""
import logging
import sys

from django.core.management.base import BaseCommand

from core.mcp import serve_stdio


class Command(BaseCommand):
    help = "Run the Ultra News Model Context Protocol (MCP) server over stdio."

    def handle(self, *args, **options):
        # MCP uses stdout exclusively for JSON-RPC frames; redirect all logging
        # to stderr so Django/fastembed log lines never corrupt the protocol.
        logging.basicConfig(stream=sys.stderr, force=True)
        serve_stdio(stdin=sys.stdin, stdout=sys.stdout)
