/**
 * Data model for the footer Wire Observatory globe.
 *
 * Everything here is pure (no DOM), so the shell component can build the
 * payload from live API responses and the canvas engine only ever receives
 * already-resolved desks and story routes.
 *
 *   - A desk is a city where one or more monitored feeds publish from. Feeds
 *     are grouped by their newsroom city, not by feed, so "BBC News" and "BBC
 *     World" light one London point, not two.
 *   - A story route is one corroborated story drawn as great-circle arcs from
 *     the desk that reported it first to every other desk that picked it up.
 */

import type { SourceInfo, StoryDetail } from '@/lib/types';

export type RegionId =
  | 'global'
  | 'africa'
  | 'americas'
  | 'europe'
  | 'middle-east'
  | 'asia'
  | 'oceania';

export interface RegionFocusSpec {
  id: RegionId;
  label: string;
  lat: number;
  lon: number;
  briefingRegion: string;
}

export const GLOBE_REGIONS: RegionFocusSpec[] = [
  { id: 'global', label: 'Global', lat: 20, lon: 12, briefingRegion: 'global' },
  { id: 'africa', label: 'Africa', lat: 4, lon: 18, briefingRegion: 'africa' },
  { id: 'europe', label: 'Europe', lat: 49, lon: 10, briefingRegion: 'europe' },
  { id: 'americas', label: 'Americas', lat: 18, lon: -74, briefingRegion: 'americas' },
  { id: 'middle-east', label: 'Middle East', lat: 28, lon: 44, briefingRegion: 'middle-east' },
  { id: 'asia', label: 'Asia', lat: 26, lon: 104, briefingRegion: 'asia' },
  { id: 'oceania', label: 'Oceania', lat: -28, lon: 148, briefingRegion: 'global' },
];

export interface GlobeDesk {
  /** Stable city key, e.g. `london`. */
  id: string;
  city: string;
  /** Countries or bodies publishing from this city, e.g. ["United States", "United Nations"]. */
  countries: string[];
  region: RegionId;
  lat: number;
  lon: number;
  /** IANA time zone, used for the hover card's local clock. */
  tz: string;
  /** Number of distinct newsrooms (publisher domains) at this desk. */
  newsrooms: number;
  /** Newsroom display names, largest first, for the hover card. */
  outlets: string[];
  /** Feeds currently failing or stale at this desk. */
  unhealthy: number;
}

export interface GlobeStory {
  slug: string;
  title: string;
  independent: number;
  /** Desk ids in the order outlets joined; index 0 is the origin desk. */
  deskIds: string[];
}

export interface GlobePayload {
  desks: GlobeDesk[];
  stories: GlobeStory[];
  newsrooms: number;
  countries: number;
}

interface CitySpec {
  key: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  tz: string;
  region: RegionId;
}

/**
 * ISO country (plus EU / UN) -> the city its monitored newsrooms publish from.
 * Covers today's registry and the countries planned in the source expansion,
 * so new feeds light up without a frontend change.
 */
