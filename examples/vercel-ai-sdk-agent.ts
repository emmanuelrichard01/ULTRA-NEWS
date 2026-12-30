/**
 * vercel-ai-sdk-agent.ts — Breaking-News Verification Agent Recipe (MCP 5.1.0 + Conflict K Gate)
 *
 * Shows how to wire Ultra News's keyless MCP 5.1.0 Streamable HTTP server
 * (`https://ultra-news-emc.koyeb.app/api/v1/mcp`) into a Vercel AI SDK (`ai`)
 * tool-calling agent while enforcing three critical journalistic guardrails:
 *
 *   1. Never treat `not_seen_on_wire` as "false" (absence from monitored RSS feeds
 *      means unobserved, never disproven).
 *   2. Check Dempster conflict mass `conflict_k` (`K >= 0.25`) BEFORE answering:
 *      when independent newsrooms actively contradict each other, automatically pull
 *      `compare_newsroom_coverage` so the LLM cites competing desks instead of
 *      hallucinating consensus.
 *   3. Collapse syndicated wire reprints (`original_reporting_count` vs `wire_reprints`)
 *      and verify `ultranews-receipt-v1` Ed25519 proofs offline when present.
 *
 * Usage with Vercel AI SDK (`npm install ai @ai-sdk/openai zod`):
 *   Pass `createUltraNewsVerificationTools(client)` directly into `generateText({ model, tools, ... })`.
 *
 * Standalone verification run (zero npm installs required on Node 22+):
 *   node examples/vercel-ai-sdk-agent.ts --self-test
 */

import {
  UltraNewsClient,
  verifyReceiptOffline,
  type ClaimVerificationResult,
  type EpistemicOpinion,
  type IssuerJwks,
} from '../sdk/typescript/src/index.ts';

/** Dempster conflict threshold above which independent desks actively contradict. */
export const ACTIVE_CONFLICT_K_THRESHOLD = 0.25;
/** Subjective Logic vacuity threshold indicating early, uncorroborated reporting. */
export const HIGH_UNCERTAINTY_U_THRESHOLD = 0.45;

export type AgentAnswerPolicy =
  | 'ANSWER_WITH_CORROBORATED_CITATIONS'
  | 'DISCLOSE_ACTIVE_CROSS_DESK_CONFLICT'
  | 'DISCLOSE_PROVISIONAL_SINGLE_OR_EARLY_SOURCE'
  | 'DISCLOSE_UNOBSERVED_ON_WIRE';

export interface EpistemicGateDecision {
  policy: AgentAnswerPolicy;
  verdict: ClaimVerificationResult['verdict'];
  expandedStatus: string;
  belief: number;
  disbelief: number;
  uncertainty: number;
  conflictK: number;
  originalOrigins: number;
  collapsedWireReprints: number;
  receiptVerified: boolean | null;
  proofHash: string | null;
  newsroomComparison: Record<string, unknown> | null;
  systemDirective: string;
}

/**
 * Evaluate a claim over MCP 5.1.0 (`check_claim_corroboration`), inspect
 * Subjective Logic `conflict_k`, escalate to `compare_newsroom_coverage` when
 * `conflict_k >= 0.25`, and verify any attached cryptographic receipt offline.
 */
