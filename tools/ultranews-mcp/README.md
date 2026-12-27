# `ultranews-mcp` — Zero-Dependency Stdio MCP Bridge

Connects stdio-only MCP clients (such as Claude Desktop configurations that expect `command` + `args`) directly to the live **ULTRA-NEWS** Streamable HTTP MCP server (`https://ultra-news-emc.koyeb.app/api/v1/mcp`) with zero runtime dependencies and no local database.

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

For clients that support **Streamable HTTP** natively (Cursor, Antigravity, MCP Inspector, modern Claude clients), point directly at `https://ultra-news-emc.koyeb.app/api/v1/mcp` without the bridge.
