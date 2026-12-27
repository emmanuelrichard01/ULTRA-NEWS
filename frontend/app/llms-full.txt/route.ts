import { fetchBriefing, fetchSources } from '@/lib/api';
import { EDITIONS, editionHref } from '@/lib/editions';
import { SITE_DESCRIPTION, absoluteUrl } from '@/lib/site';
import { CATEGORY_MAP } from '@/lib/types';

/**
 * /llms-full.txt — comprehensive machine-readable documentation for AI agents,
 * coding assistants, and retrieval crawlers (llmstxt.org full companion).
 */

export const revalidate = 3600;

const TIER_LABELS: Record<number, string> = {
  0: 'Primary source',
  1: 'Wire service',
  2: 'Major global',
  3: 'Specialist',
  4: 'Regional',
};

export async function GET() {
  const [briefing, sources] = await Promise.all([fetchBriefing(), fetchSources()]);
  const apiBase = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000').replace(/\/$/, '');
  const publishers = new Set(sources.map((s) => s.publisher_domain || s.name)).size;
  const activeCount = sources.filter((s) => s.health === 'active').length;

  const lines: string[] = [
    '# Ultra News — Full Machine-Readable Reference',
    '',
    `> ${SITE_DESCRIPTION}`,
    '',
    `Canonical site: ${absoluteUrl('/')}`,
    `Summary index: ${absoluteUrl('/llms.txt')}`,
    `Live REST API base: ${apiBase}/api/v1`,
    `Live Streamable HTTP MCP endpoint: ${apiBase}/api/v1/mcp`,
    '',
    '---',
    '',
    '## 1. Epistemic Contract & Methodology',
    '',
    'Ultra News groups articles covering the same real-world event across independent newsrooms and quantifies cross-publisher corroboration.',
    '',
    '- **Independent publisher deduplication:** Corroboration counts distinct publisher domains (`independent_count`), not raw article count. Five updates from BBC News and BBC World count as 1 newsroom.',
    '- **Original reporting vs wire reprints:** Wire-copy syndication detection inspects AP/Reuters/AFP/NAN datelines and high-shingle text overlap, tracking original newsrooms separately via `original_reporting_count` and marking syndicated articles with `is_syndicated` + `wire_credit`.',
    '- **Two-stage story clustering:** Candidate stories are retrieved by cosine similarity over dense embeddings (`pgvector`) and verified across gray-zone similarity bands (`0.55–0.75`) using an explicit LLM event-equivalence verifier before merging.',
    '- **Source Trust Graph:** Nightly jobs compute per-outlet `articles_broken_first` and `corroboration_rate` across historical clusters.',
    '- **Honest interpretation:** A high outlet count measures agreement, **not truth** (multiple outlets can repeat one mistaken claim). A count of 1 means reported by one newsroom, not yet independently confirmed.',
    '- **Copyright & attribution:** Ultra News never republishes full publisher articles. It displays short excerpts and links directly to the originating newsroom.',
    '',
    '---',
    '',
    '## 2. Live Model Context Protocol (MCP) Server',
    '',
    `Connect any MCP-compatible client directly over Streamable HTTP at \`${apiBase}/api/v1/mcp\` (read-only, no API key required), or bridge stdio clients via \`tools/ultranews-mcp/ultranews_mcp.py\`.`,
    '',
    '### Discovery & JSON-RPC 2.0 Example',
    '',
    '```bash',
    `curl ${apiBase}/api/v1/mcp`,
    '',
    `curl -X POST ${apiBase}/api/v1/mcp \\`,
    '  -H "Content-Type: application/json" \\',
    '  -d \'{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_wire_briefing","arguments":{"limit":5}}}\'',
    '```',
    '',
    '### MCP Tools',
    '',
    '1. **`get_wire_briefing`** — Return the latest corroborated briefing and top developing stories.',
    '   - Input: `{ "limit"?: integer (1-20, default 10) }`',
    '2. **`search_verified_stories`** — Hybrid lexical + vector search over clustered news stories with corroboration filtering.',
    '   - Input: `{ "query": string, "min_sources"?: integer (default 1), "category"?: string, "original_only"?: boolean, "limit"?: integer (1-20, default 8) }`',
    '3. **`get_story_dossier`** — Full cluster evidence for a single story: summary, discrepancies, open questions, framing headlines, pickup timeline, and original vs wire-reprint breakdown.',
    '   - Input: `{ "slug": string }`',
    '4. **`check_claim_corroboration`** — Check whether a specific claim or event is corroborated across independent newsrooms, returning matching clusters, outlet counts, and any reported discrepancies.',
    '   - Input: `{ "claim": string }`',
    '5. **`list_source_trust`** — Return active sources with Trust Graph metrics (`articles_broken_first`, `corroboration_rate`, `tier`, `region_label`, `health`).',
    '   - Input: `{ "limit"?: integer (1-100, default 50) }`',
    '',
    '### MCP Resources',
    '',
    '- `ultranews://briefing/latest` — Latest corroborated briefing snapshot (JSON).',
    '- `ultranews://sources/trust` — Full source registry with Trust Graph metrics (JSON).',
    '',
    '---',
    '',
    '## 3. Outbound RSS & Personal Watchlist Feeds',
    '',
    `- **The Wire (all stories):** \`${apiBase}/api/v1/feeds/wire.xml\``,
    `- **Developing (2+ independent outlets):** \`${apiBase}/api/v1/feeds/developing.xml\``,
    `- **The Record (3+ independent outlets):** \`${apiBase}/api/v1/feeds/record.xml\``,
    `- **Topic feed:** \`${apiBase}/api/v1/feeds/topic/{slug}.xml?min_sources=2\``,
    `- **Personal Watchlist feed:** \`${apiBase}/api/v1/feeds/watch.xml?q=<keywords>&min_sources=2&original_only=1\``,
    '  - Query parameters: `q` (search terms), `category` (optional topic slug), `min_sources` (minimum independent publishers), `original_only` (`1` to require original non-syndicated reporting).',
    '',
    '---',
    '',
    '## 4. Site Map & Editions',
    '',
    ...EDITIONS.map((e) => `- [${e.name}](${absoluteUrl(editionHref(e))}): ${e.tagline}`),
    `- [The Briefing](${absoluteUrl('/briefing')}): Today's stories confirmed by at least two independent newsrooms, with inline citations.`,
    `- [Sources & RSS](${absoluteUrl('/rss')}): Public registry of all ${sources.length} feeds (${publishers} distinct newsrooms, ${activeCount}/${sources.length} healthy).`,
    `- [How it works](${absoluteUrl('/about')}): Corroboration rules, limitations, and methodology.`,
    '',
    '### Topics',
    '',
    ...Object.values(CATEGORY_MAP).map(
      (t) => `- [${t.displayName}](${absoluteUrl(`/${t.slug}`)}): ${t.description}`
    ),
  ];

  if (briefing?.items.length) {
    lines.push(
      '',
      '---',
      '',
      `## 5. Today's Corroborated Briefing (Last ${briefing.window_hours}h)`,
      '',
      `Generated at: ${briefing.generated_at}`,
      '',
      '### Overview',
      '',
      briefing.overview,
      '',
      '### Confirmed Stories',
      '',
      ...briefing.items.flatMap((item) => [
        `#### ${item.n}. ${item.title}`,
        `- URL: ${absoluteUrl(`/story/${item.slug}`)}`,
        `- Independent newsrooms: ${item.independent_count} (${item.sources.join(', ')})`,
        `- Categories: ${item.categories.join(', ') || 'general'}`,
        ...(item.line ? [`- Briefing line: ${item.line}`] : []),
        '',
      ])
    );
  }

  if (sources.length > 0) {
    lines.push(
      '---',
      '',
      `## 6. Live Source Registry (${sources.length} Feeds · ${publishers} Newsrooms)`,
      '',
      '| Outlet | Tier | Region | Articles | Broke First | Corroborated | Health |',
      '|---|---|---|---:|---:|---:|---|',
      ...sources.map((s) => {
        const tierLabel = TIER_LABELS[s.tier ?? 4] ?? `Tier ${s.tier}`;
        const rate = s.corroboration_rate > 0 ? `${s.corroboration_rate.toFixed(0)}%` : '—';
        const broke = s.articles_broken_first > 0 ? String(s.articles_broken_first) : '—';
        return `| ${s.name.replace(/\|/g, '/')} | ${tierLabel} | ${s.region_label} | ${s.article_count} | ${broke} | ${rate} | ${s.health} |`;
      })
    );
  }

  return new Response(lines.join('\n') + '\n', {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
    },
  });
}
