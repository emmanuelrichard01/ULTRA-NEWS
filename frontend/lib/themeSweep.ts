"use client";

/**
 * Liquid Glass sweeping dark/light theme transition.
 *
 * Inspired by liquidglass.onemorethink.dev's `sweepPage({ look: 'band', from: 'top' })`:
 *   1. Captures the old page in `::view-transition-old(root)` (z-index 2) and
 *      switches the document theme synchronously inside `document.startViewTransition`
 *      so `::view-transition-new(root)` (z-index 1) holds the target polarity on frame 0.
 *   2. Peels the old polarity away top-to-bottom across a soft-feathered parabolic
 *      alpha mask bowed around the toggle button's horizontal anchor.
 *   3. Renders a lockstep WebGL2 (with 2D canvas fallback) iridescent optical glass
 *      wave directly along the exact mathematical leading edge of the peel.
 *   4. Keeps the toggle button crisp above the sweep (`data-sweep-keep`), respects
 *      `prefers-reduced-motion: reduce`, and cleans up cleanly on interruption.
 */

export type ThemePolarity = "light" | "dark";

interface ViewTransitionLike {
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition: () => void;
}

type DocumentWithVT = Document & {
  startViewTransition?: (cb: () => void | Promise<void>) => ViewTransitionLike;
};

const SWEEP_DURATION_MS = 1050;
const MASK_SCALE_Y = 2.4;
const MASK_SPAN = MASK_SCALE_Y - 1.0; // 1.4
const MASK_MID_BASE = 0.5;
const MASK_BOW = 0.045;
const MASK_FEATHER = 0.028;

// Active cleanup handle so rapid double-clicks interrupt cleanly without leaks.
let activeAbort: (() => void) | null = null;

/**
 * Shared curve equation in normalized mask coordinates `yMid(x)` so the CSS
 * alpha mask peel and the WebGL optical glass ribbon stay locked subpixel-for-subpixel.
 */
function maskEdgeY(xNorm: number, anchorX: number): number {
  const dx = (xNorm - anchorX) / 0.85;
  const sag = Math.min(dx * dx, 1.0);
  return MASK_MID_BASE + MASK_BOW * (1.0 - 2.0 * sag);
}

/**
 * Generate a soft-feathered parabolic PNG alpha mask (`data:image/png;base64,...`).
 * Top half is transparent (reveals `::view-transition-new(root)` beneath),
 * bottom half is opaque (keeps `::view-transition-old(root)` visible).
 */
