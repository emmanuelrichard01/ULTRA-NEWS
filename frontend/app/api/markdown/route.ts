import { NextRequest } from 'next/server';

import {
  BROWSER_API_URL,
  fetchBriefing,
  fetchLeadStories,
  fetchMethodology,
  fetchStory,
  fetchTrackRecord,
} from '@/lib/api';
import { absoluteUrl } from '@/lib/site';
import type { LatencyQuantiles } from '@/lib/types';

const PUBLIC_API_BASE = BROWSER_API_URL;
const DEFAULT_ISSUER_JWKS_PATH = '/api/v1/.well-known/ultranews-issuer.json';

function mdResponse(body: string, cacheSeconds = 120, status = 200): Response {
  return new Response(body.endsWith('\n') ? body : `${body}\n`, {
    status,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}, stale-while-revalidate=300`,
      Vary: 'Accept',
      'X-Robots-Tag': 'noindex',
    },
  });
}

function fmtMinutes(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 10) / 10;
  return `${rounded}m`;
}

function fmtQuantilesLine(label: string, q: LatencyQuantiles | undefined): string {
  if (!q || q.sample_size === 0) {
    return `- **${label}:** — (n=0)`;
  }
  return `- **${label}:** p25 ${fmtMinutes(q.p25)} · median (p50) ${fmtMinutes(q.p50)} · p75 ${fmtMinutes(q.p75)} · p90 ${fmtMinutes(q.p90)} (n=${q.sample_size})`;
}

async function renderStoryMarkdown(slug: string): Promise<Response> {
  const story = await fetchStory(slug);
  if (!story) {
    return mdResponse(`# Story not found\n\nNo story matches \`${slug}\` on Ultra News.\n`, 30, 404);
  }

  const orig = story.original_reporting_count ?? story.independent_count;
  const reprints =
    story.cascade?.collapsed_wire_count ??
    story.wire_reprints ??
    Math.max(story.independent_count - orig, 0);
  const brief = story.ai_summary;
  const articles = story.articles ?? [];
  const claims = story.claims ?? [];
  const proofHash = story.proof_hash || story.verification_receipt?.proof_hash || null;
  const rawJwksUrl =
    story.verification_receipt?.issuer_jwks_url || DEFAULT_ISSUER_JWKS_PATH;
  const issuerJwksUrl = rawJwksUrl.startsWith('http')
    ? rawJwksUrl
    : `${PUBLIC_API_BASE}${rawJwksUrl}`;

  const lines: string[] = [
    `# ${story.title}`,
    '',
    `- **Canonical URL:** ${absoluteUrl(`/story/${story.slug}`)}`,
    `- **Status:** \`${story.status}\` (${story.independent_count} independent publishers · ${orig} original reporting origins · ${reprints} wire reprints collapsed · ${story.source_count} total articles)`,
    `- **First seen:** ${story.first_seen_at}`,
    `- **Last updated:** ${story.last_updated_at}`,
    `- **Methodology:** \`${story.methodology_version || 'evidence-graph-v1'}\` (Corroboration measures independent newsroom agreement, not absolute truth.)`,
  ];

  if (story.epistemic) {
    const ep = story.epistemic;
    lines.push(
      `- **Epistemic opinion (Subjective Logic):** \`b=${ep.belief.toFixed(3)}, d=${ep.disbelief.toFixed(3)}, u=${ep.uncertainty.toFixed(3)}, K=${ep.conflict_k.toFixed(3)}\` (${ep.label || 'Subjective Logic'} · ${ep.effective_origins.toFixed(1)} effective origins · projected E=${ep.projected_probability.toFixed(3)})`
    );
  }

  if (proofHash) {
    lines.push(`- **Proof hash (\`SHA-256\`):** \`${proofHash}\``);
  }
  lines.push(
    `- **Ed25519 Verification Receipt (\`ultranews-receipt-v1\`):** \`${PUBLIC_API_BASE}/api/v1/stories/${story.slug}/receipt\``
  );
  lines.push(
    `- **Issuer JWKS (\`/.well-known/ultranews-issuer.json\`):** \`${issuerJwksUrl}\``
  );

  if (story.storyline) {
    lines.push(
      `- **Parent Storyline:** [${story.storyline.title}](${absoluteUrl(`/storyline/${story.storyline.slug}`)}) (${story.storyline.story_count} linked atomic stories)`
    );
  }

  const lead = brief?.consensus_lead || story.summary;
  if (lead) {
    lines.push('', '## Consensus Lead', '', lead);
  }

  if (brief?.key_facts?.length) {
    lines.push('', '## Key Attributed Facts', '');
    for (const f of brief.key_facts) {
      const cites = f.sources?.length ? ` *(${f.sources.join(', ')})*` : '';
      lines.push(`- ${f.fact}${cites}`);
    }
  }

  if (claims.length > 0) {
    lines.push('', '## Claim-Level Evidence Ledger', '');
    for (const c of claims) {
      const badge = c.expanded_status !== c.status ? `${c.status} / ${c.expanded_status}` : c.status;
      const primaryNote = c.primary_source_only ? ' · official/primary attribution only' : '';
      const epNote = c.epistemic
        ? ` · \`b=${c.epistemic.belief.toFixed(2)}, d=${c.epistemic.disbelief.toFixed(2)}, u=${c.epistemic.uncertainty.toFixed(2)}, K=${c.epistemic.conflict_k.toFixed(2)}\``
        : '';
      lines.push(
        `- **[\`${badge}\`]** (${c.independence_group_count} origins · ${c.evidence_strength}${primaryNote}${epNote}) ${c.claim_text}`
      );
    }
  }

  if (brief?.discrepancies?.length) {
    lines.push('', '## Where Newsrooms Disagree', '');
    for (const d of brief.discrepancies) {
      lines.push(`- ${d}`);
    }
  }

  if (brief?.open_questions?.length) {
    lines.push('', '## Open Questions', '');
    for (const q of brief.open_questions) {
      lines.push(`- ${q}`);
    }
  }

  if (articles.length > 0) {
    lines.push('', '## Contributing Reporting (Chronological)', '');
    const sorted = [...articles].sort(
      (a, b) => new Date(a.published_date).getTime() - new Date(b.published_date).getTime()
    );
    for (const a of sorted) {
      const syn = a.is_syndicated
        ? ` [wire reprint${a.wire_credit ? `: ${a.wire_credit}` : ''}]`
        : ' [original]';
      lines.push(`- **${a.source.name}**${syn} (${a.published_date}): [${a.title}](${a.url})`);
    }
  }

  lines.push(
    '',
    '---',
    `Machine-readable JSON: \`${PUBLIC_API_BASE}/api/v1/stories/${story.slug}\` · Trajectory: \`${PUBLIC_API_BASE}/api/v1/stories/${story.slug}/trajectory\` · Receipt: \`${PUBLIC_API_BASE}/api/v1/stories/${story.slug}/receipt\` · Verify offline with Rust \`ultranews-proof\` or Go \`wirectl\` against \`${issuerJwksUrl}\` · MCP 5.1.0 (\`2026-07-28\`, 17 tools · 7 resources · 5 prompts): \`${PUBLIC_API_BASE}/api/v1/mcp\``
  );

  return mdResponse(lines.join('\n'), 180);
}

