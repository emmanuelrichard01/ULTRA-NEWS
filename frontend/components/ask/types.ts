import type { AskMode } from '@/components/AskProvider';

export type SynthesisType = 'llm' | 'extractive';
export type MinOutlets = 1 | 2 | 3;
export type EvidenceStrength = 'high' | 'moderate' | 'limited' | 'insufficient';

export interface EpistemicMass {
  belief: number;
  disbelief: number;
  uncertainty: number;
  conflict_k: number;
  effective_origins?: number;
  label?: string | null;
}

export interface Citation {
  n: number;
  slug: string;
  title: string;
  status?: string;
  independent_count: number;
  original_reporting_count?: number;
  wire_reprints?: number;
  outlets: string[];
  regions?: string[];
  discrepancies?: string[];
  open_questions?: string[];
  first_seen_at: string | null;
  image_url: string | null;
  has_primary_source?: boolean;
  proof_hash?: string | null;
  epistemic?: EpistemicMass | null;
}

export interface EvidenceAudit {
  stories_scanned: number;
  total_publishers: number;
  original_origins: number;
  wire_reprints: number;
  regions: string[];
  evidence_strength: EvidenceStrength;
  min_outlets_applied: number;
  corroborated_clusters?: number;
  disputed_clusters?: number;
  primary_backed_clusters?: number;
  max_conflict_k?: number;
  epistemic_summary?: EpistemicMass | null;
}

export interface VerificationSubClaim {
  text: string;
  status: string;
  expanded_status: string;
  evidence_strength: string;
  independence_group_count: number;
}

export interface VerificationResult {
  verdict: string;
  expanded_status: string;
  evidence_strength: string;
  freshness: string;
  coverage_completeness: string;
  note: string;
  syndication_warning?: string | null;
  epistemic?: EpistemicMass | null;
  proof_hash?: string | null;
  sub_claims: VerificationSubClaim[];
}

export interface PipelineStage {
  stage: string;
  label: string;
  detail?: string;
  done: boolean;
}

export interface AskState {
  answer: string;
  sources: string[];
  citations: Citation[];
  synthesisType: SynthesisType;
  answerMode: AskMode;
  answerRegion: string | null;
  model: string | null;
  latencyMs: number | null;
  cached: boolean;
  streaming: boolean;
  stages: PipelineStage[];
  evidenceAudit: EvidenceAudit | null;
  verification: VerificationResult | null;
  followups: string[];
  degradedReason: string | null;
  truncatedReason: string | null;
}

export interface Turn {
  q: string;
  answer: string;
  citations: Citation[];
  mode: AskMode;
  evidenceAudit: EvidenceAudit | null;
  verification: VerificationResult | null;
}

export interface StoredSession {
  thread: Turn[];
  asked: string;
  state: AskState | null;
  mode: AskMode;
  minOutlets: MinOutlets;
  region: string | null;
}

export interface CitePreviewState {
  cite: Citation;
  left: number;
  top: number;
  width: number;
  placeBelow: boolean;
}

export interface LiveLeadStory {
  slug: string;
  title: string;
  independent_count: number;
  original_reporting_count?: number;
}

export const MAX_THREAD_TURNS = 5;
export const BACKEND_HISTORY_LIMIT = 5;

export const EMPTY_STATE = (mode: AskMode, region: string | null): AskState => ({
  answer: '',
  sources: [],
  citations: [],
  synthesisType: 'llm',
  answerMode: mode,
  answerRegion: region,
  model: null,
  latencyMs: null,
  cached: false,
  streaming: true,
  stages: [],
  evidenceAudit: null,
  verification: null,
  followups: [],
  degradedReason: null,
  truncatedReason: null,
});

export interface ModeMeta {
  id: AskMode;
  label: string;
  shortPivot: string;
  submitLabel: string;
  placeholder: string;
  storyPlaceholder: string;
  description: string;
}

