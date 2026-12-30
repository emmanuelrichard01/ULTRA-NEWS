# `ultranews-mcp` — Zero-Dependency Python Stdio MCP `5.1.0` Bridge

Connects stdio-only MCP clients (such as Claude Desktop configurations expecting `command` + `args`) directly to the live **ULTRA-NEWS** Streamable HTTP MCP `5.1.0` server (`https://ultra-news-emc.koyeb.app/api/v1/mcp`, protocol `2026-07-28`, **17 read-only tools, 5 static resources, 6 resource templates, 5 prompts**) with zero runtime dependencies and no local database.

*(Prefer a compiled single static binary with zero Python or Node.js runtime? Use [`go/wirectl`](../../go/wirectl/README.md): `wirectl mcp-stdio --endpoint https://ultra-news-emc.koyeb.app/api/v1/mcp`.)*

## Quickstart

Run directly (no install required):

```bash
python3 tools/ultranews-mcp/ultranews_mcp.py
```

Or install into your Python environment:

```bash
pip install ./tools/ultranews-mcp
ultranews-mcp
```

## Claude Desktop / Stdio MCP Config

```json
{
  "mcpServers": {
    "ultra-news": {
      "command": "python3",
      "args": ["/path/to/ULTRA-NEWS/tools/ultranews-mcp/ultranews_mcp.py"],
      "env": {
        "ULTRANEWS_MCP_URL": "https://ultra-news-emc.koyeb.app/api/v1/mcp"
      }
    }
  }
}
```

For clients that support **Streamable HTTP** natively (Claude Code, Cursor, Windsurf, MCP Inspector, modern Claude connectors), point directly at `https://ultra-news-emc.koyeb.app/api/v1/mcp` without the bridge.
