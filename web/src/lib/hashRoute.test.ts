import { describe, expect, it } from "vitest";
import { formatSafeHashSnippet, parseHashRoute } from "./hashRoute";

describe("parseHashRoute", () => {
  it("maps empty and root hashes to home", () => {
    expect(parseHashRoute("")).toEqual({ page: "home", unknownRoute: null });
    expect(parseHashRoute("#")).toEqual({ page: "home", unknownRoute: null });
    expect(parseHashRoute("#/")).toEqual({ page: "home", unknownRoute: null });
    expect(parseHashRoute("#/home")).toEqual({ page: "home", unknownRoute: null });
    expect(parseHashRoute("#/home/")).toEqual({ page: "home", unknownRoute: null });
  });

  it("maps every known route and legacy alias accurately", () => {
    for (const id of ["inspect", "cleaner", "scraper", "tools", "api", "engine", "docs"] as const) {
      expect(parseHashRoute(`#/${id}`)).toEqual({ page: id, unknownRoute: null });
      expect(parseHashRoute(`#/${id}/`)).toEqual({ page: id, unknownRoute: null });
    }
    expect(parseHashRoute("#/aiaudit")).toEqual({ page: "tools", unknownRoute: null });
    expect(parseHashRoute("#/guides")).toEqual({ page: "docs", unknownRoute: null });
    expect(parseHashRoute("#/how")).toEqual({ page: "docs", unknownRoute: null });
    expect(parseHashRoute("#/reference")).toEqual({ page: "docs", unknownRoute: null });
  });

  it("ignores non-route DOM fragment anchors such as #main-content", () => {
    expect(parseHashRoute("#main-content")).toBeNull();
  });

  it("routes unknown hash paths to not-found with safely truncated plain text", () => {
    expect(parseHashRoute("#/this-route-does-not-exist")).toEqual({
      page: "not-found",
      unknownRoute: "#/this-route-does-not-exist",
    });
    expect(parseHashRoute("#/inspect/extra/segment")).toEqual({
      page: "not-found",
      unknownRoute: "#/inspect/extra/segment",
    });

    const longHash = `#/${"a".repeat(120)}`;
    const parsed = parseHashRoute(longHash);
    expect(parsed?.page).toBe("not-found");
    expect(parsed?.unknownRoute?.length).toBeLessThanOrEqual(48);
    expect(parsed?.unknownRoute?.endsWith("…")).toBe(true);
  });

  it("strips control characters and keeps HTML payloads as inert text", () => {
    expect(formatSafeHashSnippet("#/bad\x00\x07\nroute")).toBe("#/badroute");
    const xss = parseHashRoute("#/<script>alert(1)</script>");
    expect(xss).toEqual({
      page: "not-found",
      unknownRoute: "#/<script>alert(1)</script>",
    });
  });
});
