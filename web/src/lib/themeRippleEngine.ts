/**
 * Wavy Liquid Ripple Wavefront Controller for Day / Night Theme Switching.
 *
 * - Captures exact toggle centre (cx, cy) via getBoundingClientRect().
 * - Computes finalRadius to bottom-left corner (+ safety margin).
 * - Night -> Day ("expand"): daylight pours outward like a wavy fountain from top-right (cx, cy)
 *   to bottom-left (0 -> finalRadius), animating ::view-transition-new(root).
 * - Day -> Night ("retreat"): daylight reverses and pulls back from bottom-left into top-right
 *   (finalRadius -> 0), animating ::view-transition-old(root) over the live Night root underneath.
 * - Generates 96-point sinusoidal wavy polygon clip-path keyframes where amplitude peaks mid-screen
 *   and reaches 0 at start & completion.
 * - Renders synchronized leading + trailing SVG wave edge rings via requestAnimationFrame.
 * - Falls back cleanly without flicker if View Transitions API is unavailable.
 * - Strictly zero tick marks, zero completion pulses, zero remounts, zero stuck overlays.
 */

import {
  REDUCED_MOTION_DURATION,
  RETREAT_EASING_POINTS,
  RING_STYLES,
  RIPPLE_DURATION,
  THEME_BG_COLOR,
  THEME_EASING_POINTS,
  WAVE_AMPLITUDE,
  WAVE_FREQUENCY,
  WAVE_KEYFRAME_STEPS,
  WAVE_PHASE_SPEED,
  WAVE_POINTS,
  WAVE_SAFETY_MARGIN,
  type AppTheme,
  type WaveRingSpec,
} from "./themeRippleConfig";

export type RippleDirection = "expand" | "retreat";

const WAVE_STEP = (Math.PI * 2) / WAVE_POINTS;
const WAVE_THETA = Float64Array.from({ length: WAVE_POINTS }, (_, i) => i * WAVE_STEP);
const WAVE_COS = Float64Array.from({ length: WAVE_POINTS }, (_, i) => Math.cos(i * WAVE_STEP));
const WAVE_SIN = Float64Array.from({ length: WAVE_POINTS }, (_, i) => Math.sin(i * WAVE_STEP));

type ViewTransitionLike = {
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition?: () => void;
};

type DocumentWithVT = Document & {
  startViewTransition?: (update: () => void | Promise<void>) => ViewTransitionLike;
};

/** Exact cubic-bezier solver matching CSS cubic-bezier(x1, y1, x2, y2). */
function solveCubicBezier(t: number, x1: number, y1: number, x2: number, y2: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;

  const sampleX = (u: number) => ((1 - 3 * x2 + 3 * x1) * u + (3 * x2 - 6 * x1)) * u * u + 3 * x1 * u;
  const sampleY = (u: number) => ((1 - 3 * y2 + 3 * y1) * u + (3 * y2 - 6 * y1)) * u * u + 3 * y1 * u;
  const sampleDX = (u: number) => (3 * (1 - 3 * x2 + 3 * x1) * u + 2 * (3 * x2 - 6 * x1)) * u + 3 * x1;

  let u = t;
  for (let i = 0; i < 6; i++) {
    const err = sampleX(u) - t;
    if (Math.abs(err) < 1e-5) break;
    const dx = sampleDX(u);
    if (Math.abs(dx) < 1e-6) break;
    u = Math.max(0, Math.min(1, u - err / dx));
  }
  return sampleY(u);
}

function easeExpand(progress: number): number {
  const [x1, y1, x2, y2] = THEME_EASING_POINTS;
  return solveCubicBezier(progress, x1, y1, x2, y2);
}

function easeRetreat(progress: number): number {
  const [x1, y1, x2, y2] = RETREAT_EASING_POINTS;
  return solveCubicBezier(progress, x1, y1, x2, y2);
}

