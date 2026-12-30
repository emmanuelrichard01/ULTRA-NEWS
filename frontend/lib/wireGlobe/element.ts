/**
 * `<ultra-wire-globe>`: the footer Wire Observatory as a custom element.
 *
 * Dependency-free Canvas 2D renderer for an ASCII Earth that shows live data.
 *
 *   - Real geography: a 2° Natural Earth land bitmask (see ./landMask) is
 *     sampled onto a golden-angle Fibonacci lattice. Each glyph's density comes
 *     from how far inland it sits, so coastlines read lighter than interiors.
 *   - Real daylight: the lattice is lit by the actual sun position for the
 *     current UTC time. Night-side land fades, and a warm band traces the
 *     terminator, so readers see which newsrooms are working in the dark.
 *   - Live desks and routes: desks are newsroom cities sized by how many
 *     newsrooms publish there. Each corroborated story is drawn as great-circle
 *     arcs from the desk that reported first to every desk that followed. The
 *     active story draws in, sends a pulse down each arc, and pings each desk
 *     when the pulse arrives.
 *   - Interaction: 1:1 drag with velocity handoff and exponential inertia,
 *     double-click to zoom toward a point, ctrl/⌘ + wheel (or plain wheel
 *     while focused) to zoom, a fine-pointer lens, and full keyboard control
 *     (arrows rotate, +/- zoom, 0 resets, Enter advances the story).
 *   - Cost discipline: glyphs are bucketed by font size and colour with a
 *     counting sort, so each frame sets `ctx.font` about a dozen times instead
 *     of once per glyph. The loop stops offscreen, in background tabs, when
 *     paused, and under `prefers-reduced-motion`; those cases render single
 *     static frames on demand.
 */

import {
  GLOBE_REGIONS,
  subsolarPoint,
  type GlobeDesk,
  type GlobeStory,
  type RegionId,
} from './data';
import { LAND_MASK_B64, LAND_MASK_COLS, LAND_MASK_ROWS, LAND_MASK_STEP } from './landMask';

export interface DeskHoverDetail {
  desk: GlobeDesk | null;
  /** Desk position relative to the element's top-left, in CSS pixels. */
  x: number;
  y: number;
}

export interface GlobeStateDetail {
  dragging: boolean;
  zoom: number;
}

export interface WireGlobeElement extends HTMLElement {
  setData(desks: GlobeDesk[], stories: GlobeStory[]): void;
  setActiveStory(index: number | null, focus?: boolean): void;
  focusRegion(region: RegionId): void;
  focusDesk(id: string): void;
  resetView(): void;
}

const DEG = Math.PI / 180;
const INK = 'rgb(244,245,247)';
const TEAL = 'rgb(109,178,232)';
const AMBER = 'rgb(232,175,88)';
const GROUND = '#0d0e10';
const COLORS = [INK, AMBER, TEAL] as const;
const C_INK = 0;
const C_AMBER = 1;
const GLYPHS = [' ', '.', '·', ':', '-', '=', '+', '*', '#', '%', '@'];
const LAND_RAMP = [1, 3, 4, 5, 6, 7, 8, 9, 10];
const SIZE_BUCKETS = 14;
const SIZE_MIN = 5.5;
const SIZE_STEP = 0.6;
const ARC_SAMPLES = 32;
const PITCH_LIMIT = 1.25;
const ZOOM_MIN = 0.9;
const ZOOM_MAX = 2.6;
const STORY_CYCLE_MS = 3800;
const PULSE_MS = 1500;

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Route {
  from: number;
  to: number;
  /** World-space samples, xyz interleaved. */
  samples: Float32Array;
}

function vec(latDeg: number, lonDeg: number): Vec3 {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const c = Math.cos(lat);
  return { x: c * Math.sin(lon), y: Math.sin(lat), z: c * Math.cos(lon) };
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function easeOutExpo(t: number): number {
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

function angleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

let maskCache: Uint8Array | null = null;
function landMask(): Uint8Array {
  if (maskCache) return maskCache;
  const bin = atob(LAND_MASK_B64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  maskCache = bytes;
  return bytes;
}

function isLandCell(mask: Uint8Array, row: number, col: number): boolean {
  if (row < 0 || row >= LAND_MASK_ROWS) return false;
  const c = ((col % LAND_MASK_COLS) + LAND_MASK_COLS) % LAND_MASK_COLS;
  const i = row * LAND_MASK_COLS + c;
  return ((mask[i >> 3] >> (i & 7)) & 1) === 1;
}

interface Lattice {
  count: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** 0 = ocean; otherwise inland depth in (0, 1]. */
  land: Float32Array;
  grid: Uint8Array;
}

function buildLattice(count: number): Lattice {
  const mask = landMask();
  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const z = new Float32Array(count);
  const land = new Float32Array(count);
  const grid = new Uint8Array(count);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const py = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - py * py));
    const theta = golden * i;
    const px = Math.cos(theta) * r;
    const pz = Math.sin(theta) * r;
    x[i] = px;
    y[i] = py;
    z[i] = pz;
    const lat = Math.asin(py) / DEG;
    const lon = Math.atan2(px, pz) / DEG;
    const row = Math.floor((90 - lat) / LAND_MASK_STEP);
    const col = Math.floor((lon + 180) / LAND_MASK_STEP);
    if (isLandCell(mask, row, col)) {
      // Inland depth: share of land cells in a 5x5 neighbourhood.
      let n = 0;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          if (isLandCell(mask, row + dr, col + dc)) n++;
        }
      }
      land[i] = Math.max(0.08, n / 25);
    }
    const onParallel =
      Math.abs(lat) < 1.2 || Math.abs(Math.abs(lat) - 30) < 1.0 || Math.abs(Math.abs(lat) - 60) < 1.1;
    const onMeridian = Math.abs(((lon % 30) + 30) % 30) < 1.1 && Math.abs(lat) < 78;
    grid[i] = onParallel || onMeridian ? 1 : 0;
  }
  return { count, x, y, z, land, grid };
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
    -webkit-tap-highlight-color: transparent;
    outline: none;
    border-radius: 16px;
  }
  :host(:focus-visible) {
    box-shadow: inset 0 0 0 1.5px rgba(244, 245, 247, 0.55);
  }
  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    cursor: grab;
  }
  .stage[data-dragging="true"] { cursor: grabbing; }
  .stage[data-hover="true"] { cursor: pointer; }
  canvas { display: block; width: 100%; height: 100%; }