const CITY_BY_COUNTRY: Record<string, CitySpec> = {
  US: { key: 'new-york', city: 'New York', country: 'United States', lat: 40.71, lon: -74.01, tz: 'America/New_York', region: 'americas' },
  UN: { key: 'new-york', city: 'New York', country: 'United Nations', lat: 40.71, lon: -74.01, tz: 'America/New_York', region: 'americas' },
  CA: { key: 'toronto', city: 'Toronto', country: 'Canada', lat: 43.65, lon: -79.38, tz: 'America/Toronto', region: 'americas' },
  MX: { key: 'mexico-city', city: 'Mexico City', country: 'Mexico', lat: 19.43, lon: -99.13, tz: 'America/Mexico_City', region: 'americas' },
  BR: { key: 'sao-paulo', city: 'São Paulo', country: 'Brazil', lat: -23.55, lon: -46.63, tz: 'America/Sao_Paulo', region: 'americas' },
  AR: { key: 'buenos-aires', city: 'Buenos Aires', country: 'Argentina', lat: -34.6, lon: -58.38, tz: 'America/Argentina/Buenos_Aires', region: 'americas' },
  UY: { key: 'montevideo', city: 'Montevideo', country: 'Uruguay', lat: -34.9, lon: -56.16, tz: 'America/Montevideo', region: 'americas' },
  CL: { key: 'santiago', city: 'Santiago', country: 'Chile', lat: -33.45, lon: -70.67, tz: 'America/Santiago', region: 'americas' },
  CO: { key: 'bogota', city: 'Bogotá', country: 'Colombia', lat: 4.71, lon: -74.07, tz: 'America/Bogota', region: 'americas' },
  PE: { key: 'lima', city: 'Lima', country: 'Peru', lat: -12.05, lon: -77.04, tz: 'America/Lima', region: 'americas' },
  GB: { key: 'london', city: 'London', country: 'United Kingdom', lat: 51.51, lon: -0.13, tz: 'Europe/London', region: 'europe' },
  IE: { key: 'dublin', city: 'Dublin', country: 'Ireland', lat: 53.35, lon: -6.26, tz: 'Europe/Dublin', region: 'europe' },
  FR: { key: 'paris', city: 'Paris', country: 'France', lat: 48.86, lon: 2.35, tz: 'Europe/Paris', region: 'europe' },
  ES: { key: 'madrid', city: 'Madrid', country: 'Spain', lat: 40.42, lon: -3.7, tz: 'Europe/Madrid', region: 'europe' },
  PT: { key: 'lisbon', city: 'Lisbon', country: 'Portugal', lat: 38.72, lon: -9.14, tz: 'Europe/Lisbon', region: 'europe' },
  DE: { key: 'berlin', city: 'Berlin', country: 'Germany', lat: 52.52, lon: 13.4, tz: 'Europe/Berlin', region: 'europe' },
  NL: { key: 'amsterdam', city: 'Amsterdam', country: 'Netherlands', lat: 52.37, lon: 4.9, tz: 'Europe/Amsterdam', region: 'europe' },
  BE: { key: 'brussels', city: 'Brussels', country: 'Belgium', lat: 50.85, lon: 4.35, tz: 'Europe/Brussels', region: 'europe' },
  EU: { key: 'brussels', city: 'Brussels', country: 'European Union', lat: 50.85, lon: 4.35, tz: 'Europe/Brussels', region: 'europe' },
  CH: { key: 'geneva', city: 'Geneva', country: 'Switzerland', lat: 46.2, lon: 6.14, tz: 'Europe/Zurich', region: 'europe' },
  AT: { key: 'vienna', city: 'Vienna', country: 'Austria', lat: 48.21, lon: 16.37, tz: 'Europe/Vienna', region: 'europe' },
  IT: { key: 'rome', city: 'Rome', country: 'Italy', lat: 41.9, lon: 12.5, tz: 'Europe/Rome', region: 'europe' },
  GR: { key: 'athens', city: 'Athens', country: 'Greece', lat: 37.98, lon: 23.73, tz: 'Europe/Athens', region: 'europe' },
  SE: { key: 'stockholm', city: 'Stockholm', country: 'Sweden', lat: 59.33, lon: 18.07, tz: 'Europe/Stockholm', region: 'europe' },
  PL: { key: 'warsaw', city: 'Warsaw', country: 'Poland', lat: 52.23, lon: 21.01, tz: 'Europe/Warsaw', region: 'europe' },
  RS: { key: 'belgrade', city: 'Belgrade', country: 'Serbia', lat: 44.79, lon: 20.45, tz: 'Europe/Belgrade', region: 'europe' },
  UA: { key: 'kyiv', city: 'Kyiv', country: 'Ukraine', lat: 50.45, lon: 30.52, tz: 'Europe/Kyiv', region: 'europe' },
  RU: { key: 'moscow', city: 'Moscow', country: 'Russia', lat: 55.76, lon: 37.62, tz: 'Europe/Moscow', region: 'europe' },
  TR: { key: 'istanbul', city: 'Istanbul', country: 'Türkiye', lat: 41.01, lon: 28.98, tz: 'Europe/Istanbul', region: 'middle-east' },
  IL: { key: 'jerusalem', city: 'Jerusalem', country: 'Israel', lat: 31.77, lon: 35.21, tz: 'Asia/Jerusalem', region: 'middle-east' },
  LB: { key: 'beirut', city: 'Beirut', country: 'Lebanon', lat: 33.89, lon: 35.5, tz: 'Asia/Beirut', region: 'middle-east' },
  JO: { key: 'amman', city: 'Amman', country: 'Jordan', lat: 31.95, lon: 35.93, tz: 'Asia/Amman', region: 'middle-east' },
  SA: { key: 'riyadh', city: 'Riyadh', country: 'Saudi Arabia', lat: 24.71, lon: 46.68, tz: 'Asia/Riyadh', region: 'middle-east' },
  QA: { key: 'doha', city: 'Doha', country: 'Qatar', lat: 25.29, lon: 51.53, tz: 'Asia/Qatar', region: 'middle-east' },
  AE: { key: 'dubai', city: 'Dubai', country: 'United Arab Emirates', lat: 25.2, lon: 55.27, tz: 'Asia/Dubai', region: 'middle-east' },
  IR: { key: 'tehran', city: 'Tehran', country: 'Iran', lat: 35.69, lon: 51.39, tz: 'Asia/Tehran', region: 'middle-east' },
  EG: { key: 'cairo', city: 'Cairo', country: 'Egypt', lat: 30.04, lon: 31.24, tz: 'Africa/Cairo', region: 'africa' },
  MA: { key: 'rabat', city: 'Rabat', country: 'Morocco', lat: 34.02, lon: -6.84, tz: 'Africa/Casablanca', region: 'africa' },
  SN: { key: 'dakar', city: 'Dakar', country: 'Senegal', lat: 14.72, lon: -17.47, tz: 'Africa/Dakar', region: 'africa' },
  GH: { key: 'accra', city: 'Accra', country: 'Ghana', lat: 5.6, lon: -0.19, tz: 'Africa/Accra', region: 'africa' },
  NG: { key: 'lagos', city: 'Lagos', country: 'Nigeria', lat: 6.52, lon: 3.38, tz: 'Africa/Lagos', region: 'africa' },
  CG: { key: 'brazzaville', city: 'Brazzaville', country: 'Republic of the Congo', lat: -4.27, lon: 15.28, tz: 'Africa/Brazzaville', region: 'africa' },
  ET: { key: 'addis-ababa', city: 'Addis Ababa', country: 'Ethiopia', lat: 9.03, lon: 38.74, tz: 'Africa/Addis_Ababa', region: 'africa' },
  KE: { key: 'nairobi', city: 'Nairobi', country: 'Kenya', lat: -1.29, lon: 36.82, tz: 'Africa/Nairobi', region: 'africa' },
  UG: { key: 'kampala', city: 'Kampala', country: 'Uganda', lat: 0.35, lon: 32.58, tz: 'Africa/Kampala', region: 'africa' },
  RW: { key: 'kigali', city: 'Kigali', country: 'Rwanda', lat: -1.94, lon: 30.06, tz: 'Africa/Kigali', region: 'africa' },
  TZ: { key: 'dar-es-salaam', city: 'Dar es Salaam', country: 'Tanzania', lat: -6.79, lon: 39.21, tz: 'Africa/Dar_es_Salaam', region: 'africa' },
  ZW: { key: 'harare', city: 'Harare', country: 'Zimbabwe', lat: -17.83, lon: 31.05, tz: 'Africa/Harare', region: 'africa' },
  ZA: { key: 'johannesburg', city: 'Johannesburg', country: 'South Africa', lat: -26.2, lon: 28.05, tz: 'Africa/Johannesburg', region: 'africa' },
  PK: { key: 'karachi', city: 'Karachi', country: 'Pakistan', lat: 24.86, lon: 67.01, tz: 'Asia/Karachi', region: 'asia' },
  IN: { key: 'new-delhi', city: 'New Delhi', country: 'India', lat: 28.61, lon: 77.21, tz: 'Asia/Kolkata', region: 'asia' },
  NP: { key: 'kathmandu', city: 'Kathmandu', country: 'Nepal', lat: 27.72, lon: 85.32, tz: 'Asia/Kathmandu', region: 'asia' },
  BD: { key: 'dhaka', city: 'Dhaka', country: 'Bangladesh', lat: 23.81, lon: 90.41, tz: 'Asia/Dhaka', region: 'asia' },
  LK: { key: 'colombo', city: 'Colombo', country: 'Sri Lanka', lat: 6.93, lon: 79.85, tz: 'Asia/Colombo', region: 'asia' },
  TH: { key: 'bangkok', city: 'Bangkok', country: 'Thailand', lat: 13.76, lon: 100.5, tz: 'Asia/Bangkok', region: 'asia' },
  VN: { key: 'hanoi', city: 'Hanoi', country: 'Vietnam', lat: 21.03, lon: 105.85, tz: 'Asia/Ho_Chi_Minh', region: 'asia' },
  MY: { key: 'kuala-lumpur', city: 'Kuala Lumpur', country: 'Malaysia', lat: 3.14, lon: 101.69, tz: 'Asia/Kuala_Lumpur', region: 'asia' },
  SG: { key: 'singapore', city: 'Singapore', country: 'Singapore', lat: 1.35, lon: 103.82, tz: 'Asia/Singapore', region: 'asia' },
  ID: { key: 'jakarta', city: 'Jakarta', country: 'Indonesia', lat: -6.2, lon: 106.85, tz: 'Asia/Jakarta', region: 'asia' },
  PH: { key: 'manila', city: 'Manila', country: 'Philippines', lat: 14.6, lon: 120.98, tz: 'Asia/Manila', region: 'asia' },
  HK: { key: 'hong-kong', city: 'Hong Kong', country: 'Hong Kong', lat: 22.32, lon: 114.17, tz: 'Asia/Hong_Kong', region: 'asia' },
  TW: { key: 'taipei', city: 'Taipei', country: 'Taiwan', lat: 25.03, lon: 121.57, tz: 'Asia/Taipei', region: 'asia' },
  CN: { key: 'beijing', city: 'Beijing', country: 'China', lat: 39.9, lon: 116.4, tz: 'Asia/Shanghai', region: 'asia' },
  KR: { key: 'seoul', city: 'Seoul', country: 'South Korea', lat: 37.57, lon: 126.98, tz: 'Asia/Seoul', region: 'asia' },
  JP: { key: 'tokyo', city: 'Tokyo', country: 'Japan', lat: 35.68, lon: 139.69, tz: 'Asia/Tokyo', region: 'asia' },
  AU: { key: 'sydney', city: 'Sydney', country: 'Australia', lat: -33.87, lon: 151.21, tz: 'Australia/Sydney', region: 'oceania' },
  NZ: { key: 'auckland', city: 'Auckland', country: 'New Zealand', lat: -36.85, lon: 174.76, tz: 'Pacific/Auckland', region: 'oceania' },
  FJ: { key: 'suva', city: 'Suva', country: 'Fiji', lat: -18.14, lon: 178.44, tz: 'Pacific/Fiji', region: 'oceania' },
};

