/**
 * epistemicCopy — Translates Subjective Logic tuples (b, d, u, K, effective_origins)
 * into crystal-clear, human-first journalistic language while preserving exact math
 * for readers who toggle on the forensic "Math" lens.
 *
 * Core epistemic principle:
 *   Missing reporting is NEVER called "false" — it stays visibly "Still open".
 *   Contradictions between independent desks are NEVER averaged away.
 */

export interface EpistemicInput {
  belief: number;
  disbelief: number;
  uncertainty: number;
  conflict_k: number;
  effective_origins?: number;
  projected_probability?: number;
  label?: string | null;
}

export type ConflictTier = 'none' | 'mild' | 'moderate' | 'sharp';
export type EvidenceSegmentKey = 'confirmed' | 'open' | 'contradicted';

export interface NormalizedEpistemic {
  b: number;
  d: number;
  u: number;
  k: number;
  projected: number;
  effectiveOrigins: number;
  /** Integer percentages guaranteed to sum to 100 via largest-remainder rounding. */
  confirmedPct: number;
  openPct: number;
  contradictedPct: number;
}

export interface EvidencePresentation {
  norm: NormalizedEpistemic;
  headline: string;
  shortStatus: string;
  summary: string;
  desksPhrase: string;
  conflictTier: ConflictTier;
  conflictBars: 0 | 1 | 2 | 3;
  conflictLabel: string;
  conflictExplanation: string;
  tone: 'verified' | 'developing' | 'disputed' | 'neutral';
  segments: Record<
    EvidenceSegmentKey,
    {
      label: string;
      mathLabel: string;
      shortSub: string;
      pct: number;
      mass: number;
      insight: string;
      mathInsight: string;
    }
  >;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Largest-remainder rounding so three percentages always sum cleanly to 100.
 */
function roundTripletPct(b: number, u: number, d: number): [number, number, number] {
  const raw = [b * 100, u * 100, d * 100];
  const floors = raw.map((v) => Math.floor(v));
  let remainder = 100 - (floors[0] + floors[1] + floors[2]);
  const order = raw
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, bItem) => bItem.frac - a.frac);
  for (let idx = 0; idx < order.length && remainder > 0; idx++) {
    floors[order[idx].i] += 1;
    remainder -= 1;
  }
  return [floors[0], floors[1], floors[2]];
}

export function normalizeOpinion(input: EpistemicInput): NormalizedEpistemic {
  const b0 = clamp01(input.belief);
  const d0 = clamp01(input.disbelief);
  const u0 = clamp01(input.uncertainty);
  const sum = b0 + d0 + u0;
  const b = sum > 0 ? b0 / sum : 0;
  const d = sum > 0 ? d0 / sum : 0;
  const u = sum > 0 ? Math.max(0, 1 - b - d) : 1;
  const k = clamp01(input.conflict_k);
  const projected =
    typeof input.projected_probability === 'number' && Number.isFinite(input.projected_probability)
      ? clamp01(input.projected_probability)
      : clamp01(b + 0.5 * u);
  const effectiveOrigins =
    typeof input.effective_origins === 'number' && Number.isFinite(input.effective_origins)
      ? Math.max(0, input.effective_origins)
      : 0;

  const [confirmedPct, openPct, contradictedPct] = roundTripletPct(b, u, d);

  return {
    b,
    d,
    u,
    k,
    projected,
    effectiveOrigins,
    confirmedPct,
    openPct,
    contradictedPct,
  };
}

export function conflictMetaFor(k: number): {
  tier: ConflictTier;
  bars: 0 | 1 | 2 | 3;
  label: string;
  explanation: string;
} {
  if (k >= 0.25) {
    return {
      tier: 'sharp',
      bars: 3,
      label: 'Sharp disagreement',
      explanation:
        'Independent newsrooms report directly conflicting facts. Confirmation stays capped until desks reconcile — we never average away disagreements.',
    };
  }
  if (k >= 0.12) {
    return {
      tier: 'moderate',
      bars: 2,
      label: 'Moderate disagreement',
      explanation:
        'Separate newsrooms diverge on material details. Confirmation is intentionally held down while conflicting reports remain unresolved.',
    };
  }
  if (k >= 0.05) {
    return {
      tier: 'mild',
      bars: 1,
      label: 'Minor tension',
      explanation:
        'Small differences in wording or figures appear across outlets. Supporting and opposing evidence are tracked separately.',
    };
  }
  return {
    tier: 'none',
    bars: 0,
    label: 'Aligned reporting',
    explanation: 'Independent newsrooms covering this story are not contradicting each other.',
  };
}

export function humanDesksPhrase(effectiveOrigins: number): string {
  if (effectiveOrigins <= 0.1) return 'No independent desks yet';
  const rounded = Math.max(1, Math.round(effectiveOrigins));
  const approx = Math.abs(effectiveOrigins - rounded) >= 0.25 ? '~' : '';
  return `${approx}${rounded} independent ${rounded === 1 ? 'desk' : 'desks'}`;
}