</style>
<div class="stage" part="stage"><canvas aria-hidden="true"></canvas></div>
`;

export function registerWireGlobe(): void {
  if (typeof window === 'undefined' || !('customElements' in window)) return;
  if (window.customElements.get('ultra-wire-globe')) return;

  class WireGlobe extends HTMLElement implements WireGlobeElement {
    static get observedAttributes() {
      return ['paused'];
    }

    private stage: HTMLDivElement;
    private canvas: HTMLCanvasElement;
    private ctx: CanvasRenderingContext2D | null;
    private lattice: Lattice | null = null;
    private uiFont = 'ui-sans-serif, system-ui, sans-serif';

    // Per-frame scratch buffers sized to the lattice (no per-frame allocation).
    private gx = new Float32Array(0);
    private gy = new Float32Array(0);
    private ga = new Float32Array(0);
    private gk = new Uint16Array(0);
    private gc = new Uint8Array(0);
    private order = new Uint16Array(0);

    private desks: GlobeDesk[] = [];
    private deskVec: Vec3[] = [];
    private deskIndex = new Map<string, number>();
    private stories: GlobeStory[] = [];
    private routes: Route[][] = [];
    private activeStory: number | null = null;
    private storyStart = 0;

    private sun: Vec3 = { x: 0, y: 0, z: 1 };
    private sunComputedAt = 0;

    private width = 400;
    private height = 360;
    private dpr = 1;

    private yaw = 0;
    private pitch = 0.32;
    private zoom = 1;
    private velYaw = 0;
    private velPitch = 0;
    private targetYaw: number | null = null;
    private targetPitch: number | null = null;
    private targetZoom = 1;

    private hoverActive = false;
    private pointerX = -999;
    private pointerY = -999;
    private hoveredDesk = -1;
    private pings: { desk: number; start: number }[] = [];

    private dragging = false;
    private pointerId: number | null = null;
    private lastX = 0;
    private lastY = 0;
    private downX = 0;
    private downY = 0;
    private lastMoveTs = 0;

    private paused = false;
    private reducedMotion = false;
    private visible = true;
    private rafId = 0;
    private lastFrameTs = 0;
    private lastStateEmit = '';
    private resizeObserver: ResizeObserver | null = null;
    private intersectionObserver: IntersectionObserver | null = null;
    private reducedQuery: MediaQueryList | null = null;

    constructor() {
      super();
      const shadow = this.attachShadow({ mode: 'open' });
      shadow.innerHTML = SHADOW_TEMPLATE;
      this.stage = shadow.querySelector('.stage') as HTMLDivElement;
      this.canvas = shadow.querySelector('canvas') as HTMLCanvasElement;
      this.ctx = this.canvas.getContext('2d', { alpha: true });
      // Open on the reader's own longitude, so the first thing they see is home.
      const tzOffsetHours = -new Date().getTimezoneOffset() / 60;
      this.yaw = tzOffsetHours * 15 * DEG;
    }

    connectedCallback() {
      if (!this.hasAttribute('tabindex')) this.tabIndex = 0;
      this.uiFont = getComputedStyle(document.body).fontFamily || this.uiFont;
      this.reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = this.reducedQuery.matches;
      this.reducedQuery.addEventListener('change', this.onReducedMotionChange);
      this.paused = this.readPaused();
      this.measure();

      this.resizeObserver = new ResizeObserver(() => {
        this.measure();
        this.requestRender();
      });
      this.resizeObserver.observe(this);

      this.intersectionObserver = new IntersectionObserver(
        (entries) => {
          this.visible = entries.some((e) => e.isIntersecting);
          if (this.visible) this.requestRender();
          else this.stopLoop();
        },
        { rootMargin: '120px' },
      );
      this.intersectionObserver.observe(this);

      document.addEventListener('visibilitychange', this.onVisibilityChange);
      this.stage.addEventListener('pointerdown', this.onPointerDown);
      this.stage.addEventListener('pointermove', this.onPointerMove);
      this.stage.addEventListener('pointerup', this.onPointerUp);
      this.stage.addEventListener('pointercancel', this.onPointerUp);
      this.stage.addEventListener('pointerleave', this.onPointerLeave);
      this.stage.addEventListener('dblclick', this.onDoubleClick);
      this.addEventListener('wheel', this.onWheel, { passive: false });
      this.addEventListener('keydown', this.onKeyDown);

      this.requestRender();
    }

    disconnectedCallback() {
      this.stopLoop();
      this.resizeObserver?.disconnect();
      this.intersectionObserver?.disconnect();
      this.reducedQuery?.removeEventListener('change', this.onReducedMotionChange);
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.stage.removeEventListener('pointerdown', this.onPointerDown);
      this.stage.removeEventListener('pointermove', this.onPointerMove);
      this.stage.removeEventListener('pointerup', this.onPointerUp);
      this.stage.removeEventListener('pointercancel', this.onPointerUp);
      this.stage.removeEventListener('pointerleave', this.onPointerLeave);
      this.stage.removeEventListener('dblclick', this.onDoubleClick);
      this.removeEventListener('wheel', this.onWheel);
      this.removeEventListener('keydown', this.onKeyDown);
    }

    attributeChangedCallback() {
      this.paused = this.readPaused();
      this.requestRender();
    }

    // ------------------------------------------------------------------
    // Public API
    // ------------------------------------------------------------------

    setData(desks: GlobeDesk[], stories: GlobeStory[]) {
      this.desks = desks;
      this.deskVec = desks.map((d) => vec(d.lat, d.lon));
      this.deskIndex = new Map(desks.map((d, i) => [d.id, i]));
      this.stories = stories;
      this.routes = stories.map((story) => {
        const origin = this.deskIndex.get(story.deskIds[0]);
        if (origin === undefined) return [];
        const out: Route[] = [];
        for (let k = 1; k < story.deskIds.length; k++) {
          const to = this.deskIndex.get(story.deskIds[k]);
          if (to === undefined) continue;
          out.push({ from: origin, to, samples: this.arcSamples(this.deskVec[origin], this.deskVec[to]) });
        }
        return out;
      });
      if (this.activeStory !== null && this.activeStory >= stories.length) this.activeStory = null;
      this.hoveredDesk = -1;
      this.requestRender();
    }

    setActiveStory(index: number | null, focus = true) {
      this.activeStory = index !== null && this.routes[index]?.length ? index : null;
      this.storyStart = performance.now();
      this.pings = [];
      if (this.activeStory !== null && focus) this.focusStory(this.activeStory);
      this.requestRender();
    }

    focusRegion(region: RegionId) {
      const spec = GLOBE_REGIONS.find((r) => r.id === region) ?? GLOBE_REGIONS[0];
      this.flyTo(spec.lat, spec.lon, region === 'global' ? 1 : 1.25);
    }

    focusDesk(id: string) {
      const i = this.deskIndex.get(id);
      if (i === undefined) return;
      const d = this.desks[i];
      this.flyTo(d.lat, d.lon, Math.max(this.targetZoom, 1.5));
      this.pings.push({ desk: i, start: performance.now() });
    }

    resetView() {
      this.flyTo(20, this.yaw / DEG, 1);
    }

    // ------------------------------------------------------------------
    // Geometry helpers
    // ------------------------------------------------------------------

    private arcSamples(a: Vec3, b: Vec3): Float32Array {
      const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
      const omega = Math.acos(dot);
      const sinO = Math.sin(omega) || 1;
      const lift = 0.015 + omega * 0.06;
      const out = new Float32Array(ARC_SAMPLES * 3);
      for (let s = 0; s < ARC_SAMPLES; s++) {
        const t = s / (ARC_SAMPLES - 1);
        let x: number;
        let y: number;
        let z: number;
        if (omega < 1e-3) {
          x = a.x + (b.x - a.x) * t;
          y = a.y + (b.y - a.y) * t;
          z = a.z + (b.z - a.z) * t;
        } else {
          const s0 = Math.sin((1 - t) * omega) / sinO;
          const s1 = Math.sin(t * omega) / sinO;
          x = a.x * s0 + b.x * s1;
          y = a.y * s0 + b.y * s1;
          z = a.z * s0 + b.z * s1;
        }
        const len = Math.hypot(x, y, z) || 1;
        const h = 1 + Math.sin(t * Math.PI) * lift;
        out[s * 3] = (x / len) * h;
        out[s * 3 + 1] = (y / len) * h;
        out[s * 3 + 2] = (z / len) * h;
      }
      return out;
    }

    private focusStory(index: number) {
      const story = this.stories[index];
      if (!story) return;
      let x = 0;
      let y = 0;
      let z = 0;
      const ids = story.deskIds.map((id) => this.deskIndex.get(id)).filter((i): i is number => i !== undefined);
      for (const i of ids) {
        x += this.deskVec[i].x;
        y += this.deskVec[i].y;
        z += this.deskVec[i].z;
      }
      const len = Math.hypot(x, y, z);
      if (len < 1e-3) return;
      const c = { x: x / len, y: y / len, z: z / len };
      let spread = 0;
      for (const i of ids) {
        const d = this.deskVec[i];
        spread = Math.max(spread, Math.acos(Math.max(-1, Math.min(1, d.x * c.x + d.y * c.y + d.z * c.z))));
      }
      // Fit the whole route: tight clusters zoom in, intercontinental stories pull back.
      const zoom = Math.max(1, Math.min(1.35, 1.35 - spread * 0.6));
      this.flyTo(Math.asin(c.y) / DEG, Math.atan2(c.x, c.z) / DEG, zoom);
    }

    private flyTo(lat: number, lon: number, zoom: number) {
      const yaw = lon * DEG;
      const pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, lat * DEG * 0.85));
      this.velYaw = 0;
      this.velPitch = 0;
      this.targetZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom));
      if (this.reducedMotion) {
        this.yaw = yaw;
        this.pitch = pitch;
        this.zoom = this.targetZoom;
        this.targetYaw = null;
        this.targetPitch = null;
      } else {
        this.targetYaw = this.yaw + angleDelta(this.yaw, yaw);
        this.targetPitch = pitch;
      }
      this.requestRender();
    }

    private readPaused() {
      return this.hasAttribute('paused') && this.getAttribute('paused') !== 'false';
    }

    private measure() {
      const rect = this.getBoundingClientRect();
      this.width = Math.max(200, Math.round(rect.width));
      this.height = Math.max(200, Math.round(rect.height));
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      const radius = Math.min(this.width, this.height) * 0.43;
      const count = radius > 150 ? 2600 : radius > 115 ? 2000 : 1500;
      if (!this.lattice || this.lattice.count !== count) {
        this.lattice = buildLattice(count);
        this.gx = new Float32Array(count);
        this.gy = new Float32Array(count);
        this.ga = new Float32Array(count);
        this.gk = new Uint16Array(count);
        this.gc = new Uint8Array(count);
        this.order = new Uint16Array(count);
      }
    }

    private baseRadius() {
      return Math.min(this.width, this.height) * 0.43;
    }

    private project(p: Vec3, out: { x: number; y: number; z: number; s: number }) {
      const cy = Math.cos(this.yaw);
      const sy = Math.sin(this.yaw);
      const cp = Math.cos(this.pitch);
      const sp = Math.sin(this.pitch);
      const x1 = p.x * cy - p.z * sy;
      const z1 = p.x * sy + p.z * cy;
      const y2 = p.y * cp - z1 * sp;
      const z2 = p.y * sp + z1 * cp;
      const r = this.baseRadius() * this.zoom;
      const focal = 3.2;
      const s = focal / (focal - z2);
      out.x = this.width / 2 + x1 * r * s;
      out.y = this.height / 2 - y2 * r * s;
      out.z = z2;
      out.s = s;
    }

    /** Inverse of `project` for a screen point on the sphere, or null if off-disc. */
    private unproject(sx: number, sy: number): { lat: number; lon: number } | null {
      const r = this.baseRadius() * this.zoom;
      const nx = (sx - this.width / 2) / r;
      const ny = -(sy - this.height / 2) / r;
      const r2 = nx * nx + ny * ny;
      if (r2 > 1) return null;
      const nz = Math.sqrt(1 - r2);
      const cp = Math.cos(-this.pitch);
      const sp = Math.sin(-this.pitch);
      const y1 = ny * cp - nz * sp;
      const z1 = ny * sp + nz * cp;
      const cy = Math.cos(-this.yaw);
      const syy = Math.sin(-this.yaw);
      const x2 = nx * cy - z1 * syy;
      const z2 = nx * syy + z1 * cy;
      return { lat: Math.asin(Math.max(-1, Math.min(1, y1))) / DEG, lon: Math.atan2(x2, z2) / DEG };
    }

    // ------------------------------------------------------------------
    // Events
    // ------------------------------------------------------------------

    private onReducedMotionChange = (e: MediaQueryListEvent) => {
      this.reducedMotion = e.matches;
      this.requestRender();
    };

    private onVisibilityChange = () => {
      if (document.hidden) this.stopLoop();
      else this.requestRender();
    };

    private emitInteract() {
      this.dispatchEvent(new CustomEvent('globe-interact', { bubbles: true, composed: true }));
    }

    private onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.dragging = true;
      this.pointerId = e.pointerId;
      this.targetYaw = null;
      this.targetPitch = null;
      this.lastX = this.downX = e.clientX;
      this.lastY = this.downY = e.clientY;
      this.lastMoveTs = performance.now();
      this.velYaw = 0;
      this.velPitch = 0;
      this.stage.dataset.dragging = 'true';
      try {
        this.stage.setPointerCapture(e.pointerId);
      } catch {
        // Capture is best-effort.
      }
      this.emitInteract();
      this.requestRender();
    };

    private onPointerMove = (e: PointerEvent) => {
      const rect = this.getBoundingClientRect();
      this.pointerX = e.clientX - rect.left;
      this.pointerY = e.clientY - rect.top;
      this.hoverActive = e.pointerType !== 'touch';
      if (this.dragging) {
        const now = performance.now();
        const dt = Math.max(8, now - this.lastMoveTs);
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.lastMoveTs = now;
        const k = 0.0062 / this.zoom;
        this.yaw -= dx * k;
        this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch + dy * k));
        const f = 16 / dt;
        this.velYaw = this.velYaw * 0.4 - dx * k * f * 0.6;
        this.velPitch = this.velPitch * 0.4 + dy * k * f * 0.6;
      }
      this.requestRender();
    };

    private onPointerUp = (e: PointerEvent) => {
      if (!this.dragging) return;
      this.dragging = false;
      this.stage.dataset.dragging = 'false';
      if (this.pointerId !== null) {
        try {
          this.stage.releasePointerCapture(this.pointerId);
        } catch {
          // Already released.
        }
      }
      this.pointerId = null;
      const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
      if (moved < 6) {
        const rect = this.getBoundingClientRect();
        if (e.pointerType === 'touch') {
          this.pointerX = e.clientX - rect.left;
          this.pointerY = e.clientY - rect.top;
          this.hoveredDesk = this.pickDesk(this.pointerX, this.pointerY, 22);
        }
        if (this.hoveredDesk >= 0) {
          const desk = this.desks[this.hoveredDesk];
          this.focusDesk(desk.id);
          this.dispatchEvent(new CustomEvent<GlobeDesk>('desk-select', { detail: desk, bubbles: true, composed: true }));
        }
      }
      this.requestRender();
    };

    private onPointerLeave = (e: PointerEvent) => {
      this.hoverActive = false;
      this.pointerX = this.pointerY = -999;
      if (e.pointerType !== 'touch') {
        this.hoveredDesk = -1;
        this.stage.dataset.hover = 'false';
        this.emitHover(null, 0, 0);
      }
      this.requestRender();
    };

    private onDoubleClick = (e: MouseEvent) => {
      const rect = this.getBoundingClientRect();
      const hit = this.unproject(e.clientX - rect.left, e.clientY - rect.top);
      this.emitInteract();
      if (!hit || this.targetZoom > 1.35) {
        this.flyTo(hit ? hit.lat : this.pitch / DEG, hit ? hit.lon : this.yaw / DEG, 1);
      } else {
        this.flyTo(hit.lat, hit.lon, 2.1);
      }
    };

    private onWheel = (e: WheelEvent) => {
      const focused = document.activeElement === this;
      if (!focused && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0018);
      this.targetZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, this.targetZoom * factor));
      if (this.reducedMotion) this.zoom = this.targetZoom;
      this.emitInteract();
      this.requestRender();
    };

    private onKeyDown = (e: KeyboardEvent) => {
      const stepAngle = 14 * DEG;
      let handled = true;
      switch (e.key) {
        case 'ArrowLeft':
          this.nudge(stepAngle, 0);
          break;
        case 'ArrowRight':
          this.nudge(-stepAngle, 0);
          break;
        case 'ArrowUp':
          this.nudge(0, stepAngle * 0.7);
          break;
        case 'ArrowDown':
          this.nudge(0, -stepAngle * 0.7);
          break;
        case '+':
        case '=':
          this.targetZoom = Math.min(ZOOM_MAX, this.targetZoom * 1.25);
          break;
        case '-':
        case '_':
          this.targetZoom = Math.max(ZOOM_MIN, this.targetZoom / 1.25);
          break;
        case '0':
        case 'Home':
          this.targetZoom = 1;
          this.targetPitch = 0.32;
          this.targetYaw = this.yaw;
          break;
        case 'Enter':
        case ' ':
          this.dispatchEvent(new CustomEvent('globe-next', { bubbles: true, composed: true }));
          break;
        default:
          handled = false;
      }
      if (!handled) return;
      e.preventDefault();
      this.emitInteract();
      if (this.reducedMotion) {
        if (this.targetYaw !== null) this.yaw = this.targetYaw;
        if (this.targetPitch !== null) this.pitch = this.targetPitch;
        this.zoom = this.targetZoom;
        this.targetYaw = this.targetPitch = null;
      }
      this.requestRender();
    };

    private nudge(dYaw: number, dPitch: number) {
      const baseYaw = this.targetYaw ?? this.yaw;
      const basePitch = this.targetPitch ?? this.pitch;
      this.targetYaw = baseYaw - dYaw;
      this.targetPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, basePitch - dPitch));
      this.velYaw = this.velPitch = 0;
    }

    private pickDesk(px: number, py: number, maxDist: number): number {
      const p = { x: 0, y: 0, z: 0, s: 1 };
      let best = -1;
      let bestD = maxDist;
      for (let i = 0; i < this.deskVec.length; i++) {
        this.project(this.deskVec[i], p);
        if (p.z < 0.05) continue;
        const d = Math.hypot(p.x - px, p.y - py);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    }

    // ------------------------------------------------------------------
    // Loop
    // ------------------------------------------------------------------

    private animating(): boolean {
      return !this.reducedMotion && !this.paused;
    }

    private requestRender() {
      if (!this.visible || document.hidden) return;
      if (this.rafId) return;
      this.rafId = requestAnimationFrame(this.loop);
    }

    private stopLoop() {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }

    private loop = (now: number) => {
      this.rafId = 0;
      const dt = this.lastFrameTs ? Math.min(48, Math.max(4, now - this.lastFrameTs)) : 16.7;
      this.lastFrameTs = now;
      const step = dt / 16.667;
      let moving = false;

      if (!this.dragging) {
        if (this.targetYaw !== null && this.targetPitch !== null) {
          const ease = 1 - Math.pow(0.86, step);
          const dy = this.targetYaw - this.yaw;
          const dp = this.targetPitch - this.pitch;
          this.yaw += dy * ease;
          this.pitch += dp * ease;
          if (Math.abs(dy) < 0.002 && Math.abs(dp) < 0.002) {
            this.yaw = this.targetYaw;
            this.pitch = this.targetPitch;
            this.targetYaw = this.targetPitch = null;
          }
          moving = true;
        } else if (Math.abs(this.velYaw) > 1e-4 || Math.abs(this.velPitch) > 1e-4) {
          this.yaw += this.velYaw * step;
          this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch + this.velPitch * step));
          const friction = Math.pow(0.94, step);
          this.velYaw *= friction;
          this.velPitch *= friction;
          moving = true;
        } else if (this.animating() && this.activeStory === null && this.hoveredDesk < 0) {
          this.yaw -= 0.0014 * step;
          moving = true;
        }
      } else {
        moving = true;
      }

      const dz = this.targetZoom - this.zoom;
      if (Math.abs(dz) > 0.001) {
        this.zoom += dz * (1 - Math.pow(0.84, step));
        moving = true;
      } else {
        this.zoom = this.targetZoom;
      }

      if (now - this.sunComputedAt > 30_000) {
        const s = subsolarPoint(new Date());
        this.sun = vec(s.lat, s.lon);
        this.sunComputedAt = now;
      }

      this.renderFrame(now);

      const storyAnimating = this.animating() && this.activeStory !== null;
      const pinging = this.pings.length > 0 && !this.reducedMotion;
      if ((moving || storyAnimating || pinging) && this.visible && !document.hidden) {
        this.rafId = requestAnimationFrame(this.loop);
      } else {
        this.lastFrameTs = 0;
      }
    };

    // ------------------------------------------------------------------
    // Rendering
    // ------------------------------------------------------------------

    private renderFrame(now: number) {
      const ctx = this.ctx;
      const lat = this.lattice;
      if (!ctx || !lat) return;
      const w = this.width;
      const h = this.height;
      const cx = w / 2;
      const cy = h / 2;
      const radius = this.baseRadius() * this.zoom;
      const focal = 3.2;
      const sun = this.sun;

      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Silhouette hairline, fading out as the camera closes in.
      const ringAlpha = Math.max(0, 0.1 - (this.zoom - 1) * 0.12);
      if (ringAlpha > 0.005) {
        ctx.globalAlpha = ringAlpha;
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, radius * 1.035, 0, Math.PI * 2);
        ctx.stroke();
      }

      const cyw = Math.cos(this.yaw);
      const syw = Math.sin(this.yaw);
      const cpt = Math.cos(this.pitch);
      const spt = Math.sin(this.pitch);
      const baseSize = Math.max(7, Math.min(12, this.baseRadius() * 0.062)) * Math.pow(this.zoom, 0.55);
      const lensR = Math.max(48, radius * 0.32);
      const lensR2 = lensR * lensR;
      const hover = this.hoverActive && !this.dragging;
      const keyCount = SIZE_BUCKETS * 3;
      const counts = new Uint16Array(keyCount + 1);
      let n = 0;

      for (let i = 0; i < lat.count; i++) {
        const px = lat.x[i];
        const py = lat.y[i];
        const pz = lat.z[i];
        const x1 = px * cyw - pz * syw;
        const z1 = px * syw + pz * cyw;
        const y2 = py * cpt - z1 * spt;
        const z2 = py * spt + z1 * cpt;
        const landDepth = lat.land[i];
        const isLand = landDepth > 0;
        const s = focal / (focal - z2);
        let sx = cx + x1 * radius * s;
        let sy = cy - y2 * radius * s;
        if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;

        const day = px * sun.x + py * sun.y + pz * sun.z;
        const light = smoothstep(-0.14, 0.22, day);
        let glyph: number;
        let alpha: number;
        let color = C_INK;
        let size = baseSize * s;

        if (z2 < 0) {
          // Far hemisphere: only land, as faint structure seen through the planet.
          if (!isLand || i % 2 === 1 || this.zoom > 1.4) continue;
          glyph = 1;
          alpha = 0.035 + (1 + z2) * 0.05;
          size *= 0.85;
        } else {
          // Foreshortening packs points together near the limb. Thin them with a
          // stable per-point hash and shrink them so the edge curves away.
          if (z2 < 0.55 && ((i * 0.6180339887) % 1) > Math.max(0.2, z2 / 0.55)) continue;
          const limb = 0.3 + 0.7 * Math.sqrt(z2);
          size *= 0.62 + 0.38 * Math.sqrt(z2);
          let boost = 0;
          if (hover) {
            const dx = sx - this.pointerX;
            const dy = sy - this.pointerY;
            const d2 = dx * dx + dy * dy;
            if (d2 < lensR2) {
              const d = Math.sqrt(d2);
              boost = 1 - d / lensR;
              const push = boost * boost * 3.2;
              if (d > 0.5) {
                sx += (dx / d) * push;
                sy += (dy / d) * push;
              }
            }
          }
          if (isLand) {
            const lum = Math.min(1, 0.06 + landDepth * 0.3 + light * 0.36 + boost * 0.34);
            glyph = LAND_RAMP[Math.min(LAND_RAMP.length - 1, Math.floor(lum * LAND_RAMP.length))];
            alpha = (0.18 + light * 0.66 + boost * 0.3) * limb;
            if (Math.abs(day) < 0.075) {
              color = C_AMBER;
              alpha = Math.max(alpha, 0.5 * limb);
            }
          } else {
            const gridPt = lat.grid[i] === 1;
            const keep = gridPt || boost > 0.12 || i % (light > 0.5 ? 2 : 3) === 0;
            if (!keep) continue;
            glyph = gridPt ? 2 : 1;
            alpha = ((gridPt ? 0.13 : 0.08) + light * 0.08 + boost * 0.28) * limb;
          }
          size *= 1 + boost * 0.18;
        }

        const bucket = Math.max(0, Math.min(SIZE_BUCKETS - 1, Math.round((size - SIZE_MIN) / SIZE_STEP)));
        const key = bucket * 3 + color;
        this.gx[n] = sx;
        this.gy[n] = sy;
        this.ga[n] = alpha;
        this.gk[n] = key;
        this.gc[n] = glyph;
        counts[key + 1]++;
        n++;
      }

      // Counting sort by (size bucket, colour) so state changes stay ~O(buckets).
      for (let k = 1; k <= keyCount; k++) counts[k] += counts[k - 1];
      for (let i = 0; i < n; i++) this.order[counts[this.gk[i]]++] = i;

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let lastKey = -1;
      for (let j = 0; j < n; j++) {
        const i = this.order[j];
        const key = this.gk[i];
        if (key !== lastKey) {
          const bucket = (key / 3) | 0;
          ctx.font = `500 ${(SIZE_MIN + bucket * SIZE_STEP).toFixed(1)}px "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
          ctx.fillStyle = COLORS[key % 3];
          lastKey = key;
        }
        ctx.globalAlpha = Math.min(1, this.ga[i]);
        ctx.fillText(GLYPHS[this.gc[i]], this.gx[i], this.gy[i]);
      }

      this.drawRoutes(ctx, now, radius);
      this.drawDesks(ctx, now);
      ctx.globalAlpha = 1;
      this.emitState();
    }

    private drawRoutes(ctx: CanvasRenderingContext2D, now: number, radius: number) {
      if (!this.routes.length) return;
      const p = { x: 0, y: 0, z: 0, s: 1 };
      const cx = this.width / 2;
      const cy = this.height / 2;
      const visible = (px: number, py: number, z: number) => {
        if (z >= 0) return true;
        const dx = px - cx;
        const dy = py - cy;
        return dx * dx + dy * dy > radius * radius * 1.02;
      };
      const elapsed = now - this.storyStart;
      const animated = this.animating() || this.dragging;
      const drawIn = this.reducedMotion ? 1 : easeOutExpo(Math.min(1, elapsed / 1100));

      ctx.lineCap = 'round';
      for (let sIdx = 0; sIdx < this.routes.length; sIdx++) {
        const active = sIdx === this.activeStory;
        const routes = this.routes[sIdx];
        for (let r = 0; r < routes.length; r++) {
          const route = routes[r];
          const limit = active ? Math.max(2, Math.ceil(ARC_SAMPLES * drawIn)) : ARC_SAMPLES;
          ctx.globalAlpha = active ? 0.75 : this.activeStory === null ? 0.12 : 0.05;
          ctx.strokeStyle = active ? TEAL : INK;
          ctx.lineWidth = active ? 1.3 : 0.8;
          ctx.beginPath();
          let pen = false;
          for (let k = 0; k < limit; k++) {
            this.project({ x: route.samples[k * 3], y: route.samples[k * 3 + 1], z: route.samples[k * 3 + 2] }, p);
            if (!visible(p.x, p.y, p.z)) {
              pen = false;
              continue;
            }
            if (pen) ctx.lineTo(p.x, p.y);
            else ctx.moveTo(p.x, p.y);
            pen = true;
          }
          ctx.stroke();

          if (!active || this.reducedMotion) continue;
          // Pulse: launches from the origin, staggered per arc, loops per cycle.
          const phaseMs = (elapsed % STORY_CYCLE_MS) - r * 140;
          const t = phaseMs / PULSE_MS;
          if (t > 0 && t < 1) {
            const u = easeOutExpo(t) * 0.98 + t * 0.02;
            const headIdx = u * (ARC_SAMPLES - 1);
            for (let tail = 6; tail >= 0; tail--) {
              const idx = headIdx - tail * 0.9;
              if (idx < 0) continue;
              const k0 = Math.floor(idx);
              const k1 = Math.min(ARC_SAMPLES - 1, k0 + 1);
              const f = idx - k0;
              const sx = route.samples[k0 * 3] * (1 - f) + route.samples[k1 * 3] * f;
              const sy = route.samples[k0 * 3 + 1] * (1 - f) + route.samples[k1 * 3 + 1] * f;
              const sz = route.samples[k0 * 3 + 2] * (1 - f) + route.samples[k1 * 3 + 2] * f;
              this.project({ x: sx, y: sy, z: sz }, p);
              if (!visible(p.x, p.y, p.z)) continue;
              ctx.globalAlpha = tail === 0 ? 1 : 0.55 * (1 - tail / 7);
              ctx.fillStyle = tail === 0 ? INK : TEAL;
              ctx.beginPath();
              ctx.arc(p.x, p.y, tail === 0 ? 2.1 : 1.5 - tail * 0.12, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          // Arrival ping, drawn as a thin expanding ring at the destination desk.
          const arrive = (phaseMs - PULSE_MS * 0.82) / 900;
          if (arrive > 0 && arrive < 1 && animated) {
            this.project(this.deskVec[route.to], p);
            if (p.z > 0.02) {
              ctx.globalAlpha = 0.55 * (1 - arrive);
              ctx.strokeStyle = TEAL;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.arc(p.x, p.y, 3 + easeOutExpo(arrive) * 13, 0, Math.PI * 2);
              ctx.stroke();
            }
          }
        }
      }
    }

    private drawDesks(ctx: CanvasRenderingContext2D, now: number) {
      if (!this.desks.length) return;
      const p = { x: 0, y: 0, z: 0, s: 1 };
      const story = this.activeStory !== null ? this.stories[this.activeStory] : null;
      const storyDesks = new Set(story?.deskIds ?? []);
      const originId = story?.deskIds[0];

      const hit =
        this.hoverActive && !this.dragging ? this.pickDesk(this.pointerX, this.pointerY, 16) : this.hoveredDesk;
      if (hit !== this.hoveredDesk) {
        this.hoveredDesk = hit;
        this.stage.dataset.hover = hit >= 0 ? 'true' : 'false';
      }

      const labels: { text: string; x: number; y: number; r: number; strong: boolean }[] = [];
      const zoomScale = Math.pow(this.zoom, 0.4);
      for (let i = 0; i < this.desks.length; i++) {
        const desk = this.desks[i];
        this.project(this.deskVec[i], p);
        if (p.z < 0.04) continue;
        const inStory = storyDesks.has(desk.id);
        const isOrigin = desk.id === originId;
        const hovered = i === this.hoveredDesk;
        const fade = Math.min(1, 0.35 + p.z * 0.9);
        const r = (1.5 + Math.sqrt(desk.newsrooms) * 0.62) * zoomScale * p.s;
        const color = isOrigin ? AMBER : inStory ? TEAL : INK;
        const dim = story && !inStory ? 0.45 : 1;

        ctx.globalAlpha = fade * dim;
        ctx.fillStyle = GROUND;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 1.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = color;
        ctx.globalAlpha = fade * (inStory || hovered ? 1 : 0.78) * dim;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();

        if (hovered || isOrigin) {
          ctx.globalAlpha = hovered ? 0.85 : 0.5;
          ctx.strokeStyle = hovered ? INK : AMBER;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 4, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (inStory || hovered || (this.zoom > 1.6 && desk.newsrooms >= 2 && p.z > 0.5)) {
          labels.push({ text: desk.city, x: p.x, y: p.y, r: r + 5, strong: inStory || hovered });
        }
      }

      // Selection pings (from clicks and focusDesk).
      if (this.pings.length) {
        this.pings = this.pings.filter((ping) => now - ping.start < 1100);
        for (const ping of this.pings) {
          const t = (now - ping.start) / 1100;
          this.project(this.deskVec[ping.desk], p);
          if (p.z < 0.04) continue;
          ctx.globalAlpha = 0.6 * (1 - t);
          ctx.strokeStyle = INK;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4 + easeOutExpo(t) * 18, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      if (!labels.length) {
        if (this.hoveredDesk < 0) this.emitHover(null, 0, 0);
        return;
      }

      // Greedy, collision-aware label placement: right, left, above, below.
      const placed: { x: number; y: number; w: number; h: number }[] = [];
      const fontSize = 11;
      ctx.font = `500 ${fontSize}px ${this.uiFont}`;
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      labels.sort((a, b) => Number(b.strong) - Number(a.strong));
      for (const label of labels) {
        const tw = ctx.measureText(label.text).width;
        const th = fontSize + 2;
        const options = [
          { x: label.x + label.r, y: label.y - th / 2, align: 'left' as const },
          { x: label.x - label.r - tw, y: label.y - th / 2, align: 'left' as const },
          { x: label.x - tw / 2, y: label.y - label.r - th, align: 'left' as const },
          { x: label.x - tw / 2, y: label.y + label.r, align: 'left' as const },
        ];
        const spot = options.find(
          (o) =>
            o.x > 4 &&
            o.x + tw < this.width - 4 &&
            o.y > 2 &&
            o.y + th < this.height - 2 &&
            !placed.some((b) => o.x < b.x + b.w + 4 && o.x + tw + 4 > b.x && o.y < b.y + b.h && o.y + th > b.y),
        );
        if (!spot) continue;
        placed.push({ x: spot.x, y: spot.y, w: tw, h: th });
        ctx.textAlign = spot.align;
        ctx.globalAlpha = 1;
        ctx.strokeStyle = GROUND;
        ctx.lineWidth = 3.5;
        ctx.strokeText(label.text, spot.x, spot.y + th / 2);
        ctx.fillStyle = INK;
        ctx.globalAlpha = label.strong ? 0.96 : 0.6;
        ctx.fillText(label.text, spot.x, spot.y + th / 2);
      }

      if (this.hoveredDesk >= 0) {
        this.project(this.deskVec[this.hoveredDesk], p);
        this.emitHover(this.desks[this.hoveredDesk], p.x, p.y);
      } else {
        this.emitHover(null, 0, 0);
      }
    }

    private lastHoverId: string | null = null;
    private emitHover(desk: GlobeDesk | null, x: number, y: number) {
      if (!desk && this.lastHoverId === null) return;
      this.lastHoverId = desk?.id ?? null;
      this.dispatchEvent(
        new CustomEvent<DeskHoverDetail>('desk-hover', { detail: { desk, x, y }, bubbles: true, composed: true }),
      );
    }

    private emitState() {
      const zoomed = Math.round(this.targetZoom * 10) / 10;
      const sig = `${this.dragging}|${zoomed}`;
      if (sig === this.lastStateEmit) return;
      this.lastStateEmit = sig;
      this.dispatchEvent(
        new CustomEvent<GlobeStateDetail>('globe-state', {
          detail: { dragging: this.dragging, zoom: zoomed },
          bubbles: true,
          composed: true,
        }),
      );
    }
  }

  window.customElements.define('ultra-wire-globe', WireGlobe);
}
