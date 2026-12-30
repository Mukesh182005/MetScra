import { describe, expect, it, vi } from "vitest";
import { createLazyEntry, shouldPrewarmEngineForRoute } from "./routePrefetch";

describe("routeRegistry", () => {
  it("deduplicates concurrent prefetch calls and caches the resolved component synchronously", async () => {
    const Dummy = () => null;
    const loader = vi.fn(async () => ({ default: Dummy }));
    const entry = createLazyEntry(loader);

    expect(entry.getResolved()).toBeNull();

    const p1 = entry.load();
    const p2 = entry.load();
    expect(p1).toBe(p2);
    expect(loader).toHaveBeenCalledTimes(1);

    const mod = await p1;
    expect(mod.default).toBe(Dummy);
    expect(entry.getResolved()).toBe(Dummy);

    // Subsequent loads resolve synchronously from the resolved cache without re-invoking loader.
    const mod2 = await entry.load();
    expect(mod2.default).toBe(Dummy);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("clears a failed promise from cache so a subsequent retry genuinely re-fetches", async () => {
    const Dummy = () => null;
    let attempt = 0;
    const loader = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error("Simulated offline chunk error");
      }
      return { default: Dummy };
    });

    const entry = createLazyEntry(loader);

    await expect(entry.load()).rejects.toThrow("Simulated offline chunk error");
    expect(entry.getResolved()).toBeNull();

    // Retry must invoke loader a second time and succeed.
    const mod = await entry.load();
    expect(loader).toHaveBeenCalledTimes(2);
    expect(mod.default).toBe(Dummy);
    expect(entry.getResolved()).toBe(Dummy);
  });

  it("only enables engine worker prewarming on workbench/tool routes, never on Home or pure docs routes", () => {
    expect(shouldPrewarmEngineForRoute("home")).toBe(false);
    expect(shouldPrewarmEngineForRoute("api")).toBe(false);
    expect(shouldPrewarmEngineForRoute("engine")).toBe(false);
    expect(shouldPrewarmEngineForRoute("docs")).toBe(false);

    expect(shouldPrewarmEngineForRoute("inspect")).toBe(true);
    expect(shouldPrewarmEngineForRoute("cleaner")).toBe(true);
    expect(shouldPrewarmEngineForRoute("scraper")).toBe(true);
    expect(shouldPrewarmEngineForRoute("tools")).toBe(true);
  });
});