function buildParabolicMaskDataUrl(anchorX: number): string | null {
  const w = 160;
  const h = 360;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const img = ctx.createImageData(w, h);
  const data = img.data;

  for (let x = 0; x < w; x++) {
    const xNorm = x / (w - 1);
    const edge = maskEdgeY(xNorm, anchorX);
    const low = edge - MASK_FEATHER;
    const high = edge + MASK_FEATHER;

    for (let y = 0; y < h; y++) {
      const yNorm = y / (h - 1);
      let alpha = 0;
      if (yNorm >= high) {
        alpha = 255;
      } else if (yNorm > low) {
        const t = (yNorm - low) / (high - low);
        // Smoothstep S-curve for an optical feathered glass edge.
        const s = t * t * (3 - 2 * t);
        alpha = Math.round(s * 255);
      }
      const idx = (y * w + x) * 4;
      data[idx] = 0;
      data[idx + 1] = 0;
      data[idx + 2] = 0;
      data[idx + 3] = alpha;
    }
  }

  ctx.putImageData(img, 0, 0);
  try {
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

interface BandRenderer {
  canvas: HTMLCanvasElement;
  draw: (progress: number, fade: number) => void;
  destroy: () => void;
}

const VERT_SRC = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Iridescent Fresnel refractive glass band synchronized with `maskEdgeY`.
const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform float uProgress;
uniform float uAnchorX;
uniform float uFade;
uniform float uToDark;
uniform vec2 uResolution;

vec3 cosinePalette(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
  return a + b * cos(6.2831853 * (c * t + d));
}

void main() {
  // Screen UV with y=0 at top, y=1 at bottom.
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  float dx = (uv.x - uAnchorX) / 0.85;
  float sag = min(dx * dx, 1.0);
  float yMid = 0.5 + 0.045 * (1.0 - 2.0 * sag);
  float vFront = 2.4 * yMid - 1.4 * (1.0 - uProgress);

  float d = uv.y - vFront;

  // Tight luminous glass ribbon + softer atmospheric caustic aura.
  float core = exp(-d * d * 520.0);
  float aura = exp(-d * d * 95.0);

  // Optical curved-glass surface normal for Fresnel edge & specular glint.
  vec3 normal = normalize(vec3((uv.x - uAnchorX) * 0.16, d * 26.0, 1.0));
  vec3 lightDir = normalize(vec3(0.0, -0.55, 0.84));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 halfVec = normalize(lightDir + viewDir);

  float fresnel = pow(clamp(1.0 - normal.z, 0.0, 1.0), 2.4);
  float spec = pow(max(dot(normal, halfVec), 0.0), 56.0);

  // Calibrated spectral palettes tuned for Daylight (#f8f8f6) <-> Darkroom (#0d0e10).
  float phase = uv.x * 0.55 + d * 2.8 + uProgress * 0.4;
  vec3 darkPal = cosinePalette(
    phase,
    vec3(0.30, 0.48, 0.68),
    vec3(0.28, 0.24, 0.34),
    vec3(0.55, 0.55, 0.55),
    vec3(0.18, 0.42, 0.68)
  );
  vec3 lightPal = cosinePalette(
    phase,
    vec3(0.72, 0.75, 0.78),
    vec3(0.20, 0.20, 0.22),
    vec3(0.55, 0.55, 0.55),
    vec3(0.08, 0.26, 0.52)
  );
  vec3 chroma = mix(lightPal, darkPal, uToDark);

  // Subtle trailing dusk veil for contrast separation across high-key pages.
  float dusk = exp(-pow((d + 0.032) * 11.5, 2.0)) * 0.14;
  vec3 duskCol = mix(vec3(0.97, 0.97, 0.96), vec3(0.05, 0.055, 0.063), uToDark);

  vec3 glassCol = chroma * (0.55 + 0.65 * fresnel) + vec3(1.0, 0.99, 0.97) * spec * 0.72;
  float alpha = clamp((core * 0.54 + aura * 0.24 + spec * core * 0.38) * uFade, 0.0, 0.88);
  float totalAlpha = clamp(alpha + dusk * uFade, 0.0, 0.9);

  vec3 finalCol = mix(duskCol, glassCol, alpha / max(totalAlpha, 0.0001));
  outColor = vec4(finalCol * totalAlpha, totalAlpha);
}
`;

function createWebGLBandRenderer(
  canvas: HTMLCanvasElement,
  anchorX: number,
  toDark: boolean
): BandRenderer | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    powerPreference: "high-performance",
  });
  if (!gl) return null;

  const compile = (type: number, src: string): WebGLShader | null => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };

  const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
  const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }

  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW
  );

  const aPos = gl.getAttribLocation(prog, "aPos");
  const uProgress = gl.getUniformLocation(prog, "uProgress");
  const uAnchorX = gl.getUniformLocation(prog, "uAnchorX");
  const uFade = gl.getUniformLocation(prog, "uFade");
  const uToDark = gl.getUniformLocation(prog, "uToDark");
  const uResolution = gl.getUniformLocation(prog, "uResolution");

  gl.useProgram(prog);
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  return {
    canvas,
    draw(progress: number, fade: number) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uProgress, progress);
      gl.uniform1f(uAnchorX, anchorX);
      gl.uniform1f(uFade, fade);
      gl.uniform1f(uToDark, toDark ? 1.0 : 0.0);
      gl.uniform2f(uResolution, canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    },
    destroy() {
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

function createCanvas2DBandRenderer(
  canvas: HTMLCanvasElement,
  anchorX: number,
  toDark: boolean
): BandRenderer | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  return {
    canvas,
    draw(progress: number, fade: number) {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      if (fade <= 0.01) return;

      const steps = 28;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const xNorm = i / steps;
        const yFront = MASK_SCALE_Y * maskEdgeY(xNorm, anchorX) - MASK_SPAN * (1.0 - progress);
        const px = xNorm * w;
        const py = yFront * h;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.lineWidth = Math.max(26, h * 0.045);
      ctx.lineCap = "round";
      ctx.shadowBlur = Math.max(28, h * 0.055);
      ctx.shadowColor = toDark
        ? "rgba(106, 168, 223, 0.55)"
        : "rgba(227, 166, 80, 0.55)";

      const grad = ctx.createLinearGradient(0, 0, w, 0);
      if (toDark) {
        grad.addColorStop(0, "rgba(23, 85, 127, 0.45)");
        grad.addColorStop(0.5, "rgba(186, 222, 255, 0.72)");
        grad.addColorStop(1, "rgba(106, 75, 196, 0.45)");
      } else {
        grad.addColorStop(0, "rgba(176, 112, 26, 0.42)");
        grad.addColorStop(0.5, "rgba(255, 251, 242, 0.78)");
        grad.addColorStop(1, "rgba(23, 85, 127, 0.42)");
      }
      ctx.strokeStyle = grad;
      ctx.stroke();
      ctx.restore();
    },
    destroy() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    },
  };
}

function createBandOverlay(anchorX: number, toDark: boolean): BandRenderer | null {
  const canvas = document.createElement("canvas");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  canvas.width = Math.max(1, Math.round(vw * dpr * 0.75));
  canvas.height = Math.max(1, Math.round(vh * dpr * 0.75));
  canvas.setAttribute("data-sweep-band", "");
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, {
    position: "fixed",
    inset: "0",
    width: "100vw",
    height: "100vh",
    pointerEvents: "none",
    zIndex: "2147483000",
  });

  const renderer =
    createWebGLBandRenderer(canvas, anchorX, toDark) ??
    createCanvas2DBandRenderer(canvas, anchorX, toDark);

  if (!renderer) return null;
  document.body.appendChild(canvas);
  return renderer;
}

function syncThemeColorMeta(next: ThemePolarity): void {
  const color = next === "dark" ? "#0d0e10" : "#f8f8f6";
  document.documentElement.classList.toggle("dark", next === "dark");
  document.documentElement.style.colorScheme = next;
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  metas.forEach((m) => {
    if (!m.media || m.media.includes(next)) m.content = color;
  });
}

/**
 * Trigger the Liquid Glass sweeping theme transition from a button element.
 * Falls back cleanly to an immediate swap when reduced motion is preferred
 * or View Transitions API is unavailable.
 */
export function runThemeSweep(
  next: ThemePolarity,
  applyTheme: () => void,
  triggerEl?: HTMLElement | null
): void {
  // Interrupt any running sweep first so rapid clicks always stay consistent.
  if (activeAbort) {
    activeAbort();
    activeAbort = null;
  }

  const doc = document as DocumentWithVT;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (
    reducedMotion ||
    document.hidden ||
    typeof doc.startViewTransition !== "function"
  ) {
    syncThemeColorMeta(next);
    applyTheme();
    return;
  }

  const rect = triggerEl?.getBoundingClientRect();
  const rawAnchorX = rect
    ? (rect.left + rect.width / 2) / Math.max(window.innerWidth, 1)
    : 0.92;
  const anchorX = Math.min(Math.max(rawAnchorX, 0.08), 0.92);

  const maskDataUrl = buildParabolicMaskDataUrl(anchorX);
  const toDark = next === "dark";
  const band = createBandOverlay(anchorX, toDark);

  const root = document.documentElement;
  root.setAttribute("data-theme-sweep", "running");
  triggerEl?.setAttribute("data-sweep-keep", "");

  let rafId = 0;
  let maskAnim: Animation | null = null;
  let cleaned = false;
  let vt: ViewTransitionLike | null = null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (rafId) cancelAnimationFrame(rafId);
    try {
      maskAnim?.cancel();
    } catch {
      // Ignore already-finished animation.
    }
    band?.destroy();
    band?.canvas.remove();
    root.removeAttribute("data-theme-sweep");
    triggerEl?.removeAttribute("data-sweep-keep");
    window.removeEventListener("keydown", onInterrupt);
    if (activeAbort === abort) activeAbort = null;
  };

  const abort = () => {
    try {
      vt?.skipTransition();
    } catch {
      // Ignore if transition already settled.
    }
    cleanup();
  };

  const onInterrupt = (e: KeyboardEvent) => {
    if (e.key === "Escape") abort();
  };

  activeAbort = abort;
  window.addEventListener("keydown", onInterrupt, { passive: true });

  try {
    vt = doc.startViewTransition(() => {
      syncThemeColorMeta(next);
      applyTheme();
    });
  } catch {
    cleanup();
    syncThemeColorMeta(next);
    applyTheme();
    return;
  }

  vt.ready
    .then(() => {
      if (cleaned) return;

      // Attach a paused 1000ms linear WAAPI mask animation to ::view-transition-old(root)
      // and scrub its currentTime in lockstep with the WebGL optical glass ribbon.
      if (maskDataUrl) {
        const urlValue = `url("${maskDataUrl}")`;
        try {
          maskAnim = root.animate(
            [
              {
                maskImage: urlValue,
                WebkitMaskImage: urlValue,
                maskRepeat: "no-repeat",
                WebkitMaskRepeat: "no-repeat",
                maskSize: "100% 240%",
                WebkitMaskSize: "100% 240%",
                maskPosition: "0% 100%",
                WebkitMaskPosition: "0% 100%",
              },
              {
                maskImage: urlValue,
                WebkitMaskImage: urlValue,
                maskRepeat: "no-repeat",
                WebkitMaskRepeat: "no-repeat",
                maskSize: "100% 240%",
                WebkitMaskSize: "100% 240%",
                maskPosition: "0% 0%",
                WebkitMaskPosition: "0% 0%",
              },
            ] as Keyframe[],
            {
              duration: 1000,
              easing: "linear",
              fill: "both",
              pseudoElement: "::view-transition-old(root)",
            }
          );
          maskAnim.pause();
          maskAnim.currentTime = 0;
        } catch {
          maskAnim = null;
        }
      }

      // Fallback clip-path peel if maskImage isn't accepted on the pseudo-element.
      if (!maskAnim) {
        try {
          maskAnim = root.animate(
            [
              { clipPath: "inset(0% 0% 0% 0%)" },
              { clipPath: "inset(100% 0% 0% 0%)" },
            ],
            {
              duration: 1000,
              easing: "linear",
              fill: "both",
              pseudoElement: "::view-transition-old(root)",
            }
          );
          maskAnim.pause();
          maskAnim.currentTime = 0;
        } catch {
          maskAnim = null;
        }
      }

      const start = performance.now();

      const tick = (now: number) => {
        if (cleaned) return;
        const t = Math.min((now - start) / SWEEP_DURATION_MS, 1);
        // Decelerating optical wave curve matching liquidglass.onemorethink.dev (1 - (1 - t)^2.4).
        const eased = 1 - Math.pow(1 - t, 2.4);

        if (maskAnim) {
          maskAnim.currentTime = eased * 1000;
        }

        // Smooth fade-in at entry and fade-out as the wave clears the bottom edge.
        const fadeIn = Math.min(t / 0.12, 1);
        const fadeOut = t > 0.78 ? Math.max(0, (1 - t) / 0.22) : 1;
        band?.draw(eased, fadeIn * fadeOut);

        if (t < 1) {
          rafId = requestAnimationFrame(tick);
        } else {
          // End the view transition cleanly once the old theme is fully peeled away.
          try {
            vt?.skipTransition();
          } catch {
            // Already finished.
          }
          cleanup();
        }
      };

      rafId = requestAnimationFrame(tick);
    })
    .catch(() => {
      cleanup();
    });

  vt.finished.finally(() => {
    cleanup();
  });
}