async function renderBriefingMarkdown(region: string): Promise<Response> {
  const briefing = await fetchBriefing({ region: region || 'global' });
  if (!briefing || !briefing.items?.length) {
    return mdResponse('# Ultra News — The Briefing\n\nNo corroborated stories available in this window.\n', 60);
  }

  const lines: string[] = [
    `# Ultra News — The Briefing (${region || 'global'})`,
    '',
    `- **Generated:** ${briefing.generated_at}`,
    `- **Window:** Last ${briefing.window_hours} hours`,
    `- **Monitored corpus:** 103 live feeds · 95 independent desks · 34 jurisdictions`,
    `- **Confirmed stories:** ${briefing.items.length} (≥2 independent reporting origins each)`,
    `- **Canonical URL:** ${absoluteUrl('/briefing')}`,
    '',
    '## Overview',
    '',
    briefing.overview,
    '',
    '## Confirmed Dispatches',
    '',
  ];

  for (const item of briefing.items) {
    lines.push(`### ${item.n}. ${item.title}`);
    lines.push(
      `- **Outlets:** ${item.independent_count} independent newsrooms (${item.sources.join(', ')})`
    );
    lines.push(
      `- **Dossier:** ${absoluteUrl(`/story/${item.slug}`)} (Markdown: ${absoluteUrl(`/story/${item.slug}.md`)})`
    );
    if (item.line) {
      lines.push(`- **Brief:** ${item.line}`);
    }
    lines.push('');
  }

  lines.push(
    `---\nMCP 5.1.0 (\`2026-07-28\`, 17 tools · 7 resources · 5 prompts): \`${PUBLIC_API_BASE}/api/v1/mcp\` · Ed25519 Issuer JWKS: \`${PUBLIC_API_BASE}${DEFAULT_ISSUER_JWKS_PATH}\``
  );
  return mdResponse(lines.join('\n'), 180);
}

