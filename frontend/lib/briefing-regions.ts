/**
 * Shared regional briefing edition definitions used by both Server Components
 * (`app/briefing/page.tsx`) and Client Components (`BriefingControls.tsx`).
 *
 * Kept outside `"use client"` modules so Server Components receive a real
 * array rather than a Next.js Client Reference proxy.
 */
export const BRIEFING_REGIONS = [
  { id: 'global', label: 'Global' },
  { id: 'africa', label: 'Africa' },
  { id: 'nigeria', label: 'Nigeria' },
  { id: 'europe', label: 'Europe' },
  { id: 'americas', label: 'Americas' },
  { id: 'asia', label: 'Asia' },
  { id: 'middle-east', label: 'Middle East' },
] as const;

export type BriefingRegionId = (typeof BRIEFING_REGIONS)[number]['id'];
