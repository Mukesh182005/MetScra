import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { PAGES, type Page } from "./editorial";
import { FountainController, getElementCenter, type SourcePoint, type ThemeMode } from "./fountainEngine";
import { parseHashRoute } from "./hashRoute";
import { prefetchRoute } from "./routeRegistry";

export type FountainContextValue = {
  /** Currently rendered page content. */
  page: Page;
  /** Optimistic active route for the gliding nav indicator (updates immediately on click). */
  activeNavPage: Page;
  /** Safely truncated unknown hash route text when `page === "not-found"`, else null. */
  unknownRoute: string | null;
  /** Increments on every route change (drives subtle header sweep). */
  navTick: number;
  /** Navigate to another route with the Fountain Placement + Organic Wave transition. */
  navigateWithFountain: (nextPage: Page, sourceEl?: HTMLElement | null) => void;
  /** Registers a header navigation element so browser back/forward can use it as the fountain source. */
  registerNavElement: (route: Page, el: HTMLElement | null) => void;
  /** Ref attached to the page content wrapper (everything below the fixed header). */
  stageRef: React.RefObject<HTMLDivElement | null>;
};

const FountainContext = createContext<FountainContextValue | null>(null);

function initialRouteFromHash(): { page: Page; unknownRoute: string | null } {
  return parseHashRoute(window.location.hash) ?? { page: "home", unknownRoute: null };
}

function pageTitleFor(id: Page): string {
  if (id === "not-found") return "404 Not Found";
  return PAGES.find((p) => p.id === id)?.name ?? "Home";
}