/**
 * Snapshot of the registry used only when the API cannot be reached, so the
 * footer never renders an empty planet. Real counts replace it on load.
 */
const FALLBACK_REGISTRY: [string, number][] = [
  ['US', 36], ['GB', 12], ['NG', 7], ['FR', 5], ['CH', 3], ['IN', 3], ['AU', 2],
  ['JP', 2], ['SG', 2], ['EU', 2], ['KE', 1], ['ZA', 1], ['GH', 1], ['QA', 1],
  ['TR', 1], ['SA', 1], ['AE', 1], ['IL', 1], ['DE', 1], ['ES', 1], ['UA', 1],
  ['RS', 1], ['AT', 1], ['PK', 1], ['PH', 1], ['HK', 1], ['KR', 1], ['NZ', 1],
  ['BR', 1], ['AR', 1], ['UY', 1], ['CA', 1], ['CG', 1],
];

function newsroomKey(source: SourceInfo): string {
  return (source.publisher_domain || source.parent_organization || source.name).toLowerCase();
}

interface DeskAccumulator {
  spec: CitySpec;
  countries: Set<string>;
  newsrooms: Map<string, { name: string; articles: number }>;
  unhealthy: number;
}

function finalizeDesks(acc: Map<string, DeskAccumulator>): GlobeDesk[] {
  return [...acc.values()]
    .map(({ spec, countries, newsrooms, unhealthy }) => ({
      id: spec.key,
      city: spec.city,
      countries: [...countries],
      region: spec.region,
      lat: spec.lat,
      lon: spec.lon,
      tz: spec.tz,
      newsrooms: newsrooms.size,
      outlets: [...newsrooms.values()]
        .sort((a, b) => b.articles - a.articles)
        .map((n) => n.name),
      unhealthy,
    }))
    .sort((a, b) => b.newsrooms - a.newsrooms);
}

