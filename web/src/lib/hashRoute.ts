import { PAGES, type Page } from "./editorial";

export type ParsedHashRoute = {
  page: Page;
  /** Safely truncated, plain-text unknown route path when page === "not-found", else null. */
  unknownRoute: string | null;
};

const MAX_DISPLAY_ROUTE_LEN = 48;

/**
 * Strip ASCII control characters and truncate an unknown hash route so it can be
 * displayed strictly as inert text without overflowing layouts.
 */
export function formatSafeHashSnippet(raw: string): string {
  let cleaned = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += raw[i];
    }
  }
  const trimmed = cleaned.trim();
  if (trimmed.length <= MAX_DISPLAY_ROUTE_LEN) return trimmed;
  return `${trimmed.slice(0, MAX_DISPLAY_ROUTE_LEN - 1)}…`;
}

/**
 * Parses `window.location.hash` into a known MetScar route or `"not-found"`.
 * - Empty hash, `"#"`, `"#/"`, `"#/home"` -> `"home"`
 * - Known routes (`#/inspect`, `#/cleaner`, `#/scraper`, `#/tools`, `#/api`, `#/engine`, `#/docs`)
 *   and legacy aliases (`#/aiaudit`, `#/guides`, `#/how`, `#/reference`) -> matching Page
 * - Non-route DOM fragment anchors (e.g. `#main-content`) -> `null` (caller keeps current page / defaults to home)
 * - Any unknown `#/...` path -> `{ page: "not-found", unknownRoute }`
 */
export function parseHashRoute(hash: string): ParsedHashRoute | null {
  if (!hash || hash === "#" || hash === "#/") {
    return { page: "home", unknownRoute: null };
  }

  // Non-route fragment anchor such as "#main-content" (skip-to-content link)
  if (!hash.startsWith("#/")) {
    return null;
  }

  const normalized = hash.slice(2).replace(/\/+$/, "");
  if (!normalized) {
    return { page: "home", unknownRoute: null };
  }

  // Only single-segment known routes are valid
  if (!normalized.includes("/")) {
    const lower = normalized.toLowerCase();
    if (lower === "aiaudit") return { page: "tools", unknownRoute: null };
    if (lower === "guides" || lower === "how" || lower === "reference") {
      return { page: "docs", unknownRoute: null };
    }
    if (PAGES.some((p) => p.id === lower)) {
      return { page: lower as Page, unknownRoute: null };
    }
  }

  return {
    page: "not-found",
    unknownRoute: formatSafeHashSnippet(`#/${normalized}`),
  };
}