function computeOriginAndRadius(sourceEl: HTMLElement | null): {
  cx: number;
  cy: number;
  finalRadius: number;
} {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let cx = vw - 52;
  let cy = 32;
  if (sourceEl) {
    const r = sourceEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      cx = r.left + r.width / 2;
      cy = r.top + r.height / 2;
    }
  }
  // Distance to bottom-left corner (0, vh) is the farthest corner from top-right,
  // so bottom-left is covered last on Night -> Day expand and uncovered first on Day -> Night retreat.
  const distBottomLeft = Math.hypot(cx, vh - cy);
  const distTopLeft = Math.hypot(cx, cy);
  const distBottomRight = Math.hypot(vw - cx, vh - cy);
  const finalRadius = Math.max(distBottomLeft, distTopLeft, distBottomRight) + WAVE_SAFETY_MARGIN;
  return { cx, cy, finalRadius };
}

/**
 * Compute synchronized (baseRadius, amplitude, phase) for either direction:
 * - `"expand"` (Night -> Day): sunlight fountain pours OUT from top-right (0 -> finalRadius).
 * - `"retreat"` (Day -> Night): daylight pulls BACK from bottom-left into top-right (finalRadius -> 0).
 */
function sampleWaveState(
  finalRadius: number,
  progress: number,
  direction: RippleDirection,
): { baseR: number; amp: number; phase: number } {
  const p = Math.max(0, Math.min(1, progress));
  if (direction === "expand") {
    const eased = easeExpand(p);
    const baseR = finalRadius * eased;
    const amp = p <= 0 || p >= 1 ? 0 : WAVE_AMPLITUDE * Math.sin(Math.PI * eased);
    const phase = p * WAVE_PHASE_SPEED;
    return { baseR, amp, phase };
  }
  const eased = easeRetreat(p);
  const remaining = 1 - eased;
  const baseR = finalRadius * remaining;
  const amp = p <= 0 || p >= 1 ? 0 : WAVE_AMPLITUDE * Math.sin(Math.PI * remaining);
  const phase = -p * WAVE_PHASE_SPEED;
  return { baseR, amp, phase };
}

/** Build a CSS `polygon(...)` clip-path string with WAVE_POINTS wavy vertices. */
export function buildWavePolygon(
  cx: number,
  cy: number,
  finalRadius: number,
  progress: number,
  direction: RippleDirection = "expand",
): string {
  const { baseR, amp, phase } = sampleWaveState(finalRadius, progress, direction);

  const pts: string[] = [];
  for (let i = 0; i < WAVE_POINTS; i++) {
    const r = Math.max(0, baseR + amp * Math.sin(WAVE_FREQUENCY * WAVE_THETA[i]! + phase));
    const x = cx + r * WAVE_COS[i]!;
    const y = cy + r * WAVE_SIN[i]!;
    pts.push(`${x.toFixed(1)}px ${y.toFixed(1)}px`);
  }
  return `polygon(${pts.join(", ")})`;
}