export function FountainTransitionProvider({
  theme,
  onRouteChanging,
  children,
}: {
  theme: ThemeMode;
  onRouteChanging?: () => void;
  children: React.ReactNode;
}) {
  const initial = useMemo(() => initialRouteFromHash(), []);
  const [page, setPage] = useState<Page>(initial.page);
  const [activeNavPage, setActiveNavPage] = useState<Page>(initial.page);
  const [unknownRoute, setUnknownRoute] = useState<string | null>(initial.unknownRoute);
  const [navTick, setNavTick] = useState(0);

  const pageRef = useRef<Page>(page);
  const themeRef = useRef<ThemeMode>(theme);
  const onRouteChangingRef = useRef(onRouteChanging);
  const navRegistryRef = useRef<Partial<Record<Page, HTMLElement | null>>>({});
  const lastClickedElRef = useRef<{ el: HTMLElement; t: number } | null>(null);
  const lastPointerDownRef = useRef<{ x: number; y: number; t: number } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveAnnounceRef = useRef<HTMLDivElement | null>(null);

  const controller = useMemo(() => new FountainController(), []);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    onRouteChangingRef.current = onRouteChanging;
  }, [onRouteChanging]);

  useEffect(() => {
    controller.attach(stageRef.current, overlayRef.current, canvasRef.current);
    return () => {
      controller.cancel();
    };
  }, [controller]);

  // Capture-phase pointer listener records the clicked interactive element before React handlers unmount menus
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const now = performance.now();
      lastPointerDownRef.current = { x: e.clientX, y: e.clientY, t: now };
      const target = e.target instanceof Element ? e.target.closest("button, a") : null;
      if (target instanceof HTMLElement) {
        lastClickedElRef.current = { el: target, t: now };
      }
    };
    window.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);

  const registerNavElement = useCallback((route: Page, el: HTMLElement | null) => {
    navRegistryRef.current[route] = el;
  }, []);

  const resolveSourcePoint = useCallback((nextPage: Page, explicitEl?: HTMLElement | null, isPopState = false): SourcePoint => {
    if (explicitEl) {
      const center = getElementCenter(explicitEl);
      if (center) return center;
    }

    if (!isPopState) {
      const now = performance.now();
      const clicked = lastClickedElRef.current;
      if (clicked && now - clicked.t < 450) {
        const center = getElementCenter(clicked.el);
        if (center) return center;
      }
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body) {
        const center = getElementCenter(active);
        if (center) return center;
      }
      const pt = lastPointerDownRef.current;
      if (pt && now - pt.t < 450) {
        return { x: pt.x, y: pt.y };
      }
    }

    // Browser back/forward (or fallback): use the center of the corresponding header nav button
    const navEl = navRegistryRef.current[nextPage];
    const navCenter = getElementCenter(navEl);
    if (navCenter) return navCenter;

    // Final fallback: top-center of the viewport
    return { x: window.innerWidth / 2, y: 28 };
  }, []);

  const runRouteTransition = useCallback(
    (nextPage: Page, explicitEl?: HTMLElement | null, isPopState = false, nextUnknownRoute: string | null = null) => {
      // Clicking the current page does nothing (unless switching between distinct unknown routes)
      if (nextPage === pageRef.current) {
        if (nextPage === "not-found") {
          setUnknownRoute(nextUnknownRoute);
        }
        return;
      }

      // Start loading the destination route chunk immediately so it resolves
      // in parallel with the ~220ms outgoing collapse for a flicker-free handoff.
      void prefetchRoute(nextPage);

      // Capture source BEFORE closing mobile menu or mutating DOM!
      const source = resolveSourcePoint(nextPage, explicitEl, isPopState);

      pageRef.current = nextPage;
      setActiveNavPage(nextPage);
      setUnknownRoute(nextUnknownRoute);
      setNavTick((t) => t + 1);
      onRouteChangingRef.current?.();

      const announceRoute = () => {
        if (liveAnnounceRef.current) {
          liveAnnounceRef.current.textContent = `Navigated to ${pageTitleFor(nextPage)} page`;
        }
      };

      const commitSync = () => {
        flushSync(() => {
          setPage(nextPage);
        });
        announceRoute();
      };

      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reducedMotion) {
        controller.runReducedMotion(commitSync);
        return;
      }

      controller.runTransition(source, themeRef.current, commitSync);
    },
    [controller, resolveSourcePoint],
  );

  const navigateWithFountain = useCallback(
    (nextPage: Page, sourceEl?: HTMLElement | null) => {
      if (nextPage === pageRef.current) return;
      runRouteTransition(nextPage, sourceEl, false);
      const targetHash = `#/${nextPage}`;
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    },
    [runRouteTransition],
  );

  // Browser back/forward support using the corresponding header nav item as fountain source
  useEffect(() => {
    const onPopOrHash = () => {
      const parsed = parseHashRoute(window.location.hash);
      if (!parsed) return; // Ignore non-route fragment anchors (e.g. #main-content)
      runRouteTransition(parsed.page, null, true, parsed.unknownRoute);
    };
    window.addEventListener("popstate", onPopOrHash);
    window.addEventListener("hashchange", onPopOrHash);
    return () => {
      window.removeEventListener("popstate", onPopOrHash);
      window.removeEventListener("hashchange", onPopOrHash);
    };
  }, [runRouteTransition]);

  const value = useMemo<FountainContextValue>(
    () => ({
      page,
      activeNavPage,
      unknownRoute,
      navTick,
      navigateWithFountain,
      registerNavElement,
      stageRef,
    }),
    [page, activeNavPage, unknownRoute, navTick, navigateWithFountain, registerNavElement],
  );

  return (
    <FountainContext.Provider value={value}>
      {/* Screen-reader route announcement */}
      <div ref={liveAnnounceRef} role="status" aria-live="polite" aria-atomic="true" className="sr-only" />

      {/* Organic translucent click-origin wave + nozzle dots canvas */}
      <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[65]" />

      {/* Fixed portal for nozzle concentric rings, ghost destination outlines, and 3 placement pin markers */}
      <div ref={overlayRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[68] overflow-hidden" />

      {children}
    </FountainContext.Provider>
  );
}

export function useFountainNavigation(): FountainContextValue {
  const ctx = useContext(FountainContext);
  if (!ctx) {
    throw new Error("useFountainNavigation must be used inside FountainTransitionProvider");
  }
  return ctx;
}
