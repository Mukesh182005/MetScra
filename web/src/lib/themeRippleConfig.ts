/**
 * Tunable constants for MetScar's Day / Night Wavy Ripple & Toggle Animation.
 * Adjust durations, wave amplitude/lobes/flow speed, knob S-curve height/dip,
 * and leading/trailing ring colours right here.
 */

export type AppTheme = "day" | "night";

/** Total duration of the full-viewport wavy ripple reveal (ms). */
export const RIPPLE_DURATION = 1100;

/** Peak amplitude (px) of the wavy liquid edge at mid-screen (0 at start & end). */
export const WAVE_AMPLITUDE = 28;

/** Number of gentle wave lobes around the 360-degree wavefront. */
export const WAVE_FREQUENCY = 12;

/** How many radians the wave phase flows while expanding from top-right to bottom-left. */
export const WAVE_PHASE_SPEED = 4.2;

/** Number of polygon points around the expanding wavefront (smoothness). */
export const WAVE_POINTS = 96;

/** Number of keyframe samples along progress 0..1 (25 steps = every 0.04). */
export const WAVE_KEYFRAME_STEPS = 25;

/** Extra px past the farthest corner (bottom-left) so coverage completes cleanly. */
export const WAVE_SAFETY_MARGIN = 48;

/** Duration of the knob's S-curve hill-and-valley travel inside the toggle (ms). */
export const KNOB_DURATION = 720;

/** Vertical rise (px, negative = up) over the hill crest at ~30% progress. */
export const KNOB_RISE = -5;

/** Vertical dip (px, positive = down) into the valley trough at ~62% progress. */
export const KNOB_DIP = 3;

/** Shared smooth ease-out curve for the outward Night -> Day fountain (no cartoon bounce). */
export const THEME_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

/** Numeric control points matching THEME_EASING for outward Night -> Day fountain. */
export const THEME_EASING_POINTS = [0.22, 1, 0.36, 1] as const;

/** Smooth glide curve for Day -> Night reversal (retreating from bottom-left back into top-right). */
export const RETREAT_EASING_POINTS = [0.42, 0, 0.22, 1] as const;

/** Simple crossfade duration when prefers-reduced-motion: reduce is active (ms). */
export const REDUCED_MOTION_DURATION = 180;

export type WaveRingSpec = {
  /** Radial offset relative to the leading wavefront (px; <= 0 stays inside clip-path). */
  radiusOffset: number;
  /** Multiplier applied to WAVE_AMPLITUDE. */
  amplitudeScale: number;
  /** Angular phase offset (radians) so trailing rings undulate organically. */
  phaseOffset: number;
  /** Stroke width (px). */
  strokeWidth: number;
  /** Stroke colour (minimal brand palette only). */
  color: string;
  /** Peak opacity at mid-travel (always fades cleanly to 0 before completion). */
  opacity: number;
};

/**
 * Leading and trailing wavy edge ring colours & opacities per direction:
 * - `toDay` (Night -> Day fountain expanding 0 -> R): negative offsets sit inside the expanding Day wave.
 * - `toNight` (Day -> Night reversal retreating R -> 0): positive offsets sit on the uncovered Night side
 *   immediately trailing the retreating daylight edge from bottom-left back to top-right.
 */
export const RING_STYLES: Record<"toNight" | "toDay", readonly WaveRingSpec[]> = {
  toNight: [
    {
      radiusOffset: 8,
      amplitudeScale: 1,
      phaseOffset: 0,
      strokeWidth: 1.8,
      color: "#E4572E",
      opacity: 0.82,
    },
    {
      radiusOffset: 26,
      amplitudeScale: 0.86,
      phaseOffset: -0.55,
      strokeWidth: 1.25,
      color: "#F2EEE6",
      opacity: 0.3,
    },
    {
      radiusOffset: 46,
      amplitudeScale: 0.72,
      phaseOffset: -1.15,
      strokeWidth: 0.95,
      color: "#F2EEE6",
      opacity: 0.15,
    },
  ],
  toDay: [
    {
      radiusOffset: -8,
      amplitudeScale: 1,
      phaseOffset: 0,
      strokeWidth: 1.8,
      color: "#E4572E",
      opacity: 0.82,
    },
    {
      radiusOffset: -26,
      amplitudeScale: 0.86,
      phaseOffset: 0.55,
      strokeWidth: 1.25,
      color: "#161513",
      opacity: 0.24,
    },
    {
      radiusOffset: -46,
      amplitudeScale: 0.72,
      phaseOffset: 1.15,
      strokeWidth: 0.95,
      color: "#161513",
      opacity: 0.12,
    },
  ],
};

/** Fallback overlay background fills when View Transitions API is unavailable. */
export const THEME_BG_COLOR: Record<AppTheme, string> = {
  day: "#F4F1EA",
  night: "#0F0F0E",
};
