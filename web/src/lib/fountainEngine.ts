// Combined "Fountain Placement + Organic Click-Origin Wave" transition engine.
// Uses Web Animations API (transform & opacity only) + high-DPI 2D canvas wave pulse.
import { FOUNTAIN_CONFIG as C } from "./fountainConfig";

export type SourcePoint = { x: number; y: number };
export type ThemeMode = "light" | "dark";

type SavedStyle = {
  el: HTMLElement;
  opacity: string;
  transform: string;
  willChange: string;
  zIndex: string;
  position: string;
  pointerEvents: string;
};

type SavedOverflow = {
  el: HTMLElement;
  overflow: string;
  overflowX: string;
  overflowY: string;
};

type DotSpec = {
  angle: number;
  speedMul: number;
  radius: number;
  wobble: number;
  phase: number;
  accent: boolean;
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeOutQuart(t: number): number {
  return 1 - Math.pow(1 - t, 4);
}

function traceOrganicWave(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  baseR: number,
  amp: number,
  phase: number,
  samples = 104,
): void {
  if (baseR <= 0.5) return;
  const ptsX = new Float64Array(samples);
  const ptsY = new Float64Array(samples);
  for (let i = 0; i < samples; i++) {
    const theta = (i / samples) * Math.PI * 2;
    const wave =
      0.55 * Math.sin(4 * theta + phase) +
      0.30 * Math.sin(7 * theta - phase * 1.3) +
      0.15 * Math.cos(11 * theta + phase * 0.85);
    const r = Math.max(0, baseR + amp * wave);
    ptsX[i] = cx + Math.cos(theta) * r;
    ptsY[i] = cy + Math.sin(theta) * r;
  }
  const firstX = ptsX[0] ?? cx;
  const firstY = ptsY[0] ?? cy;
  const lastX = ptsX[samples - 1] ?? cx;
  const lastY = ptsY[samples - 1] ?? cy;
  ctx.beginPath();
  ctx.moveTo((lastX + firstX) * 0.5, (lastY + firstY) * 0.5);
  for (let i = 0; i < samples; i++) {
    const x = ptsX[i] ?? cx;
    const y = ptsY[i] ?? cy;
    const nIdx = (i + 1) % samples;
    const nx = ptsX[nIdx] ?? cx;
    const ny = ptsY[nIdx] ?? cy;
    ctx.quadraticCurveTo(x, y, (x + nx) * 0.5, (y + ny) * 0.5);
  }
  ctx.closePath();
}

function seedNozzleDots(count: number, seed: number): DotSpec[] {
  const dots: DotSpec[] = [];
  const golden = 2.399963229728653;
  for (let i = 0; i < count; i++) {
    const s1 = Math.sin(seed * 19.13 + i * 71.7) * 43758.5453;
    const f1 = s1 - Math.floor(s1);
    const s2 = Math.sin(seed * 41.77 + i * 17.3) * 24634.6345;
    const f2 = s2 - Math.floor(s2);
    dots.push({
      angle: i * golden + (f1 - 0.5) * 0.32,
      speedMul: 0.72 + f1 * 0.5,
      radius: 1.7 + f2 * 2.5,
      wobble: 5 + f2 * 10,
      phase: f1 * Math.PI * 2,
      accent: i % 3 !== 0,
    });
  }
  return dots;
}

/** Captures the exact center of a clicked element, or falls back to a nav button or top-center. */
export function getElementCenter(el: HTMLElement | null | undefined): SourcePoint | null {
  if (!el || !el.isConnected) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/**
 * Selects visible top-level `[data-fountain-item]` elements within or near the viewport,
 * excludes nested children whose ancestor is already selected, and sorts in reading order
 * (top-to-bottom within a 14px row band, then left-to-right).
 */
export function selectIncomingFountainItems(stageEl: HTMLElement): HTMLElement[] {
  const raw = Array.from(stageEl.querySelectorAll<HTMLElement>("[data-fountain-item]"));
  if (raw.length === 0) return [];

  const vh = window.innerHeight || 900;
  const vw = window.innerWidth || 1280;
  const viewportLimit = vh * 1.12;

  const visibleCandidates: HTMLElement[] = [];
  for (const el of raw) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.bottom < -24 || r.top > viewportLimit) continue;
    if (r.right < -24 || r.left > vw + 24) continue;
    visibleCandidates.push(el);
  }

  // Deduplicate nested items: keep only the outermost selected fountain item
  const candidateSet = new Set<HTMLElement>(visibleCandidates);
  const topLevel = visibleCandidates.filter((el) => {
    let parent = el.parentElement;
    while (parent && parent !== stageEl) {
      if (candidateSet.has(parent)) return false;
      parent = parent.parentElement;
    }
    return true;
  });

  // Sort strictly in reading order (top to bottom, then left to right)
  const measured = topLevel.map((el) => ({ el, rect: el.getBoundingClientRect() }));
  measured.sort((a, b) => {
    if (Math.abs(a.rect.top - b.rect.top) > 14) {
      return a.rect.top - b.rect.top;
    }
    return a.rect.left - b.rect.left;
  });

  return measured.map((m) => m.el);
}