export function humanRoleLabel(role: string): string {
  switch ((role || '').toLowerCase()) {
    case 'primary_origin':
      return 'Primary source';
    case 'true_origin':
      return 'Original reporting';
    case 'independent_corroborator':
      return 'Independent check';
    case 'secondary_citation':
      return 'Cited report';
    case 'syndicated_wire_copy':
      return 'Wire copy (collapsed)';
    case 'retracted':
      return 'Retracted';
    default:
      return role ? role.replace(/_/g, ' ') : 'Newsroom';
  }
}

export function describeEvidence(input: EpistemicInput): EvidencePresentation {
  const norm = normalizeOpinion(input);
  const { b, d, u, k, effectiveOrigins, confirmedPct, openPct, contradictedPct } = norm;
  const conflict = conflictMetaFor(k);
  const desksPhrase = humanDesksPhrase(effectiveOrigins);
  const roundedDesks = Math.max(1, Math.round(effectiveOrigins || 1));

  let headline: string;
  let shortStatus: string;
  let summary: string;
  let tone: EvidencePresentation['tone'];

  if (b === 0 && d === 0 && u >= 0.99) {
    headline = 'Not yet reported on the wire';
    shortStatus = 'Not yet seen';
    summary =
      'None of our monitored newsrooms have published directly on this yet. Lack of coverage stays openly marked as unverified — never marked false.';
    tone = 'neutral';
  } else if (conflict.tier === 'sharp' || conflict.tier === 'moderate' || (d > b && d >= 0.25)) {
    headline = 'Newsrooms disagree on key details';
    shortStatus = 'Newsrooms disagree';
    summary =
      'Independent outlets are reporting conflicting accounts. Confirmation stays discounted until newsrooms converge on the facts.';
    tone = 'disputed';
  } else if (b >= 0.68 && (effectiveOrigins >= 2.5 || effectiveOrigins === 0)) {
    headline = 'Well-confirmed across newsrooms';
    shortStatus = `${confirmedPct}% confirmed`;
    summary =
      effectiveOrigins > 0
        ? `Backed independently by ${desksPhrase} after collapsing syndicated wire reprints, with low remaining uncertainty.`
        : `Strong independent agreement across newsrooms (${confirmedPct}% confirmed) with only ${openPct}% still open.`;
    tone = 'verified';
  } else if (b >= 0.45 || effectiveOrigins >= 1.5) {
    headline = 'Developing — partial confirmation';
    shortStatus = `${confirmedPct}% confirmed`;
    summary =
      effectiveOrigins > 0
        ? `Confirmation is building across ${desksPhrase}, while ${openPct}% of details remain unverified by additional outlets.`
        : `Multiple signals align (${confirmedPct}% confirmed), while ${openPct}% of details are still awaiting further independent checks.`;
    tone = 'developing';
  } else {
    headline = 'Early report — awaiting more desks';
    shortStatus = `Early · ${confirmedPct}%`;
    summary =
      'Single-newsroom reports are capped by design. At least one more independent outlet is needed to raise confirmation.';
    tone = 'neutral';
  }

  return {
    norm,
    headline,
    shortStatus,
    summary,
    desksPhrase,
    conflictTier: conflict.tier,
    conflictBars: conflict.bars,
    conflictLabel: conflict.label,
    conflictExplanation: conflict.explanation,
    tone,
    segments: {
      confirmed: {
        label: 'Confirmed',
        mathLabel: 'Belief (b)',
        shortSub: 'Independent desks agree',
        pct: confirmedPct,
        mass: b,
        insight:
          confirmedPct === 0
            ? '0% confirmed — no monitored independent desk has corroborated this yet.'
            : effectiveOrigins > 0
              ? `${confirmedPct}% confirmed — ${roundedDesks} independent ${roundedDesks === 1 ? 'newsroom' : 'newsrooms'} back this after stripping out syndicated wire reprints.`
              : `${confirmedPct}% confirmed — supported by independent reporting across the wire after collapsing wire reprints.`,
        mathInsight: `Belief mass b = ${b.toFixed(3)} (${confirmedPct}%), fused across independent origin groups via Subjective Logic ABF/CBF.`,
      },
      open: {
        label: 'Still open',
        mathLabel: 'Uncertainty (u)',
        shortSub: 'Not yet checked',
        pct: openPct,
        mass: u,
        insight:
          openPct <= 10
            ? `Only ${openPct}% remains open — broad independent reporting leaves very few unchecked gaps.`
            : `${openPct}% still open — details not yet verified by enough independent newsrooms. Missing coverage stays open and is never marked false.`,
        mathInsight: `Uncertainty mass u = ${u.toFixed(3)} (${openPct}%), preserving explicit ignorance rather than forcing binary probability.`,
      },
      contradicted: {
        label: 'Contradicted',
        mathLabel: 'Disbelief (d)',
        shortSub: 'Conflicting reports',
        pct: contradictedPct,
        mass: d,
        insight:
          contradictedPct === 0
            ? '0% contradicted — no monitored independent newsroom currently disputes these facts.'
            : `${contradictedPct}% contradicted — at least one independent outlet reports facts that directly clash with this account.`,
        mathInsight: `Disbelief mass d = ${d.toFixed(3)} (${contradictedPct}%), paired with unnormalized Dempster conflict mass K = ${k.toFixed(3)}.`,
      },
    },
  };
}
