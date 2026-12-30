import React, { type ComponentType } from "react";
import type { Page } from "./editorial";

export type ModuleWithDefault<P> = { default: ComponentType<P> };
export type LazyLoader<P> = () => Promise<ModuleWithDefault<P>>;

export type LazyEntry<P> = {
  load: () => Promise<ModuleWithDefault<P>>;
  Lazy: React.LazyExoticComponent<ComponentType<P>>;
  getResolved: () => ComponentType<P> | null;
  resetCache: () => void;
};

/**
 * Wraps a dynamic import loader so React.lazy and intent prefetching share the
 * exact same promise, caches the resolved component synchronously (preventing
 * Suspense flicker during Fountain Placement transitions once prefetched), and
 * clears failed promises so error-boundary retries genuinely re-fetch.
 */
export function createLazyEntry<P>(rawLoad: LazyLoader<P>): LazyEntry<P> {
  let inflight: Promise<ModuleWithDefault<P>> | null = null;
  let resolved: ComponentType<P> | null = null;

  const load = (): Promise<ModuleWithDefault<P>> => {
    if (resolved) {
      return Promise.resolve({ default: resolved });
    }
    if (!inflight) {
      inflight = rawLoad().then(
        (mod) => {
          resolved = mod.default;
          return mod;
        },
        (err) => {
          inflight = null;
          throw err;
        },
      );
    }
    return inflight;
  };

  let lazyComponent = React.lazy(load);

  const resetCache = (): void => {
    if (!resolved) {
      inflight = null;
      // Recreate React.lazy wrapper so React clears its internal Rejected state on retry.
      lazyComponent = React.lazy(load);
    }
  };

  return {
    load,
    get Lazy() {
      return lazyComponent;
    },
    getResolved: () => resolved,
    resetCache,
  };
}

/** Routes where hovering/focusing/mounting should prewarm the local Rust/WASM engine worker. */
export function shouldPrewarmEngineForRoute(page: Page): boolean {
  return page === "inspect" || page === "cleaner" || page === "tools" || page === "scraper";
}