/** Shortens "BBC News (World)" style feed names to the newsroom's name. */
function outletName(source: SourceInfo): string {
  return source.name.replace(/\s*\((?:[^)]*)\)\s*$/, '').trim() || source.name;
}

export function buildGlobePayload(
  sources: SourceInfo[],
  stories: StoryDetail[],
): GlobePayload {
  const acc = new Map<string, DeskAccumulator>();
  const deskBySourceName = new Map<string, string>();
  const allNewsrooms = new Set<string>();
  const allCountries = new Set<string>();

  for (const source of sources) {
    if (!source.is_active) continue;
    const code = (source.country || '').toUpperCase();
    const spec = CITY_BY_COUNTRY[code];
    if (!spec) continue;
    let desk = acc.get(spec.key);
    if (!desk) {
      desk = { spec, countries: new Set(), newsrooms: new Map(), unhealthy: 0 };
      acc.set(spec.key, desk);
    }
    desk.countries.add(spec.country);
    const key = newsroomKey(source);
    const existing = desk.newsrooms.get(key);
    if (existing) existing.articles += source.article_count || 0;
    else desk.newsrooms.set(key, { name: outletName(source), articles: source.article_count || 0 });
    if (source.health === 'failing' || source.health === 'stale') desk.unhealthy += 1;
    deskBySourceName.set(source.name, spec.key);
    allNewsrooms.add(key);
    if (code !== 'EU' && code !== 'UN') allCountries.add(code);
  }

  if (acc.size === 0) return fallbackPayload();

  const desks = finalizeDesks(acc);
  const seen = new Set<string>();
  const routes: GlobeStory[] = [];
  for (const story of stories) {
    if (seen.has(story.slug)) continue;
    seen.add(story.slug);
    const deskIds: string[] = [];
    for (const name of story.sources || []) {
      const id = deskBySourceName.get(name);
      if (id && !deskIds.includes(id)) deskIds.push(id);
    }
    if (deskIds.length < 2) continue;
    routes.push({
      slug: story.slug,
      title: story.title,
      independent: story.independent_count || story.source_count || deskIds.length,
      deskIds,
    });
    if (routes.length >= 8) break;
  }

  return {
    desks,
    stories: routes,
    newsrooms: allNewsrooms.size,
    countries: allCountries.size,
  };
}