async function renderWireMarkdown(): Promise<Response> {
  const [leads, briefing] = await Promise.all([
    fetchLeadStories({ limit: 15 }),
    fetchBriefing(),
  ]);

  const lines: string[] = [
    '# Ultra News — Corroborated Global Wire',
    '',
    '> Global news grouped by event and weighed by independent newsrooms across 103 live feeds, 95 independent desks, and 34 jurisdictions. Syndicated wire reprints collapse to their original desk; every claim links to its source and carries Subjective Logic (b, d, u, K) opinions and Ed25519 verification receipts.',
    '',
    `- **Site:** ${absoluteUrl('/')}`,
    `- **MCP 5.1.0 (\`2026-07-28\`, 17 tools · 7 resources · 5 prompts):** \`${PUBLIC_API_BASE}/api/v1/mcp\``,
    `- **Ed25519 Receipts & Issuer JWKS:** \`${PUBLIC_API_BASE}${DEFAULT_ISSUER_JWKS_PATH}\` (also \`/.well-known/ultranews-issuer.json\`) · Offline verifiers: Rust \`ultranews-proof\` & Go \`wirectl\` · Cloudflare Edge Shield`,
    `- **AI reference:** ${absoluteUrl('/llms.txt')} · ${absoluteUrl('/llms-full.txt')}`,
    '',
  ];

  if (briefing?.overview) {
    lines.push('## Today’s Briefing Overview', '', briefing.overview, '');
  }

  if (leads.length > 0) {
    lines.push('## Top Corroborated Stories Right Now', '');
    for (const s of leads) {
      const orig = s.original_reporting_count ?? s.independent_count;
      const epTag = s.epistemic
        ? ` · \`b=${s.epistemic.belief.toFixed(2)}, d=${s.epistemic.disbelief.toFixed(2)}, u=${s.epistemic.uncertainty.toFixed(2)}, K=${s.epistemic.conflict_k.toFixed(2)}\``
        : '';
      const proofTag = s.proof_hash ? ` · \`sha256:${s.proof_hash.slice(0, 10)}…\`` : '';
      lines.push(
        `- **[${s.title}](${absoluteUrl(`/story/${s.slug}`)})** — ${s.independent_count} independent outlets (${orig} original) · \`${s.status}\`${epTag}${proofTag} · [Markdown](${absoluteUrl(`/story/${s.slug}.md`)})`
      );
    }
  }

  return mdResponse(lines.join('\n'), 60);
}

