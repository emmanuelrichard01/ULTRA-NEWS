import { BROWSER_API_URL, fetchBriefing } from '@/lib/api';
import { EDITIONS, editionHref } from '@/lib/editions';
import { SITE_DESCRIPTION, absoluteUrl } from '@/lib/site';
import { CATEGORY_MAP } from '@/lib/types';

/**
 * /llms.txt — a plain-Markdown guide for language models, coding agents, and
 * research assistants (llmstxt.org).
 */

export const revalidate = 3600;

export async function GET() {
  const briefing = await fetchBriefing();
  const apiBase = BROWSER_API_URL;

  const lines = [
    '# Ultra News',
    '',
    `> ${SITE_DESCRIPTION}`,
    '',
    '## Monitored Global Corpus & Epistemic Contract',
    '',
    '- **Live network:** 103 live feeds · 95 independent desks · 34 jurisdictions (including Tier-0 primary institutional sources, global wires, and regional desks).',
    '- Each story groups coverage of one atomic event across independent newsrooms. Its count measures **independent publishers**, not articles: five updates from one publisher domain count once.',
    '- Original reporting is separated from syndicated wire reprints (AP/Reuters/AFP/NAN datelines and high-shingle reprints) via `original_reporting_count`, reporting-origin `independence_group_id`, and directed information cascade DAGs (`story.cascade`).',
    '- **Subjective Logic `(b, d, u, K)`:** Every story and claim exposes auditable belief (`b`), disbelief (`d`), uncertainty (`u`), and exact unnormalized binary Dempster conflict mass (`K`) — separating early unobserved uncertainty from active inter-desk contradiction.',
    '- 1 outlet = single report (unconfirmed). 2 = developing (confirmed by a second independent desk). 3+ = corroborated.',
    '- The count measures **independent agreement, never absolute truth**. Multiple outlets can repeat one mistaken claim. Absence from the wire (`not_seen_on_wire`) means unobserved in monitored feeds — never "false".',
    '- Official/primary institutional statements are separated from independent journalistic verification.',
    '- Ultra News never republishes full articles. It displays short excerpts and links directly to the originating newsroom.',
    '',
    '## Agent-Native Markdown Content Negotiation',
    '',
    '- Send `Accept: text/markdown` to `/`, `/briefing`, `/story/{slug}`, `/track-record`, or `/methodology` — or append `.md` (e.g. `/story/{slug}.md`, `/briefing.md`, `/track-record.md`, `/methodology.md`) — for clean, citation-ready Markdown with `(b, d, u, K)` opinions, `proof_hash`, and `issuer_jwks_url`.',
    '',
    '## Live MCP 5.1.0 Server (Model Context Protocol · `2026-07-28`)',
    '',
    `- Remote Streamable HTTP endpoint: \`${apiBase}/api/v1/mcp\` (GET for discovery, POST JSON-RPC 2.0, \`MCP-Protocol-Version: 2026-07-28\`, strictly read-only, zero API keys required).`,
    '- Local stdio bridges: Go zero-dependency binary `wirectl mcp-stdio --endpoint ' + `${apiBase}/api/v1/mcp` + '` or Python `python manage.py run_mcp`.',
    '- **17 Tools:** `get_wire_briefing`, `search_verified_stories`, `get_story_dossier`, `check_claim_corroboration`, `list_source_trust`, `compare_newsroom_coverage`, `get_event_timeline`, `get_claim_evidence`, `get_source_profile`, `get_story_updates`, `get_regional_briefing`, `get_corrections_and_retractions`, `get_methodology`, `get_story_trajectory`, `get_wire_track_record`, `get_story_cascade_and_framing`, `get_verification_receipt`.',
    '- **7 Resources:** `ultranews://briefing/latest`, `ultranews://sources/trust`, `ultranews://methodology/current`, `ultranews://track-record/current`, `ultranews://issuer/keys`, plus parameterized story/source templates (`ultranews://stories/{slug}/dossier`, `ultranews://stories/{slug}/comparison`, `ultranews://stories/{slug}/timeline`, `ultranews://story/{slug}/trajectory`, `ultranews://story/{slug}/receipt`, `ultranews://sources/{domain}/profile`).',
    '- **5 Prompts:** `global_wire_briefing`, `compare_newsrooms`, `investigate_claim`, `nigeria_west_africa_briefing`, `story_changes_since_yesterday`.',
    '',
    '## Cryptographic Verification Receipts (`ultranews-receipt-v1`) & Offline Verifiers',
    '',
    `- **Issuer JWKS (Ed25519 RFC 8037):** \`/.well-known/ultranews-issuer.json\` (\`${apiBase}/api/v1/.well-known/ultranews-issuer.json\`)`,
    `- **Story receipt endpoint:** \`GET ${apiBase}/api/v1/stories/{slug}/receipt\` (RFC 8785 JCS + RFC 9162 domain-separated SHA-256 Merkle tree + Ed25519 signature over canonical payload, including \`(b, d, u, K)\` and signed \`coverage_health.degraded_sources\`).`,
    `- **Stateless verifier endpoint:** \`POST ${apiBase}/api/v1/receipts/verify\` (verified at sub-millisecond latency by **Cloudflare Edge Shield** WebCrypto with zero origin/DB hits).`,
    '- **Offline Rust verifier (`ultranews-proof`):** `#![forbid(unsafe_code)]` CLI & crate verifying JCS, RFC 9162 Merkle root/inclusion proofs, strict Ed25519 signatures, and independent Subjective Logic `(b, d, u, K)` recomputation (`ultranews-proof verify receipt.json --jwks ultranews-issuer.json --audit-epistemics`).',
    '- **Offline Go verifier & ops CLI (`wirectl`):** pure Go 1.24 stdlib binary providing `wirectl verify-receipt`, `wirectl probe` (103-feed SSRF-hardened health auditor), `wirectl watch` (resilient SSE client), and `wirectl mcp-stdio`.',
    '- **Cloudflare Edge Shield:** global 300+ PoP SWR caching, zero-egress R2 cold-failover snapshots, and edge WebCrypto Ed25519 receipt verification.',
    '',
    '## Real-Time Stream, RSS & Personal Watchlist Feeds',
    '',
    `- Live SSE Status-Transition Stream: \`${apiBase}/api/v1/stream\` (supports \`Last-Event-ID\`, \`min_sources\`, and \`event_type\` filters)`,
    `- Edition RSS feeds: \`${apiBase}/api/v1/feeds/wire.xml\`, \`${apiBase}/api/v1/feeds/developing.xml\`, \`${apiBase}/api/v1/feeds/record.xml\``,
    `- Podcast audio briefing feed: \`${apiBase}/api/v1/feeds/briefing-audio.xml\``,
    `- Per-topic feed: \`${apiBase}/api/v1/feeds/topic/{slug}.xml?min_sources=2\``,
    `- Custom watchlist alert feed: \`${apiBase}/api/v1/feeds/watch.xml?q=<keywords>&min_sources=2&original_only=1\``,
    '',
    '## Sections & Verification Surfaces',
    '',
    ...EDITIONS.map((e) => `- [${e.name}](${absoluteUrl(editionHref(e))}): ${e.tagline}`),
    `- [The Briefing](${absoluteUrl('/briefing')}): today's stories confirmed by at least two independent newsrooms, with citations and studio audio.`,
    `- [Verify a Claim](${absoluteUrl('/verify')}): atomic proposition decomposition, Subjective Logic gauge, cryptographic receipt, and dynamic proof cards.`,
    `- [Public Track Record](${absoluteUrl('/track-record')}): rolling corroboration funnel, latency quantiles, wire-reprint collapse rate, and Empirical-Bayes break-first ledger.`,
    `- [Sources & Dossiers](${absoluteUrl('/sources')}): full monitored registry across 103 live feeds, 95 independent desks, and 34 jurisdictions.`,
    `- [Corrections Ledger](${absoluteUrl('/corrections')}): immutable archive of captured headline edits, corrections, and retractions.`,
    `- [Methodology & Live Evals](${absoluteUrl('/methodology')}): Subjective Logic rules, cascade provenance, cryptographic receipt specs, and live eval scorecard.`,
    ...Object.values(CATEGORY_MAP).map((t) => `- [${t.displayName}](${absoluteUrl(`/${t.slug}`)}): ${t.description}`),
    '',
    '## Full Reference',
    '',
    `- [Complete AI & Developer Reference (/llms-full.txt)](${absoluteUrl('/llms-full.txt')}): full MCP 5.1.0 17-tool catalog, Ed25519 receipt spec, Rust/Go verifier usage, Cloudflare Edge Shield architecture, live source table, and today's confirmed dispatches.`,
  ];

  if (briefing?.items.length) {
    lines.push(
      '',
      `## Confirmed in the last ${briefing.window_hours} hours`,
      '',
      ...briefing.items.map(
        (item) =>
          `- [${item.title}](${absoluteUrl(`/story/${item.slug}`)}) ([.md](${absoluteUrl(`/story/${item.slug}.md`)})): ${item.independent_count} independent outlets (${item.sources.slice(0, 4).join(', ')})`
      )
    );
  }

  return new Response(lines.join('\n') + '\n', {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
    },
  });
}
