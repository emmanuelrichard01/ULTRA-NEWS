"use client";

import { useCallback, useId, useState, type KeyboardEvent } from 'react';

/**
 * MethodologyBlueprint — Apple-accessory-style monochrome technical specification
 * drawing (`dimensional-drawing` discipline) for Ultra News V7.
 *
 * Pure SVG architectural drawing sheet (`0.7px` dimension lines, `0.55px`
 * extension lines, `45°` diagonal SVG hatch for quarantine/collapse/uncertainty
 * zones, `paint-order: stroke` knockouts, boxed callouts `[1]..[6]`, `2.0:1`
 * detail views, and right-hand variable/formula tables) with full light &
 * darkroom parity. Selecting any stage `[1]..[6]` highlights its assembly on the
 * drawing and inspects its exact mathematical formula, failure-mode guard, and
 * Neon 512 MB / Koyeb 512 MB resource budget below.
 */

interface PipelineStageSpec {
  n: 1 | 2 | 3 | 4 | 5 | 6;
  code: string;
  shortLabel: string;
  title: string;
  modulePath: string;
  x: number;
  w: number;
  dimCode: string;
  slotTop: string;
  slotMid: string;
  hatchZoneLabel: string;
  formulaTitle: string;
  formulaLines: string[];
  formulaNote: string;
  guardTitle: string;
  guardDetail: string;
  budgetTitle: string;
  budgetMetrics: { label: string; value: string }[];
  budgetNote: string;
}