/** Trace a closed wavy ring directly onto a 2D canvas (zero per-frame SVG DOM layout). */
function strokeWaveRingCanvas(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  baseR: number,
  amp: number,
  phase: number,
  spec: WaveRingSpec,
  alpha: number,
): void {
  if (baseR <= 1 || alpha <= 0.001) return;
  ctx.beginPath();
  for (let i = 0; i < WAVE_POINTS; i++) {
    const r = Math.max(0, baseR + amp * Math.sin(WAVE_FREQUENCY * WAVE_THETA[i]! + phase));
    const x = cx + r * WAVE_COS[i]!;
    const y = cy + r * WAVE_SIN[i]!;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.strokeStyle = spec.color;
  ctx.lineWidth = spec.strokeWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = alpha;
  ctx.stroke();
}

/** Smooth ring opacity envelope: fades in softly at start and reaches 0 before completion. */
function ringEnvelope(progress: number): number {
  if (progress <= 0.01 || progress >= 0.94) return 0;
  if (progress < 0.08) return (progress - 0.01) / 0.07;
  if (progress > 0.74) return Math.max(0, (0.94 - progress) / 0.2);
  return 1;
}

function generateClipPathKeyframes(
  cx: number,
  cy: number,
  finalRadius: number,
  direction: RippleDirection,
): string[] {
  const frames: string[] = [];
  for (let i = 0; i <= WAVE_KEYFRAME_STEPS; i++) {
    const p = i / WAVE_KEYFRAME_STEPS;
    frames.push(buildWavePolygon(cx, cy, finalRadius, p, direction));
  }
  return frames;
}

export class ThemeRippleController {
  private runId = 0;
  private activeVT: ViewTransitionLike | null = null;
  private activeAnim: Animation | null = null;
  private rafId: number | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private fallbackOverlay: HTMLDivElement | null = null;
  private fallbackTimer: number | null = null;

  /** Cancel any stale Web Animations left on ::view-transition pseudo-elements. */
  private clearStaleViewTransitionAnims(): void {
    if (typeof document === "undefined" || typeof document.documentElement.getAnimations !== "function") {
      return;
    }
    try {
      for (const anim of document.documentElement.getAnimations()) {
        const pseudo = (anim.effect as KeyframeEffect | null)?.pseudoElement;
        if (pseudo && pseudo.startsWith("::view-transition")) {
          anim.cancel();
        }
      }
    } catch {
      // Ignore environments without pseudoElement inspection
    }
  }

  /** Cancel any in-flight ripple cleanly, removing overlays/rings without visual residue. */
  cancel(): void {
    this.runId += 1;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.fallbackTimer !== null) {
      window.clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    if (this.activeAnim) {
      try {
        this.activeAnim.cancel();
      } catch {
        // Ignore already-finished animations
      }
      this.activeAnim = null;
    }
    this.clearStaleViewTransitionAnims();
    if (this.activeVT) {
      try {
        this.activeVT.skipTransition?.();
      } catch {
        // Ignore
      }
      this.activeVT = null;
    }
    if (this.canvasEl) {
      this.canvasEl.width = 0;
      this.canvasEl.height = 0;
      this.canvasEl.remove();
      this.canvasEl = null;
    }
    if (this.fallbackOverlay) {
      this.fallbackOverlay.remove();
      this.fallbackOverlay = null;
    }
    delete document.documentElement.dataset.themeRippling;
  }

  /**
   * Run a Day <-> Night wavy ripple transition starting from the exact centre of `sourceEl`.
   * `applyTheme` must commit the new `data-theme` attribute & React state synchronously.
   */
  run(nextTheme: AppTheme, sourceEl: HTMLElement | null, applyTheme: () => void): void {
    // Retarget cleanly if user clicks rapidly while a previous ripple is active
    this.cancel();
    const myRun = this.runId;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (reducedMotion) {
      this.runReducedMotion(applyTheme, myRun);
      return;
    }

    const { cx, cy, finalRadius } = computeOriginAndRadius(sourceEl);
    // Night -> Day: outward sunlight fountain from top-right to bottom-left ("expand").
    // Day -> Night: daylight reverses and retreats from bottom-left back into top-right ("retreat").
    const direction: RippleDirection = nextTheme === "day" ? "expand" : "retreat";
    const ringSpecs = RING_STYLES[nextTheme === "night" ? "toNight" : "toDay"];
    const keyframes = generateClipPathKeyframes(cx, cy, finalRadius, direction);
    const doc = document as DocumentWithVT;

    if (typeof doc.startViewTransition === "function") {
      this.runWithViewTransition(doc, direction, cx, cy, finalRadius, ringSpecs, keyframes, applyTheme, myRun);
    } else {
      this.runFallback(nextTheme, direction, cx, cy, finalRadius, ringSpecs, keyframes, applyTheme, myRun);
    }
  }

  private runReducedMotion(applyTheme: () => void, myRun: number): void {
    const doc = document as DocumentWithVT;
    if (typeof doc.startViewTransition !== "function") {
      applyTheme();
      return;
    }
    document.documentElement.dataset.themeRippling = "reduced";
    try {
      const vt = doc.startViewTransition(() => {
        applyTheme();
      });
      this.activeVT = vt;
      void vt.ready
        .then(() => {
          if (this.runId !== myRun) return;
          this.activeAnim = document.documentElement.animate(
            { opacity: [0, 1] },
            {
              duration: REDUCED_MOTION_DURATION,
              easing: "ease-out",
              pseudoElement: "::view-transition-new(root)",
            },
          );
        })
        .catch(() => {
          // Theme already applied
        });
      void vt.finished.finally(() => {
        if (this.runId === myRun) {
          this.activeVT = null;
          this.activeAnim = null;
          delete document.documentElement.dataset.themeRippling;
        }
      });
    } catch {
      delete document.documentElement.dataset.themeRippling;
      applyTheme();
    }
  }

  private runWithViewTransition(
    doc: DocumentWithVT,
    direction: RippleDirection,
    cx: number,
    cy: number,
    finalRadius: number,
    ringSpecs: readonly WaveRingSpec[],
    keyframes: string[],
    applyTheme: () => void,
    myRun: number,
  ): void {
    // Sets z-index ordering in CSS:
    // - "expand" (Night -> Day): new(root) on top expanding 0 -> finalRadius
    // - "retreat" (Day -> Night): old(root) on top retreating finalRadius -> 0
    document.documentElement.dataset.themeRippling = direction;

    // Mount a fixed full-viewport high-DPI canvas for the leading + trailing wave edge rings
    // so they render at 60fps inside ::view-transition-new(root) with zero per-frame DOM layouts.
    const ringCanvas = this.mountRingCanvas();

    let vt: ViewTransitionLike;
    try {
      vt = doc.startViewTransition!(() => {
        applyTheme();
      });
    } catch {
      ringCanvas.canvas.remove();
      this.canvasEl = null;
      delete document.documentElement.dataset.themeRippling;
      applyTheme();
      return;
    }

    this.activeVT = vt;

    void vt.ready
      .then(() => {
        if (this.runId !== myRun) return;

        const targetPseudo =
          direction === "expand" ? "::view-transition-new(root)" : "::view-transition-old(root)";

        const anim = document.documentElement.animate(
          { clipPath: keyframes },
          {
            duration: RIPPLE_DURATION,
            easing: "linear",
            fill: "forwards",
            pseudoElement: targetPseudo,
          },
        );
        this.activeAnim = anim;
        this.startRingLoop(direction, cx, cy, finalRadius, ringSpecs, ringCanvas, anim, myRun);
      })
      .catch(() => {
        if (this.runId === myRun) {
          this.cleanupDom(myRun);
        }
      });

    void vt.finished.finally(() => {
      if (this.runId === myRun) {
        this.cleanupDom(myRun);
      }
    });
  }

  private runFallback(
    nextTheme: AppTheme,
    direction: RippleDirection,
    cx: number,
    cy: number,
    finalRadius: number,
    ringSpecs: readonly WaveRingSpec[],
    keyframes: string[],
    applyTheme: () => void,
    myRun: number,
  ): void {
    document.documentElement.dataset.themeRippling = direction;

    const overlay = document.createElement("div");
    overlay.setAttribute("aria-hidden", "true");
    overlay.className = "theme-ripple-fallback";
    overlay.style.clipPath = keyframes[0] ?? "polygon(0 0)";

    if (direction === "retreat") {
      // Day -> Night fallback: show retreating Day sheet on top while Night sits immediately underneath.
      overlay.style.backgroundColor = THEME_BG_COLOR.day;
      document.body.appendChild(overlay);
      this.fallbackOverlay = overlay;
      applyTheme();

      const ringCanvas = this.mountRingCanvas();
      const anim = overlay.animate(
        { clipPath: keyframes },
        { duration: RIPPLE_DURATION, easing: "linear", fill: "forwards" },
      );
      this.activeAnim = anim;
      this.startRingLoop(direction, cx, cy, finalRadius, ringSpecs, ringCanvas, anim, myRun);
      void anim.finished.finally(() => {
        if (this.runId === myRun) {
          this.cleanupDom(myRun);
        }
      });
      return;
    }

    // Night -> Day fallback: expanding Day fountain sheet over Night, swap underneath near end & fade.
    overlay.style.backgroundColor = THEME_BG_COLOR[nextTheme];
    document.body.appendChild(overlay);
    this.fallbackOverlay = overlay;

    const ringCanvas = this.mountRingCanvas();

    const anim = overlay.animate(
      { clipPath: keyframes },
      {
        duration: RIPPLE_DURATION,
        easing: "linear",
        fill: "forwards",
      },
    );
    this.activeAnim = anim;
    this.startRingLoop(direction, cx, cy, finalRadius, ringSpecs, ringCanvas, anim, myRun);

    this.fallbackTimer = window.setTimeout(() => {
      if (this.runId !== myRun) return;
      applyTheme();
      const fade = overlay.animate(
        { opacity: [1, 0] },
        { duration: 220, easing: "ease-out", fill: "forwards" },
      );
      void fade.finished.finally(() => {
        if (this.runId === myRun) {
          this.cleanupDom(myRun);
        }
      });
    }, Math.round(RIPPLE_DURATION * 0.88));
  }

  private mountRingCanvas(): {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D | null;
    vw: number;
    vh: number;
    dpr: number;
  } {
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.className = "theme-ripple-rings";
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    canvas.style.width = `${vw}px`;
    canvas.style.height = `${vh}px`;
    const ctx = canvas.getContext("2d");

    document.body.appendChild(canvas);
    this.canvasEl = canvas;
    return { canvas, ctx, vw, vh, dpr };
  }

  private startRingLoop(
    direction: RippleDirection,
    cx: number,
    cy: number,
    finalRadius: number,
    specs: readonly WaveRingSpec[],
    ringCanvas: { ctx: CanvasRenderingContext2D | null; vw: number; vh: number; dpr: number },
    anim: Animation,
    myRun: number,
  ): void {
    const { ctx, vw, vh, dpr } = ringCanvas;
    if (!ctx) return;
    const start = performance.now();

    const tick = (now: number) => {
      if (this.runId !== myRun) return;
      const animMs = typeof anim.currentTime === "number" ? anim.currentTime : now - start;
      const rawT = Math.max(0, Math.min(1, animMs / RIPPLE_DURATION));
      const { baseR, amp, phase } = sampleWaveState(finalRadius, rawT, direction);
      const env = ringEnvelope(rawT);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, vw, vh);

      if (env > 0.001) {
        for (let i = 0; i < specs.length; i++) {
          const spec = specs[i];
          if (!spec) continue;
          const ringR = baseR + spec.radiusOffset;
          if (ringR <= 2) continue;
          strokeWaveRingCanvas(
            ctx,
            cx,
            cy,
            ringR,
            amp * spec.amplitudeScale,
            phase + spec.phaseOffset,
            spec,
            spec.opacity * env,
          );
        }
        ctx.globalAlpha = 1;
      }

      if (rawT < 1) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, vw, vh);
        this.rafId = null;
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private cleanupDom(myRun: number): void {
    if (this.runId !== myRun) return;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.activeAnim) {
      try {
        // Release fill:"forwards" after vt.finished so future transitions never inherit a stale clip-path
        this.activeAnim.cancel();
      } catch {
        // Ignore
      }
      this.activeAnim = null;
    }
    this.clearStaleViewTransitionAnims();
    if (this.canvasEl) {
      this.canvasEl.style.opacity = "0";
      this.canvasEl.width = 0;
      this.canvasEl.height = 0;
      this.canvasEl.remove();
      this.canvasEl = null;
    }
    if (this.fallbackOverlay) {
      this.fallbackOverlay.style.opacity = "0";
      this.fallbackOverlay.remove();
      this.fallbackOverlay = null;
    }
    this.activeVT = null;
    delete document.documentElement.dataset.themeRippling;
  }
}
