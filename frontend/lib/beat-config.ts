/**
 * Editorial configuration for all 9 Ultra News beat desks.
 *
 * Pure TypeScript data module (no "use client") so both Server Components
 * and Client Components can import it cleanly without crossing a client boundary.
 */

import type { AskMode } from '@/components/AskProvider';
import { BRIEFING_REGIONS } from './briefing-regions';

export const BEAT_ORDER = [
  'world',
  'politics',
  'business',
  'tech',
  'science',
  'climate',
  'health',
  'culture',
  'sports',
] as const;

export type BeatSlug = (typeof BEAT_ORDER)[number];

export interface BeatPrompt {
  mode: AskMode;
  label: string;
  query: string;
}

export interface BeatConfig {
  slug: BeatSlug;
  deskLabel: string;
  coverageFocus: string;
  prompts: readonly [BeatPrompt, BeatPrompt, BeatPrompt];
}

export const ASK_MODE_META: Record<
  AskMode,
  { label: string; shortLabel: string; toneVar: string }
> = {
  synthesize: {
    label: 'Brief',
    shortLabel: 'Brief',
    toneVar: '--verified-teal',
  },
  framing: {
    label: 'Framing',
    shortLabel: 'Framing',
    toneVar: '--foreground',
  },
  verify: {
    label: 'Fact-Check',
    shortLabel: 'Fact-Check',
    toneVar: '--signal-amber',
  },
  timeline: {
    label: 'Timeline',
    shortLabel: 'Timeline',
    toneVar: '--foreground-muted',
  },
};