const STAGES: ReadonlyArray<PipelineStageSpec> = [
  {
    n: 1,
    code: 'P1',
    shortLabel: 'Ingest & SSRF',
    title: '103-Feed Ingest & SSRF Guard',
    modulePath: 'core/source_registry.py · core/services/scraper.py · core/url_safety.py',
    x: 42,
    w: 174,
    dimCode: 'P1 · N_F=103',
    slotTop: 'STREAM GET · B_MAX',
    slotMid: 'SHARED LXML DOM ×1',
    hatchZoneLabel: 'SSRF / STALE DROP',
    formulaTitle: 'Streamed Byte-Cutoff & Freshness Gate',
    formulaLines: [
      'N_F = 103 feeds -> N_D = 95 desks -> N_J = 34 jurisdictions',
      'accept(u) <=> scheme in {https} & ip(dns(u)) not_in Private_RFC1918 U LinkLocal_169.254',
      'age_days(feed) = (t_now - max_e(pubDate_e)) / 86400 <= T_MAX (30d)',
    ],
    formulaNote:
      'Socket-level post-DNS IP inspection blocks loopback, RFC 1918, CGNAT, and cloud-metadata (169.254.169.254) rebinding; chunked streaming aborts above B_MAX = 4 MB.',
    guardTitle: 'Frozen-Feed & Triple-DOM OOM Guard',
    guardDetail:
      'Catches HTTP-200 frozen RSS feeds whose newest entry exceeds T_MAX = 30 days, strips UTM/tracking query parameters into deterministic canonical URLs, and parses one shared lxml tree across OG image, video, and article extraction instead of three full HTML DOM allocations.',
    budgetTitle: 'Neon & Koyeb Envelope · Stage [1]',
    budgetMetrics: [
      { label: 'Stream cutoff B_MAX', value: '4.0 MB / doc' },
      { label: 'Article.content duplication', value: '0 B (eliminated)' },
      { label: 'RawDocument retention', value: '3 days (~17.5 MB)' },
    ],
    budgetNote:
      'Writing full HTML solely to RawDocument (3-day hot window) eliminates ~283 MB of duplicate TOAST bloat on Neon 512 MB.',
  },
  {
    n: 2,
    code: 'P2',
    shortLabel: 'Event Resolution',
    title: 'V6 Hybrid Event Resolution',
    modulePath: 'core/clustering.py · core/event_verifier.py · core/reconciliation.py',
    x: 230,
    w: 174,
    dimCode: 'P2 · D_VEC=384',
    slotTop: 'HNSW 384D + GIN FTS',
    slotMid: 'ONNX RERANK · T=2',
    hatchZoneLabel: 'DIGEST / RECAP ISO',
    formulaTitle: 'Dual-Channel Recall & Complete-Linkage Reconciliation',
    formulaLines: [
      'S_recall(a, C) = max(cos_HNSW(e_a, E_C), BM25_GIN(q_a, C))',
      'P_same(a, b) = Calibrator(CrossEncoder_ONNX(a, b), entity_overlap, dt)',
      'merge(C_1, C_2) <=> min_{(i in C_1, j in C_2)} P_same(i, j) >= tau_link',
    ],
    formulaNote:
      'Separates atomic breaking events (Story) from multi-day developing sagas (Storyline) so claim ledgers never mix distinct incidents.',
    guardTitle: 'High-Cosine Distinct-Incident & Digest Guard',
    guardDetail:
      'Content-class hygiene isolates daily roundups, live blogs, and opinion columns before clustering. Stage-2 verification blocks high-similarity distinct events (e.g., two separate earthquakes at 0.78 cosine similarity) from falsely merging into one corroborated story.',
    budgetTitle: 'Neon & Koyeb Envelope · Stage [2]',
    budgetMetrics: [
      { label: 'ONNX thread arena', value: 'threads = 2 (bounded)' },
      { label: 'Active vector window', value: '14 days (~71.5 MB)' },
      { label: 'Archived vector prune', value: '>90d nulled + VACUUM' },
    ],
    budgetNote:
      'Capping FastEmbed ONNX threads=2 prevents AnyIO worker-thread arena multiplication inside Koyeb’s 512 MB RAM ceiling.',
  },
  {
    n: 3,
    code: 'P3',
    shortLabel: 'Cascade DAG',
    title: 'Directed Cascade DAG',
    modulePath: 'core/cascade.py · core/syndication.py',
    x: 418,
    w: 174,
    dimCode: 'P3 · δ=15m',
    slotTop: 'ATTR + HREF GAZETTEER',
    slotMid: 'QUOTE-STRIP 5-GRAM',
    hatchZoneLabel: 'WIRE POOL C>=0.55',
    formulaTitle: 'Quote-Stripped Asymmetric 5-Gram Containment & Attribution DAG',
    formulaLines: [
      'v_clean = strip_direct_quotes_and_datelines(v)',
      'C(v_j subseteq v_i) = |S_5(v_j) cap S_5(v_i)| / max(1, |S_5(v_j)|)  for t_i <= t_j + delta',
      'role(v_j) = wire_copy (C>=0.55) | citation (attr or 0.25<=C<0.55) | independent',
    ],
    formulaNote:
      'Reconstructs true scoop origin, independent corroborators, attributed secondary pickups, shared parent-org siblings, and virtual external origins (ext:<slug>).',
    guardTitle: 'Press-Release Quote & Unmonitored Scoop Guard',
    guardDetail:
      'Stripping verbatim quotation marks ("…") before shingling ensures two reporters quoting the same central-bank communiqué are never misclassified as wire plagiarists. Explicit attribution ("first reported by WSJ") overrides feed clock skew (δ = 15m) and creates an ext:<slug> root so secondary pickups never win break-first credit.',
    budgetTitle: 'Neon & Koyeb Envelope · Stage [3]',
    budgetMetrics: [
      { label: 'Compute cost (0 LLM)', value: '< 2.0 ms / cluster' },
      { label: 'Article role columns', value: '26 B / row (no FK idx)' },
      { label: 'Story.cascade_dag JSON', value: '~700 B (2+ stories only)' },
    ],
    budgetNote:
      'Runs deterministically in Python while RawDocument is hot; omits redundant foreign-key indexes on cascade_parent_id.',
  },
  {
    n: 4,
    code: 'P4',
    shortLabel: 'Subjective Logic',
    title: 'Subjective Logic (b, d, u, K)',
    modulePath: 'core/services/epistemics.py · core/services/evidence.py',
    x: 606,
    w: 174,
    dimCode: 'P4 · W=2.0',
    slotTop: 'ABF (DEP) -> CBF (IND)',
    slotMid: 'SIMPLEX b + d + u = 1',
    hatchZoneLabel: 'VACUITY u · NOTCH K',
    formulaTitle: 'Shafer-Discounted ABF/CBF & Unnormalized Dempster Conflict K',
    formulaLines: [
      'alpha_i = alpha_class * alpha_cascade * alpha_org * alpha_rel,  alpha_org(k) = 0.25 / 2^(k-2)',
      'CBF(G): R = sum_g r_g, S = sum_g s_g => b = R/(R+S+W), d = S/(R+S+W), u = W/(R+S+W)',
      'K = 1 - [ prod_g(b_g + u_g) + prod_g(d_g + u_g) - prod_g(u_g) ]   (W = 2.0, a_0 = 0.5)',
    ],
    formulaNote:
      'Intra-group dependent sources fuse via idempotent Averaging Belief Fusion (ABF); independent groups fuse via Cumulative Belief Fusion (CBF). Conflict K is never divided away.',
    guardTitle: '50-Reprint Idempotency, Zadeh Conflict & Scoped Negation Guard',
    guardDetail:
      'Under ABF, 50 syndicated AP wire reprints leave uncertainty u unchanged. Single non-primary origins are capped at b <= 0.55 (u >= 0.45). Scoped contradiction requires shared subject/entity alignment or disjoint numeric intervals, preventing "suspect denied charges" from falsely contradicting "suspect arrested".',
    budgetTitle: 'Neon & Koyeb Envelope · Stage [4]',
    budgetMetrics: [
      { label: 'Compute cost (0 LLM)', value: '< 0.1 ms / story' },
      { label: 'Story + Claim columns', value: '5 floats = 40 B / row' },
      { label: 'Dispute threshold K_DIS', value: 'K >= 0.25 -> disputed' },
    ],
    budgetNote:
      'Scalar float columns on Story and StoryClaim serialize into list/dossier payloads with zero extra SQL joins.',
  },
  {
    n: 5,
    code: 'P5',
    shortLabel: 'Framing JSD',
    title: 'Length-Guarded Framing JSD',
    modulePath: 'core/services/framing.py',
    x: 794,
    w: 174,
    dimCode: 'P5 · W_L=80w',
    slotTop: '80W LEAD / 200W BODY',
    slotMid: 'JSD_2 + NUM INTERVAL',
    hatchZoneLabel: 'PAYWALL N/A GUARD',
    formulaTitle: 'Entity-Salience Base-2 JSD, Numeric Spread & Hedging Index',
    formulaLines: [
      'w(e, a) = sum_m ( 3.0 * I[headline] + 1 / log_2(2 + sent_idx(m)) ) -> P_a(e)',
      'JSD_2(P_a || M) = 0.5 * KL_2(P_a || (P_a+M)/2) + 0.5 * KL_2(M || (P_a+M)/2) in [0, 1]',
      'Delta_Q = (v_max - v_min) / v_max > 0.15 (disjoint),  eta = (H - A) / (H + A + 1)',
    ],
    formulaNote:
      'Measures auditable entity foregrounding/omission, regional framing divergence, unit-normalized quantitative clashes, and hedging spread without partisan left/right labels.',
    guardTitle: 'Paywall Excerpt-Asymmetry Guard (80w / 200w Split)',
    guardDetail:
      'Universal comparison runs strictly on a length-matched window (headline + first 80 words). Full-body omission runs only across desks with >= 200 body words; snippet-only / skip_deep_fetch feeds are marked not_comparable so paywalls never generate false editorial omission accusations.',
    budgetTitle: 'Neon & Koyeb Envelope · Stage [5]',
    budgetMetrics: [
      { label: 'Compute cost (0 LLM)', value: '< 4.0 ms / cluster' },
      { label: 'Story.framing_matrix', value: '~1.5 KB (2+ stories)' },
      { label: 'Archive compaction', value: 'Pruned >90d (~5 MB/yr)' },
    ],
    budgetNote:
      'Precomputed in batch while RawDocument exists; served via O(1) indexed story read with .defer("content", "embedding").',
  },
  {
    n: 6,
    code: 'P6',
    shortLabel: 'Merkle Receipt',
    title: 'Ed25519 + RFC 9162 Merkle Receipt',
    modulePath: 'core/services/crypto_receipt.py · lib/cryptoVerify.ts · rust/ultranews-proof',
    x: 982,
    w: 174,
    dimCode: 'P6 · RFC9162',
    slotTop: '0x00 JCS -> 0x01 TREE',
    slotMid: 'ED25519 + OKP JWKS',
    hatchZoneLabel: 'DEGRADED SRC LEAF',
    formulaTitle: 'RFC 8785 JCS + RFC 9162 Split-Promote Merkle + Ed25519',
    formulaLines: [
      'H_leaf = SHA256(0x00 || UTF8(JCS({kind, id, data}))),  H_node = SHA256(0x01 || L || R)',
      'MTH(L[0..n]) = SHA256(0x01 || MTH(L[0..k]) || MTH(L[k..n])),  k = 2^(floor(log2(n-1)))',
      'proof_hash = SHA256(UTF8(JCS(payload))),  sig = Ed25519.Sign(UTF8(JCS(payload)))',
    ],
    formulaNote:
      'Verifiable 100% offline in WebCrypto, Rust (ultranews-proof), Go (wirectl), Python, and TypeScript against /.well-known/ultranews-issuer.json.',
    guardTitle: 'Second-Preimage & Negative-Coverage Attestation Guard',
    guardDetail:
      'RFC 9162 0x00/0x01 domain separation and largest-power-of-2 split-promote (no duplicate-last odd leaf) prevent Merkle tree-height Forgery. Committing coverage_health.degraded_sources inside both a Merkle leaf and signed payload proves which feeds were unreachable at evaluation time.',
    budgetTitle: 'Neon & Koyeb Envelope · Stage [6]',
    budgetMetrics: [
      { label: 'Sign / verify CPU', value: '< 0.5 ms · 0 DB queries' },
      { label: 'Story.proof_hash', value: '64-char hex (65 B / row)' },
      { label: 'Key derivation', value: 'Ed25519 PEM or HKDF-SHA256' },
    ],
    budgetNote:
      'Stateless POST /api/v1/receipts/verify and browser WebCrypto subtle.verify require zero database round-trips.',
  },
];

const TABLE_CORPUS: ReadonlyArray<[string, string, string]> = [
  ['N_F', 'active-feeds', '103'],
  ['N_D', 'indep-desks', '95'],
  ['N_J', 'jurisdictions', '34'],
  ['B_MAX', 'stream-cap', '4 MB'],
  ['T_MAX', 'fresh-max', '30 d'],
  ['D_VEC', 'hnsw-dim', '384'],
];

const TABLE_EPISTEMIC: ReadonlyArray<[string, string, string]> = [
  ['δ', 'clock-jitter', '15 min'],
  ['C_W', 'wire-shingle', '>= 0.55'],
  ['C_C', 'cite-shingle', '0.25–0.55'],
  ['W', 'prior-weight', '2.0 (a0=0.5)'],
  ['α_ORG', 'sibling-disc', '0.25/2^(k-2)'],
  ['b_CAP', '1-src-ceiling', '<= 0.55'],
  ['K_DIS', 'conflict-gate', '>= 0.25'],
];

const TABLE_FRAMING_CRYPTO: ReadonlyArray<[string, string, string]> = [
  ['W_L', 'lead-window', 'title + 80w'],
  ['W_B', 'body-floor', '>= 200w'],
  ['Δ_Q', 'num-spread', '> 0.15'],
  ['DS_0', 'leaf-prefix', '0x00 || JCS'],
  ['DS_1', 'node-prefix', '0x01 || L || R'],
  ['M_RAM', 'koyeb-cap', '512 MB'],
  ['M_DB', 'neon-steady', '~314/512 MB'],
];