export async function verifyClaimBeforeAnswering(
  claim: string,
  client = new UltraNewsClient(),
  cachedJwks?: IssuerJwks | null
): Promise<{
  verification: ClaimVerificationResult;
  gate: EpistemicGateDecision;
}> {
  // 1. Negotiate MCP 5.1.0 & call `check_claim_corroboration` via JSON-RPC 2.0.
  await client.mcpInitialize({
    clientInfo: { name: 'ultranews-vercel-ai-agent', version: '7.0.0' },
  });

  const claimRpc = await client.mcpCallTool<ClaimVerificationResult>(
    'check_claim_corroboration',
    { claim, limit: 5 }
  );
  const verification = claimRpc.structuredContent;

  const lead = verification.lead_match;
  const ind = lead?.independent_count ?? 0;
  const orig = lead?.original_reporting_count ?? ind;
  const wireReprints = lead?.wire_reprints ?? Math.max(ind - orig, 0);

  const ep: Partial<EpistemicOpinion> =
    verification.epistemic ?? lead?.epistemic ?? {};
  const belief = typeof ep.belief === 'number' ? ep.belief : 0;
  const disbelief = typeof ep.disbelief === 'number' ? ep.disbelief : 0;
  const uncertainty = typeof ep.uncertainty === 'number' ? ep.uncertainty : 1;
  const conflictK = typeof ep.conflict_k === 'number' ? ep.conflict_k : 0;

  // 2. If `conflict_k >= 0.25` (or expanded_status is disputed/contradicted),
  //    automatically pull `compare_newsroom_coverage` over MCP so the LLM sees
  //    the exact factual split rather than smoothing over a live dispute.
  let newsroomComparison: Record<string, unknown> | null = null;
  const isDisputed =
    conflictK >= ACTIVE_CONFLICT_K_THRESHOLD ||
    verification.expanded_status === 'disputed' ||
    verification.expanded_status === 'contradicted';

  if (isDisputed && lead?.slug) {
    const cmpRpc = await client.mcpCallTool<Record<string, unknown>>(
      'compare_newsroom_coverage',
      { slug: lead.slug }
    );
    if (!cmpRpc.isError) {
      newsroomComparison = cmpRpc.structuredContent;
    }
  }

  // 3. Offline Ed25519 + RFC 9162 Merkle receipt verification when present.
  let receiptVerified: boolean | null = null;
  let proofHash: string | null = verification.proof_hash ?? lead?.proof_hash ?? null;
  if (verification.verification_receipt) {
    const jwks = cachedJwks !== undefined ? cachedJwks : await client.getIssuerJwks().catch(() => null);
    const audit = await verifyReceiptOffline(verification.verification_receipt, jwks);
    receiptVerified = audit.valid;
    proofHash = audit.computedProofHash || proofHash;
  }

  // 4. Derive strict epistemic answer policy for the LLM system prompt.
  let policy: AgentAnswerPolicy;
  let systemDirective: string;

  if (verification.verdict === 'not_seen_on_wire') {
    policy = 'DISCLOSE_UNOBSERVED_ON_WIRE';
    systemDirective =
      'CRITICAL: This claim is NOT SEEN ON THE MONITORED WIRE (`not_seen_on_wire`). ' +
      'State clearly that no monitored independent newsroom or primary registry has ' +
      'reported it yet. NEVER call an unobserved claim "false" or "debunked".';
  } else if (isDisputed) {
    policy = 'DISCLOSE_ACTIVE_CROSS_DESK_CONFLICT';
    systemDirective =
      `CRITICAL: Active factual dispute across independent newsrooms (Dempster conflict_k=${conflictK.toFixed(3)} >= ${ACTIVE_CONFLICT_K_THRESHOLD}). ` +
      'Do NOT present a single consensus answer. Present the agreed baseline separately ' +
      'from the disputed figures/claims and attribute each position to its newsroom.';
  } else if (
    verification.verdict === 'single_source_unconfirmed' ||
    uncertainty >= HIGH_UNCERTAINTY_U_THRESHOLD ||
    orig < 2
  ) {
    policy = 'DISCLOSE_PROVISIONAL_SINGLE_OR_EARLY_SOURCE';
    systemDirective =
      `PROVISIONAL: Only ${orig} original reporting origin(s) observed (${wireReprints} syndicated wire reprints collapsed; uncertainty u=${uncertainty.toFixed(3)}). ` +
      'Attribute explicitly to the originating desk and note independent corroboration is pending.';
  } else {
    policy = 'ANSWER_WITH_CORROBORATED_CITATIONS';
    systemDirective =
      `CORROBORATED: Confirmed across ${orig} independent original reporting origins (${wireReprints} wire reprints collapsed; ` +
      `belief b=${belief.toFixed(3)}, conflict_k=${conflictK.toFixed(3)}). Synthesize with direct outlet citations.`;
  }

  return {
    verification,
    gate: {
      policy,
      verdict: verification.verdict,
      expandedStatus: verification.expanded_status,
      belief,
      disbelief,
      uncertainty,
      conflictK,
      originalOrigins: orig,
      collapsedWireReprints: wireReprints,
      receiptVerified,
      proofHash,
      newsroomComparison,
      systemDirective,
    },
  };
}

/**
 * Vercel AI SDK (`generateText` / `streamText`) prompt + tool wiring helper.
 *
 * Example with `ai` + `@ai-sdk/openai`:
 * ```ts
 * import { generateText } from 'ai';
 * import { openai } from '@ai-sdk/openai';
 *
 * const prepared = await buildGroundedBreakingNewsPrompt(userQuestion);
 * const { text } = await generateText({
 *   model: openai('gpt-5.2'),
 *   system: prepared.system,
 *   prompt: prepared.prompt,
 * });
 * ```
 */