export const BEAT_CONFIG: Record<BeatSlug, BeatConfig> = {
  world: {
    slug: 'world',
    deskLabel: 'International Desk',
    coverageFocus:
      'Diplomacy, armed conflict, cross-border crises, and multilateral institutions — separated from domestic feeds.',
    prompts: [
      {
        mode: 'synthesize',
        label: 'Corroborated global crises',
        query:
          'What are the most corroborated international and diplomatic developments right now?',
      },
      {
        mode: 'framing',
        label: 'Compare regional framing',
        query:
          'Compare how newsrooms across different regions are framing the biggest world story today.',
      },
      {
        mode: 'verify',
        label: 'Audit single-source claims',
        query:
          'Which world news claims today rest on a single source or remain unconfirmed?',
      },
    ],
  },
  politics: {
    slug: 'politics',
    deskLabel: 'Politics & Policy Desk',
    coverageFocus:
      'Elections, legislatures, executive action, and constitutional law — tracked across competing newsrooms.',
    prompts: [
      {
        mode: 'synthesize',
        label: 'Confirmed policy & elections',
        query:
          'What are the most corroborated political and policy developments right now?',
      },
      {
        mode: 'framing',
        label: 'Compare newsroom framing',
        query:
          'Compare how different newsrooms are framing the biggest political story today.',
      },
      {
        mode: 'verify',
        label: 'Check unconfirmed briefings',
        query:
          'Which claims in political coverage today rest on only one source or anonymous briefings?',
      },
    ],
  },
  business: {
    slug: 'business',
    deskLabel: 'Markets & Economy Desk',
    coverageFocus:
      'Central banks, earnings, trade, regulation, and corporate shifts — anchored to primary filings where available.',
    prompts: [
      {
        mode: 'synthesize',
        label: 'Corroborated market movers',
        query:
          'What are the most corroborated business, markets, and central bank developments right now?',
      },
      {
        mode: 'verify',
        label: 'Verify deal & market rumors',
        query:
          'Which market, M&A, or economic claims today come from a single source or remain unconfirmed?',
      },
      {
        mode: 'timeline',
        label: 'Trace the market timeline',
        query:
          'Trace the chronological sequence of the biggest business or economic story developing right now.',
      },
    ],
  },
  tech: {
    slug: 'tech',
    deskLabel: 'Technology & AI Desk',
    coverageFocus:
      'Frontier AI, semiconductors, cybersecurity, platforms, and digital policy — separated from launch hype.',
    prompts: [
      {
        mode: 'synthesize',
        label: 'Corroborated AI & chip moves',
        query:
          'What are the most corroborated technology and AI developments right now?',
      },
      {
        mode: 'framing',
        label: 'Compare big tech framing',
        query:
          'Compare how different newsrooms are framing the biggest technology story today.',
      },
      {
        mode: 'verify',
        label: 'Check unconfirmed tech claims',
        query:
          'What claims in technology coverage today rest on only a single source or remain unconfirmed?',
      },
    ],
  },
  science: {
    slug: 'science',
    deskLabel: 'Science & Discovery Desk',
    coverageFocus:
      'Peer-reviewed research, spaceflight, physics, and the natural world — checked for independent replication.',
    prompts: [
      {
        mode: 'synthesize',
        label: 'Confirmed research milestones',
        query:
          'What are the most corroborated science and spaceflight developments right now?',
      },
      {
        mode: 'verify',
        label: 'Audit early study claims',
        query:
          'Which scientific findings on the wire today rest on a single report or await wider corroboration?',
      },
      {
        mode: 'framing',
        label: 'Compare science coverage',
        query:
          'Compare how newsrooms are framing and contextualising the biggest science story today.',
      },
    ],
  },
  climate: {
    slug: 'climate',
    deskLabel: 'Climate & Energy Desk',
    coverageFocus:
      'Extreme weather, emissions, grids, renewables, and conservation — tracking both physical events and policy.',
    prompts: [
      {
        mode: 'synthesize',
        label: 'Corroborated climate & energy',
        query:
          'What are the most corroborated climate, extreme weather, and energy developments right now?',
      },
      {
        mode: 'framing',
        label: 'Compare transition framing',
        query:
          'Compare how different newsrooms are framing the biggest climate or energy story today.',
      },
      {
        mode: 'timeline',
        label: 'Trace unfolding weather events',
        query:
          'Lay out the timeline of the most significant climate or extreme weather event on the wire.',
      },
    ],
  },
  health: {
    slug: 'health',
    deskLabel: 'Health & Medicine Desk',
    coverageFocus:
      'Public health agencies, clinical trials, outbreaks, and medical systems — separating guidance from preliminary reports.',
    prompts: [
      {
        mode: 'synthesize',
        label: 'Verified public health news',
        query:
          'What are the most corroborated health, medicine, and public health updates right now?',
      },
      {
        mode: 'verify',
        label: 'Audit outbreak & trial claims',
        query:
          'Which health or outbreak claims today rest on a single source or lack official confirmation?',
      },
      {
        mode: 'timeline',
        label: 'Trace outbreak & policy arc',
        query:
          'Build a chronological timeline of the leading public health story developing right now.',
      },
    ],
  },
  culture: {
    slug: 'culture',
    deskLabel: 'Culture & Arts Desk',
    coverageFocus:
      'Cinema, literature, music, museums, and criticism — mapping major releases alongside industry shifts.',
    prompts: [
      {
        mode: 'synthesize',
        label: 'Top corroborated culture',
        query:
          'What are the most corroborated film, music, arts, and culture stories right now?',
      },
      {
        mode: 'framing',
        label: 'Compare critical reception',
        query:
          'Compare how different newsrooms are framing the biggest culture or entertainment story today.',
      },
      {
        mode: 'verify',
        label: 'Check industry & casting rumors',
        query:
          'Which culture or entertainment reports today rely on only a single source or remain unconfirmed?',
      },
    ],
  },
  sports: {
    slug: 'sports',
    deskLabel: 'Global Sports Desk',
    coverageFocus:
      'Major tournaments, match results, governance, and transfers — distinguishing confirmed deals from rumors.',
    prompts: [
      {
        mode: 'synthesize',
        label: 'Confirmed results & governance',
        query:
          'What are the most corroborated sports results and governance stories right now?',
      },
      {
        mode: 'verify',
        label: 'Separate deals from rumors',
        query:
          'Which transfer, injury, or sports governance claims today rest on only a single source?',
      },
      {
        mode: 'timeline',
        label: 'Trace match & tournament arc',
        query:
          'Trace the timeline of the biggest sports story or tournament development on the wire.',
      },
    ],
  },
};

export function getBeatConfig(category: string): BeatConfig | null {
  return (BEAT_CONFIG as Record<string, BeatConfig | undefined>)[category] ?? null;
}

const REGION_LABEL_MAP = new Map<string, string>(
  BRIEFING_REGIONS.map((r) => [r.id.toLowerCase(), r.label])
);

const ACRONYM_REGIONS = new Set(['uk', 'us', 'usa', 'eu', 'uae', 'un']);

export function formatRegionLabel(region: string): string {
  const key = region.trim().toLowerCase();
  const known = REGION_LABEL_MAP.get(key);
  if (known) return known;
  return key
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) =>
      ACRONYM_REGIONS.has(part)
        ? part.toUpperCase()
        : part.charAt(0).toUpperCase() + part.slice(1)
    )
    .join(' ');
}
