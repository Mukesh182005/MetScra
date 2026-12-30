// Shared tunable parameters for the combined "Fountain Placement + Organic Wave" transition.
// Edit these values to adjust speed, stagger, arc loft, wave softness, or mobile feel.

export const FOUNTAIN_CONFIG = {
  /** Smooth spring-like ease-out curve (no cartoon bounce). */
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
  /** Outgoing collapse ease-out curve. */
  collapseEasing: "cubic-bezier(0.22, 1, 0.36, 1)",

  /** Outgoing page collapse toward clicked button (ms). */
  collapseDurationMs: 220,
  /** Outgoing subtle scale at end of collapse (0.92–0.96). */
  collapseScale: 0.94,
  /** Fraction of distance outgoing elements drift toward the source button. */
  collapsePullRatio: 0.18,
  /** Max pixel travel during outgoing collapse so movement stays sleek. */
  collapseMaxPullPx: 92,

  /** Incoming fountain flight duration bounds on desktop (ms). */
  flightMinDurationMs: 560,
  flightMaxDurationMs: 840,
  /** Extra duration per pixel of travel distance (ms/px). */
  flightDistanceFactor: 0.27,

  /** Incoming fountain flight duration bounds on mobile (<768px) (ms). */
  mobileFlightMinDurationMs: 470,
  mobileFlightMaxDurationMs: 690,
  mobileFlightDistanceFactor: 0.22,

  /** Delay between successive elements launching from the fountain nozzle (ms). */
  staggerMs: 54,
  mobileStaggerMs: 36,
  /** Hard ceiling on total stagger spread so full sequence completes in ~950–1220ms. */
  maxTotalStaggerMs: 390,
  mobileMaxTotalStaggerMs: 260,

  /** Arc peak loft above the straight line between source and destination (px). */
  arcMinPx: 44,
  arcMaxPx: 136,
  arcDistanceRatio: 0.23,
  mobileArcMinPx: 26,
  mobileArcMaxPx: 78,

  /** Keyframe flight geometry. */
  startScale: 0.58,
  launchScale: 0.78,
  peakScale: 0.96,
  overshootScale: 1.01,
  overshootYPx: 5,
  maxRotationDeg: 2,

  /** Ghost outline fades completely to opacity 0 before this fraction of the flight. */
  ghostFadeEndFraction: 0.76,

  /** Subtle translucent organic wave pulse expanding from the clicked button. */
  wavePulseDurationMs: 740,
  waveMaxAmplitudePx: 40,
  nozzleDotCount: 14,

  /** Number of minimal placement pin markers assisting element groups. */
  agentCount: 3,

  /** Simple opacity fade duration when prefers-reduced-motion is enabled (ms). */
  reducedMotionFadeMs: 120,

  /** Viewport width breakpoint for gentler mobile arcs and faster stagger (px). */
  mobileBreakpointPx: 768,
} as const;
