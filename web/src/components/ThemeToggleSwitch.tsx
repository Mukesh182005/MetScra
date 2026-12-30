import { useLayoutEffect, useRef } from "react";
import {
  KNOB_DIP,
  KNOB_DURATION,
  KNOB_RISE,
  THEME_EASING,
  type AppTheme,
} from "../lib/themeRippleConfig";

/**
 * Refined Day / Night Wavy Toggle Button:
 * - 68x34px on desktop, 56x30px on mobile.
 * - Inline SVG horizon wave inside the track that morphs smoothly between day hills and a calmer night line.
 * - Circular knob (26px desktop / 22px mobile) travelling along an S-curve hill-and-valley path
 *   with subtle squash/stretch & rotation via Web Animations API, synchronised with the page ripple.
 * - Inline SVG minimal Sun and Moon icons crossfade + rotate/scale cleanly during travel.
 */
export function ThemeToggleSwitch({
  theme,
  onToggle,
}: {
  theme: AppTheme;
  onToggle: (sourceEl: HTMLButtonElement) => void;
}) {
  const isNight = theme === "night";
  const btnRef = useRef<HTMLButtonElement>(null);
  const knobRef = useRef<HTMLSpanElement>(null);
  const prevThemeRef = useRef<AppTheme>(theme);
  const knobAnimRef = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const prev = prevThemeRef.current;
    prevThemeRef.current = theme;
    if (prev === theme) return;

    const knob = knobRef.current;
    const btn = btnRef.current;
    if (!knob || !btn) return;

    // Respect prefers-reduced-motion: skip S-curve arc & let CSS position cleanly
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    // Cancel any in-flight knob animation cleanly before starting a new S-curve
    if (knobAnimRef.current) {
      try {
        knobAnimRef.current.cancel();
      } catch {
        // Ignore
      }
      knobAnimRef.current = null;
    }

    // Measure exact inner horizontal travel (matches CSS left: 3px on 68px desktop / 56px mobile)
    const innerWidth = btn.clientWidth || 66;
    const knobWidth = knob.offsetWidth || 26;
    const pad = 3;
    const maxTravel = Math.max(20, innerWidth - knobWidth - pad * 2);

    const startX = theme === "night" ? 0 : maxTravel;
    const endX = theme === "night" ? maxTravel : 0;
    const dir = theme === "night" ? 1 : -1;

    const x30 = startX + (endX - startX) * 0.34;
    const x62 = startX + (endX - startX) * 0.68;

    // Promote to compositor layer only during active S-curve travel, then release.
    knob.style.willChange = "transform";

    const anim = knob.animate(
      [
        {
          transform: `translate3d(${startX}px, 0px, 0) scale(1, 1) rotate(0deg)`,
          offset: 0,
        },
        {
          transform: `translate3d(${x30.toFixed(1)}px, ${KNOB_RISE}px, 0) scale(1.06, 0.94) rotate(${(10 * dir).toFixed(1)}deg)`,
          offset: 0.3,
        },
        {
          transform: `translate3d(${x62.toFixed(1)}px, ${KNOB_DIP}px, 0) scale(0.94, 1.06) rotate(${(-7 * dir).toFixed(1)}deg)`,
          offset: 0.62,
        },
        {
          transform: `translate3d(${endX}px, 0px, 0) scale(1, 1) rotate(0deg)`,
          offset: 1,
        },
      ],
      {
        duration: KNOB_DURATION,
        easing: THEME_EASING,
        fill: "none",
      },
    );

    knobAnimRef.current = anim;
    void anim.finished
      .catch(() => {
        // Cancelled on rapid toggle
      })
      .finally(() => {
        if (knobAnimRef.current === anim) {
          knobAnimRef.current = null;
          knob.style.willChange = "";
        }
      });
  }, [theme]);

  return (
    <button
      ref={btnRef}
      type="button"
      aria-pressed={isNight}
      aria-label={isNight ? "Switch to day mode" : "Switch to night mode"}
      title={isNight ? "Switch to day mode" : "Switch to night mode"}
      onClick={() => {
        if (btnRef.current) onToggle(btnRef.current);
      }}
      data-theme-state={theme}
      className="theme-toggle"
    >
      {/* Inline SVG subtle morphing horizon wave + day/night celestial accents */}
      <svg
        aria-hidden="true"
        viewBox="0 0 68 34"
        preserveAspectRatio="none"
        className="theme-toggle-track-svg"
        fill="none"
      >
        {/* Subtle day horizon hills (crossfades + morphs smoothly to calmer night wave) */}
        <path
          className="theme-wave-day"
          d="M 2 22 C 14 11, 24 27, 36 18 C 47 10, 57 25, 66 17"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          className="theme-wave-night"
          d="M 2 21 C 14 19, 24 23, 36 21 C 47 19, 57 22, 66 20"
          stroke="currentColor"
          strokeWidth="1.15"
          strokeLinecap="round"
        />

        {/* Subtle day cloud / ray marks on right side */}
        <g className="theme-day-marks" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round">
          <path d="M 44 12.5 Q 48 10 52 12.5" />
          <line x1="56" y1="10.5" x2="59.5" y2="10.5" />
        </g>

        {/* Subtle night stars on left side */}
        <g className="theme-night-stars" fill="currentColor">
          <circle cx="14" cy="11.5" r="1.2" />
          <circle cx="23.5" cy="15.5" r="0.95" />
          <circle cx="19" cy="9" r="0.75" />
        </g>
      </svg>

      {/* Circular knob containing minimal inline SVG Sun & Moon icons */}
      <span ref={knobRef} aria-hidden="true" className="theme-toggle-knob">
        {/* Minimal Sun icon (day) */}
        <svg viewBox="0 0 24 24" className="theme-knob-icon theme-knob-sun" fill="none">
          <circle cx="12" cy="12" r="4.2" fill="currentColor" />
          <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <line x1="12" y1="2.8" x2="12" y2="5" />
            <line x1="12" y1="19" x2="12" y2="21.2" />
            <line x1="2.8" y1="12" x2="5" y2="12" />
            <line x1="19" y1="12" x2="21.2" y2="12" />
            <line x1="5.5" y1="5.5" x2="7.1" y2="7.1" />
            <line x1="16.9" y1="16.9" x2="18.5" y2="18.5" />
            <line x1="18.5" y1="5.5" x2="16.9" y2="7.1" />
            <line x1="7.1" y1="16.9" x2="5.5" y2="18.5" />
          </g>
        </svg>

        {/* Minimal Moon icon (night) */}
        <svg viewBox="0 0 24 24" className="theme-knob-icon theme-knob-moon" fill="none">
          <path
            d="M19.2 14.3A7.2 7.2 0 0 1 9.7 4.8a7.4 7.4 0 1 0 9.5 9.5Z"
            fill="currentColor"
          />
        </svg>
      </span>
    </button>
  );
}