/** Selects currently visible content blocks on the outgoing page for collapse. */
function selectOutgoingItems(stageEl: HTMLElement): HTMLElement[] {
  const tagged = selectIncomingFountainItems(stageEl);
  if (tagged.length > 0) return tagged.slice(0, 14);
  const main = stageEl.querySelector("main");
  return main instanceof HTMLElement ? [main] : [stageEl];
}

/**
 * Stateful, interruption-safe transition controller combining:
 * 1. Source nozzle concentric rings + tiny dots + translucent organic wave pulse
 * 2. Outgoing page collapse toward the source button
 * 3. Zero-flash measurement, subtle destination ghost outlines, WAAPI parabolic fountain flights,
 *    and 3 minimal brand-colored agent placement pin markers — finishing with zero flicker.
 */
export class FountainController {
  private runId = 0;
  private outgoingAnimations: Animation[] = [];
  private activeAnimations: Animation[] = [];
  private activeRafs: number[] = [];
  private activeTimers: ReturnType<typeof setTimeout>[] = [];
  private savedStyles = new Map<HTMLElement, SavedStyle>();
  private savedOverflows = new Map<HTMLElement, SavedOverflow>();
  private stageEl: HTMLElement | null = null;
  private overlayEl: HTMLElement | null = null;
  private canvasEl: HTMLCanvasElement | null = null;

  attach(stage: HTMLElement | null, overlay: HTMLElement | null, canvas: HTMLCanvasElement | null): void {
    this.stageEl = stage;
    this.overlayEl = overlay;
    this.canvasEl = canvas;
  }

