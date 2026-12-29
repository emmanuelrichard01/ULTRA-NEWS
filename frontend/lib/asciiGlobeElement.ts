/**
 * `<ultra-wire-globe>` — Native Custom HTML Web Component (Shadow DOM).
 *
 * A 3D sphere-projected ASCII Earth & Global Corroboration Wire visualizer
 * built with zero external dependencies:
 *
 *   - Golden-angle Fibonacci spherical lattice (~1,380 points) projected via
 *     true perspective foreshortening (`focal / (focal - z)`) with 3D yaw/pitch
 *     rotation matrices and directional + Fresnel atmospheric rim shading.
 *   - Procedural world-continent elevation mask (Americas, Europe, Africa,
 *     Middle East, Asia, Japan, UK, Greenland, Australia/Oceania) mapped onto
 *     a calibrated editorial ASCII density ramp (` .:-=+*#%@`).
 *   - 14 real monitored global newsroom bureaus (Lagos, London, New York,
 *     Washington, Paris, Doha, Nairobi, Johannesburg, Tokyo, Singapore,
 *     Sydney, Geneva, Sao Paulo, New Delhi) connected by animated 3D spherical
 *     SLERP great-circle corroboration arcs.
 *   - Tactile spatial physics:
 *       1. Direct 1:1 pointer drag (`setPointerCapture`) with Apple-style
 *          velocity handoff and exponential inertia decay.
 *       2. Fine-pointer proximity lens: gently tilts perspective, illuminates
 *          and steps up ASCII density near the cursor, and deflects glyphs
 *          radially with spring return.
 *       3. Click / region-focus geodesic shockwave ripple expanding outward
 *          across the 3D sphere in `--verified-teal` -> `--signal-amber`.
 *   - Strict performance & accessibility discipline:
 *       - Auto-pauses `requestAnimationFrame` via `IntersectionObserver` when
 *         offscreen and `visibilitychange` when backgrounded (0% idle CPU).
 *       - Renders a crisp static frame under `prefers-reduced-motion: reduce`.
 */

export interface GlobeBureau {
  id: string;
  city: string;
  region: RegionId;
  lat: number;
  lon: number;
  outlets: string;
  tier: 'teal' | 'amber' | 'red';
}

export type RegionId =
  | 'global'
  | 'africa'
  | 'americas'
  | 'europe'
  | 'middle-east'
  | 'asia'
  | 'oceania';

export type GlobeMode = 'editorial' | 'wireframe' | 'signal';

export interface RegionFocusSpec {
  id: RegionId;
  label: string;
  lat: number;
  lon: number;
  hub: string;
  briefingRegion: string;
  summary: string;
}

export const GLOBE_REGIONS: RegionFocusSpec[] = [
  {
    id: 'global',
    label: 'Global',
    lat: 18,
    lon: 14,
    hub: '56 feeds · 7 regions',
    briefingRegion: 'global',
    summary: 'All monitored newsrooms & institutional wires worldwide',
  },
  {
    id: 'africa',
    label: 'Africa',
    lat: 6.5,
    lon: 12,
    hub: 'Lagos · Nairobi · Johannesburg',
    briefingRegion: 'africa',
    summary: 'West, East & Southern African independent desks & regional wires',
  },
  {
    id: 'europe',
    label: 'Europe',
    lat: 49,
    lon: 8,
    hub: 'London · Paris · Geneva',
    briefingRegion: 'europe',
    summary: 'European broadcasters, broadsheets & multilateral regulators',
  },
  {
    id: 'americas',
    label: 'Americas',
    lat: 32,
    lon: -76,
    hub: 'New York · Washington · São Paulo',
    briefingRegion: 'americas',
    summary: 'North & South American bureaus, central banks & filings',
  },
  {
    id: 'middle-east',
    label: 'Middle East',
    lat: 26,
    lon: 46,
    hub: 'Doha · Cairo · Jerusalem',
    briefingRegion: 'middle-east',
    summary: 'MENA correspondents & cross-border diplomatic desks',
  },
  {
    id: 'asia',
    label: 'Asia',
    lat: 24,
    lon: 108,
    hub: 'Tokyo · Singapore · New Delhi',
    briefingRegion: 'asia',
    summary: 'East, South & Southeast Asian tech, trade & policy wires',
  },
  {
    id: 'oceania',
    label: 'Oceania',
    lat: -25,
    lon: 140,
    hub: 'Sydney · Auckland',
    briefingRegion: 'global',
    summary: 'Pacific rim reporting & maritime/climate desks',
  },
];