export const MODE_OPTIONS: ModeMeta[] = [
  {
    id: 'synthesize',
    label: 'Brief',
    shortPivot: 'Summarize brief',
    submitLabel: 'Ask',
    placeholder: 'Ask what independent newsrooms are reporting…',
    storyPlaceholder: 'Ask about this story cluster…',
    description: 'Corroborated wire synthesis collapsing syndicated reprints',
  },
  {
    id: 'verify',
    label: 'Fact-Check',
    shortPivot: 'Fact-check claims',
    submitLabel: 'Verify',
    placeholder: 'Paste a headline or claim to verify across the wire…',
    storyPlaceholder: 'Verify a specific claim from this story…',
    description: 'Atomic sub-claim check with Subjective Logic (b, d, u, K)',
  },
  {
    id: 'framing',
    label: 'Framing',
    shortPivot: 'Compare framing',
    submitLabel: 'Compare',
    placeholder: 'Compare how different desks frame a topic or event…',
    storyPlaceholder: 'Compare newsroom wording & emphasis on this story…',
    description: 'Side-by-side newsroom word choice, emphasis & discrepancies',
  },
  {
    id: 'timeline',
    label: 'Timeline',
    shortPivot: 'Trace timeline',
    submitLabel: 'Trace',
    placeholder: 'Trace how a developing story unfolded chronologically…',
    storyPlaceholder: 'Trace real-world events vs. newsroom filing times…',
    description: 'Chronological sequence separating event time from filing lag',
  },
];

export const MODE_BY_ID: Record<AskMode, ModeMeta> = {
  synthesize: MODE_OPTIONS[0],
  verify: MODE_OPTIONS[1],
  framing: MODE_OPTIONS[2],
  timeline: MODE_OPTIONS[3],
};

export const FLOOR_OPTIONS: {
  value: MinOutlets;
  label: string;
  compact: string;
  hint: string;
  activeClass: string;
}[] = [
  {
    value: 1,
    label: 'Any wire',
    compact: '1+',
    hint: 'Include single-desk dispatches alongside corroborated stories',
    activeClass:
      'border-[var(--foreground)]/35 bg-[var(--foreground)] text-[var(--background)]',
  },
  {
    value: 2,
    label: '2+ Confirmed',
    compact: '2+',
    hint: 'Require at least 2 independent outlets',
    activeClass:
      'border-[var(--signal-amber)]/50 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
  },
  {
    value: 3,
    label: '3+ Record',
    compact: '3+',
    hint: 'Require 3 or more independent outlets on the record',
    activeClass:
      'border-[var(--verified-teal)]/50 bg-[var(--verified-teal)]/12 text-[var(--verified-teal)]',
  },
];

export const REGION_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Global' },
  { value: 'africa', label: 'Africa' },
  { value: 'nigeria', label: 'Nigeria' },
  { value: 'americas', label: 'Americas' },
  { value: 'europe', label: 'Europe' },
  { value: 'asia', label: 'Asia' },
  { value: 'middle-east', label: 'Middle East' },
  { value: 'oceania', label: 'Oceania' },
];

export const SUGGESTIONS_BY_MODE: Record<AskMode, string[]> = {
  synthesize: [
    'What happened today that several independent newsrooms confirm?',
    'What is still unconfirmed on today’s top developing stories?',
    'Summarize the major global diplomacy and security developments on the wire',
  ],
  verify: [
    'Which claims in today’s top headlines have 3+ original reporting desks?',
    'Are any leading stories today actively disputed across newsrooms?',
    'Which breaking headlines right now rely on a single source?',
  ],
  framing: [
    'Compare how independent outlets are framing today’s biggest story',
    'Where does newsroom emphasis diverge across regions today?',
    'Contrast wire agency headlines vs. broadsheet framing on top coverage',
  ],
  timeline: [
    'Trace the chronological timeline of today’s most corroborated story',
    'How did the biggest developing story unfold across newsrooms?',
    'Sequence confirmed milestones vs. late updates on the wire today',
  ],
};