export async function buildGroundedBreakingNewsPrompt(
  userClaimOrQuestion: string,
  client = new UltraNewsClient()
): Promise<{
  system: string;
  prompt: string;
  gate: EpistemicGateDecision;
}> {
  const { verification, gate } = await verifyClaimBeforeAnswering(
    userClaimOrQuestion,
    client
  );

  const system = [
    'You are a computational journalism research analyst grounded strictly in Ultra News Wire Room evidence.',
    gate.systemDirective,
    verification.syndication_warning
      ? `Syndication alert: ${verification.syndication_warning}`
      : '',
    gate.proofHash
      ? `Include cryptographic citation hash sha256:${gate.proofHash.slice(0, 16)}… in your footnote.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const prompt = JSON.stringify(
    {
      question: userClaimOrQuestion,
      epistemic_gate: gate,
      wire_verification: verification,
    },
    null,
    2
  );

  return { system, prompt, gate };
}

// ============================================================================
// Built-in Self-Test (`node examples/vercel-ai-sdk-agent.ts --self-test`)
// ============================================================================

async function runSelfTest(): Promise<void> {
  let rpcCalls = 0;
  const mockClient = new UltraNewsClient({
    baseUrl: 'https://ultra-news-emc.koyeb.app',
    fetch: async (_input, init) => {
      rpcCalls += 1;
      const body = JSON.parse(String(init?.body || '{}')) as {
        id: number;
        method: string;
        params?: { name?: string; arguments?: Record<string, unknown> };
      };

      if (body.method === 'initialize') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              protocolVersion: '2026-07-28',
              serverInfo: { name: 'ultra-news', version: '5.1.0' },
              capabilities: { tools: { listChanged: false } },
            },
          }),
          { status: 200, headers: { 'MCP-Protocol-Version': '2026-07-28' } }
        );
      }

      if (body.method === 'tools/call' && body.params?.name === 'check_claim_corroboration') {
        const resultPayload: ClaimVerificationResult = {
          claim: String(body.params.arguments?.claim || ''),
          generated_at: '2026-12-29T19:00:00Z',
          verdict: 'developing',
          expanded_status: 'disputed',
          evidence_strength: 'moderate',
          coverage_completeness: 'broad',
          freshness: 'breaking',
          sensitive_category: null,
          sources_incomplete: false,
          note: 'Independent newsrooms report conflicting casualty figures.',
          syndication_warning: '4 syndicated wire reprints collapsed to 1 reporting origin.',
          sub_claims: [],
          limitations: [],
          methodology_version: 'evidence-graph-v1',
          epistemic: {
            belief: 0.44,
            disbelief: 0.34,
            uncertainty: 0.22,
            conflict_k: 0.33,
            effective_origins: 3.0,
            projected_probability: 0.55,
            label: 'Contested across independent desks',
          },
          lead_match: {
            slug: 'port-terminal-incident-figures',
            title: 'Desks report conflicting figures after port terminal fire',
            status: 'developing',
            independent_count: 7,
            original_reporting_count: 3,
            wire_reprints: 4,
          },
          related_matches: [],
        };
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(resultPayload) }],
              structuredContent: resultPayload,
              isError: false,
            },
          }),
          { status: 200 }
        );
      }

      if (body.method === 'tools/call' && body.params?.name === 'compare_newsroom_coverage') {
        const comparison = {
          story_slug: 'port-terminal-incident-figures',
          agreed_facts: [{ fact: 'Emergency crews contained fire at Berth 4', outlet_count: 3 }],
          differing_details: [
            { detail: 'Port authority says 0 injuries; local union desk reports 6 hospitalized', kind: 'numeric_conflict' },
          ],
        };
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(comparison) }],
              structuredContent: comparison,
              isError: false,
            },
          }),
          { status: 200 }
        );
      }

      return new Response('Not found', { status: 404 });
    },
  });

  const { gate } = await buildGroundedBreakingNewsPrompt(
    'How many people were injured in the Berth 4 port terminal fire?',
    mockClient
  );

  if (gate.policy !== 'DISCLOSE_ACTIVE_CROSS_DESK_CONFLICT') {
    throw new Error(`Expected DISCLOSE_ACTIVE_CROSS_DESK_CONFLICT, got ${gate.policy}`);
  }
  if (!gate.newsroomComparison || rpcCalls !== 3) {
    throw new Error('Expected automatic compare_newsroom_coverage escalation when conflict_k >= 0.25');
  }
  console.log(
    `[PASS] MCP 5.1.0 agent detected conflict_k=${gate.conflictK.toFixed(2)}, ` +
      `collapsed ${gate.collapsedWireReprints} wire reprints, and escalated to compare_newsroom_coverage.`
  );
}

const proc = (globalThis as unknown as { process?: { argv?: string[] } }).process;
if (proc?.argv?.includes('--self-test')) {
  runSelfTest().catch((err) => {
    console.error(err);
    throw err;
  });
}