export const GLOBE_BUREAUS: GlobeBureau[] = [
  { id: 'lagos', city: 'Lagos', region: 'africa', lat: 6.5, lon: 3.4, outlets: 'Channels · Premium Times · Vanguard', tier: 'teal' },
  { id: 'nairobi', city: 'Nairobi', region: 'africa', lat: -1.3, lon: 36.8, outlets: 'East Africa Desks', tier: 'amber' },
  { id: 'joburg', city: 'Johannesburg', region: 'africa', lat: -26.2, lon: 28.0, outlets: 'Daily Maverick · SABC', tier: 'teal' },
  { id: 'london', city: 'London', region: 'europe', lat: 51.5, lon: -0.1, outlets: 'BBC · Guardian · FT · Reuters', tier: 'teal' },
  { id: 'paris', city: 'Paris', region: 'europe', lat: 48.9, lon: 2.3, outlets: 'France 24 · AFP', tier: 'teal' },
  { id: 'geneva', city: 'Geneva', region: 'europe', lat: 46.2, lon: 6.1, outlets: 'WHO · UN · ECB Primary', tier: 'amber' },
  { id: 'nyc', city: 'New York', region: 'americas', lat: 40.7, lon: -74.0, outlets: 'NYT · AP · WSJ · Bloomberg', tier: 'teal' },
  { id: 'dc', city: 'Washington', region: 'americas', lat: 38.9, lon: -77.0, outlets: 'NPR · WaPo · Federal Reserve', tier: 'amber' },
  { id: 'saopaulo', city: 'São Paulo', region: 'americas', lat: -23.5, lon: -46.6, outlets: 'LatAm Wire Bureaus', tier: 'amber' },
  { id: 'doha', city: 'Doha', region: 'middle-east', lat: 25.3, lon: 51.5, outlets: 'Al Jazeera English', tier: 'red' },
  { id: 'delhi', city: 'New Delhi', region: 'asia', lat: 28.6, lon: 77.2, outlets: 'The Hindu · India Today', tier: 'teal' },
  { id: 'singapore', city: 'Singapore', region: 'asia', lat: 1.3, lon: 103.8, outlets: 'The Straits Times · CNA', tier: 'teal' },
  { id: 'tokyo', city: 'Tokyo', region: 'asia', lat: 35.7, lon: 139.7, outlets: 'NHK · Japan Times · Nikkei', tier: 'teal' },
  { id: 'sydney', city: 'Sydney', region: 'oceania', lat: -33.9, lon: 151.2, outlets: 'ABC Australia · SMH', tier: 'amber' },
];

const CORROBORATION_LINKS: [number, number][] = [
  [0, 3], // Lagos <-> London
  [3, 6], // London <-> New York
  [6, 7], // New York <-> Washington
  [3, 4], // London <-> Paris
  [4, 9], // Paris <-> Doha
  [9, 10], // Doha <-> New Delhi
  [10, 11], // New Delhi <-> Singapore
  [11, 12], // Singapore <-> Tokyo
  [11, 13], // Singapore <-> Sydney
  [0, 1], // Lagos <-> Nairobi
  [1, 2], // Nairobi <-> Johannesburg
  [5, 3], // Geneva <-> London
  [6, 8], // New York <-> Sao Paulo
  [12, 6], // Tokyo <-> New York
];

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const ASCII_LAND = ' .:-=+*#%@';
const ASCII_OCEAN = ' ·.,';
const ASCII_WIRE = ' ·:+x';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface SpherePoint {
  x: number;
  y: number;
  z: number;
  lat: number;
  lon: number;
  isLand: boolean;
  isGrid: boolean;
  elevation: number;
}

interface ProjectedBureau {
  bureau: GlobeBureau;
  sx: number;
  sy: number;
  z: number;
  scale: number;
}

interface Shockwave {
  origin: Vec3;
  startTime: number;
  duration: number;
  color: 'teal' | 'amber';
}

function latLonToVec3(latDeg: number, lonDeg: number): Vec3 {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const cosLat = Math.cos(lat);
  return {
    x: cosLat * Math.sin(lon),
    y: Math.sin(lat),
    z: cosLat * Math.cos(lon),
  };
}

/**
 * Compact procedural landmass field in (lat, lon) space so the ASCII sphere
 * reads unmistakably as Earth without shipping a multi-hundred-KB GeoJSON file.
 */
function continentElevation(lat: number, lon: number): number {
  // Elliptical landmass lobes: [centerLat, centerLon, radiusLat, radiusLon, weight]
  const blobs: [number, number, number, number, number][] = [
    // North America
    [48, -104, 17, 26, 1.0],
    [35, -96, 12, 18, 0.95],
    [22, -102, 8, 9, 0.85],
    [62, -142, 7, 15, 0.85],
    // Greenland
    [72, -42, 8, 13, 0.9],
    // South America
    [-6, -60, 15, 16, 1.0],
    [-25, -59, 13, 10, 0.92],
    [-43, -68, 11, 5, 0.8],
    // Europe & UK
    [51, 14, 11, 19, 0.96],
    [62, 17, 8, 11, 0.88],
    [54, -2, 5, 4, 0.85],
    [41, -4, 5, 6, 0.85],
    // Africa (explicitly articulated West, Horn & Southern)
    [18, 12, 15, 22, 1.0],
    [8, 6, 10, 14, 0.95],
    [5, 34, 12, 12, 0.95],
    [-16, 25, 16, 11, 0.96],
    [-20, 47, 6, 3.5, 0.8], // Madagascar
    // Middle East
    [25, 45, 9, 11, 0.95],
    [38, 36, 5, 10, 0.9],
    // Asia (Russia, Central, India, China, SE Asia, Japan, Indonesia)
    [60, 88, 14, 52, 1.0],
    [42, 76, 13, 30, 0.96],
    [34, 108, 14, 18, 1.0],
    [21, 79, 12, 9, 0.95],
    [15, 103, 9, 8, 0.88],
    [36, 138, 6, 5, 0.88], // Japan
    [-3, 115, 6, 16, 0.8], // Indonesia
    // Australia & New Zealand
    [-25, 134, 11, 17, 0.98],
    [-42, 172, 6, 4, 0.85],
  ];

  // Subtle deterministic coastline organic modulation
  const wobble =
    0.11 * Math.sin(lat * 0.24 + lon * 0.17) +
    0.07 * Math.cos(lat * 0.41 - lon * 0.29);

  let maxVal = 0;
  for (let i = 0; i < blobs.length; i++) {
    const [clat, clon, rlat, rlon, weight] = blobs[i];
    let dlon = lon - clon;
    if (dlon > 180) dlon -= 360;
    if (dlon < -180) dlon += 360;
    const dlat = lat - clat;
    const d2 = (dlat * dlat) / (rlat * rlat) + (dlon * dlon) / (rlon * rlon);
    if (d2 < 1.35) {
      const v = (1 - d2 * 0.78) * weight + wobble;
      if (v > maxVal) maxVal = v;
    }
  }
  return maxVal;
}