async function renderTrackRecordMarkdown(
  daysParam: string,
  regionParam: string,
  minSampleParam: string
): Promise<Response> {
  const validDays = ['7', '30', '90'].includes(daysParam) ? Number(daysParam) : 30;
  const region = (regionParam || 'global').trim().toLowerCase() || 'global';
  const parsedMinSample = Number.parseInt(minSampleParam || '5', 10);
  const minSample = Number.isFinite(parsedMinSample)
    ? Math.max(1, Math.min(50, parsedMinSample))
    : 5;

  const data = await fetchTrackRecord(validDays, region, minSample);
  if (!data) {
    return mdResponse(
      '# Ultra News — Public Track Record\n\nTrack record temporarily unavailable.\n',
      60,
      503
    );
  }

  const { funnel, latency, publishers, recent_transitions } = data;
  const medianConfirm =
    latency?.confirm_minutes?.p50 ?? funnel.median_minutes_to_confirm ?? null;
  const medianCorroborate =
    latency?.corroborate_minutes?.p50 ?? funnel.median_minutes_to_corroborate ?? null;

  const lines: string[] = [
    `# Ultra News — Public Corroboration Track Record (${data.window_days}-Day Rolling · ${data.region})`,
    '',
    `- **Canonical URL:** ${absoluteUrl('/track-record')}`,
    `- **Generated:** ${data.generated_at}`,
    `- **Methodology:** \`${data.methodology_version}\``,
    `- **Monitored corpus:** 103 live feeds · 95 independent desks · 34 jurisdictions`,
    `- **Epistemic sample-size guard:** \`n >= ${data.min_sample}\` (Empirical-Bayes shrinkage \`tau = 15\`, Wilson 95% CI)`,
    '',
    '## Corroboration Funnel',
    '',
    `- **Total stories tracked:** ${funnel.total_stories}`,
    `- **Single-source wire reports:** ${funnel.single_source_count}`,
    `- **Confirmed (2+ independent origins):** ${funnel.confirmed_count} (${funnel.confirmed_conversion_pct}%)`,
    `- **Corroborated (3+ independent origins):** ${funnel.corroborated_count} (${funnel.corroborated_conversion_pct}%)`,
    `- **Wire reprint collapse share:** ${funnel.wire_reprint_share_pct}%`,
    `- **Primary-source backed:** ${funnel.primary_backed_count} (${funnel.primary_backed_pct}%)`,
    `- **Post-corroboration stability:** ${funnel.post_corroboration_stability_pct}%`,
    `- **Disputed stories:** ${funnel.disputed_stories_count} · **Corrections logged:** ${funnel.corrections_logged_count}`,
    '',
    '## Confirmation & Corroboration Latency Quantiles',
    '',
    fmtQuantilesLine('Time to confirm (2nd independent desk)', latency?.confirm_minutes),
    fmtQuantilesLine('Time to corroborate (3rd independent desk)', latency?.corroborate_minutes),
    `- **Summary medians:** confirm ${fmtMinutes(medianConfirm)} · corroborate ${fmtMinutes(medianCorroborate)}`,
    '',
    '## Publisher Break-First Confirmation Ledger',
    '',
    '| Publisher | Region | Broken First | Confirmed (2+) | Corroborated (3+) | Empirical-Bayes Rate | Wilson 95% CI | Raw Rate | Median Lead | Originality | Corrections / Retractions |',
    '|---|---|---:|---:|---:|---:|---|---:|---:|---:|---:|',
    ...publishers.slice(0, 40).map((p) => {
      const label = (p.name || p.publisher_domain).replace(/\|/g, '/');
      const ci =
        p.wilson_ci_low !== null && p.wilson_ci_high !== null
          ? `${p.wilson_ci_low.toFixed(1)}%–${p.wilson_ci_high.toFixed(1)}%`
          : '—';
      const rawRate = p.low_sample
        ? `low sample (n<${data.min_sample})`
        : p.break_first_confirmation_rate !== null
          ? `${p.break_first_confirmation_rate.toFixed(1)}%`
          : '—';
      return `| ${label} | ${p.region} | ${p.broken_first_total} | ${p.broken_first_confirmed} | ${p.broken_first_corroborated} | ${p.eb_confirmation_rate.toFixed(1)}% | ${ci} | ${rawRate} | ${fmtMinutes(p.median_lead_minutes)} | ${p.original_reporting_rate.toFixed(0)}% | ${p.correction_count} / ${p.retraction_count} |`;
    }),
  ];

  if (recent_transitions.length > 0) {
    lines.push('', '## Recent Corroboration Lifecycle Transitions', '');
    for (const tr of recent_transitions.slice(0, 10)) {
      const outlet = tr.trigger_outlet || tr.trigger_domain || 'wire';
      lines.push(
        `- **[\`${tr.event_type}\`]** [${tr.story_title}](${absoluteUrl(`/story/${tr.story_slug}`)}) — ${tr.independent_count} independent (${tr.original_reporting_count} orig) · \`b=${tr.belief.toFixed(2)}, K=${tr.conflict_k.toFixed(2)}\` · via ${outlet} (${tr.created_at})`
      );
    }
  }

  if (data.disclaimer) {
    lines.push('', `> ${data.disclaimer}`);
  }

  lines.push(
    '',
    '---',
    `Machine-readable JSON: \`${PUBLIC_API_BASE}/api/v1/track-record?days=${data.window_days}&region=${data.region}&min_sample=${data.min_sample}\` · MCP 5.1.0 (\`2026-07-28\`, 17 tools · 7 resources · 5 prompts): \`${PUBLIC_API_BASE}/api/v1/mcp\``
  );

  return mdResponse(lines.join('\n'), 300);
}