function DimH({
  x1,
  x2,
  y,
  extY1,
  extY2,
  label,
  arrowId,
}: {
  x1: number;
  x2: number;
  y: number;
  extY1: number;
  extY2?: number;
  label: string;
  arrowId: string;
}) {
  const e2 = extY2 ?? extY1;
  const dir1 = y < extY1 ? -1 : 1;
  const dir2 = y < e2 ? -1 : 1;
  const mid = (x1 + x2) / 2;

  return (
    <g className="select-none">
      <line
        x1={x1}
        y1={extY1 + dir1 * 3}
        x2={x1}
        y2={y + dir1 * 5}
        stroke="var(--foreground-subtle)"
        strokeWidth="0.55"
      />
      <line
        x1={x2}
        y1={e2 + dir2 * 3}
        x2={x2}
        y2={y + dir2 * 5}
        stroke="var(--foreground-subtle)"
        strokeWidth="0.55"
      />
      <line
        x1={x1 + 1.5}
        y1={y}
        x2={x2 - 1.5}
        y2={y}
        stroke="var(--foreground-muted)"
        strokeWidth="0.7"
        markerStart={`url(#${arrowId}-start)`}
        markerEnd={`url(#${arrowId}-end)`}
      />
      <text
        x={mid}
        y={y + 3.5}
        textAnchor="middle"
        fill="var(--foreground)"
        stroke="var(--surface-elevated)"
        strokeWidth="4.5"
        style={{ paintOrder: 'stroke', fontSize: '9.5px', letterSpacing: '0.06em' }}
        className="font-data uppercase"
      >
        {label}
      </text>
    </g>
  );
}

function DimV({
  y1,
  y2,
  x,
  extX1,
  label,
  arrowId,
}: {
  y1: number;
  y2: number;
  x: number;
  extX1: number;
  label: string;
  arrowId: string;
}) {
  const dir = x < extX1 ? -1 : 1;
  const midY = (y1 + y2) / 2;
  return (
    <g className="select-none">
      <line
        x1={extX1 + dir * 3}
        y1={y1}
        x2={x + dir * 5}
        y2={y1}
        stroke="var(--foreground-subtle)"
        strokeWidth="0.55"
      />
      <line
        x1={extX1 + dir * 3}
        y1={y2}
        x2={x + dir * 5}
        y2={y2}
        stroke="var(--foreground-subtle)"
        strokeWidth="0.55"
      />
      <line
        x1={x}
        y1={y1 + 1.5}
        x2={x}
        y2={y2 - 1.5}
        stroke="var(--foreground-muted)"
        strokeWidth="0.7"
        markerStart={`url(#${arrowId}-start)`}
        markerEnd={`url(#${arrowId}-end)`}
      />
      <text
        x={x}
        y={midY}
        textAnchor="middle"
        dominantBaseline="central"
        transform={`rotate(-90 ${x} ${midY})`}
        fill="var(--foreground)"
        stroke="var(--surface-elevated)"
        strokeWidth="4.5"
        style={{ paintOrder: 'stroke', fontSize: '9px', letterSpacing: '0.06em' }}
        className="font-data uppercase"
      >
        {label}
      </text>
    </g>
  );
}

function NoteBox({
  x,
  y,
  n,
  active = false,
}: {
  x: number;
  y: number;
  n: number;
  active?: boolean;
}) {
  return (
    <g className="select-none">
      <rect
        x={x}
        y={y}
        width="18"
        height="16"
        rx="2"
        fill={active ? 'var(--foreground)' : 'var(--surface-elevated)'}
        stroke="var(--foreground)"
        strokeWidth={active ? '1.2' : '0.85'}
      />
      <text
        x={x + 9}
        y={y + 11.5}
        textAnchor="middle"
        fill={active ? 'var(--surface-elevated)' : 'var(--foreground)'}
        style={{ fontSize: '9.5px', fontWeight: 600 }}
        className="font-data"
      >
        {n}
      </text>
    </g>
  );
}

function SvgSpecTable({
  x,
  y,
  title,
  rows,
}: {
  x: number;
  y: number;
  title: string;
  rows: ReadonlyArray<[string, string, string]>;
}) {
  const w = 336;
  const headerH = 20;
  const rowH = 18;
  const totalH = headerH + rows.length * rowH;
  const col1 = 58;
  const col2 = 152;

  return (
    <g className="select-none">
      <rect
        x={x}
        y={y}
        width={w}
        height={totalH}
        fill="var(--surface-elevated)"
        stroke="var(--foreground)"
        strokeWidth="0.95"
      />
      <rect
        x={x}
        y={y}
        width={w}
        height={headerH}
        fill="var(--surface)"
        stroke="var(--foreground)"
        strokeWidth="0.8"
      />
      <text
        x={x + 8}
        y={y + 13.5}
        fill="var(--foreground)"
        style={{ fontSize: '9.5px', fontWeight: 600, letterSpacing: '0.09em' }}
        className="font-data uppercase"
      >
        {title}
      </text>

      <line
        x1={x + col1}
        y1={y + headerH}
        x2={x + col1}
        y2={y + totalH}
        stroke="var(--border-strong)"
        strokeWidth="0.6"
      />
      <line
        x1={x + col1 + col2}
        y1={y + headerH}
        x2={x + col1 + col2}
        y2={y + totalH}
        stroke="var(--border-strong)"
        strokeWidth="0.6"
      />

      {rows.map(([code, variable, value], idx) => {
        const ry = y + headerH + idx * rowH;
        return (
          <g key={code}>
            {idx > 0 && (
              <line
                x1={x}
                y1={ry}
                x2={x + w}
                y2={ry}
                stroke="var(--border)"
                strokeWidth="0.55"
              />
            )}
            <text
              x={x + 8}
              y={ry + 12.5}
              fill="var(--foreground)"
              style={{ fontSize: '9.5px', fontWeight: 600 }}
              className="font-data"
            >
              {code}
            </text>
            <text
              x={x + col1 + 8}
              y={ry + 12.5}
              fill="var(--foreground-muted)"
              style={{ fontSize: '9.5px' }}
              className="font-data"
            >
              {variable}
            </text>
            <text
              x={x + col1 + col2 + 8}
              y={ry + 12.5}
              fill="var(--foreground)"
              style={{ fontSize: '9.5px' }}
              className="font-data"
            >
              {value}
            </text>
          </g>
        );
      })}
    </g>
  );
}