function buildFibonacciSphere(count: number): SpherePoint[] {
  const points: SpherePoint[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    const x = Math.cos(theta) * radiusAtY;
    const z = Math.sin(theta) * radiusAtY;
    const lat = Math.asin(Math.max(-1, Math.min(1, y))) * RAD2DEG;
    const lon = Math.atan2(x, z) * RAD2DEG;
    const elev = continentElevation(lat, lon);
    const isLand = elev > 0.24;
    const isGrid =
      Math.abs(lat) < 1.8 ||
      Math.abs(Math.abs(lat) - 30) < 1.5 ||
      Math.abs(Math.abs(lat) - 60) < 1.6 ||
      Math.abs(lon % 45) < 1.9;
    points.push({ x, y, z, lat, lon, isLand, isGrid, elevation: elev });
  }
  return points;
}

function rotatePoint(p: Vec3, yaw: number, pitch: number): Vec3 {
  // Rotate around Y (yaw)
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const x1 = p.x * cy - p.z * sy;
  const z1 = p.x * sy + p.z * cy;
  const y1 = p.y;

  // Rotate around X (pitch)
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const y2 = y1 * cp - z1 * sp;
  const z2 = y1 * sp + z1 * cp;

  return { x: x1, y: y2, z: z2 };
}

function slerpVec3(a: Vec3, b: Vec3, t: number, altitude: number): Vec3 {
  const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
  const omega = Math.acos(dot);
  let x: number;
  let y: number;
  let z: number;
  if (omega < 0.001) {
    x = a.x + (b.x - a.x) * t;
    y = a.y + (b.y - a.y) * t;
    z = a.z + (b.z - a.z) * t;
  } else {
    const sinO = Math.sin(omega);
    const s0 = Math.sin((1 - t) * omega) / sinO;
    const s1 = Math.sin(t * omega) / sinO;
    x = a.x * s0 + b.x * s1;
    y = a.y * s0 + b.y * s1;
    z = a.z * s0 + b.z * s1;
  }
  const len = Math.hypot(x, y, z) || 1;
  const lift = 1 + Math.sin(t * Math.PI) * altitude;
  return { x: (x / len) * lift, y: (y / len) * lift, z: (z / len) * lift };
}

