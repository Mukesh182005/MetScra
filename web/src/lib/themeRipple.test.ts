import { describe, expect, it } from "vitest";
import { WAVE_POINTS } from "./themeRippleConfig";
import { buildWavePolygon } from "./themeRippleEngine";

function parsePoints(poly: string): [number, number][] {
  const inner = poly.replace(/^polygon\(/, "").replace(/\)$/, "");
  return inner.split(",").map((pair) => {
    const [x, y] = pair.trim().split(/\s+/).map((v) => parseFloat(v));
    return [x ?? 0, y ?? 0];
  });
}

describe("wavy ripple polygon geometry", () => {
  it("generates WAVE_POINTS vertices and stays smooth/circular at start (0) and completion (1)", () => {
    const cx = 1220;
    const cy = 32;
    const finalR = 1600;

    const p0 = parsePoints(buildWavePolygon(cx, cy, finalR, 0));
    expect(p0.length).toBe(WAVE_POINTS);
    for (const [x, y] of p0) {
      expect(Math.hypot(x - cx, y - cy)).toBeLessThan(0.5);
    }

    const p1 = parsePoints(buildWavePolygon(cx, cy, finalR, 1));
    expect(p1.length).toBe(WAVE_POINTS);
    const radiiEnd = p1.map(([x, y]) => Math.hypot(x - cx, y - cy));
    expect(Math.max(...radiiEnd) - Math.min(...radiiEnd)).toBeLessThan(0.5);
    expect(Math.min(...radiiEnd)).toBeGreaterThanOrEqual(finalR - 0.5);
  });

  it("produces an undulating wavy edge mid-flight (not a perfect circle) in both expand and retreat directions", () => {
    const cx = 1220;
    const cy = 32;
    const finalR = 1600;

    // 1. Outward Night -> Day fountain (expand: 0 -> finalR)
    const pExpandMid = parsePoints(buildWavePolygon(cx, cy, finalR, 0.16, "expand"));
    const radiiExpand = pExpandMid.map(([x, y]) => Math.hypot(x - cx, y - cy));
    expect(Math.max(...radiiExpand) - Math.min(...radiiExpand)).toBeGreaterThan(42);

    // 2. Reversal Day -> Night retreat (retreat: finalR -> 0)
    const pRetreatStart = parsePoints(buildWavePolygon(cx, cy, finalR, 0, "retreat"));
    const radiiRetreatStart = pRetreatStart.map(([x, y]) => Math.hypot(x - cx, y - cy));
    expect(Math.min(...radiiRetreatStart)).toBeGreaterThanOrEqual(finalR - 0.5);

    const pRetreatMid = parsePoints(buildWavePolygon(cx, cy, finalR, 0.35, "retreat"));
    const radiiRetreatMid = pRetreatMid.map(([x, y]) => Math.hypot(x - cx, y - cy));
    expect(Math.max(...radiiRetreatMid) - Math.min(...radiiRetreatMid)).toBeGreaterThan(42);

    const pRetreatEnd = parsePoints(buildWavePolygon(cx, cy, finalR, 1, "retreat"));
    for (const [x, y] of pRetreatEnd) {
      expect(Math.hypot(x - cx, y - cy)).toBeLessThan(0.5);
    }
  });
});