export function fallbackPayload(): GlobePayload {
  const acc = new Map<string, DeskAccumulator>();
  let newsrooms = 0;
  for (const [code, count] of FALLBACK_REGISTRY) {
    const spec = CITY_BY_COUNTRY[code];
    let desk = acc.get(spec.key);
    if (!desk) {
      desk = { spec, countries: new Set(), newsrooms: new Map(), unhealthy: 0 };
      acc.set(spec.key, desk);
    }
    desk.countries.add(spec.country);
    for (let i = 0; i < count; i++) {
      desk.newsrooms.set(`${code}-${i}`, { name: '', articles: 0 });
    }
    newsrooms += count;
  }
  const desks = finalizeDesks(acc).map((d) => ({ ...d, outlets: [] }));
  return {
    desks,
    stories: [],
    newsrooms,
    countries: FALLBACK_REGISTRY.filter(([c]) => c !== 'EU').length,
  };
}

/**
 * Point on Earth where the sun is directly overhead right now.
 *
 * Declination from the day of year and longitude from UTC with the equation
 * of time, accurate to well under a degree — more than the ASCII lattice can
 * resolve — so the globe's day and night match the real planet.
 */
export function subsolarPoint(date: Date): { lat: number; lon: number } {
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = (date.getTime() - startOfYear) / 86_400_000;
  const declination = -23.44 * Math.cos(((2 * Math.PI) / 365) * (dayOfYear + 10));
  const b = (2 * Math.PI * (dayOfYear - 81)) / 364;
  const equationOfTimeMin = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  let lon = -15 * (utcHours - 12 + equationOfTimeMin / 60);
  lon = ((lon + 540) % 360) - 180;
  return { lat: declination, lon };
}

/** True when the sun is above the horizon at the given point. */
export function isDaylightAt(lat: number, lon: number, date: Date): boolean {
  const sun = subsolarPoint(date);
  const toRad = Math.PI / 180;
  const cosAngle =
    Math.sin(lat * toRad) * Math.sin(sun.lat * toRad) +
    Math.cos(lat * toRad) * Math.cos(sun.lat * toRad) * Math.cos((lon - sun.lon) * toRad);
  return cosAngle > -0.0145; // sun's upper limb plus refraction
}