function shortestAngleDelta(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export interface GlobeTelemetryDetail {
  lat: number;
  lon: number;
  hoveredBureau: GlobeBureau | null;
  dragging: boolean;
  mode: GlobeMode;
}

const SHADOW_TEMPLATE = `
<style>
  :host {
    display: block;
    position: relative;
    width: 100%;
    height: 100%;
    contain: layout paint style;
    touch-action: pan-y;
    user-select: none;
    -webkit-user-select: none;
  }
  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    cursor: grab;
    border-radius: inherit;
    overflow: hidden;
  }
  .stage[data-dragging="true"] {
    cursor: grabbing;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
<div class="stage" part="stage">
  <canvas aria-hidden="true"></canvas>
</div>
`;

export function registerUltraWireGlobe(): void {
  if (typeof window === 'undefined' || !('customElements' in window)) return;
  if (window.customElements.get('ultra-wire-globe')) return;

  class UltraWireGlobeElement extends HTMLElement {
    static get observedAttributes() {
      return ['mode', 'paused', 'region'];
    }

    private stageEl: HTMLDivElement | null = null;
    private canvasEl: HTMLCanvasElement | null = null;
    private ctx: CanvasRenderingContext2D | null = null;
    private points: SpherePoint[] = [];
    private bureauVecs: Vec3[] = [];
    private shockwaves: Shockwave[] = [];

    private width = 400;
    private height = 360;
    private dpr = 1;

    // Spatial Euler state (radians)
    private yaw = -0.25;
    private pitch = 0.28;
    private velYaw = 0;
    private velPitch = 0;
    private targetYaw: number | null = null;
    private targetPitch: number | null = null;

    // Magnetic hover tilt & local pointer optical lens
    private hoverActive = false;
    private pointerX = 0;
    private pointerY = 0;
    private tiltYaw = 0;
    private tiltPitch = 0;
    private hoveredBureau: GlobeBureau | null = null;

    // Drag gesture tracking
    private dragging = false;
    private pointerId: number | null = null;
    private lastClientX = 0;
    private lastClientY = 0;
    private downClientX = 0;
    private downClientY = 0;
    private lastMoveTs = 0;

    // Lifecycle & rendering control
    private mode: GlobeMode = 'editorial';
    private paused = false;
    private reducedMotion = false;
    private visible = true;
    private rafId = 0;
    private lastFrameTs = 0;
    private lastTelemetryTs = 0;
    private resizeObserver: ResizeObserver | null = null;
    private intersectionObserver: IntersectionObserver | null = null;
    private reducedQuery: MediaQueryList | null = null;

    constructor() {
      super();
      const shadow = this.attachShadow({ mode: 'open' });
      shadow.innerHTML = SHADOW_TEMPLATE;
      this.stageEl = shadow.querySelector('.stage');
      this.canvasEl = shadow.querySelector('canvas');
      this.ctx = this.canvasEl?.getContext('2d', { alpha: true }) ?? null;
      this.points = buildFibonacciSphere(1640);
      this.bureauVecs = GLOBE_BUREAUS.map((b) => latLonToVec3(b.lat, b.lon));
    }

    connectedCallback() {
      this.reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = this.reducedQuery.matches;
      this.reducedQuery.addEventListener('change', this.onReducedMotionChange);

      this.syncAttributes();
      this.measure();

      this.resizeObserver = new ResizeObserver(() => {
        this.measure();
        if (this.reducedMotion || this.paused) {
          this.renderFrame(performance.now());
        }
      });
      this.resizeObserver.observe(this);

      this.intersectionObserver = new IntersectionObserver(
        (entries) => {
          const isNowVisible = entries.some((e) => e.isIntersecting);
          this.visible = isNowVisible;
          if (isNowVisible) {
            this.ensureLoop();
          } else {
            this.stopLoop();
          }
        },
        { rootMargin: '80px' }
      );
      this.intersectionObserver.observe(this);

      document.addEventListener('visibilitychange', this.onVisibilityChange);

      if (this.stageEl) {
        this.stageEl.addEventListener('pointerdown', this.onPointerDown);
        this.stageEl.addEventListener('pointermove', this.onPointerMove);
        this.stageEl.addEventListener('pointerup', this.onPointerUp);
        this.stageEl.addEventListener('pointercancel', this.onPointerUp);
        this.stageEl.addEventListener('pointerleave', this.onPointerLeave);
      }

      this.renderFrame(performance.now());
      this.ensureLoop();
    }

    disconnectedCallback() {
      this.stopLoop();
      this.resizeObserver?.disconnect();
      this.intersectionObserver?.disconnect();
      this.reducedQuery?.removeEventListener('change', this.onReducedMotionChange);
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      if (this.stageEl) {
        this.stageEl.removeEventListener('pointerdown', this.onPointerDown);
        this.stageEl.removeEventListener('pointermove', this.onPointerMove);
        this.stageEl.removeEventListener('pointerup', this.onPointerUp);
        this.stageEl.removeEventListener('pointercancel', this.onPointerUp);
        this.stageEl.removeEventListener('pointerleave', this.onPointerLeave);
      }
    }

    attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null) {
      if (oldValue === newValue) return;
      this.syncAttributes();
      if (name === 'region' && newValue) {
        this.focusRegion(newValue as RegionId);
      }
      if (this.reducedMotion || this.paused) {
        this.renderFrame(performance.now());
      } else {
        this.ensureLoop();
      }
    }

    public focusRegion(regionId: RegionId) {
      const spec = GLOBE_REGIONS.find((r) => r.id === regionId) ?? GLOBE_REGIONS[0];
      // Rotate sphere so target (lat, lon) faces directly toward viewer (+Z)
      const destYaw = -spec.lon * DEG2RAD;
      const destPitch = Math.max(-0.82, Math.min(0.82, spec.lat * DEG2RAD));
      this.velYaw = 0;
      this.velPitch = 0;

      if (this.reducedMotion) {
        this.yaw = destYaw;
        this.pitch = destPitch;
        this.targetYaw = null;
        this.targetPitch = null;
        this.renderFrame(performance.now());
      } else {
        this.targetYaw = destYaw;
        this.targetPitch = destPitch;
        this.triggerShockwave(latLonToVec3(spec.lat, spec.lon), 'teal');
        this.ensureLoop();
      }
    }

    public triggerPulse(color: 'teal' | 'amber' = 'teal') {
      if (this.reducedMotion) return;
      // Front-center point on sphere facing camera
      const front = rotatePoint({ x: 0, y: 0, z: 1 }, -this.yaw, -this.pitch);
      this.triggerShockwave(front, color);
      this.ensureLoop();
    }

    private triggerShockwave(origin: Vec3, color: 'teal' | 'amber') {
      const len = Math.hypot(origin.x, origin.y, origin.z) || 1;
      this.shockwaves.push({
        origin: { x: origin.x / len, y: origin.y / len, z: origin.z / len },
        startTime: performance.now(),
        duration: 1350,
        color,
      });
      if (this.shockwaves.length > 4) {
        this.shockwaves.shift();
      }
    }

    private syncAttributes() {
      const rawMode = this.getAttribute('mode');
      if (rawMode === 'editorial' || rawMode === 'wireframe' || rawMode === 'signal') {
        this.mode = rawMode;
      }
      this.paused = this.hasAttribute('paused') && this.getAttribute('paused') !== 'false';
    }

    private measure() {
      const rect = this.getBoundingClientRect();
      this.width = Math.max(240, Math.round(rect.width));
      this.height = Math.max(240, Math.round(rect.height));
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (this.canvasEl) {
        this.canvasEl.width = Math.round(this.width * this.dpr);
        this.canvasEl.height = Math.round(this.height * this.dpr);
      }
    }

    private onReducedMotionChange = (e: MediaQueryListEvent) => {
      this.reducedMotion = e.matches;
      if (this.reducedMotion) {
        this.stopLoop();
        this.renderFrame(performance.now());
      } else {
        this.ensureLoop();
      }
    };

    private onVisibilityChange = () => {
      if (document.hidden) {
        this.stopLoop();
      } else if (this.visible) {
        this.lastFrameTs = performance.now();
        this.ensureLoop();
      }
    };

    private onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (!this.stageEl) return;
      this.dragging = true;
      this.pointerId = e.pointerId;
      this.targetYaw = null;
      this.targetPitch = null;
      this.lastClientX = e.clientX;
      this.lastClientY = e.clientY;
      this.downClientX = e.clientX;
      this.downClientY = e.clientY;
      this.lastMoveTs = performance.now();
      this.velYaw = 0;
      this.velPitch = 0;
      this.stageEl.dataset.dragging = 'true';
      try {
        this.stageEl.setPointerCapture(e.pointerId);
      } catch {
        // Safe fallback if capture is unavailable.
      }
      this.ensureLoop();
    };

    private onPointerMove = (e: PointerEvent) => {
      const rect = this.getBoundingClientRect();
      this.pointerX = e.clientX - rect.left;
      this.pointerY = e.clientY - rect.top;
      this.hoverActive = e.pointerType === 'mouse' || e.pointerType === 'pen';

      if (!this.dragging) {
        if (this.reducedMotion || this.paused) {
          this.renderFrame(performance.now());
        }
        return;
      }

      const now = performance.now();
      const dt = Math.max(8, now - this.lastMoveTs);
      const dx = e.clientX - this.lastClientX;
      const dy = e.clientY - this.lastClientY;
      this.lastClientX = e.clientX;
      this.lastClientY = e.clientY;
      this.lastMoveTs = now;

      const sensitivity = 0.0068;
      const dYaw = dx * sensitivity;
      const dPitch = dy * sensitivity;
      this.yaw += dYaw;
      this.pitch = Math.max(-0.92, Math.min(0.92, this.pitch + dPitch));

      // Exponentially smoothed release velocity (rad per 16ms frame)
      const frameScale = 16 / dt;
      this.velYaw = this.velYaw * 0.45 + dYaw * frameScale * 0.55;
      this.velPitch = this.velPitch * 0.45 + dPitch * frameScale * 0.55;
    };

    private onPointerUp = (e: PointerEvent) => {
      if (!this.dragging) return;
      const moved = Math.hypot(e.clientX - this.downClientX, e.clientY - this.downClientY);
      this.dragging = false;
      if (this.stageEl) {
        this.stageEl.dataset.dragging = 'false';
        if (this.pointerId !== null) {
          try {
            this.stageEl.releasePointerCapture(this.pointerId);
          } catch {
            // Ignore release errors.
          }
        }
      }
      this.pointerId = null;

      // Tap / Click interaction: ping geodesic shockwave and focus clicked bureau
      if (moved < 7) {
        const rect = this.getBoundingClientRect();
        const cx = this.width / 2;
        const cy = this.height / 2;
        const radius = Math.min(this.width, this.height) * 0.44;
        const nx = (e.clientX - rect.left - cx) / radius;
        const ny = -(e.clientY - rect.top - cy) / radius;
        const r2 = nx * nx + ny * ny;
        if (r2 <= 1.05) {
          const nz = Math.sqrt(Math.max(0, 1 - Math.min(1, r2)));
          // Inverse pitch & yaw into world coordinates
          const invP = rotatePoint({ x: nx, y: ny, z: nz }, 0, -this.pitch);
          const world = rotatePoint(invP, -this.yaw, 0);
          this.triggerShockwave(world, this.hoveredBureau ? 'amber' : 'teal');
          if (this.hoveredBureau) {
            const destYaw = -this.hoveredBureau.lon * DEG2RAD;
            const destPitch = Math.max(-0.82, Math.min(0.82, this.hoveredBureau.lat * DEG2RAD));
            this.velYaw = 0;
            this.velPitch = 0;
            if (this.reducedMotion) {
              this.yaw = destYaw;
              this.pitch = destPitch;
              this.renderFrame(performance.now());
            } else {
              this.targetYaw = destYaw;
              this.targetPitch = destPitch;
              this.ensureLoop();
            }
            this.dispatchEvent(
              new CustomEvent('bureau-select', {
                detail: this.hoveredBureau,
                bubbles: true,
                composed: true,
              })
            );
          }
        }
      }
    };

    private onPointerLeave = () => {
      this.hoverActive = false;
      this.hoveredBureau = null;
    };

    private ensureLoop() {
      if (this.rafId || !this.visible || document.hidden || this.reducedMotion) return;
      this.lastFrameTs = performance.now();
      this.rafId = requestAnimationFrame(this.loop);
    }

    private stopLoop() {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
    }

    private loop = (now: number) => {
      this.rafId = 0;
      if (!this.visible || document.hidden) return;

      const dt = Math.min(48, Math.max(8, now - this.lastFrameTs));
      this.lastFrameTs = now;
      const step = dt / 16.667;

      // 1. Update orbital physics
      if (!this.dragging) {
        if (this.targetYaw !== null && this.targetPitch !== null) {
          const dy = shortestAngleDelta(this.yaw, this.targetYaw);
          const dp = this.targetPitch - this.pitch;
          const ease = 1 - Math.pow(0.84, step);
          this.yaw += dy * ease;
          this.pitch += dp * ease;
          if (Math.abs(dy) < 0.004 && Math.abs(dp) < 0.004) {
            this.yaw = this.targetYaw;
            this.pitch = this.targetPitch;
            this.targetYaw = null;
            this.targetPitch = null;
          }
        } else {
          // Apply inertia velocity handoff with smooth exponential friction
          this.yaw += this.velYaw * step;
          this.pitch = Math.max(-0.92, Math.min(0.92, this.pitch + this.velPitch * step));
          const friction = Math.pow(0.945, step);
          this.velYaw *= friction;
          this.velPitch *= friction;

          // Blend gently into serene editorial rotation once momentum subsides
          if (!this.paused && Math.abs(this.velYaw) < 0.004) {
            const idleSpeed = this.mode === 'signal' ? 0.0038 : 0.0024;
            this.yaw += idleSpeed * step;
          }
        }
      }

      // 2. Magnetic fine-pointer spatial tilt (subtle +/- 8 deg camera parallax)
      const targetTiltYaw =
        this.hoverActive && !this.dragging
          ? ((this.pointerX / Math.max(1, this.width)) - 0.5) * 0.24
          : 0;
      const targetTiltPitch =
        this.hoverActive && !this.dragging
          ? ((this.pointerY / Math.max(1, this.height)) - 0.5) * 0.18
          : 0;
      const tiltEase = 1 - Math.pow(0.88, step);
      this.tiltYaw += (targetTiltYaw - this.tiltYaw) * tiltEase;
      this.tiltPitch += (targetTiltPitch - this.tiltPitch) * tiltEase;

      // 3. Prune completed shockwaves
      if (this.shockwaves.length > 0) {
        this.shockwaves = this.shockwaves.filter((w) => now - w.startTime < w.duration);
      }

      this.renderFrame(now);

      // Keep running unless paused with zero residual motion
      const stillMoving =
        !this.paused ||
        this.dragging ||
        this.targetYaw !== null ||
        Math.abs(this.velYaw) > 0.0004 ||
        Math.abs(this.velPitch) > 0.0004 ||
        Math.abs(this.tiltYaw - targetTiltYaw) > 0.001 ||
        this.shockwaves.length > 0;

      if (stillMoving && !this.reducedMotion) {
        this.rafId = requestAnimationFrame(this.loop);
      }
    };

    private renderFrame(now: number) {
      const ctx = this.ctx;
      if (!ctx) return;

      const w = this.width;
      const h = this.height;
      const dpr = this.dpr;
      const cx = w * 0.5;
      const cy = h * 0.5;
      const radius = Math.min(w, h) * 0.44;
      const focal = 2.9;

      const effYaw = this.yaw + this.tiltYaw;
      const effPitch = Math.max(-1.05, Math.min(1.05, this.pitch + this.tiltPitch));

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Precision equatorial caliper ring (archival hairline on matte #0e0d0c)
      ctx.strokeStyle = 'rgba(244, 241, 236, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.055, 0, Math.PI * 2);
      ctx.stroke();

      // Four quiet cardinal caliper ticks
      ctx.strokeStyle = 'rgba(244, 241, 236, 0.22)';
      for (let t = 0; t < 4; t++) {
        const ang = (t * Math.PI) / 2;
        const r0 = radius * 1.032;
        const r1 = radius * 1.078;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
        ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
        ctx.stroke();
      }

      // Directional editorial key-light (upper-left studio key)
      const lx = -0.45;
      const ly = 0.52;
      const lz = 0.72;

      const baseFontSize = Math.max(8.5, Math.min(11.4, radius * 0.064));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // 1. Project & depth-sort Fibonacci ASCII sphere lattice
      const frontDraw: {
        sx: number;
        sy: number;
        z: number;
        scale: number;
        ch: string;
        fill: string;
        fontSize: number;
      }[] = [];

      const lensRadius = Math.max(54, radius * 0.38);
      const lensRadiusSq = lensRadius * lensRadius;

      for (let i = 0; i < this.points.length; i++) {
        const pt = this.points[i];
        const r = rotatePoint(pt, effYaw, effPitch);
        const depth = focal - r.z;
        const scale = focal / depth;
        let sx = cx + r.x * radius * scale;
        let sy = cy - r.y * radius * scale;

        // Back hemisphere: quiet translucent structural depth
        if (r.z < -0.08) {
          if (this.mode === 'editorial' && !pt.isLand && !pt.isGrid) continue;
          const backAlpha = Math.max(0.025, (r.z + 1) * 0.095);
          ctx.font = `400 ${Math.max(6.5, baseFontSize * scale * 0.84).toFixed(1)}px "IBM Plex Mono", ui-monospace, monospace`;
          ctx.fillStyle = pt.isLand
            ? `rgba(244, 241, 236, ${(backAlpha * 1.1).toFixed(3)})`
            : `rgba(148, 178, 206, ${(backAlpha * 0.65).toFixed(3)})`;
          ctx.fillText(this.mode === 'wireframe' ? '·' : '.', sx, sy);
          continue;
        }

        // Front hemisphere shading: directional diffuse + restrained edge rim
        const diffuse = Math.max(0, r.x * lx + r.y * ly + r.z * lz);
        const rim = Math.pow(1 - Math.max(0, r.z), 2.3);

        // Pointer proximity lens influence
        let pointerBoost = 0;
        if (this.hoverActive) {
          const pdx = sx - this.pointerX;
          const pdy = sy - this.pointerY;
          const distSq = pdx * pdx + pdy * pdy;
          if (distSq < lensRadiusSq) {
            const dist = Math.sqrt(distSq);
            pointerBoost = 1 - dist / lensRadius;
            const push = pointerBoost * pointerBoost * 3.8;
            if (dist > 0.5) {
              sx += (pdx / dist) * push;
              sy += (pdy / dist) * push;
            }
          }
        }

        // Geodesic shockwave ripple energy
        let waveEnergy = 0;
        let waveColor: 'teal' | 'amber' = 'teal';
        for (let wIdx = 0; wIdx < this.shockwaves.length; wIdx++) {
          const sw = this.shockwaves[wIdx];
          const progress = (now - sw.startTime) / sw.duration;
          if (progress <= 0 || progress >= 1) continue;
          const dot = Math.max(-1, Math.min(1, pt.x * sw.origin.x + pt.y * sw.origin.y + pt.z * sw.origin.z));
          const angDist = Math.acos(dot);
          const frontAng = progress * Math.PI * 1.15;
          const band = Math.abs(angDist - frontAng);
          if (band < 0.22) {
            const e = (1 - band / 0.22) * (1 - progress);
            if (e > waveEnergy) {
              waveEnergy = e;
              waveColor = sw.color;
            }
          }
        }

        let ch: string;
        let fill: string;
        let fontWeight = 400;

        if (this.mode === 'wireframe') {
          if (!pt.isGrid && !pt.isLand && pointerBoost < 0.2 && waveEnergy < 0.15) continue;
          const idx = Math.min(
            ASCII_WIRE.length - 1,
            Math.floor((diffuse * 0.65 + rim * 0.35 + pointerBoost * 0.45 + waveEnergy * 0.55) * (ASCII_WIRE.length - 1))
          );
          ch = pt.isGrid ? (diffuse > 0.45 ? '+' : ':') : ASCII_WIRE[idx];
          const a = Math.min(0.92, 0.2 + diffuse * 0.44 + rim * 0.24 + pointerBoost * 0.3 + waveEnergy * 0.45);
          fill =
            waveEnergy > 0.18
              ? waveColor === 'amber'
                ? `rgba(227, 166, 80, ${a.toFixed(3)})`
                : `rgba(148, 194, 232, ${a.toFixed(3)})`
              : pt.isLand
                ? `rgba(244, 241, 236, ${(a * 0.88).toFixed(3)})`
                : `rgba(244, 241, 236, ${(a * 0.34).toFixed(3)})`;
        } else if (pt.isLand) {
          const lum = Math.min(
            1,
            0.2 + diffuse * 0.72 + pt.elevation * 0.12 + pointerBoost * 0.34 + waveEnergy * 0.52
          );
          const idx = Math.max(1, Math.min(ASCII_LAND.length - 1, Math.floor(lum * (ASCII_LAND.length - 1))));
          ch = ASCII_LAND[idx];
          fontWeight = lum > 0.72 ? 600 : 400;

          if (waveEnergy > 0.16) {
            fill =
              waveColor === 'amber'
                ? `rgba(227, 166, 80, ${Math.min(1, 0.58 + waveEnergy * 0.42).toFixed(3)})`
                : `rgba(148, 194, 232, ${Math.min(1, 0.58 + waveEnergy * 0.42).toFixed(3)})`;
          } else if (pointerBoost > 0.18) {
            fill = `rgba(244, 241, 236, ${Math.min(1, 0.72 + pointerBoost * 0.28).toFixed(3)})`;
          } else if (rim > 0.48) {
            fill = `rgba(164, 196, 224, ${Math.min(0.82, 0.38 + rim * 0.4).toFixed(3)})`;
          } else if (this.mode === 'signal') {
            fill = `rgba(244, 241, 236, ${(0.3 + diffuse * 0.46).toFixed(3)})`;
          } else {
            fill = `rgba(244, 241, 236, ${(0.36 + diffuse * 0.6).toFixed(3)})`;
          }
        } else {
          // Restrained ocean stipple + subtle graticule ticks
          if (!pt.isGrid && pointerBoost < 0.15 && waveEnergy < 0.15 && i % 2 === 1) continue;
          const idx = Math.min(
            ASCII_OCEAN.length - 1,
            Math.floor((diffuse * 0.55 + pointerBoost * 0.55 + waveEnergy * 0.75) * (ASCII_OCEAN.length - 1))
          );
          ch = waveEnergy > 0.25 ? '+' : pt.isGrid ? '·' : ASCII_OCEAN[Math.max(1, idx)];
          const a = Math.min(
            0.78,
            (pt.isGrid ? 0.18 : 0.09) + rim * 0.18 + pointerBoost * 0.3 + waveEnergy * 0.54
          );
          fill =
            waveEnergy > 0.18
              ? waveColor === 'amber'
                ? `rgba(227, 166, 80, ${a.toFixed(3)})`
                : `rgba(148, 194, 232, ${a.toFixed(3)})`
              : pointerBoost > 0.18
                ? `rgba(244, 241, 236, ${(a * 0.85).toFixed(3)})`
                : `rgba(148, 178, 206, ${(a * 0.64).toFixed(3)})`;
        }

        frontDraw.push({
          sx,
          sy,
          z: r.z,
          scale,
          ch,
          fill,
          fontSize: baseFontSize * scale * (1 + pointerBoost * 0.16 + waveEnergy * 0.12) * (fontWeight > 500 ? 1.03 : 1),
        });
      }

      // Draw front hemisphere sorted back-to-front for crisp depth occlusion
      frontDraw.sort((a, b) => a.z - b.z);
      for (let i = 0; i < frontDraw.length; i++) {
        const d = frontDraw[i];
        ctx.font = `500 ${d.fontSize.toFixed(1)}px "IBM Plex Mono", ui-monospace, monospace`;
        ctx.fillStyle = d.fill;
        ctx.fillText(d.ch, d.sx, d.sy);
      }

      // 2. Animated 3D Great-Circle Corroboration Arcs (SLERP geodesics between newsrooms)
      const timeSec = now * 0.001;
      for (let l = 0; l < CORROBORATION_LINKS.length; l++) {
        const [aIdx, bIdx] = CORROBORATION_LINKS[l];
        const vA = this.bureauVecs[aIdx];
        const vB = this.bureauVecs[bIdx];
        const arcAlt = this.mode === 'signal' ? 0.16 : 0.11;
        const segments = 18;
        const pulseT = (timeSec * (0.24 + (l % 3) * 0.05) + l * 0.19) % 1;

        for (let s = 1; s < segments; s++) {
          const t = s / segments;
          const worldPt = slerpVec3(vA, vB, t, arcAlt);
          const rot = rotatePoint(worldPt, effYaw, effPitch);
          if (rot.z < 0.06) continue;
          const scale = focal / (focal - rot.z);
          const sx = cx + rot.x * radius * scale;
          const sy = cy - rot.y * radius * scale;

          const distToPulse = Math.abs(t - pulseT);
          const isHead = distToPulse < 0.08;
          const isTail = distToPulse < 0.19;

          if (!isHead && !isTail && this.mode === 'editorial' && s % 2 === 1) continue;

          if (isHead) {
            ctx.fillStyle = l % 3 === 0 ? 'rgba(227, 166, 80, 0.94)' : 'rgba(164, 206, 240, 0.94)';
            ctx.beginPath();
            ctx.arc(sx, sy, Math.max(1.5, 1.9 * scale), 0, Math.PI * 2);
            ctx.fill();
          } else if (isTail || this.mode === 'signal') {
            ctx.fillStyle =
              l % 3 === 0
                ? `rgba(227, 166, 80, ${(isTail ? 0.44 : 0.18).toFixed(2)})`
                : `rgba(148, 194, 232, ${(isTail ? 0.46 : 0.2).toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(sx, sy, Math.max(0.85, 1.05 * scale), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // 3. Project & render 14 Monitored Newsroom Bureaus with geometric pips & edge-safe labels
      const projectedBureaus: ProjectedBureau[] = [];
      let closestBureau: GlobeBureau | null = null;
      let closestDist = 26;

      for (let b = 0; b < GLOBE_BUREAUS.length; b++) {
        const bureau = GLOBE_BUREAUS[b];
        const rot = rotatePoint(this.bureauVecs[b], effYaw, effPitch);
        if (rot.z < 0.08) continue;
        const scale = focal / (focal - rot.z);
        const sx = cx + rot.x * radius * scale;
        const sy = cy - rot.y * radius * scale;
        projectedBureaus.push({ bureau, sx, sy, z: rot.z, scale });

        if (this.hoverActive) {
          const d = Math.hypot(sx - this.pointerX, sy - this.pointerY);
          if (d < closestDist) {
            closestDist = d;
            closestBureau = bureau;
          }
        }
      }

      this.hoveredBureau = closestBureau;
      projectedBureaus.sort((a, b) => a.z - b.z);

      for (let i = 0; i < projectedBureaus.length; i++) {
        const { bureau, sx, sy, z, scale } = projectedBureaus[i];
        const isHovered = closestBureau?.id === bureau.id;
        const colorRgb =
          bureau.tier === 'red'
            ? '232, 108, 90'
            : bureau.tier === 'amber'
              ? '227, 166, 80'
              : '132, 186, 232';

        // Crisp geometric bureau marker (outer hairline ring + solid center pip — zero blurry halos)
        const pipAlpha = Math.min(1, 0.72 + z * 0.28);
        const ringR = (isHovered ? 6.8 : 4.2) * scale;
        const coreR = (isHovered ? 2.6 : 1.9) * scale;

        ctx.strokeStyle = `rgba(${colorRgb}, ${(isHovered ? 0.92 : 0.42 * pipAlpha).toFixed(3)})`;
        ctx.lineWidth = isHovered ? 1.2 : 0.9;
        ctx.beginPath();
        ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = `rgba(${colorRgb}, ${pipAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, coreR, 0, Math.PI * 2);
        ctx.fill();

        // Matte darkroom city label for hovered bureau or front-facing regional anchors
        if (
          isHovered ||
          (z > 0.72 &&
            (bureau.id === 'lagos' ||
              bureau.id === 'london' ||
              bureau.id === 'nyc' ||
              bureau.id === 'tokyo' ||
              bureau.id === 'doha' ||
              bureau.id === 'sydney'))
        ) {
          const label = bureau.city.toUpperCase();
          const fontSize = isHovered ? 9.8 : 8.8;
          ctx.font = `500 ${fontSize.toFixed(1)}px "IBM Plex Mono", ui-monospace, monospace`;
          const textW = ctx.measureText(label).width;
          const padX = 5;
          const pillW = textW + padX * 2;
          const pillH = fontSize + 5.5;
          const preferredRight = sx + ringR + 5;
          const pillX =
            preferredRight + pillW > w - 8
              ? Math.max(8, sx - ringR - 5 - pillW)
              : preferredRight;
          const pillY = Math.max(6, Math.min(h - pillH - 6, sy - pillH / 2));

          ctx.fillStyle = isHovered ? 'rgba(20, 19, 17, 0.96)' : 'rgba(20, 19, 17, 0.84)';
          ctx.strokeStyle = isHovered
            ? `rgba(${colorRgb}, 0.65)`
            : 'rgba(244, 241, 236, 0.16)';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.roundRect(pillX, pillY, pillW, pillH, 2.5);
          ctx.fill();
          ctx.stroke();

          ctx.textAlign = 'left';
          ctx.fillStyle = isHovered
            ? 'rgba(244, 241, 236, 0.98)'
            : `rgba(244, 241, 236, ${Math.min(0.86, (z - 0.56) * 2.1).toFixed(2)})`;
          ctx.fillText(label, pillX + padX, pillY + pillH / 2 + 0.5);
          ctx.textAlign = 'center';
        }
      }

      ctx.restore();

      // Emit throttled telemetry (~10Hz) for the outer React HUD
      if (now - this.lastTelemetryTs > 95) {
        this.lastTelemetryTs = now;
        const normLon = (((-effYaw * RAD2DEG) % 360) + 540) % 360 - 180;
        const normLat = Math.max(-90, Math.min(90, effPitch * RAD2DEG));
        this.dispatchEvent(
          new CustomEvent<GlobeTelemetryDetail>('globe-telemetry', {
            detail: {
              lat: Number(normLat.toFixed(1)),
              lon: Number(normLon.toFixed(1)),
              hoveredBureau: this.hoveredBureau,
              dragging: this.dragging,
              mode: this.mode,
            },
            bubbles: true,
            composed: true,
          })
        );
      }
    }
  }

  window.customElements.define('ultra-wire-globe', UltraWireGlobeElement);
}
