import { BROWSER_API_URL, fetchBriefing, fetchSources } from '@/lib/api';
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
  const apiBase = BROWSER_API_URL;
  const publishers = new Set(sources.map((s) => s.publisher_domain || s.name)).size;
  const activeCount = sources.filter((s) => s.health === 'active').length;
  const registrySummary =
    sources.length > 0
      ? `103 live feeds · 95 independent desks · 34 jurisdictions (live snapshot: ${sources.length} feeds, ${publishers} distinct newsrooms, ${activeCount}/${sources.length} healthy)`
      : '103 live feeds · 95 independent desks · 34 jurisdictions';

  const lines: string[] = [
    '# Ultra News — Full Machine-Readable Reference (MCP 5.1.0 · V7 Forensic Epistemics)',
    '',
    `> ${SITE_DESCRIPTION}`,
    '',
    `Canonical site: ${absoluteUrl('/')}`,
    `Summary index: ${absoluteUrl('/llms.txt')}`,
    `Monitored network: 103 live feeds · 95 independent desks · 34 jurisdictions`,
    `Live REST API base: ${apiBase}/api/v1`,
    `Live Streamable HTTP MCP 5.1.0 (2026-07-28) endpoint: ${apiBase}/api/v1/mcp`,
    `Ed25519 Receipt Issuer JWKS (/.well-known/ultranews-issuer.json): ${apiBase}/api/v1/.well-known/ultranews-issuer.json`,
    `Stateless Edge Receipt Verifier: ${apiBase}/api/v1/receipts/verify`,
    `Live SSE status-transition stream: ${apiBase}/api/v1/stream`,
    '',
    '---',
    '',
    '## 1. Epistemic Contract & V7 Forensic Architecture',
    '',
    'Ultra News groups articles covering the same atomic real-world event across 103 live feeds, 95 independent desks, and 34 jurisdictions; separates macro developing sagas into `Storylines`; collapses syndicated wire reprints to their reporting origin; reconstructs directed information cascades; computes Hierarchical Subjective Logic `(b, d, u, K)` opinions; and signs offline-verifiable Ed25519 + RFC 9162 Merkle receipts.',
    '',
    '- **Independent publisher deduplication:** Corroboration counts distinct publisher domains (`independent_count`), not raw article count. Multiple feeds from one publisher domain share a single independence key.',
    '- **Original reporting vs wire reprints (`story.cascade`):** Syndication detection inspects AP/Reuters/AFP/NAN datelines, citation cues, and shingle containment, tracking original reporting via `original_reporting_count`, collapsing reprints into shared wire pools, and distinguishing true/primary origins, independent corroborators, secondary citations, and syndicated copies.',
    '- **Hierarchical Subjective Logic `(b, d, u, K)`:** Computes auditable binomial opinions summing to `b + d + u = 1.00` using Shafer discounting, idempotent intra-group Averaging Belief Fusion (ABF — 50 wire reprints never reduce uncertainty `u`), order-independent inter-group Cumulative Belief Fusion (CBF), and exact unnormalized binary Dempster conflict mass `K` (immune to Zadeh’s paradox).',
    '- **Cross-Newsroom Framing & Omission Matrix (`story.framing_matrix`):** Length-matched entity/fact emphasis and omission grid (`foregrounded`, `mentioned`, `hedged`, `omitted`, `not_comparable`), signed hedging index `[-1, +1]`, unit-normalized numeric discrepancy detection, and regional Jensen-Shannon divergence (JSD).',
    '- **Longitudinal Corroboration Trajectory & Public Track Record:** `StoryStatusEvent` persists timestamped lifecycle transitions (`created`, `developing`, `corroborated`, `primary_added`, `dispute_detected`, `correction`), powering story trajectory rails and the rolling Empirical-Bayes + Wilson 95% CI Public Track Record (`/track-record`, `/track-record.md`) with an explicit `n >= 5` sample-size guard.',
    '- **Honest interpretation:** A high outlet count measures independent agreement, **never absolute truth**. Absence (`not_seen_on_wire`) means unobserved in monitored feeds — never "false".',
    '- **Copyright & attribution:** Ultra News never republishes full publisher articles. It displays short excerpts and links directly to the originating newsroom.',
    '',
    '---',
    '',
    '## 2. Live Model Context Protocol (MCP 5.1.0 · `2026-07-28`) Server',
    '',
    `Connect any MCP-compatible client directly over Streamable HTTP at \`${apiBase}/api/v1/mcp\` (protocol \`2026-07-28\` with backward negotiation for \`2025-11-25\`, \`2025-03-26\`, and \`2024-11-05\`; strictly read-only, zero API keys required), via the zero-dependency Go stdio bridge \`wirectl mcp-stdio --endpoint ${apiBase}/api/v1/mcp\`, or via local Python stdio \`python manage.py run_mcp\`.`,
    '',
    '### Discovery & JSON-RPC 2.0 Example',
    '',
    '```bash',
    `curl ${apiBase}/api/v1/mcp`,
    '',
    `curl -X POST ${apiBase}/api/v1/mcp \\`,
    '  -H "Content-Type: application/json" \\',
    '  -H "MCP-Protocol-Version: 2026-07-28" \\',
    '  -d \'{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_verification_receipt","arguments":{"slug":"example-story"}}}\'',
    '```',
    '',
    '### All 17 MCP Tools',
    '',
    '1. **`get_wire_briefing`** — Today’s corroborated Wire Room Briefing with regional/topic filters, coverage health, diffs, and fastest-moving stories.',
    '2. **`search_verified_stories`** — Hybrid lexical + vector search over clustered stories with topic, region, date-range, and minimum independent publisher filters.',
    '3. **`get_story_dossier`** — Complete verification dossier: consensus lead, Subjective Logic `(b, d, u, K)` opinion, atomic claim ledger, newsroom comparison, dual timelines, discrepancies, open questions, corrections, and contributing articles.',
    '4. **`check_claim_corroboration`** — Decompose a compound headline or claim into atomic propositions and audit independent origin support, `(b, d, u, K)` belief/conflict, and a signed verification receipt without treating `not_seen_on_wire` as false.',
    '5. **`list_source_trust`** — Monitored news and primary institutional sources across 103 live feeds, 95 independent desks, and 34 jurisdictions with separated ingestion health and reporting metrics.',
    '6. **`compare_newsroom_coverage`** — Side-by-side newsroom comparison separating shared facts, framing differences, primary sources, and wire-syndication lineage.',
    '7. **`get_event_timeline`** — Dual timeline separating reported Event Time from Publication & Update Time.',
    '8. **`get_claim_evidence`** — Inspect atomic `StoryClaim` rows and traceable per-article `ClaimEvidence` links (stance, directness, evidence class, excerpts, `(b, d, u, K)`).',
    '9. **`get_source_profile`** — Multidimensional publisher dossier (ownership, region, originality rate, Empirical-Bayes break-first track record, topic footprint, feed health, corrections).',
    '10. **`get_story_updates`** — What changed on a story since a given ISO-8601 timestamp (new outlets, revisions, claim shifts).',
    '11. **`get_regional_briefing`** — Regional specialist briefing (`global`, `africa`, `nigeria`, `europe`, `americas`, `asia`, `middle-east`, `oceania`) distinguishing local desks from global wires.',
    '12. **`get_corrections_and_retractions`** — Immutable archive of captured publisher headline revisions, material edits, formal corrections, and retractions.',
    '13. **`get_methodology`** — Machine-readable editorial principles, Subjective Logic rules, status taxonomies, independence rules, sensitive-claim restraint, and known limitations.',
    '14. **`get_story_trajectory`** — Longitudinal corroboration trajectory (`created → developing → corroborated → primary_added / dispute_detected / correction`) with elapsed time-to-confirmation and triggering newsrooms.',
    '15. **`get_wire_track_record`** — Rolling 7/30/90-day wire corroboration funnel, latency quantiles (`p25`/`p50`/`p75`/`p90`), wire reprint collapse share, and Empirical-Bayes + Wilson 95% CI publisher break-first confirmation rates.',
    '16. **`get_story_cascade_and_framing`** — Directed information cascade & scoop-origin DAG (`true_origin`, `independent_corroborator`, `secondary_citation`, `syndicated_wire_copy`) alongside the cross-newsroom framing, omission, JSD divergence, and numeric discrepancy matrix.',
    '17. **`get_verification_receipt`** — Offline-verifiable Ed25519 + RFC 9162 Merkle receipt bundle (`ultranews-receipt-v1`) committing all article leaves, claim leaves, `(b, d, u, K)` opinion, and signed degraded-feed coverage health.',
    '',
    '### 7 MCP Resources & Parameterized Templates',
    '',
    '- `ultranews://briefing/latest` — Latest corroborated briefing snapshot (JSON).',
    '- `ultranews://sources/trust` — Full source registry with Trust Graph metrics (JSON).',
    '- `ultranews://methodology/current` — Full methodology and editorial rules disclosure (JSON).',
    '- `ultranews://track-record/current` — Rolling 30-day corroboration funnel & publisher break-first ledger (JSON).',
    '- `ultranews://issuer/keys` — RFC 8037 OKP Ed25519 public keyset (JWKS) for offline verification of `ultranews-receipt-v1` bundles.',
    '- Story & source resource templates: `ultranews://stories/{slug}/dossier`, `ultranews://stories/{slug}/comparison`, `ultranews://stories/{slug}/timeline`, `ultranews://story/{slug}/trajectory`, `ultranews://story/{slug}/receipt`, `ultranews://sources/{domain}/profile`.',
    '',
    '### 5 MCP Prompts',
    '',
    '- `global_wire_briefing`, `compare_newsrooms`, `investigate_claim`, `nigeria_west_africa_briefing`, `story_changes_since_yesterday`.',
    '',
    '---',
    '',
    '## 3. Ed25519 Verification Receipts, Offline Verifiers & Cloudflare Edge Shield',
    '',
    `- **Schema (\`ultranews-receipt-v1\`):** Exact 4-language byte-parity across Python, Browser/Edge WebCrypto TypeScript, Rust (\`ultranews-proof\`), and Go (\`wirectl\`): RFC 8785 JCS canonical JSON + RFC 9162 domain-separated SHA-256 Merkle tree (\`0x00\` leaf / \`0x01\` internal, largest-power-of-2 split-promote) + \`proof_hash = SHA-256(JCS(payload))\` + strict Ed25519 signature over canonical JCS payload.`,
    `- **Issuer JWKS:** \`/.well-known/ultranews-issuer.json\` (\`${apiBase}/api/v1/.well-known/ultranews-issuer.json\`)`,
    `- **Story Receipt:** \`GET ${apiBase}/api/v1/stories/{slug}/receipt\``,
    `- **Stateless Verifier:** \`POST ${apiBase}/api/v1/receipts/verify\``,
    '- **Rust Offline Verifier (`rust/ultranews-proof`):** `#![forbid(unsafe_code)]` library and CLI verifying Merkle trees, inclusion proofs, strict Ed25519 signatures, and independent Subjective Logic `(b, d, u, K)` recomputation:',
    '  ```bash',
    '  ultranews-proof verify receipt.json --jwks ultranews-issuer.json --audit-epistemics --json',
    '  ultranews-proof inclusion receipt.json --leaf 0',
    '  ```',
    '- **Go Offline Verifier & Ops CLI (`go/wirectl`):** Zero-dependency pure Go 1.24 static binary for receipt verification, SSRF-hardened 103-feed probing, resilient SSE watching, and desktop MCP 5.1.0 stdio bridging:',
    '  ```bash',
    `  wirectl verify-receipt story.receipt.json --jwks ${apiBase}/api/v1/.well-known/ultranews-issuer.json --json`,
    `  wirectl mcp-stdio --endpoint ${apiBase}/api/v1/mcp`,
    '  ```',
    '- **Cloudflare Edge Shield (`workers/edge-shield`):** Global 300+ PoP SWR edge cache (`caches.default`, `Vary: Accept`), zero-egress R2 cold-failover snapshots (`X-UltraNews-Edge-Cache: STALE-R2-FALLBACK`), sub-millisecond edge WebCrypto Ed25519 verification on `POST /api/v1/receipts/verify`, and zero-buffer passthrough for `/api/v1/stream` and `POST /api/v1/mcp`.',
    '- **Zero-Mandatory-Dependency SDKs:** TypeScript (`sdk/typescript`) and Python (`sdk/python`) clients covering REST v1, MCP 5.1.0, SSE `Last-Event-ID` streaming, offline Ed25519 receipt verification, and Standard Webhooks HMAC verification.',
    '',
    '---',
    '',
    '## 4. Agent Markdown, SSE Stream & Outbound Feeds',
    '',
    `- **Agent Markdown Negotiation:** Send \`Accept: text/markdown\` to \`/\`, \`/briefing\`, \`/story/{slug}\`, \`/track-record\`, or \`/methodology\` — or append \`.md\` directly (\`/story/{slug}.md\`, \`/track-record.md\`, \`/briefing.md\`, \`/methodology.md\`).`,
    `- **Live SSE Status Stream:** \`${apiBase}/api/v1/stream?min_sources=2\` (Postgres-backed \`StoryStatusEvent\` stream with \`Last-Event-ID\` replay).`,
    `- **The Wire RSS:** \`${apiBase}/api/v1/feeds/wire.xml\``,
    `- **Developing RSS (2+ outlets):** \`${apiBase}/api/v1/feeds/developing.xml\``,
    `- **The Record RSS (3+ outlets):** \`${apiBase}/api/v1/feeds/record.xml\``,
    `- **Podcast Audio Briefing RSS:** \`${apiBase}/api/v1/feeds/briefing-audio.xml\``,
    `- **Topic RSS:** \`${apiBase}/api/v1/feeds/topic/{slug}.xml?min_sources=2\``,
    `- **Personal Watchlist RSS:** \`${apiBase}/api/v1/feeds/watch.xml?q=<keywords>&min_sources=2&original_only=1\``,
    '',
    '---',
    '',
    '## 5. Site Map & Editions',
    '',
    ...EDITIONS.map((e) => `- [${e.name}](${absoluteUrl(editionHref(e))}): ${e.tagline}`),
    `- [The Briefing](${absoluteUrl('/briefing')}): Today's stories confirmed by at least two independent newsrooms, with inline citations and broadcast audio.`,
    `- [Verify a Claim](${absoluteUrl('/verify')}): Forensic claim decomposition with Subjective Logic gauge, Ed25519 receipt, and dynamic proof cards.`,
    `- [Public Track Record](${absoluteUrl('/track-record')}): Rolling corroboration funnel, latency quantiles, and Empirical-Bayes break-first ledger.`,
    `- [Sources & Dossiers](${absoluteUrl('/sources')}): Public registry covering ${registrySummary}.`,
    `- [Corrections Ledger](${absoluteUrl('/corrections')}): Immutable revision archive.`,
    `- [Methodology & Live Evals](${absoluteUrl('/methodology')}): Verification rules, Subjective Logic formulas, cryptographic receipt spec, and live eval scorecard.`,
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
      `## 6. Today's Corroborated Briefing (Last ${briefing.window_hours}h)`,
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
        `- URL: ${absoluteUrl(`/story/${item.slug}`)} (Markdown: ${absoluteUrl(`/story/${item.slug}.md`)})`,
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
      `## 7. Live Source Registry (${registrySummary})`,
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