async function renderMethodologyMarkdown(): Promise<Response> {
  const method = await fetchMethodology();
  if (!method) {
    return mdResponse('# Ultra News — Methodology\n\nMethodology unavailable.\n', 60, 503);
  }

  const lines: string[] = [
    `# Ultra News — Verification Methodology (${method.methodology_version})`,
    '',
    `- **Monitored corpus:** 103 live feeds · 95 independent desks · 34 jurisdictions`,
    `- **Epistemic model:** Hierarchical Subjective Logic \`(b, d, u, K)\` with Averaging Belief Fusion (intra-group) and Cumulative Belief Fusion (inter-group) plus unnormalized binary Dempster conflict mass \`K\``,
    `- **Cryptographic receipts:** \`ultranews-receipt-v1\` (RFC 8785 JCS + RFC 9162 domain-separated SHA-256 Merkle + Ed25519) pinned to \`${PUBLIC_API_BASE}${DEFAULT_ISSUER_JWKS_PATH}\` (also \`/.well-known/ultranews-issuer.json\`), verifiable offline in-browser, at Cloudflare Edge Shield, or via Rust \`ultranews-proof\` and Go \`wirectl\``,
    `- **MCP 5.1.0 (\`2026-07-28\`):** 17 tools · 7 resources · 5 prompts at \`${PUBLIC_API_BASE}/api/v1/mcp\``,
    '',
    '## Five Epistemic Commitments',
    '',
    ...(method.editorial_principles || []).map((p: string, i: number) => `${i + 1}. ${p}`),
    '',
    '## Legacy Claim Statuses',
    '',
    ...Object.entries(method.legacy_claim_statuses || {}).map(([k, v]) => `- **\`${k}\`**: ${v}`),
    '',
    '## Expanded Evidence Statuses',
    '',
    ...Object.entries(method.expanded_claim_statuses || {}).map(([k, v]) => `- **\`${k}\`**: ${v}`),
    '',
    '## Known Limitations',
    '',
    ...(method.known_limitations || []).map((l: string) => `- ${l}`),
  ];

  return mdResponse(lines.join('\n'), 600);
}

export async function GET(request: NextRequest) {
  const path = request.nextUrl.searchParams.get('path') || '/';
  const region = request.nextUrl.searchParams.get('region') || 'global';
  const days = request.nextUrl.searchParams.get('days') || '30';
  const minSample = request.nextUrl.searchParams.get('min_sample') || '5';

  if (path === '/' || path === '') {
    return renderWireMarkdown();
  }
  if (path === '/briefing') {
    return renderBriefingMarkdown(region);
  }
  if (path === '/track-record') {
    return renderTrackRecordMarkdown(days, region, minSample);
  }
  if (path === '/methodology') {
    return renderMethodologyMarkdown();
  }
  const storyMatch = path.match(/^\/story\/([a-z0-9][a-z0-9-]{0,199})$/i);
  if (storyMatch) {
    return renderStoryMarkdown(storyMatch[1]);
  }

  return mdResponse(`# Not Found\n\nNo Markdown view is configured for \`${path}\`.\n`, 30, 404);
}