  /** Cancels any active transition cleanly, restoring every element and removing all temporary overlays. */
  cancel(): void {
    this.runId += 1;

    for (const id of this.activeRafs) cancelAnimationFrame(id);
    this.activeRafs = [];

    for (const t of this.activeTimers) clearTimeout(t);
    this.activeTimers = [];

    for (const anim of this.outgoingAnimations) {
      try {
        anim.cancel();
      } catch {
        // Ignore already-finished or detached animation cancel errors.
      }
    }
    this.outgoingAnimations = [];

    for (const anim of this.activeAnimations) {
      try {
        anim.cancel();
      } catch {
        // Ignore already-finished or detached animation cancel errors.
      }
    }
    this.activeAnimations = [];

    for (const saved of this.savedStyles.values()) {
      saved.el.style.opacity = saved.opacity;
      saved.el.style.transform = saved.transform;
      saved.el.style.willChange = saved.willChange;
      saved.el.style.zIndex = saved.zIndex;
      saved.el.style.position = saved.position;
      saved.el.style.pointerEvents = saved.pointerEvents;
    }
    this.savedStyles.clear();

    for (const ov of this.savedOverflows.values()) {
      ov.el.style.overflow = ov.overflow;
      ov.el.style.overflowX = ov.overflowX;
      ov.el.style.overflowY = ov.overflowY;
    }
    this.savedOverflows.clear();

    if (this.stageEl) {
      this.stageEl.removeAttribute("data-fountain-pending");
      this.stageEl.style.opacity = "";
    }

    if (this.overlayEl) {
      this.overlayEl.replaceChildren();
    }

    if (this.canvasEl) {
      const ctx = this.canvasEl.getContext("2d");
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.canvasEl.width, this.canvasEl.height);
      }
      this.canvasEl.width = 0;
      this.canvasEl.height = 0;
      this.canvasEl.style.width = "";
      this.canvasEl.style.height = "";
    }
  }

  /** Runs a simple 120ms fade when prefers-reduced-motion is enabled. */
  runReducedMotion(commitRoute: () => void): void {
    this.cancel();
    const myRun = this.runId;
    const stage = this.stageEl;
    if (!stage || typeof stage.animate !== "function") {
      commitRoute();
      window.scrollTo({ top: 0, behavior: "instant" });
      this.focusNewPageHeading();
      return;
    }

    const half = Math.round(C.reducedMotionFadeMs / 2);
    const fadeOut = stage.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: half,
      easing: "ease-out",
      fill: "forwards",
    });
    this.activeAnimations.push(fadeOut);

    const timer = setTimeout(() => {
      if (this.runId !== myRun) return;
      fadeOut.cancel();
      commitRoute();
      window.scrollTo({ top: 0, behavior: "instant" });
      this.markVisibleReveals(stage);

      const fadeIn = stage.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: half,
        easing: "ease-out",
        fill: "none",
      });
      this.activeAnimations.push(fadeIn);
      fadeIn.onfinish = () => {
        if (this.runId !== myRun) return;
        this.focusNewPageHeading();
      };
    }, half);
    this.activeTimers.push(timer);
  }

  /** Full combined Fountain Placement + Organic Click-Origin Wave transition. */
  runTransition(source: SourcePoint, theme: ThemeMode, commitRoute: () => void): void {
    this.cancel();
    const myRun = this.runId;
    const stage = this.stageEl;
    const overlay = this.overlayEl;

    if (!stage || !overlay || typeof Element.prototype.animate !== "function") {
      commitRoute();
      window.scrollTo({ top: 0, behavior: "instant" });
      this.focusNewPageHeading();
      return;
    }

    const isMobile = window.innerWidth < C.mobileBreakpointPx;

    // STEP 1: Emit subtle nozzle concentric rings, tiny dots, and translucent organic wave pulse
    this.emitNozzleRings(overlay, source);
    this.emitOrganicWaveAndDots(source, theme, myRun, isMobile);

    // STEP 2: Collapse visible outgoing elements smoothly toward the clicked source button
    // Batch all layout reads BEFORE any style writes to avoid forced synchronous layout per element.
    const outgoing = selectOutgoingItems(stage);
    const outgoingMeasured = outgoing.map((el) => ({ el, r: el.getBoundingClientRect() }));
    for (const { el, r } of outgoingMeasured) {
      this.rememberStyle(el);
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const rawDx = (source.x - cx) * C.collapsePullRatio;
      const rawDy = (source.y - cy) * C.collapsePullRatio;
      const pullDist = Math.hypot(rawDx, rawDy);
      const scalePull = pullDist > C.collapseMaxPullPx ? C.collapseMaxPullPx / pullDist : 1;
      const tx = rawDx * scalePull;
      const ty = rawDy * scalePull;

      el.style.willChange = "transform, opacity";
      const anim = el.animate(
        [
          { transform: "translate3d(0px, 0px, 0) scale(1)", opacity: 1 },
          { transform: `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${C.collapseScale})`, opacity: 0 },
        ],
        {
          duration: C.collapseDurationMs,
          easing: C.collapseEasing,
          fill: "forwards",
        },
      );
      this.outgoingAnimations.push(anim);
    }

    const swapTimer = setTimeout(() => {
      if (this.runId !== myRun) return;

      // Cancel ONLY outgoing collapse animations (keep concentric nozzle rings completing cleanly!)
      for (const anim of this.outgoingAnimations) {
        try {
          anim.cancel();
        } catch {
          // ignore
        }
      }
      this.outgoingAnimations = [];
      for (const saved of this.savedStyles.values()) {
        saved.el.style.opacity = saved.opacity;
        saved.el.style.transform = saved.transform;
        saved.el.style.willChange = saved.willChange;
        saved.el.style.zIndex = saved.zIndex;
        saved.el.style.position = saved.position;
        saved.el.style.pointerEvents = saved.pointerEvents;
      }
      this.savedStyles.clear();

      // STEP 4: Hide incoming `[data-fountain-item]` BEFORE React paints to eliminate first-frame flash
      stage.setAttribute("data-fountain-pending", "true");

      // Commit the new page synchronously (caller wraps setState in flushSync)
      commitRoute();
      window.scrollTo({ top: 0, behavior: "instant" });

      // STEP 3–8: Measure, draw ghost outlines, launch fountain flights + 3 agent markers
      this.launchIncomingFountain(stage, overlay, source, isMobile, myRun);
    }, C.collapseDurationMs);

    this.activeTimers.push(swapTimer);
  }

  private rememberStyle(el: HTMLElement): void {
    if (this.savedStyles.has(el)) return;
    this.savedStyles.set(el, {
      el,
      opacity: el.style.opacity,
      transform: el.style.transform,
      willChange: el.style.willChange,
      zIndex: el.style.zIndex,
      position: el.style.position,
      pointerEvents: el.style.pointerEvents,
    });
  }

  private collectOverflowAncestors(items: HTMLElement[], stage: HTMLElement): HTMLElement[] {
    const visited = new Set<HTMLElement>();
    const toRelease: HTMLElement[] = [];
    for (const el of items) {
      let cur = el.parentElement;
      while (cur && cur !== stage && cur !== document.body) {
        if (!visited.has(cur)) {
          visited.add(cur);
          if (
            !this.savedOverflows.has(cur) &&
            !cur.hasAttribute("data-safe-area-inset-root") &&
            !cur.classList.contains("overflow-x-auto")
          ) {
            const cs = window.getComputedStyle(cur);
            if (cs.overflow !== "visible" || cs.overflowX === "hidden" || cs.overflowY === "hidden") {
              toRelease.push(cur);
            }
          }
        }
        cur = cur.parentElement;
      }
    }
    return toRelease;
  }

  /** Step 1: Two subtle minimal concentric rings right on the clicked fountain nozzle. */
  private emitNozzleRings(overlay: HTMLElement, source: SourcePoint): void {
    const specs = [
      { size: 46, delay: 0, duration: 420, accent: true },
      { size: 74, delay: 75, duration: 500, accent: false },
    ];
    for (const s of specs) {
      const ring = document.createElement("div");
      ring.setAttribute("aria-hidden", "true");
      ring.className = s.accent ? "fountain-ring fountain-ring-accent" : "fountain-ring fountain-ring-ink";
      ring.style.left = `${source.x}px`;
      ring.style.top = `${source.y}px`;
      ring.style.width = `${s.size}px`;
      ring.style.height = `${s.size}px`;
      overlay.appendChild(ring);

      const anim = ring.animate(
        [
          { transform: "translate(-50%, -50%) scale(0.18)", opacity: 0.72 },
          { transform: "translate(-50%, -50%) scale(1)", opacity: 0 },
        ],
        {
          duration: s.duration,
          delay: s.delay,
          easing: C.easing,
          fill: "forwards",
        },
      );
      this.activeAnimations.push(anim);
      anim.onfinish = () => {
        ring.remove();
      };
    }
  }

  /**
   * Combined signature visual: sleek translucent organic multi-harmonic wave ripple
   * + tiny minimal nozzle dots radiating from the clicked button while the fountain launches.
   */
  private emitOrganicWaveAndDots(source: SourcePoint, theme: ThemeMode, myRun: number, isMobile: boolean): void {
    const canvas = this.canvasEl;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    canvas.style.width = `${vw}px`;
    canvas.style.height = `${vh}px`;

    const ox = clamp(source.x, 0, vw);
    const oy = clamp(source.y, 0, vh);
    const maxDist = Math.hypot(Math.max(ox, vw - ox), Math.max(oy, vh - oy)) + 60;

    const isDark = theme === "dark";
    const accentHex = isDark ? "#F26419" : "#D9480F";
    const ribbonTint = isDark ? "rgba(242, 100, 25, 0.11)" : "rgba(217, 72, 15, 0.09)";
    const silkWash = isDark ? "rgba(245, 242, 232, 0.035)" : "rgba(21, 20, 15, 0.032)";
    const inkDot = isDark ? "#FAF8F1" : "#15140F";

    const dots = seedNozzleDots(isMobile ? 10 : C.nozzleDotCount, myRun);
    const totalMs = C.wavePulseDurationMs;
    const start = performance.now();

    const frame = (now: number) => {
      if (this.runId !== myRun) return;
      const elapsed = now - start;
      const p = Math.min(1, elapsed / totalMs);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, vw, vh);

      const eased = easeOutQuart(p);
      const radius = eased * maxDist;
      const amp = Math.min(isMobile ? 26 : C.waveMaxAmplitudePx, radius * 0.2) * Math.sin(p * Math.PI);
      const phase = p * 4.2;
      const waveAlpha = Math.sin(Math.min(1, p * 1.12) * Math.PI) * (1 - p * 0.25);

      if (radius > 3 && waveAlpha > 0.01) {
        // Translucent organic silk wash ring (never opaque — keeps fountain flights crystal clear!)
        traceOrganicWave(ctx, ox, oy, radius + 14 * (1 - p * 0.4), amp * 1.1, phase + 0.35);
        ctx.lineWidth = Math.max(1.5, 26 * (1 - p * 0.65));
        ctx.strokeStyle = silkWash;
        ctx.globalAlpha = waveAlpha;
        ctx.stroke();

        // Soft warm vermilion wave ribbon
        traceOrganicWave(ctx, ox, oy, radius + 4, amp * 1.04, phase + 0.18);
        ctx.lineWidth = Math.max(1, 10 * (1 - p * 0.6));
        ctx.strokeStyle = ribbonTint;
        ctx.globalAlpha = waveAlpha;
        ctx.stroke();

        // Crisp editorial vermilion hairline crest
        traceOrganicWave(ctx, ox, oy, radius, amp, phase);
        ctx.lineWidth = 1.35;
        ctx.strokeStyle = accentHex;
        ctx.globalAlpha = waveAlpha * 0.65;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Minimal fountain nozzle dots fanning softly along the initial wave impulse
      const dotWindow = Math.min(1, elapsed / (totalMs * 0.78));
      if (dotWindow < 1) {
        const dotFade = Math.min(1, dotWindow * 5) * Math.pow(1 - dotWindow, 1.45);
        for (const d of dots) {
          const dist = 16 + easeOutCubic(dotWindow) * Math.min(maxDist * 0.48, isMobile ? 220 : 340) * d.speedMul;
          const swirl = d.angle + dotWindow * 0.26;
          const dx = ox + Math.cos(swirl) * dist + Math.sin(dotWindow * 5 + d.phase) * d.wobble * 0.4;
          const dy = oy + Math.sin(swirl) * dist + Math.cos(dotWindow * 5 + d.phase) * d.wobble * 0.4;
          const sz = d.radius * (0.45 + 0.55 * (1 - dotWindow));
          if (sz <= 0.35 || dotFade <= 0.015) continue;
          ctx.beginPath();
          ctx.arc(dx, dy, sz, 0, Math.PI * 2);
          ctx.fillStyle = d.accent ? accentHex : inkDot;
          ctx.globalAlpha = dotFade * (d.accent ? 0.72 : 0.34);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      if (elapsed < totalMs) {
        const id = requestAnimationFrame(frame);
        this.activeRafs.push(id);
      } else {
        ctx.clearRect(0, 0, vw, vh);
        canvas.width = 0;
        canvas.height = 0;
        canvas.style.width = "";
        canvas.style.height = "";
      }
    };

    const id = requestAnimationFrame(frame);
    this.activeRafs.push(id);
  }

  private markVisibleReveals(container: HTMLElement): HTMLElement[] {
    const vh = window.innerHeight || 900;
    const instantEls: HTMLElement[] = [];
    const reveals = Array.from(container.querySelectorAll<HTMLElement>(".reveal:not(.is-in)"));
    // Batch all bounding-box reads before mutating class lists to avoid forced reflow per node.
    const visible = reveals.filter((el) => {
      const r = el.getBoundingClientRect();
      return r.top < vh * 1.15 && r.bottom > -40;
    });
    for (const el of visible) {
      el.classList.add("fountain-instant", "is-in");
      instantEls.push(el);
    }
    return instantEls;
  }

  private launchIncomingFountain(
    stage: HTMLElement,
    overlay: HTMLElement,
    source: SourcePoint,
    isMobile: boolean,
    myRun: number,
  ): void {
    // Mark all visible `.reveal` elements immediately revealed with 0ms transition so measurement is exact
    const instantReveals = this.markVisibleReveals(stage);

    const items = selectIncomingFountainItems(stage);
    if (items.length === 0) {
      for (const el of instantReveals) el.classList.remove("fountain-instant");
      stage.removeAttribute("data-fountain-pending");
      this.focusNewPageHeading();
      return;
    }

    // Ensure any `.reveal` on or inside a fountain item is snapped to its resting geometry before measurement
    for (const el of items) {
      if (el.classList.contains("reveal") && !el.classList.contains("is-in")) {
        el.classList.add("fountain-instant", "is-in");
        instantReveals.push(el);
      }
      el.querySelectorAll<HTMLElement>(".reveal:not(.is-in)").forEach((child) => {
        child.classList.add("fountain-instant", "is-in");
        instantReveals.push(child);
      });
    }

    // Measure final natural positions & computed styles BEFORE any DOM/style writes (zero read-after-write thrash)
    const measured = items.map((el) => {
      const rect = el.getBoundingClientRect();
      const cs = window.getComputedStyle(el);
      return {
        el,
        rect,
        borderRadius: cs.borderRadius || "12px",
        isStatic: cs.position === "static",
      };
    });
    const overflowAncestors = isMobile ? [] : this.collectOverflowAncestors(items, stage);

    const baseStagger = isMobile ? C.mobileStaggerMs : C.staggerMs;
    const maxSpread = isMobile ? C.mobileMaxTotalStaggerMs : C.maxTotalStaggerMs;
    const effectiveStagger =
      measured.length > 1 ? Math.min(baseStagger, Math.floor(maxSpread / (measured.length - 1))) : 0;

    type FlightPlan = {
      el: HTMLElement;
      rect: DOMRect;
      delay: number;
      duration: number;
    };
    const plans: FlightPlan[] = [];
    const flightPromises: Promise<void>[] = [];

    // Apply all overflow releases in a single write batch before inserting ghosts/launching flights
    for (const cur of overflowAncestors) {
      this.savedOverflows.set(cur, {
        el: cur,
        overflow: cur.style.overflow,
        overflowX: cur.style.overflowX,
        overflowY: cur.style.overflowY,
      });
      cur.style.overflow = "visible";
    }

    const ghostFragment = document.createDocumentFragment();
    const ghostSpecs: { ghost: HTMLDivElement; duration: number; delay: number }[] = [];

    measured.forEach(({ el, rect, borderRadius, isStatic }, idx) => {
      this.rememberStyle(el);

      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = source.x - cx;
      const dy = source.y - cy;
      const dist = Math.hypot(dx, dy);

      const minDur = isMobile ? C.mobileFlightMinDurationMs : C.flightMinDurationMs;
      const maxDur = isMobile ? C.mobileFlightMaxDurationMs : C.flightMaxDurationMs;
      const distFactor = isMobile ? C.mobileFlightDistanceFactor : C.flightDistanceFactor;
      const duration = Math.round(clamp(minDur + dist * distFactor, minDur, maxDur));
      const delay = idx * effectiveStagger;

      const arcMin = isMobile ? C.mobileArcMinPx : C.arcMinPx;
      const arcMax = isMobile ? C.mobileArcMaxPx : C.arcMaxPx;
      const arcHeight = clamp(dist * C.arcDistanceRatio, arcMin, arcMax);
      const rot = clamp((dx / 550) * -C.maxRotationDeg, -C.maxRotationDeg, C.maxRotationDeg);

      plans.push({ el, rect, delay, duration });

      // STEP 5: Subtle temporary ghost outline at the exact dedicated landing position
      const ghost = document.createElement("div");
      ghost.setAttribute("aria-hidden", "true");
      ghost.className = "fountain-ghost";
      ghost.style.left = `${rect.left}px`;
      ghost.style.top = `${rect.top}px`;
      ghost.style.width = `${rect.width}px`;
      ghost.style.height = `${rect.height}px`;
      ghost.style.borderRadius = borderRadius;
      ghostFragment.appendChild(ghost);
      ghostSpecs.push({
        ghost,
        duration: Math.max(140, Math.round(duration * C.ghostFadeEndFraction)),
        delay: Math.max(0, delay - 24),
      });

      // STEP 6: Parabolic Fountain Flight Animation (transform & opacity ONLY, pixel-identical end state)
      el.style.willChange = "transform, opacity";
      el.style.pointerEvents = "none";
      if (isStatic) {
        el.style.position = "relative";
      }
      el.style.zIndex = String(20 + Math.max(0, measured.length - idx));

      const flightAnim = el.animate(
        [
          {
            offset: 0,
            transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${C.startScale}) rotate(${rot.toFixed(2)}deg)`,
            opacity: 0,
          },
          {
            offset: 0.18,
            transform: `translate3d(${(dx * 0.78).toFixed(1)}px, ${(dy * 0.72 - arcHeight * 0.45).toFixed(1)}px, 0) scale(${C.launchScale}) rotate(${(rot * 0.72).toFixed(2)}deg)`,
            opacity: 1,
          },
          {
            offset: 0.48,
            transform: `translate3d(${(dx * 0.36).toFixed(1)}px, ${(dy * 0.32 - arcHeight).toFixed(1)}px, 0) scale(${C.peakScale}) rotate(${(rot * 0.28).toFixed(2)}deg)`,
            opacity: 1,
          },
          {
            offset: 0.78,
            transform: `translate3d(${(dx * 0.03).toFixed(1)}px, ${C.overshootYPx}px, 0) scale(${C.overshootScale}) rotate(${(rot * 0.04).toFixed(2)}deg)`,
            opacity: 1,
          },
          {
            offset: 1,
            transform: "translate3d(0px, 0px, 0) scale(1) rotate(0deg)",
            opacity: 1,
          },
        ],
        {
          duration,
          delay,
          easing: C.easing,
          fill: "both",
        },
      );
      this.activeAnimations.push(flightAnim);

      // STEP 8: Zero-flicker cleanup per element on the exact landing frame
      const done = flightAnim.finished
        .then(() => {
          if (this.runId !== myRun) return;
          const rafId = requestAnimationFrame(() => {
            if (this.runId !== myRun) return;
            const saved = this.savedStyles.get(el);
            // Natural CSS state is already opacity: 1, transform: none — cancelling now causes 0px shift & 0 flicker
            flightAnim.cancel();
            if (saved) {
              el.style.opacity = saved.opacity;
              el.style.transform = saved.transform;
              el.style.willChange = saved.willChange;
              el.style.zIndex = saved.zIndex;
              el.style.position = saved.position;
              el.style.pointerEvents = saved.pointerEvents;
              this.savedStyles.delete(el);
            }
          });
          this.activeRafs.push(rafId);
        })
        .catch(() => {
          // Cancelled by interruption — handled by cancel().
        });
      flightPromises.push(done);
    });

    // Append all ghost outlines in a single DOM mutation, then start their fade-out animations
    overlay.appendChild(ghostFragment);
    for (const { ghost, duration, delay } of ghostSpecs) {
      const ghostAnim = ghost.animate(
        [
          { opacity: 0, offset: 0 },
          { opacity: 1, offset: 0.22 },
          { opacity: 0.82, offset: 0.62 },
          { opacity: 0, offset: 1 },
        ],
        {
          duration,
          delay,
          easing: C.easing,
          fill: "forwards",
        },
      );
      this.activeAnimations.push(ghostAnim);
      ghostAnim.onfinish = () => {
        // Removed only after completely invisible (opacity: 0)
        ghost.remove();
      };
    }

    // All WAAPI animations are now holding keyframe 0 (opacity: 0 at source); safe to remove pending hide!
    stage.removeAttribute("data-fountain-pending");

    // STEP 7: Launch 3 minimal brand-colored agent placement pin markers (zero ticks/checks/celebrations!)
    this.launchAgentMarkers(overlay, source, plans, myRun);

    // Restore parent overflow and quietly move accessibility focus once all elements settle (no React setState!)
    void Promise.all(flightPromises).then(() => {
      if (this.runId !== myRun) return;
      const rafId = requestAnimationFrame(() => {
        if (this.runId !== myRun) return;
        for (const el of instantReveals) {
          el.classList.remove("fountain-instant");
        }
        for (const ov of this.savedOverflows.values()) {
          ov.el.style.overflow = ov.overflow;
          ov.el.style.overflowX = ov.overflowX;
          ov.el.style.overflowY = ov.overflowY;
        }
        this.savedOverflows.clear();
        this.focusNewPageHeading();
      });
      this.activeRafs.push(rafId);
    });
  }

  /**
   * Step 7: Three tiny architectural placement markers (dot + short stem) in existing brand tones:
   * ink black, vermilion accent, and warm grey. They glide smoothly from destination to destination
   * and fade out silently as final elements land — strictly NO ticks, checks, or bursts.
   */
  private launchAgentMarkers(
    overlay: HTMLElement,
    source: SourcePoint,
    plans: { rect: DOMRect; delay: number; duration: number }[],
    myRun: number,
  ): void {
    if (plans.length === 0) return;

    const agentTones = ["fountain-agent-ink", "fountain-agent-accent", "fountain-agent-grey"] as const;
    const count = Math.min(C.agentCount, plans.length);

    for (let a = 0; a < count; a++) {
      const assigned = plans.filter((_, idx) => idx % count === a);
      if (assigned.length === 0) continue;

      const lastItem = assigned[assigned.length - 1];
      if (!lastItem) continue;

      const totalEnd = lastItem.delay + Math.round(lastItem.duration * 0.94);
      if (totalEnd <= 80) continue;

      const marker = document.createElement("div");
      marker.setAttribute("aria-hidden", "true");
      marker.className = `fountain-agent ${agentTones[a % agentTones.length] ?? "fountain-agent-ink"}`;

      const dot = document.createElement("span");
      dot.className = "fountain-agent-dot";
      const stem = document.createElement("span");
      stem.className = "fountain-agent-stem";
      marker.appendChild(dot);
      marker.appendChild(stem);
      overlay.appendChild(marker);

      const rawStops: { offset: number; x: number; y: number; scale: number; opacity: number }[] = [
        { offset: 0, x: source.x, y: source.y, scale: 0.7, opacity: 0 },
        { offset: Math.min(0.1, 65 / totalEnd), x: source.x, y: source.y, scale: 1, opacity: 0.92 },
      ];

      for (let k = 0; k < assigned.length; k++) {
        const item = assigned[k];
        if (!item) continue;
        // Guide near the element's upper-left / upper-right landing anchor
        const anchorX =
          a === 1
            ? item.rect.right - Math.min(18, item.rect.width * 0.12)
            : item.rect.left + Math.min(18, item.rect.width * 0.12);
        const anchorY = item.rect.top + Math.min(14, item.rect.height * 0.25);

        const approachOff = (item.delay + item.duration * 0.62) / totalEnd;
        const settleOff = (item.delay + item.duration * 0.86) / totalEnd;

        rawStops.push({
          offset: approachOff,
          x: anchorX + (a - 1) * 8,
          y: anchorY - 12,
          scale: 1,
          opacity: 0.9,
        });
        rawStops.push({
          offset: settleOff,
          x: anchorX,
          y: anchorY,
          scale: 0.95,
          opacity: k === assigned.length - 1 ? 0.35 : 0.82,
        });
      }

      rawStops.sort((s1, s2) => s1.offset - s2.offset);
      const keyframes: Keyframe[] = [];
      let prevOff = -1;
      for (const s of rawStops) {
        if (s.offset >= 0.985) continue;
        const off = s.offset === 0 ? 0 : Math.max(s.offset, prevOff + 0.012);
        if (off >= 0.985) continue;
        prevOff = off;
        keyframes.push({
          offset: off,
          transform: `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0) scale(${s.scale})`,
          opacity: s.opacity,
        });
      }

      const finalAnchor = assigned[assigned.length - 1];
      const fx = finalAnchor
        ? a === 1
          ? finalAnchor.rect.right - Math.min(18, finalAnchor.rect.width * 0.12)
          : finalAnchor.rect.left + Math.min(18, finalAnchor.rect.width * 0.12)
        : source.x;
      const fy = finalAnchor ? finalAnchor.rect.top + Math.min(14, finalAnchor.rect.height * 0.25) : source.y;

      keyframes.push({
        offset: 1,
        transform: `translate3d(${fx.toFixed(1)}px, ${(fy - 4).toFixed(1)}px, 0) scale(0.75)`,
        opacity: 0,
      });

      const markerAnim = marker.animate(keyframes, {
        duration: totalEnd,
        easing: C.easing,
        fill: "forwards",
      });
      this.activeAnimations.push(markerAnim);
      markerAnim.onfinish = () => {
        if (this.runId !== myRun) return;
        // Already opacity: 0 before DOM removal
        marker.remove();
      };
    }
  }

  /** Moves focus cleanly to the new page heading without scrolling or causing a visual flash. */
  private focusNewPageHeading(): void {
    const stage = this.stageEl;
    if (!stage) return;
    const h1 = stage.querySelector<HTMLElement>("h1");
    if (!h1) return;
    if (!h1.hasAttribute("tabindex")) {
      h1.setAttribute("tabindex", "-1");
      h1.setAttribute("data-fountain-focus", "true");
    }
    try {
      h1.focus({ preventScroll: true });
    } catch {
      // Ignore focus errors in detached contexts.
    }
  }
}
