import { useId } from "react";

export type MetScarLogoProps = {
  /** Pixel size for both width and height (default 36). */
  size?: number;
  /**
   * "full" renders detailed fingerprint contour ridges for header/hero/brand lockups.
   * "compact" thickens the MS outline and simplifies ridges for small/favicon sizes
   * while keeping MS, scan brackets, and orange dot clearly recognizable.
   */
  variant?: "full" | "compact";
  /**
   * "auto" follows the app CSS variables (--ink / --vermilion) across Day & Night modes.
   * "light" forces black ink; "dark" forces warm white ink.
   */
  theme?: "auto" | "light" | "dark";
  className?: string;
  decorative?: boolean;
};

// Connected MS letterform geometry: the right vertical stem of M (x = 90..110)
// acts as the shared spine for S (attached along x = 110).
const M_PATH =
  "M 28 158 V 44 Q 28 39 33 39 H 47 Q 51 39 53 43 L 69 96 L 85 43 Q 87 39 91 39 H 105 Q 110 39 110 44 V 158 H 90 V 82 L 73 134 H 65 L 48 82 V 158 Z";

const S_PATH =
  "M 110 43 C 129 35, 152 41, 159 63 Q 160 68 155 70 L 142 75 Q 138 76 136 72 C 131 60, 121 58, 115 64 C 109 69, 111 78, 123 84 L 139 91 C 156 99, 163 113, 161 131 C 159 151, 142 162, 120 160 Q 114 159 110 157 V 135 C 120 141, 135 140, 139 128 C 142 118, 135 110, 122 105 L 110 100 Z";

// Non-overlapping, parallel fingerprint contour ridges flowing cleanly through M
const FULL_M_RIDGES = [
  // Left stem contours (x <= 50, flowing gently downward)
  "M 24 48 Q 39 46 53 53",
  "M 24 56 Q 40 54 56 63",
  "M 24 64 Q 40 63 59 74",
  "M 24 72 Q 39 72 52 84",
  "M 24 81 Q 38 82 50 94",
  "M 24 90 Q 38 92 50 105",
  "M 24 99 Q 38 102 50 116",
  "M 24 109 Q 38 113 50 127",
  "M 24 119 Q 37 124 49 138",
  "M 24 129 Q 36 135 48 149",
  "M 24 140 Q 35 146 45 160",
  "M 24 150 Q 31 154 36 161",
  // Center V valley contours (strictly parallel nested V arcs)
  "M 52 72 L 69 124 L 87 68",
  "M 58 65 L 69 108 L 81 65",
  "M 49 82 L 68 138 L 89 78",
  // Right stem (shared spine) contours flowing into S
  "M 84 42 Q 97 51 113 70",
  "M 90 36 Q 102 45 113 59",
  "M 99 35 Q 107 41 113 48",
  "M 84 54 Q 97 65 113 81",
  "M 86 68 Q 98 80 113 92",
  "M 87 82 Q 98 92 113 102",
  "M 87 94 Q 98 104 113 112",
  "M 87 106 Q 98 115 113 122",
  "M 87 118 Q 98 126 113 132",
  "M 87 130 Q 98 137 113 142",
  "M 87 141 Q 98 147 113 151",
  "M 87 151 Q 98 156 113 159",
];

// Parallel fingerprint contour ridges continuing seamlessly through S
const FULL_S_RIDGES = [
  "M 108 50 C 126 43, 145 47, 152 66",
  "M 108 58 C 124 51, 140 55, 146 71",
  "M 108 74 C 117 84, 136 90, 153 102",
  "M 108 83 C 121 93, 141 98, 158 114",
  "M 108 92 C 124 101, 145 106, 159 126",
  "M 108 100 C 126 108, 147 114, 154 136",
  "M 108 142 C 122 148, 141 146, 146 130 C 149 121, 143 114, 134 110",
  "M 108 150 C 126 156, 147 153, 154 135",
  "M 116 134 C 126 137, 135 134, 137 125",
];

// Compact (favicon/small) simplified ridges — fewer, bolder non-overlapping lines
const COMPACT_M_RIDGES = [
  "M 24 58 Q 39 57 52 66",
  "M 24 84 Q 38 85 50 98",
  "M 24 114 Q 37 118 49 132",
  "M 24 142 Q 34 147 42 159",
  "M 52 72 L 69 124 L 87 68",
  "M 86 52 Q 98 62 113 76",
  "M 87 88 Q 98 98 113 108",
  "M 87 122 Q 98 130 113 136",
  "M 87 146 Q 98 152 113 156",
];

const COMPACT_S_RIDGES = [
  "M 108 52 C 126 45, 143 50, 150 67",
  "M 108 82 C 122 93, 143 99, 158 118",
  "M 108 148 C 126 154, 146 150, 152 132",
];

export function MetScarLogo({
  size = 36,
  variant = "full",
  theme = "auto",
  className = "",
  decorative = true,
}: MetScarLogoProps) {
  const uid = useId();
  const clipM = `${uid}-m`;
  const clipS = `${uid}-s`;

  const ink =
    theme === "light"
      ? "#161513"
      : theme === "dark"
        ? "#F2EEE6"
        : "var(--ink)";
  const accent = theme === "auto" ? "var(--vermilion)" : "#E4572E";

  const isCompact = variant === "compact";
  const bracketStroke = isCompact ? 9.5 : 5.6;
  const outlineStroke = isCompact ? 6.2 : 3.8;
  const ridgeStroke = isCompact ? 4.4 : 2.8;
  const mRidges = isCompact ? COMPACT_M_RIDGES : FULL_M_RIDGES;
  const sRidges = isCompact ? COMPACT_S_RIDGES : FULL_S_RIDGES;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 200 200"
      width={size}
      height={size}
      fill="none"
      className={className}
      aria-hidden={decorative ? "true" : undefined}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : "MetScar MS fingerprint monogram"}
    >
      <defs>
        <clipPath id={clipM}>
          <path d={M_PATH} />
        </clipPath>
        <clipPath id={clipS}>
          <path d={S_PATH} />
        </clipPath>
      </defs>

      {/* Four scan corner brackets */}
      <g stroke={ink} strokeWidth={bracketStroke} strokeLinecap="round" strokeLinejoin="round">
        <path d="M 14 48 V 26 Q 14 14 26 14 H 48" />
        <path d="M 152 14 H 174 Q 186 14 186 26 V 48" />
        <path d="M 14 152 V 174 Q 14 186 26 186 H 48" />
        <path d="M 152 186 H 174 Q 186 186 186 174 V 152" />
      </g>

      {/* Fingerprint contour ridges clipped inside M */}
      <g
        clipPath={`url(#${clipM})`}
        stroke={ink}
        strokeWidth={ridgeStroke}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {mRidges.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>

      {/* Fingerprint contour ridges clipped inside S */}
      <g
        clipPath={`url(#${clipS})`}
        stroke={ink}
        strokeWidth={ridgeStroke}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {sRidges.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>

      {/* Connected MS outlines sharing the right stem of M as spine of S */}
      <path
        d={M_PATH}
        stroke={ink}
        strokeWidth={outlineStroke}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={S_PATH}
        stroke={ink}
        strokeWidth={outlineStroke}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Lower-right orange scan dot with clean separation from S and bracket */}
      <circle
        cx={isCompact ? 172 : 172}
        cy={isCompact ? 156 : 155}
        r={isCompact ? 10.5 : 9.2}
        fill={accent}
      />
    </svg>
  );
}