export default function MethodologyBlueprint() {
  const [activeStageNum, setActiveStageNum] = useState<1 | 2 | 3 | 4 | 5 | 6>(4);
  const rawUid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const arrowId = `bp-arr-${rawUid}`;
  const hatchId = `bp-hatch-${rawUid}`;
  const denseHatchId = `bp-dhatch-${rawUid}`;

  const activeStage = STAGES.find((s) => s.n === activeStageNum) ?? STAGES[3];

  const handleStageKeyDown = useCallback(
    (ev: KeyboardEvent<HTMLElement | SVGGElement>, current: 1 | 2 | 3 | 4 | 5 | 6) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        setActiveStageNum(current);
      } else if (ev.key === 'ArrowRight') {
        ev.preventDefault();
        const next = (current === 6 ? 1 : current + 1) as 1 | 2 | 3 | 4 | 5 | 6;
        setActiveStageNum(next);
      } else if (ev.key === 'ArrowLeft') {
        ev.preventDefault();
        const prev = (current === 1 ? 6 : current - 1) as 1 | 2 | 3 | 4 | 5 | 6;
        setActiveStageNum(prev);
      }
    },
    []
  );

  const stageTopY = 230;
  const stageH = 198;

  return (
    <section
      id="blueprint"
      aria-labelledby="blueprint-heading"
      className="scroll-mt-[calc(var(--header-h)+4rem)] border-b border-[var(--border)] py-10"
    >
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2
            id="blueprint-heading"
            className="text-display-lg font-display text-[var(--foreground)]"
          >
            V7 pipeline architectural specification
          </h2>
          <p className="text-body-sm measure mt-1.5 text-[var(--foreground-muted)]">
            Monochrome dimensional schematic of the six deterministic verification stages. Select
            any stage <code className="font-data text-[12px]">[1]–[6]</code> on the sheet or stage
            bar to inspect its exact mathematical formula, failure-mode guard, and resource budget.
          </p>
        </div>
        <span className="font-data shrink-0 text-[11px] uppercase tracking-wider text-[var(--foreground-subtle)]">
          DWG UN-ARCH-V7-001 · REV 7.0
        </span>
      </div>

      {/* 1. HTML Architectural Title Block (1.2px frame, 0.8px rules, monochrome precision) */}
      <div className="overflow-hidden rounded-[14px] border-[1.2px] border-[var(--foreground)] bg-[var(--surface-elevated)]">
        <div className="grid border-b-[0.8px] border-[var(--foreground)] lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
          <div className="p-4 sm:px-5">
            <p className="font-data text-[13px] font-semibold uppercase tracking-[0.14em] text-[var(--foreground)] sm:text-[14px]">
              EPISTEMIC VERIFICATION PIPELINE — DIMENSIONAL ARCHITECTURE
            </p>
            <p className="font-data mt-1 text-[10.5px] uppercase tracking-[0.07em] text-[var(--foreground-muted)]">
              INGEST · HYBRID EVENT RESOLUTION · CASCADE DAG · SUBJECTIVE LOGIC · FRAMING JSD ·
              MERKLE RECEIPT
            </p>
          </div>

          <dl className="font-data grid grid-cols-3 divide-x-[0.8px] divide-y-[0.8px] divide-[var(--foreground)] border-t-[0.8px] border-[var(--foreground)] text-[10px] uppercase lg:border-l-[0.8px] lg:border-t-0">
            <div className="px-3 py-2">
              <dt className="text-[8.5px] tracking-wider text-[var(--foreground-subtle)]">DWG NO.</dt>
              <dd className="mt-0.5 font-semibold text-[var(--foreground)]">UN-ARCH-V7-001</dd>
            </div>
            <div className="px-3 py-2">
              <dt className="text-[8.5px] tracking-wider text-[var(--foreground-subtle)]">REV / SHEET</dt>
              <dd className="mt-0.5 font-semibold text-[var(--foreground)]">7.0 · 1 OF 1</dd>
            </div>
            <div className="px-3 py-2">
              <dt className="text-[8.5px] tracking-wider text-[var(--foreground-subtle)]">SCALE</dt>
              <dd className="mt-0.5 font-semibold text-[var(--foreground)]">SCHEMATIC 1:1</dd>
            </div>
            <div className="px-3 py-2">
              <dt className="text-[8.5px] tracking-wider text-[var(--foreground-subtle)]">CORPUS</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-[var(--foreground)]">
                103F · 95D · 34J
              </dd>
            </div>
            <div className="px-3 py-2">
              <dt className="text-[8.5px] tracking-wider text-[var(--foreground-subtle)]">MCP CONTRACT</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-[var(--foreground)]">
                5.1.0 · 17T 7R 5P
              </dd>
            </div>
            <div className="px-3 py-2">
              <dt className="text-[8.5px] tracking-wider text-[var(--foreground-subtle)]">ENVELOPE</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-[var(--foreground)]">
                512MB RAM / DB
              </dd>
            </div>
          </dl>
        </div>

        {/* General Specification Notes */}
        <div className="font-data grid gap-2 border-b-[0.8px] border-[var(--foreground)] px-4 py-3 text-[10px] leading-relaxed text-[var(--foreground-muted)] sm:grid-cols-2 sm:px-5">
          <div>
            <span className="font-semibold uppercase tracking-wider text-[var(--foreground)]">
              NOTES (UNLESS OTHERWISE SPECIFIED):
            </span>
            <p className="mt-0.5">
              1. ZERO OPAQUE SCALAR TRUTH SCORES; BELIEF (b), DISBELIEF (d), UNCERTAINTY (u) &amp;
              CONFLICT (K) REMAIN SEPARATED.
            </p>
            <p>
              2. 45° DIAGONAL HATCH DENOTES SSRF QUARANTINE, COLLAPSED WIRE REPRINTS, PAYWALL
              GUARDS, OR UNMEASURED UNCERTAINTY.
            </p>
          </div>
          <div className="sm:pl-3">
            <p className="sm:mt-[18px]">
              3. ABSENCE FROM MONITORED FEEDS RETURNS NOT_SEEN_ON_WIRE — NEVER ADJUDICATED AS FALSE.
            </p>
            <p>
              4. ALL SIX STAGES COMPUTE DETERMINISTICALLY WITH ZERO PER-ARTICLE LLM CALLS; RECEIPTS
              VERIFY OFFLINE.
            </p>
          </div>
        </div>

        {/* Key Formula Variable Strip */}
        <div className="font-data grid grid-cols-2 divide-x-[0.8px] divide-y-[0.8px] divide-[var(--border-strong)] bg-[var(--surface)]/70 text-[10px] sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0">
          {[
            ['N_F', 'feeds', '103 (95 desks)'],
            ['δ', 'jitter', '15 min window'],
            ['b+d+u', 'simplex', '1.00 (W = 2.0)'],
            ['K', 'conflict', '1 − [∏(b+u)+∏(d+u)−∏u]'],
            ['W_L', 'framing', 'title + 80 words'],
            ['DS', 'merkle', '0x00 leaf / 0x01 node'],
          ].map(([sym, label, v]) => (
            <div key={sym} className="px-3 py-2">
              <span className="block text-[9px] tracking-wider text-[var(--foreground-subtle)]">
                <span className="normal-case">{sym}</span>{' '}
                <span className="uppercase">· {label}</span>
              </span>
              <span className="mt-0.5 block truncate font-medium text-[var(--foreground)]">{v}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Accessible Interactive Stage Selector Bar ([1]..[6]) */}
      <div
        role="tablist"
        aria-label="Select pipeline stage [1] through [6]"
        className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6"
      >
        {STAGES.map((st) => {
          const active = st.n === activeStageNum;
          return (
            <button
              key={st.n}
              type="button"
              role="tab"
              id={`bp-tab-${st.n}`}
              aria-selected={active}
              aria-controls={`bp-panel-${st.n}`}
              onClick={() => setActiveStageNum(st.n)}
              onKeyDown={(e) => handleStageKeyDown(e, st.n)}
              className={`font-data flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-[11px] transition-[border-color,background-color,color] duration-150 ease-[var(--ease-out)] ${
                active
                  ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--surface-elevated)]'
                  : 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--foreground-muted)] hover:border-[var(--foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <span
                className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] border text-[10px] font-semibold tabular-nums ${
                  active
                    ? 'border-[var(--surface-elevated)]/60 bg-[var(--surface-elevated)] text-[var(--foreground)]'
                    : 'border-[var(--foreground)] text-[var(--foreground)]'
                }`}
              >
                {st.n}
              </span>
              <span className="truncate font-medium">{st.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* 2. Pure-SVG Monochrome Technical Drawing Sheet */}
      <div className="mt-3 overflow-x-auto rounded-[14px] border-[1.2px] border-[var(--foreground)] bg-[var(--surface-elevated)] p-2.5 sm:p-3">
        <svg
          viewBox="0 0 1548 736"
          role="img"
          aria-label="Dimensional specification drawing of the 6-stage Ultra News V7 verification pipeline with variable and formula tables"
          className="block h-auto w-full min-w-[680px] lg:min-w-0"
        >
          <defs>
            <marker
              id={`${arrowId}-end`}
              viewBox="0 0 8 6"
              refX="7"
              refY="3"
              markerWidth="7"
              markerHeight="5.5"
              orient="auto"
            >
              <path d="M0,0.5 L7.5,3 L0,5.5 Z" fill="var(--foreground-muted)" />
            </marker>
            <marker
              id={`${arrowId}-start`}
              viewBox="0 0 8 6"
              refX="1"
              refY="3"
              markerWidth="7"
              markerHeight="5.5"
              orient="auto"
            >
              <path d="M7.5,0.5 L0,3 L7.5,5.5 Z" fill="var(--foreground-muted)" />
            </marker>

            {/* 45-degree monochrome engineering hatch for quarantine, wire collapse & uncertainty u */}
            <pattern
              id={hatchId}
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke="var(--border-strong)"
                strokeWidth="0.85"
              />
            </pattern>

            <pattern
              id={denseHatchId}
              width="4.5"
              height="4.5"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="4.5"
                stroke="var(--foreground-muted)"
                strokeWidth="0.75"
              />
            </pattern>
          </defs>

          {/* Inner Sheet Frame */}
          <rect
            x="8"
            y="8"
            width="1532"
            height="720"
            rx="10"
            fill="var(--surface-elevated)"
            stroke="var(--foreground)"
            strokeWidth="0.9"
          />

          {/* Top-Left Boxed Callout Index [1]..[6] */}
          <g className="select-none">
            <text
              x="28"
              y="32"
              fill="var(--foreground)"
              style={{ fontSize: '10.5px', fontWeight: 600, letterSpacing: '0.1em' }}
              className="font-data uppercase"
            >
              STAGE CALLOUT INDEX — CLICK ANY CALLOUT OR ASSEMBLY TO INSPECT
            </text>

            {STAGES.map((st, idx) => {
              const col = idx < 3 ? 0 : 1;
              const row = idx % 3;
              const nx = 28 + col * 560;
              const ny = 44 + row * 24;
              const isSelected = st.n === activeStageNum;
              return (
                <g
                  key={`note-${st.n}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Inspect stage ${st.n}: ${st.title}`}
                  onClick={() => setActiveStageNum(st.n)}
                  onKeyDown={(e) => handleStageKeyDown(e, st.n)}
                  className="cursor-pointer"
                >
                  <NoteBox x={nx} y={ny} n={st.n} active={isSelected} />
                  <text
                    x={nx + 26}
                    y={ny + 11.5}
                    fill={isSelected ? 'var(--foreground)' : 'var(--foreground-muted)'}
                    style={{
                      fontSize: '10px',
                      fontWeight: isSelected ? 600 : 400,
                      letterSpacing: '0.03em',
                    }}
                    className="font-data uppercase"
                  >
                    {st.code} · {st.title}
                  </text>
                </g>
              );
            })}
          </g>

          {/* Plan View Heading */}
          <g className="select-none">
            <line
              x1="24"
              y1="126"
              x2="1164"
              y2="126"
              stroke="var(--border-strong)"
              strokeWidth="0.6"
            />
            <text
              x="28"
              y="146"
              fill="var(--foreground)"
              style={{ fontSize: '11.5px', fontWeight: 600, letterSpacing: '0.11em' }}
              className="font-data uppercase"
            >
              PLAN VIEW — SIX-STAGE DETERMINISTIC VERIFICATION PIPELINE
            </text>
            <text
              x="28"
              y="160"
              fill="var(--foreground-subtle)"
              style={{ fontSize: '9.5px', letterSpacing: '0.07em' }}
              className="font-data uppercase"
            >
              SCALE 1.0:1 · DASH-DOT = DATAFLOW AXIS · HATCH = QUARANTINE / WIRE COLLAPSE /
              UNCERTAINTY (u)
            </text>
          </g>

          {/* Overall Pipeline Span Dimension + Per-Stage Chain Dimensions */}
          <DimH
            x1={42}
            x2={1156}
            y={178}
            extY1={stageTopY}
            extY2={stageTopY}
            label="ΣP · END-TO-END DETERMINISTIC PIPELINE (0 PER-ARTICLE LLM CALLS · OFFLINE-VERIFIABLE OUTPUT)"
            arrowId={arrowId}
          />

          {STAGES.map((st) => (
            <DimH
              key={`dim-${st.n}`}
              x1={st.x}
              x2={st.x + st.w}
              y={202}
              extY1={stageTopY}
              extY2={stageTopY}
              label={st.dimCode}
              arrowId={arrowId}
            />
          ))}

          {/* Left Vertical Height Dimension */}
          <DimV
            y1={stageTopY}
            y2={stageTopY + stageH}
            x={22}
            extX1={42}
            label="H_MOD · ASSEMBLY"
            arrowId={arrowId}
          />

          {/* Horizontal Dash-Dot Dataflow Centerline Across All 6 Stages */}
          <line
            x1="30"
            y1={stageTopY + 86}
            x2="1170"
            y2={stageTopY + 86}
            stroke="var(--foreground-subtle)"
            strokeWidth="0.6"
            strokeDasharray="8 3 2 3"
          />

          {/* Inter-stage Causal Transport Connectors */}
          {STAGES.slice(0, -1).map((st) => {
            const xStart = st.x + st.w;
            const xEnd = xStart + 14;
            const cy = stageTopY + 86;
            return (
              <line
                key={`conn-${st.n}`}
                x1={xStart}
                y1={cy}
                x2={xEnd - 1}
                y2={cy}
                stroke="var(--foreground)"
                strokeWidth="1.15"
                markerEnd={`url(#${arrowId}-end)`}
              />
            );
          })}

          {/* Six Interactive Stage Assemblies [1]..[6] */}
          {STAGES.map((st) => {
            const active = st.n === activeStageNum;
            const sx = st.x;
            const sy = stageTopY;
            const sw = st.w;
            const sh = stageH;

            return (
              <g
                key={`stage-${st.n}`}
                role="button"
                tabIndex={0}
                aria-label={`Stage ${st.n}: ${st.title}`}
                onClick={() => setActiveStageNum(st.n)}
                onKeyDown={(e) => handleStageKeyDown(e, st.n)}
                className="cursor-pointer"
              >
                {/* Selection Outer Phantom Halo */}
                {active && (
                  <rect
                    x={sx - 3.5}
                    y={sy - 3.5}
                    width={sw + 7}
                    height={sh + 7}
                    rx="9"
                    fill="none"
                    stroke="var(--foreground)"
                    strokeWidth="0.85"
                    strokeDasharray="4 2.5"
                  />
                )}

                {/* Primary Object Outline (1.6px active, 1.15px resting) */}
                <rect
                  x={sx}
                  y={sy}
                  width={sw}
                  height={sh}
                  rx="6"
                  fill={active ? 'var(--surface)' : 'var(--surface-elevated)'}
                  stroke="var(--foreground)"
                  strokeWidth={active ? '1.75' : '1.15'}
                />

                {/* Module Header Bar */}
                <line
                  x1={sx}
                  y1={sy + 30}
                  x2={sx + sw}
                  y2={sy + 30}
                  stroke="var(--foreground)"
                  strokeWidth="0.8"
                />
                <NoteBox x={sx + 7} y={sy + 7} n={st.n} active={active} />
                <text
                  x={sx + 31}
                  y={sy + 18.5}
                  fill="var(--foreground)"
                  style={{ fontSize: '9.5px', fontWeight: 600, letterSpacing: '0.07em' }}
                  className="font-data uppercase"
                >
                  {st.shortLabel}
                </text>

                {/* Primary Processing Slot 1 (Dashed 4 3 per dimensional-drawing rules) */}
                <rect
                  x={sx + 10}
                  y={sy + 40}
                  width={sw - 20}
                  height={32}
                  rx="3"
                  fill="var(--surface-elevated)"
                  stroke="var(--foreground-muted)"
                  strokeWidth="0.75"
                  strokeDasharray="4 3"
                />
                <text
                  x={sx + sw / 2}
                  y={sy + 59.5}
                  textAnchor="middle"
                  fill="var(--foreground)"
                  style={{ fontSize: '8.8px', letterSpacing: '0.06em' }}
                  className="font-data uppercase"
                >
                  {st.slotTop}
                </text>

                {/* Primary Processing Slot 2 */}
                <rect
                  x={sx + 10}
                  y={sy + 82}
                  width={sw - 20}
                  height={36}
                  rx="3"
                  fill="var(--surface)"
                  stroke="var(--foreground)"
                  strokeWidth="0.85"
                />
                <text
                  x={sx + sw / 2}
                  y={sy + 103.5}
                  textAnchor="middle"
                  fill="var(--foreground)"
                  style={{ fontSize: '8.8px', fontWeight: 600, letterSpacing: '0.06em' }}
                  className="font-data uppercase"
                >
                  {st.slotMid}
                </text>

                {/* 45-Degree Diagonal Hatched Quarantine / Collapse / Uncertainty Well */}
                <rect
                  x={sx + 10}
                  y={sy + 130}
                  width={sw - 20}
                  height={40}
                  rx="3"
                  fill={`url(#${active ? denseHatchId : hatchId})`}
                  stroke="var(--foreground-muted)"
                  strokeWidth="0.75"
                />
                <rect
                  x={sx + 20}
                  y={sy + 142}
                  width={sw - 40}
                  height={16}
                  rx="2"
                  fill="var(--surface-elevated)"
                  stroke="var(--border-strong)"
                  strokeWidth="0.55"
                />
                <text
                  x={sx + sw / 2}
                  y={sy + 153}
                  textAnchor="middle"
                  fill="var(--foreground)"
                  style={{ fontSize: '8.2px', fontWeight: 600, letterSpacing: '0.06em' }}
                  className="font-data uppercase"
                >
                  {st.hatchZoneLabel}
                </text>

                {/* Bottom Datum Code */}
                <text
                  x={sx + 10}
                  y={sy + 186}
                  fill="var(--foreground-subtle)"
                  style={{ fontSize: '8.2px', letterSpacing: '0.07em' }}
                  className="font-data uppercase"
                >
                  {st.code} · {active ? 'ACTIVE SPEC' : 'CLICK TO INSPECT'}
                </text>
              </g>
            );
          })}

          {/* Dashed Detail Reference Circles on Stage [4] and Stage [6] */}
          <g className="pointer-events-none select-none">
            <circle
              cx={693}
              cy={stageTopY + 150}
              r={26}
              fill="none"
              stroke="var(--foreground)"
              strokeWidth="0.75"
              strokeDasharray="3.5 2.5"
            />
            <line
              x1={693}
              y1={stageTopY + 176}
              x2={693}
              y2={454}
              stroke="var(--foreground-subtle)"
              strokeWidth="0.55"
            />
            <text
              x={693}
              y={465}
              textAnchor="middle"
              fill="var(--foreground)"
              style={{ fontSize: '8.5px', fontWeight: 600, letterSpacing: '0.08em' }}
              className="font-data uppercase"
            >
              SEE DETAIL A
            </text>

            <circle
              cx={1069}
              cy={stageTopY + 100}
              r={26}
              fill="none"
              stroke="var(--foreground)"
              strokeWidth="0.75"
              strokeDasharray="3.5 2.5"
            />
            <line
              x1={1069}
              y1={stageTopY + 126}
              x2={1069}
              y2={454}
              stroke="var(--foreground-subtle)"
              strokeWidth="0.55"
            />
            <text
              x={1069}
              y={465}
              textAnchor="middle"
              fill="var(--foreground)"
              style={{ fontSize: '8.5px', fontWeight: 600, letterSpacing: '0.08em' }}
              className="font-data uppercase"
            >
              SEE DETAIL B
            </text>
          </g>

          {/* ==============================================================
              BOTTOM DETAIL ROW: DETAIL A (Simplex + Conflict K) & DETAIL B (RFC 9162 Merkle)
              ============================================================== */}
          <line
            x1="24"
            y1="478"
            x2="1164"
            y2="478"
            stroke="var(--border-strong)"
            strokeWidth="0.6"
          />

          {/* DETAIL A: Subjective Logic Simplex & Unnormalized Conflict Mass K */}
          <g
            role="button"
            tabIndex={0}
            aria-label="Detail A: Subjective Logic tri-mass simplex bar and conflict notch K"
            onClick={() => setActiveStageNum(4)}
            onKeyDown={(e) => handleStageKeyDown(e, 4)}
            className="cursor-pointer select-none"
          >
            <text
              x="28"
              y="500"
              fill="var(--foreground)"
              style={{ fontSize: '10.5px', fontWeight: 600, letterSpacing: '0.1em' }}
              className="font-data uppercase"
            >
              DETAIL A — SUBJECTIVE LOGIC SIMPLEX &amp; CONFLICT MASS K
            </text>
            <text
              x="28"
              y="514"
              fill="var(--foreground-subtle)"
              style={{ fontSize: '9px', letterSpacing: '0.06em' }}
              className="font-data uppercase"
            >
              SCALE 2.0:1 · STAGE [4] · INVARIANT: b + u + d = 1.0000 · SINGLE NON-PRIMARY b &lt;=
              0.55
            </text>

            {/* Dimension chain above simplex bar */}
            <DimH
              x1={42}
              x2={272}
              y={536}
              extY1={556}
              label="b · BELIEF"
              arrowId={arrowId}
            />
            <DimH
              x1={272}
              x2={446}
              y={536}
              extY1={556}
              label="u · UNCERTAINTY (HATCH)"
              arrowId={arrowId}
            />
            <DimH
              x1={446}
              x2={552}
              y={536}
              extY1={556}
              label="d · DISBELIEF"
              arrowId={arrowId}
            />

            {/* Tri-Mass Simplex Bar (Pure Monochrome: Solid Ink Fill / 45° Hatch / Double-Rule Gray) */}
            <rect
              x={42}
              y={556}
              width={510}
              height={32}
              rx="4"
              fill="var(--surface-elevated)"
              stroke="var(--foreground)"
              strokeWidth="1.4"
            />
            {/* Belief b */}
            <rect
              x={42}
              y={556}
              width={230}
              height={32}
              fill="var(--foreground)"
            />
            <text
              x={157}
              y={575.5}
              textAnchor="middle"
              fill="var(--surface-elevated)"
              style={{ fontSize: '9.5px', fontWeight: 600, letterSpacing: '0.07em' }}
              className="font-data uppercase"
            >
              b = R / (R + S + W)
            </text>

            {/* Uncertainty u (45° diagonal hatch) */}
            <rect
              x={272}
              y={556}
              width={174}
              height={32}
              fill={`url(#${denseHatchId})`}
              stroke="var(--foreground)"
              strokeWidth="0.9"
            />
            <rect
              x={306}
              y={564}
              width={106}
              height={16}
              rx="2"
              fill="var(--surface-elevated)"
              stroke="var(--foreground-muted)"
              strokeWidth="0.55"
            />
            <text
              x={359}
              y={575}
              textAnchor="middle"
              fill="var(--foreground)"
              style={{ fontSize: '8.5px', fontWeight: 600 }}
              className="font-data"
            >
              u = W / (R+S+W)
            </text>

            {/* Disbelief d */}
            <rect
              x={446}
              y={556}
              width={106}
              height={32}
              fill="var(--surface-sunken)"
              stroke="var(--foreground)"
              strokeWidth="0.9"
            />
            <text
              x={499}
              y={575.5}
              textAnchor="middle"
              fill="var(--foreground)"
              style={{ fontSize: '8.8px', fontWeight: 600 }}
              className="font-data"
            >
              d = S/(R+S+W)
            </text>

            {/* Total Simplex Span */}
            <DimH
              x1={42}
              x2={552}
              y={608}
              extY1={588}
              label="Σ(b + u + d) = 1.00 · P_PROJ = b + a0·u"
              arrowId={arrowId}
            />

            {/* Unnormalized Dempster Conflict Notch K */}
            <rect
              x={42}
              y={628}
              width={510}
              height={48}
              rx="4"
              fill="var(--surface)"
              stroke="var(--foreground)"
              strokeWidth="0.95"
              strokeDasharray="5 3"
            />
            <text
              x={54}
              y={646}
              fill="var(--foreground)"
              style={{ fontSize: '9.2px', fontWeight: 600, letterSpacing: '0.06em' }}
              className="font-data uppercase"
            >
              ORTHOGONAL CONFLICT NOTCH · K_DIS &gt;= 0.25 TRIGGERS DISPUTED
            </text>
            <text
              x={54}
              y={663}
              fill="var(--foreground-muted)"
              style={{ fontSize: '9px' }}
              className="font-data"
            >
              K = 1 − [ ∏(b_g + u_g) + ∏(d_g + u_g) − ∏ u_g ]  (never normalized by 1 − K)
            </text>
          </g>

          {/* DETAIL B: RFC 9162 Split-Promote Merkle & Ed25519 Signature Envelope */}
          <g
            role="button"
            tabIndex={0}
            aria-label="Detail B: RFC 9162 binary SHA-256 Merkle tree and Ed25519 signature envelope"
            onClick={() => setActiveStageNum(6)}
            onKeyDown={(e) => handleStageKeyDown(e, 6)}
            className="cursor-pointer select-none"
          >
            <text
              x="604"
              y="500"
              fill="var(--foreground)"
              style={{ fontSize: '10.5px', fontWeight: 600, letterSpacing: '0.1em' }}
              className="font-data uppercase"
            >
              DETAIL B — RFC 9162 SPLIT-PROMOTE MERKLE &amp; ED25519 RECEIPT
            </text>
            <text
              x="604"
              y="514"
              fill="var(--foreground-subtle)"
              style={{ fontSize: '9px', letterSpacing: '0.06em' }}
              className="font-data uppercase"
            >
              SCALE 2.0:1 · STAGE [6] · ODD-LEAF PROMOTION k = 2^⌊log2(n−1)⌋ · ZERO DUPLICATE-LAST
            </text>

            {/* 3 Canonical Leaves (n=3 example showing k=2 split + promoted 3rd leaf!) */}
            {[
              { lx: 606, label: 'L0 · ARTICLE', sub: '0x00 || JCS', hatched: false },
              { lx: 718, label: 'L1 · CLAIM', sub: '0x00 || JCS', hatched: false },
              { lx: 830, label: 'L2 · HEALTH', sub: 'DEGRADED_SRC', hatched: true },
            ].map((leaf) => (
              <g key={leaf.label}>
                <rect
                  x={leaf.lx}
                  y={632}
                  width={100}
                  height={42}
                  rx="4"
                  fill={leaf.hatched ? `url(#${hatchId})` : 'var(--surface-elevated)'}
                  stroke="var(--foreground)"
                  strokeWidth="1.05"
                />
                {leaf.hatched && (
                  <rect
                    x={leaf.lx + 6}
                    y={leaf.hatched ? 637 : 637}
                    width={88}
                    height={32}
                    rx="2"
                    fill="var(--surface-elevated)"
                  />
                )}
                <text
                  x={leaf.lx + 50}
                  y={650}
                  textAnchor="middle"
                  fill="var(--foreground)"
                  style={{ fontSize: '8.8px', fontWeight: 600 }}
                  className="font-data"
                >
                  {leaf.label}
                </text>
                <text
                  x={leaf.lx + 50}
                  y={664}
                  textAnchor="middle"
                  fill="var(--foreground-muted)"
                  style={{ fontSize: '8.2px' }}
                  className="font-data"
                >
                  {leaf.sub}
                </text>
              </g>
            ))}

            {/* Internal Node N01 = SHA256(0x01 || L0 || L1) */}
            <rect
              x={656}
              y={576}
              width={112}
              height={30}
              rx="4"
              fill="var(--surface)"
              stroke="var(--foreground)"
              strokeWidth="1.05"
            />
            <text
              x={712}
              y={594.5}
              textAnchor="middle"
              fill="var(--foreground)"
              style={{ fontSize: '8.6px', fontWeight: 600 }}
              className="font-data"
            >
              0x01 || L0 || L1
            </text>

            {/* Tree Edges */}
            <line x1={656} y1={632} x2={694} y2={606} stroke="var(--foreground)" strokeWidth="0.9" />
            <line x1={768} y1={632} x2={730} y2={606} stroke="var(--foreground)" strokeWidth="0.9" />

            {/* Merkle Root = SHA256(0x01 || N01 || L2) */}
            <rect
              x={724}
              y={528}
              width={136}
              height={30}
              rx="4"
              fill="var(--foreground)"
              stroke="var(--foreground)"
              strokeWidth="1.2"
            />
            <text
              x={792}
              y={546.5}
              textAnchor="middle"
              fill="var(--surface-elevated)"
              style={{ fontSize: '8.8px', fontWeight: 600, letterSpacing: '0.05em' }}
              className="font-data uppercase"
            >
              MERKLE_ROOT (0x01)
            </text>
            <line x1={712} y1={576} x2={766} y2={558} stroke="var(--foreground)" strokeWidth="0.95" />
            <line
              x1={880}
              y1={632}
              x2={818}
              y2={558}
              stroke="var(--foreground)"
              strokeWidth="0.95"
              strokeDasharray="4 2.5"
            />

            {/* Ed25519 Signature & JWKS Verification Block */}
            <rect
              x={952}
              y={528}
              width={204}
              height={146}
              rx="5"
              fill="var(--surface)"
              stroke="var(--foreground)"
              strokeWidth="1.2"
            />
            <line
              x1={860}
              y1={543}
              x2={950}
              y2={543}
              stroke="var(--foreground)"
              strokeWidth="1.05"
              markerEnd={`url(#${arrowId}-end)`}
            />
            <text
              x={964}
              y={548}
              fill="var(--foreground)"
              style={{ fontSize: '9.2px', fontWeight: 600, letterSpacing: '0.07em' }}
              className="font-data uppercase"
            >
              SIGNED RECEIPT BUNDLE
            </text>
            <line
              x1={952}
              y1={556}
              x2={1156}
              y2={556}
              stroke="var(--border-strong)"
              strokeWidth="0.7"
            />
            <text
              x={964}
              y={574}
              fill="var(--foreground)"
              style={{ fontSize: '8.6px' }}
              className="font-data"
            >
              bytes = UTF8(JCS(payload))
            </text>
            <text
              x={964}
              y={592}
              fill="var(--foreground)"
              style={{ fontSize: '8.6px' }}
              className="font-data"
            >
              proof = SHA256(bytes)
            </text>
            <text
              x={964}
              y={610}
              fill="var(--foreground)"
              style={{ fontSize: '8.6px', fontWeight: 600 }}
              className="font-data"
            >
              sig = Ed25519.Sign(bytes)
            </text>
            <text
              x={964}
              y={628}
              fill="var(--foreground-muted)"
              style={{ fontSize: '8.4px' }}
              className="font-data"
            >
              kid = SHA256(pub_32B)[0..16]
            </text>
            <rect
              x={964}
              y={640}
              width={180}
              height={24}
              rx="3"
              fill="var(--surface-elevated)"
              stroke="var(--foreground-muted)"
              strokeWidth="0.7"
              strokeDasharray="3.5 2.5"
            />
            <text
              x={1054}
              y={655.5}
              textAnchor="middle"
              fill="var(--foreground)"
              style={{ fontSize: '8px', fontWeight: 600 }}
              className="font-data"
            >
              /.well-known/ultranews-issuer.json
            </text>
          </g>

          {/* ==============================================================
              RIGHT COLUMN: VARIABLE & FORMULA SPECIFICATION TABLES
              ============================================================== */}
          <line
            x1="1178"
            y1="20"
            x2="1178"
            y2="692"
            stroke="var(--border-strong)"
            strokeWidth="0.7"
          />

          <SvgSpecTable
            x={1192}
            y={28}
            title="TABLE I · CORPUS & INGEST CODES"
            rows={TABLE_CORPUS}
          />
          <SvgSpecTable
            x={1192}
            y={172}
            title="TABLE II · CASCADE & FUSION CODES"
            rows={TABLE_EPISTEMIC}
          />
          <SvgSpecTable
            x={1192}
            y={334}
            title="TABLE III · FRAMING & CRYPTO CODES"
            rows={TABLE_FRAMING_CRYPTO}
          />

          {/* Legend Box under Right Tables */}
          <g className="select-none">
            <rect
              x={1192}
              y={496}
              width={336}
              height={180}
              fill="var(--surface-elevated)"
              stroke="var(--foreground)"
              strokeWidth="0.95"
            />
            <rect
              x={1192}
              y={496}
              width={336}
              height={20}
              fill="var(--surface)"
              stroke="var(--foreground)"
              strokeWidth="0.8"
            />
            <text
              x={1200}
              y={509.5}
              fill="var(--foreground)"
              style={{ fontSize: '9.5px', fontWeight: 600, letterSpacing: '0.09em' }}
              className="font-data uppercase"
            >
              DRAFTING CONVENTIONS &amp; LINE WEIGHTS
            </text>

            {/* Line convention samples */}
            <line x1={1204} y1={534} x2={1256} y2={534} stroke="var(--foreground)" strokeWidth="1.6" />
            <text x={1268} y={537.5} fill="var(--foreground-muted)" style={{ fontSize: '9px' }} className="font-data">
              1.6 px · Primary module boundary
            </text>

            <line x1={1204} y1={558} x2={1256} y2={558} stroke="var(--foreground-muted)" strokeWidth="0.7" />
            <text x={1268} y={561.5} fill="var(--foreground-muted)" style={{ fontSize: '9px' }} className="font-data">
              0.7 px · Dimension line (0.55 px ext)
            </text>

            <line
              x1={1204}
              y1={582}
              x2={1256}
              y2={582}
              stroke="var(--foreground-muted)"
              strokeWidth="0.8"
              strokeDasharray="4 3"
            />
            <text x={1268} y={585.5} fill="var(--foreground-muted)" style={{ fontSize: '9px' }} className="font-data">
              Dashed 4 3 · Processing / JWK slot
            </text>

            <line
              x1={1204}
              y1={606}
              x2={1256}
              y2={606}
              stroke="var(--foreground-subtle)"
              strokeWidth="0.7"
              strokeDasharray="8 3 2 3"
            />
            <text x={1268} y={609.5} fill="var(--foreground-muted)" style={{ fontSize: '9px' }} className="font-data">
              Dash-dot · Deterministic pipeline axis
            </text>

            <rect
              x={1204}
              y={624}
              width={52}
              height={16}
              fill={`url(#${hatchId})`}
              stroke="var(--foreground-muted)"
              strokeWidth="0.75"
            />
            <text x={1268} y={635.5} fill="var(--foreground-muted)" style={{ fontSize: '9px' }} className="font-data">
              45° hatch · Quarantine / collapse / u
            </text>

            <text
              x={1204}
              y={662}
              fill="var(--foreground-subtle)"
              style={{ fontSize: '8.5px', letterSpacing: '0.05em' }}
              className="font-data uppercase"
            >
              OFFLINE PARITY: PYTHON · TS · RUST · GO
            </text>
          </g>

          {/* Sheet Footer Line */}
          <line
            x1="24"
            y1="696"
            x2="1524"
            y2="696"
            stroke="var(--foreground)"
            strokeWidth="0.75"
          />
          <text
            x="28"
            y="714"
            fill="var(--foreground-muted)"
            style={{ fontSize: '9.5px', letterSpacing: '0.08em' }}
            className="font-data uppercase"
          >
            REV 2026-12 | ARCHITECTURAL SPECIFICATION REFERENCE
          </text>
          <text
            x="1520"
            y="714"
            textAnchor="end"
            fill="var(--foreground-muted)"
            style={{ fontSize: '9.5px', letterSpacing: '0.08em' }}
            className="font-data uppercase"
          >
            EPISTEMIC PIPELINE ARCHITECTURE, V7 | SHEET 1 OF 1
          </text>
        </svg>
      </div>

      {/* 3. Interactive Stage Specification Readout (Single-Elevation, 3 Columns) */}
      <div
        role="tabpanel"
        id={`bp-panel-${activeStage.n}`}
        aria-labelledby={`bp-tab-${activeStage.n}`}
        className="mt-4 overflow-hidden rounded-[14px] border border-[var(--border-strong)] bg-[var(--surface-elevated)]"
      >
        {/* Active Stage Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)]/75 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="font-data inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[var(--foreground)] bg-[var(--foreground)] text-[11px] font-semibold text-[var(--surface-elevated)]">
              {activeStage.n}
            </span>
            <h3 className="font-display truncate text-[22px] leading-tight text-[var(--foreground)]">
              {activeStage.title}
            </h3>
          </div>
          <code className="font-data text-[11px] text-[var(--foreground-subtle)]">
            {activeStage.modulePath}
          </code>
        </div>

        {/* 3-Column Specification Breakdown: Exact Formula | Failure-Mode Guard | Resource Budget */}
        <div className="grid divide-y divide-[var(--border)] lg:grid-cols-3 lg:divide-x lg:divide-y-0">
          {/* Column 1: Exact Mathematical Formula */}
          <div className="p-4 sm:p-5">
            <p className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
              Exact mathematical specification
            </p>
            <p className="mt-1 text-[13.5px] font-semibold text-[var(--foreground)]">
              {activeStage.formulaTitle}
            </p>
            <pre className="font-data mt-3 overflow-x-auto rounded-lg bg-[var(--surface)] p-3 text-[11px] leading-relaxed text-[var(--foreground)]">
              <code>{activeStage.formulaLines.join('\n')}</code>
            </pre>
            <p className="mt-2.5 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
              {activeStage.formulaNote}
            </p>
          </div>

          {/* Column 2: Failure-Mode Guard */}
          <div className="p-4 sm:p-5">
            <p className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
              Failure-mode guard &amp; edge-case invariant
            </p>
            <p className="mt-1 text-[13.5px] font-semibold text-[var(--foreground)]">
              {activeStage.guardTitle}
            </p>
            <p className="mt-3 text-[13px] leading-relaxed text-[var(--foreground-muted)]">
              {activeStage.guardDetail}
            </p>
          </div>

          {/* Column 3: Neon 512 MB & Koyeb 512 MB Resource Budget */}
          <div className="p-4 sm:p-5">
            <p className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
              Production resource envelope
            </p>
            <p className="mt-1 text-[13.5px] font-semibold text-[var(--foreground)]">
              {activeStage.budgetTitle}
            </p>
            <dl className="font-data mt-3 divide-y divide-[var(--border)] border-y border-[var(--border)] text-[11.5px]">
              {activeStage.budgetMetrics.map((m) => (
                <div key={m.label} className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-[var(--foreground-muted)]">{m.label}</dt>
                  <dd className="font-semibold tabular-nums text-[var(--foreground)]">{m.value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2.5 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
              {activeStage.budgetNote}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