export const STORY_SUGGESTIONS_BY_MODE: Record<AskMode, string[]> = {
  synthesize: [
    'What do independent outlets agree on?',
    'Where does the reporting disagree or leave open questions?',
    'Which details come from original reporting vs. wire reprints?',
  ],
  verify: [
    'Which core facts here are independently corroborated?',
    'What claims rely on a single source or official statement?',
    'Are there conflicting figures, dates, or attributions?',
  ],
  framing: [
    'How do headlines and leads differ across publishers?',
    'What facts do some desks emphasize that others omit?',
    'Compare certainty and hedging language across sources',
  ],
  timeline: [
    'Put the key developments in chronological order',
    'Which newsroom broke this first, and who confirmed next?',
    'What changed between the earliest and latest dispatches?',
  ],
};

export const WAITING_STAGES = [
  'Parsing investigative query…',
  'Searching clustered wire coverage…',
  'Auditing syndication & Subjective Logic…',
  'Preparing grounded brief…',
];

export const VERDICT_STYLE: Record<
  string,
  { label: string; badge: string; dot: string; cardBorder: string }
> = {
  corroborated: {
    label: 'Corroborated',
    badge: 'border-[var(--verified-teal)]/40 bg-[var(--verified-teal)]/10 text-[var(--verified-teal)]',
    dot: 'bg-[var(--verified-teal)]',
    cardBorder: 'border-[var(--verified-teal)]/35',
  },
  developing: {
    label: 'Developing',
    badge: 'border-[var(--signal-amber)]/40 bg-[var(--signal-amber)]/10 text-[var(--signal-amber)]',
    dot: 'bg-[var(--signal-amber)]',
    cardBorder: 'border-[var(--signal-amber)]/35',
  },
  partially_supported: {
    label: 'Partially supported',
    badge: 'border-[var(--signal-amber)]/40 bg-[var(--signal-amber)]/10 text-[var(--signal-amber)]',
    dot: 'bg-[var(--signal-amber)]',
    cardBorder: 'border-[var(--signal-amber)]/35',
  },
  disputed: {
    label: 'Disputed',
    badge: 'border-[var(--wire-red)]/40 bg-[var(--wire-red)]/10 text-[var(--wire-red)]',
    dot: 'bg-[var(--wire-red)]',
    cardBorder: 'border-[var(--wire-red)]/35',
  },
  contradicted: {
    label: 'Contradicted',
    badge: 'border-[var(--wire-red)]/40 bg-[var(--wire-red)]/10 text-[var(--wire-red)]',
    dot: 'bg-[var(--wire-red)]',
    cardBorder: 'border-[var(--wire-red)]/35',
  },
  unsupported: {
    label: 'Attributed only',
    badge: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-muted)]',
    dot: 'bg-[var(--foreground-subtle)]',
    cardBorder: 'border-[var(--border-strong)]',
  },
  single_source_unconfirmed: {
    label: 'Single source',
    badge: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-muted)]',
    dot: 'bg-[var(--foreground-subtle)]',
    cardBorder: 'border-[var(--border-strong)]',
  },
  not_seen_on_wire: {
    label: 'Not seen on wire',
    badge: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-muted)]',
    dot: 'bg-[var(--foreground-subtle)]',
    cardBorder: 'border-[var(--border-strong)]',
  },
};

export const AUDIT_STRENGTH_STYLE: Record<EvidenceStrength, { label: string; className: string }> = {
  high: {
    label: 'High consensus',
    className: 'border-[var(--verified-teal)]/40 bg-[var(--verified-teal)]/10 text-[var(--verified-teal)]',
  },
  moderate: {
    label: 'Moderate consensus',
    className: 'border-[var(--signal-amber)]/40 bg-[var(--signal-amber)]/10 text-[var(--signal-amber)]',
  },
  limited: {
    label: 'Limited wire',
    className: 'border-[var(--signal-amber)]/35 bg-[var(--surface)] text-[var(--signal-amber)]',
  },
  insufficient: {
    label: 'Unobserved',
    className: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-muted)]',
  },
};
