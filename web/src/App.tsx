import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowUpRight, Check, Menu, RotateCcw, TriangleAlert, X } from "lucide-react";
import { Faq, Label } from "./components/EditorialUI";
import { HomeDropzoneCard } from "./components/HomeDropzoneCard";
import { InspectorCard, RecentCard, SamplesList } from "./components/InspectorSidebar";
import { RouteErrorBoundary, RouteSkeletonFallback } from "./components/RouteBoundary";
import { ThemeToggleSwitch } from "./components/ThemeToggleSwitch";
import type { AiCleanOptions } from "./generated/AiCleanOptions";
import type { CleanOptions } from "./generated/CleanOptions";
import type { MetadataEditPatch } from "./generated/MetadataEditPatch";
import {
  FAQ_ITEMS,
  PAGES,
  defaultOptionForCategory,
  nowLabel,
  triggerBlobDownload,
  type DocsTab,
  type Page,
  type Scan,
  type ToolCategory,
  type ToolOptionId,
} from "./lib/editorial";
import { FountainTransitionProvider, useFountainNavigation } from "./lib/FountainTransitionProvider";
import {
  FILE_WORKBENCH_ENTRY,
  ROUTE_ENTRIES,
  prefetchDocsTab,
  prefetchFileWorkbench,
  prefetchRoute,
  resetRouteCache,
  shouldPrewarmEngineForRoute,
} from "./lib/routeRegistry";
import type { AppTheme } from "./lib/themeRippleConfig";
import { ThemeRippleController } from "./lib/themeRippleEngine";
import { MAX_FILE_BYTES, errorReport, fileTypeLabel, formatBytes } from "./lib/status";
import {
  Bento,
  EngineTeaser,
  FormatStrip,
  Manifesto,
  ProjectOverviewGrid,
  Showcase,
  ToolsSuiteDirectory,
  Workflow,
} from "./pages/HomeShowcase";
import { DEFAULT_AI_CLEAN_OPTIONS, EngineClient } from "./worker/client";

function makeLocalId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `scan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Nothing is saved to cookies or browser storage; all session state lives strictly in memory.
export function App() {
  // Default theme: day (persists in memory while navigating across all pages).
  const [theme, setTheme] = useState<AppTheme>("day");
  const themeRef = useRef<AppTheme>("day");
  const rippleController = useMemo(() => new ThemeRippleController(), []);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    themeRef.current = theme;
    document.documentElement.dataset.theme = theme;
    const meta = document.getElementById("theme-color-meta") as HTMLMetaElement | null;
    if (meta) {
      meta.content = theme === "night" ? "#0F0F0E" : "#F4F1EA";
    }
  }, [theme]);

  useEffect(() => {
    return () => {
      rippleController.cancel();
    };
  }, [rippleController]);

  const handleToggleTheme = useCallback(
    (sourceEl: HTMLButtonElement) => {
      const next: AppTheme = themeRef.current === "day" ? "night" : "day";
      themeRef.current = next;
      rippleController.run(next, sourceEl, () => {
        document.documentElement.dataset.theme = next;
        flushSync(() => {
          setTheme(next);
        });
      });
    },
    [rippleController],
  );

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  return (
    <FountainTransitionProvider theme={theme === "night" ? "dark" : "light"} onRouteChanging={closeMenu}>
      <AppShell
        theme={theme}
        onToggleTheme={handleToggleTheme}
        menuOpen={menuOpen}
        setMenuOpen={setMenuOpen}
      />
    </FountainTransitionProvider>
  );
}

function AppShell({
  theme,
  onToggleTheme,
  menuOpen,
  setMenuOpen,
}: {
  theme: AppTheme;
  onToggleTheme: (sourceEl: HTMLButtonElement) => void;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
}) {
  const { page, activeNavPage, navTick, navigateWithFountain, registerNavElement, stageRef } =
    useFountainNavigation();
  const navigate = navigateWithFountain;

  const engine = useMemo(() => new EngineClient(), []);
  const [engineVer, setEngineVer] = useState("");
  const [engineError, setEngineError] = useState("");
  const navTrackRef = useRef<HTMLElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const navBtnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const navBarRef = useRef<HTMLSpanElement>(null);
  const [navBar, setNavBar] = useState({ left: 0, width: 0, visible: false });
  const prevNavBarRef = useRef({ left: 0, width: 0, visible: false });
  const navBarAnimRef = useRef<Animation | null>(null);

  const [current, setCurrent] = useState<Scan | null>(null);
  const [recent, setRecent] = useState<Scan[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState("");
  const [fileError, setFileError] = useState("");
  const [removeJoiners, setRemoveJoiners] = useState(false);
  const fileOpSeqRef = useRef(0);

  const [url, setUrl] = useState("");
  const [html, setHtml] = useState("");
  const [webNotice, setWebNotice] = useState("");
  const [aiText, setAiText] = useState("");
  const [aiOptions, setAiOptions] = useState<AiCleanOptions>(DEFAULT_AI_CLEAN_OPTIONS);
  const [toolCategory, setToolCategory] = useState<ToolCategory>("image");
  const [toolOption, setToolOption] = useState<ToolOptionId>("image-viewer");
  const [docsTab, setDocsTab] = useState<DocsTab>("guides");
  const [copied, setCopied] = useState("");

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const prewarmEngine = useCallback(() => {
    void engine.warmupWithStatus().then((res) => {
      if (!mountedRef.current) return;
      if (res.ok) {
        setEngineVer(res.version);
        setEngineError("");
      } else {
        setEngineError(res.error);
      }
    });
  }, [engine]);

  const retryEngine = useCallback(() => {
    engine.restart();
    setEngineError("");
    prewarmEngine();
  }, [engine, prewarmEngine]);

  const handleRouteIntent = useCallback(
    (targetPage: Page) => {
      void prefetchRoute(targetPage);
      if (shouldPrewarmEngineForRoute(targetPage)) {
        prewarmEngine();
      }
    },
    [prewarmEngine],
  );

  const handleHomeDropzoneIntent = useCallback(() => {
    void prefetchFileWorkbench();
    prewarmEngine();
  }, [prewarmEngine]);

  const openTool = useCallback(
    (cat: ToolCategory, opt?: ToolOptionId, sourceEl?: HTMLElement | null) => {
      setToolCategory(cat);
      setToolOption(opt ?? defaultOptionForCategory(cat));
      handleRouteIntent("tools");
      navigate("tools", sourceEl);
    },
    [handleRouteIntent, navigate],
  );

  const openDocs = useCallback(
    (tab: DocsTab, sourceEl?: HTMLElement | null) => {
      setDocsTab(tab);
      void prefetchRoute("docs");
      void prefetchDocsTab(tab);
      navigate("docs", sourceEl);
    },
    [navigate],
  );
  const [exportMsg, setExportMsg] = useState("");
  const [homeFaq, setHomeFaq] = useState(-1);
  const parallaxSectionRef = useRef<HTMLElement | null>(null);
  const parallaxRectRef = useRef<DOMRect | null>(null);
  const parallaxRafRef = useRef<number | null>(null);
  const parallaxTargetRef = useRef({ x: 0, y: 0 });
  const parallaxEnabledRef = useRef(false);
  const [menuOrigin, setMenuOrigin] = useState("calc(100% - 56px) 44px");
  const [boot, setBoot] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [bootGone, setBootGone] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  // Lazy engine prewarm on workbench routes (Inspect, Cleaner, Tools, Scraper) — NEVER on Home initial load.
  useEffect(() => {
    if (shouldPrewarmEngineForRoute(page)) {
      prewarmEngine();
      if (page === "inspect" || page === "cleaner" || page === "tools") {
        void import("./lib/fileSamples").catch(() => undefined);
      }
    }
  }, [page, prewarmEngine]);

  // Keep parallax media-query check and cached hero rect synced without per-mousemove DOM reads.
  useEffect(() => {
    const fineMq = window.matchMedia("(pointer: fine)");
    const reduceMq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncEnabled = () => {
      parallaxEnabledRef.current = fineMq.matches && !reduceMq.matches;
    };
    const clearRect = () => {
      parallaxRectRef.current = null;
    };
    syncEnabled();
    fineMq.addEventListener?.("change", syncEnabled);
    reduceMq.addEventListener?.("change", syncEnabled);
    window.addEventListener("scroll", clearRect, { passive: true });
    window.addEventListener("resize", clearRect, { passive: true });
    return () => {
      fineMq.removeEventListener?.("change", syncEnabled);
      reduceMq.removeEventListener?.("change", syncEnabled);
      window.removeEventListener("scroll", clearRect);
      window.removeEventListener("resize", clearRect);
      if (parallaxRafRef.current !== null) {
        cancelAnimationFrame(parallaxRafRef.current);
        parallaxRafRef.current = null;
      }
    };
  }, []);

  const scheduleParallaxUpdate = useCallback((nx: number, ny: number) => {
    parallaxTargetRef.current.x = nx;
    parallaxTargetRef.current.y = ny;
    if (parallaxRafRef.current !== null) return;
    parallaxRafRef.current = requestAnimationFrame(() => {
      parallaxRafRef.current = null;
      const el = parallaxSectionRef.current;
      if (!el) return;
      el.style.setProperty("--par-x", parallaxTargetRef.current.x.toFixed(4));
      el.style.setProperty("--par-y", parallaxTargetRef.current.y.toFixed(4));
    });
  }, []);

  const handleParallaxMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (!parallaxEnabledRef.current) return;
      let r = parallaxRectRef.current;
      if (!r) {
        r = e.currentTarget.getBoundingClientRect();
        parallaxRectRef.current = r;
      }
      if (r.width <= 0 || r.height <= 0) return;
      scheduleParallaxUpdate((e.clientX - r.left) / r.width - 0.5, (e.clientY - r.top) / r.height - 0.5);
    },
    [scheduleParallaxUpdate],
  );

  const handleParallaxLeave = useCallback(() => {
    parallaxRectRef.current = null;
    scheduleParallaxUpdate(0, 0);
  }, [scheduleParallaxUpdate]);

  useEffect(() => {
    if (!boot) return;
    const t1 = setTimeout(() => setBoot(false), 320);
    const t2 = setTimeout(() => setBootGone(true), 620);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep desktop header gliding underline synced immediately with the clicked route
  const measureNavBar = useCallback(() => {
    const idx = PAGES.slice(1).findIndex((item) => item.id === activeNavPage);
    const el = idx >= 0 ? navBtnRefs.current[idx] : null;
    if (el && el.offsetWidth > 0) {
      setNavBar({ left: el.offsetLeft, width: el.offsetWidth, visible: true });
    } else {
      setNavBar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    }
  }, [activeNavPage]);

  useEffect(() => {
    measureNavBar();
    const track = navTrackRef.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measureNavBar);
    ro.observe(track);
    window.addEventListener("resize", measureNavBar);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measureNavBar);
    };
  }, [measureNavBar]);

  // FLIP compositor glide for the header underline: transform-only (zero per-frame left/width layout)
  useLayoutEffect(() => {
    const prev = prevNavBarRef.current;
    prevNavBarRef.current = navBar;
    const el = navBarRef.current;
    if (!el || !prev.visible || !navBar.visible || prev.width <= 0 || navBar.width <= 0) return;
    if (prev.left === navBar.left && prev.width === navBar.width) return;
    if (typeof el.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    if (navBarAnimRef.current) {
      try {
        navBarAnimRef.current.cancel();
      } catch {
        // Ignore
      }
      navBarAnimRef.current = null;
    }

    const startScaleX = prev.width / navBar.width;
    el.style.willChange = "transform";
    const anim = el.animate(
      [
        { transform: `translate3d(${prev.left}px, 0, 0) scaleX(${startScaleX.toFixed(4)})` },
        { transform: `translate3d(${navBar.left}px, 0, 0) scaleX(1)` },
      ],
      {
        duration: 360,
        easing: "cubic-bezier(0.34, 1.22, 0.4, 1)",
        fill: "none",
      },
    );
    navBarAnimRef.current = anim;
    void anim.finished
      .catch(() => {
        // Interrupted by rapid route switch
      })
      .finally(() => {
        if (navBarAnimRef.current === anim) {
          navBarAnimRef.current = null;
          el.style.willChange = "";
        }
      });
  }, [navBar]);

  /* Liquid Buttons + Magnetic Button + Velocity Tilt (fine pointer only, rAF-coalesced + rect-cached) */
  useEffect(() => {
    if (!window.matchMedia("(pointer: fine)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
    const track = new WeakMap<HTMLElement, { x: number; y: number; t: number; boost: number }>();
    let rectCache = new WeakMap<HTMLElement, DOMRect>();
    let lastMag: HTMLElement | null = null;
    let lastTilt: HTMLElement | null = null;
    let rafId: number | null = null;
    let pendingMove: { target: Element | null; x: number; y: number } | null = null;

    const clearRectCache = () => {
      rectCache = new WeakMap<HTMLElement, DOMRect>();
    };

    const getRestingRect = (el: HTMLElement): DOMRect => {
      const cached = rectCache.get(el);
      if (cached) return cached;
      const r = el.getBoundingClientRect();
      rectCache.set(el, r);
      return r;
    };

    const resetMag = (el: HTMLElement | null) => {
      if (!el) return;
      el.style.transform = "";
      const svg = el.querySelector("svg") as HTMLElement | null;
      if (svg) svg.style.transform = "";
      rectCache.delete(el);
    };
    const resetTilt = (el: HTMLElement | null) => {
      if (!el) return;
      el.style.transform = "";
      el.style.transitionDuration = "";
      el.style.transitionDelay = "";
      el.style.setProperty("--sheen", "0");
      const inner = el.querySelector(".spec-scale") as HTMLElement | null;
      if (inner) inner.style.transform = "";
      rectCache.delete(el);
    };

    const flushMove = (now: number) => {
      rafId = null;
      const move = pendingMove;
      if (!move) return;
      pendingMove = null;

      const { target, x, y } = move;
      const btn = target?.closest?.(".btn-fill") as HTMLElement | null;
      const mag = target?.closest?.("[data-magnetic]") as HTMLElement | null;
      const tilt = target?.closest?.(".lift") as HTMLElement | null;

      // Phase 1: Batch ALL bounding-box reads before any style writes (zero layout thrash)
      const btnRect = btn ? getRestingRect(btn) : null;
      const magRect = mag ? getRestingRect(mag) : null;
      const tiltRect = tilt ? getRestingRect(tilt) : null;

      // Phase 2: Apply ALL style writes together (center-relative --lx/--ly drives compositor translate3d, never left/top layout)
      if (btn && btnRect) {
        btn.style.setProperty("--lx", `${(x - (btnRect.left + btnRect.width / 2)).toFixed(1)}px`);
        btn.style.setProperty("--ly", `${(y - (btnRect.top + btnRect.height / 2)).toFixed(1)}px`);
      }

      if (mag !== lastMag) {
        resetMag(lastMag);
        lastMag = mag;
      }
      if (mag && magRect) {
        const dx = x - (magRect.left + magRect.width / 2);
        const dy = y - (magRect.top + magRect.height / 2);
        mag.style.transform = `translate3d(${clamp(dx * 0.16, 5).toFixed(2)}px, ${clamp(dy * 0.22, 4).toFixed(2)}px, 0)`;
        const svg = mag.querySelector("svg") as HTMLElement | null;
        if (svg) {
          svg.style.transform = `translate3d(${(clamp(dx * 0.05, 3) + 2).toFixed(2)}px, ${(clamp(dy * 0.05, 2) - 2).toFixed(2)}px, 0)`;
        }
      }

      if (tilt !== lastTilt) {
        resetTilt(lastTilt);
        lastTilt = tilt;
      }
      if (tilt && tiltRect) {
        const px = (x - tiltRect.left) / Math.max(1, tiltRect.width);
        const py = (y - tiltRect.top) / Math.max(1, tiltRect.height);
        const prev = track.get(tilt);
        let boost = 0;
        if (prev) {
          const dt = Math.max(16, now - prev.t);
          const vel = Math.hypot(x - prev.x, y - prev.y) / dt;
          boost = prev.boost * 0.6 + Math.min(vel * 0.35, 0.7) * 0.4;
        }
        track.set(tilt, { x, y, t: now, boost });
        const k = 1 + boost;
        const ry = clamp((px - 0.5) * 8 * k, 5);
        const rx = clamp((0.5 - py) * 8 * k, 5);
        tilt.style.transitionDuration = "140ms";
        tilt.style.transitionDelay = "0ms";
        tilt.style.transform = `perspective(900px) translateY(-4px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
        tilt.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
        tilt.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
        tilt.style.setProperty("--sheen", "1");
        const inner = tilt.querySelector(".spec-scale") as HTMLElement | null;
        if (inner) {
          inner.style.transform = `translate3d(${((0.5 - px) * 7).toFixed(1)}px, ${((0.5 - py) * 7).toFixed(1)}px, 0) scale(1.02)`;
        }
      }
    };

    const onMove = (e: PointerEvent) => {
      pendingMove = { target: e.target instanceof Element ? e.target : null, x: e.clientX, y: e.clientY };
      if (rafId === null) {
        rafId = requestAnimationFrame(flushMove);
      }
    };
    const onOut = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const btn = target?.closest?.(".btn-fill") as HTMLElement | null;
      if (btn) {
        const r = getRestingRect(btn);
        btn.style.setProperty("--lx", `${(e.clientX - (r.left + r.width / 2)).toFixed(1)}px`);
        btn.style.setProperty("--ly", `${(e.clientY - (r.top + r.height / 2)).toFixed(1)}px`);
      }
      const rel = e.relatedTarget as Node | null;
      if (lastMag && !(rel && lastMag.contains(rel))) {
        resetMag(lastMag);
        lastMag = null;
      }
      if (lastTilt && !(rel && lastTilt.contains(rel))) {
        resetTilt(lastTilt);
        lastTilt = null;
      }
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerout", onOut, { passive: true });
    window.addEventListener("scroll", clearRectCache, { passive: true });
    window.addEventListener("resize", clearRectCache, { passive: true });
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerout", onOut);
      window.removeEventListener("scroll", clearRectCache);
      window.removeEventListener("resize", clearRectCache);
      resetMag(lastMag);
      resetTilt(lastTilt);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        requestAnimationFrame(() => menuBtnRef.current?.focus());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, setMenuOpen]);

  useEffect(() => {
    if (!exportMsg) return;
    const t = setTimeout(() => setExportMsg(""), 2600);
    return () => clearTimeout(t);
  }, [exportMsg]);

  useEffect(() => {
    const els = document.querySelectorAll(".reveal:not(.is-in)");
    const vh = window.innerHeight || 900;
    const pending: Element[] = [];
    els.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.top < vh * 0.96 && rect.bottom > 0) {
        el.classList.add("is-in");
      } else {
        pending.push(el);
      }
    });
    if (pending.length === 0) return;
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
        }),
      { threshold: 0.08 },
    );
    pending.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [page, current]);

  const registerScan = useCallback((scan: Scan) => {
    setCurrent(scan);
    setRecent((prev) => [scan, ...prev.filter((p) => p.localId !== scan.localId)].slice(0, 20));
  }, []);

  /* ---------------- Real Rust/Wasm Inspect ---------------- */
  const handlePickFile = useCallback(
    async (file: File, nextRemoveJoiners = false) => {
      const seq = ++fileOpSeqRef.current;
      setFileError("");
      setRemoveJoiners(nextRemoveJoiners);

      if (file.size > MAX_FILE_BYTES) {
        const rep = errorReport(
          file.name,
          file.size,
          "The file is larger than 50 MB. MetScar accepts files up to 50 MB.",
        );
        setPreviewUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return null;
        });
        registerScan({
          localId: makeLocalId(),
          kind: "file",
          title: file.name,
          subtitle: `Over 50 MB limit · ${formatBytes(file.size)}`,
          at: nowLabel(),
          file: undefined,
          report: rep,
          cleanOutcome: null,
          warnings: rep.warnings,
        });
        return;
      }

      setBusy(`Inspecting ${file.name} in Rust WebAssembly worker…`);
      void prefetchFileWorkbench();
      try {
        const [report, { buildFileExtras }] = await Promise.all([
          engine.inspect(file, { remove_joiners: nextRemoveJoiners }),
          import("./lib/fileSamples"),
        ]);
        if (seq !== fileOpSeqRef.current) return;
        if (engine.engineVersion && !engineVer) setEngineVer(engine.engineVersion);
        if (engineError && engine.engineVersion) setEngineError("");
        const isImage = report.file_type === "jpeg" || report.file_type === "png";
        const { extras, previewUrl: pv } = await buildFileExtras(file, isImage && report.errors.length === 0);
        if (seq !== fileOpSeqRef.current) {
          if (pv) URL.revokeObjectURL(pv);
          return;
        }
        setPreviewUrl((old) => {
          if (old && old !== pv) URL.revokeObjectURL(old);
          return pv;
        });
        registerScan({
          localId: makeLocalId(),
          kind: "file",
          title: report.file_name || file.name,
          subtitle: `${fileTypeLabel(report.file_type)} · ${formatBytes(report.size)} · ${report.before.length} finding(s)`,
          at: nowLabel(),
          file,
          report,
          extras,
          cleanOutcome: null,
          warnings: report.warnings,
        });

        // Smart magic-byte auto-routing inside the unified 04 Tools workspace
        if (page === "tools") {
          const detectedCat: ToolCategory | null =
            report.file_type === "jpeg" || report.file_type === "png"
              ? "image"
              : report.file_type === "pdf"
                ? "pdf"
                : report.file_type === "docx"
                  ? "docs"
                  : report.file_type === "mp4" || report.file_type === "webm"
                    ? "video"
                    : report.file_type === "mp3" ||
                        report.file_type === "m4a" ||
                        report.file_type === "wav" ||
                        report.file_type === "flac" ||
                        report.file_type === "ogg"
                      ? "audio"
                      : report.file_type === "text"
                        ? "text"
                        : null;
          if (detectedCat && detectedCat !== toolCategory) {
            setToolCategory(detectedCat);
            setToolOption(
              detectedCat === "text" ? "text-pii-cleaner" : defaultOptionForCategory(detectedCat),
            );
            setExportMsg(`Detected ${fileTypeLabel(report.file_type)} — switched to ${detectedCat.toUpperCase()} tools.`);
          }
        }
      } catch (e) {
        if (seq !== fileOpSeqRef.current) return;
        setFileError(e instanceof Error ? e.message : "That file could not be read.");
      } finally {
        if (seq === fileOpSeqRef.current) setBusy("");
      }
    },
    [engine, engineError, engineVer, page, registerScan, toolCategory],
  );

  const handleToggleJoiners = useCallback(
    async (next: boolean) => {
      if (current?.kind !== "file" || !current.file) return;
      await handlePickFile(current.file, next);
    },
    [current, handlePickFile],
  );

  /* ---------------- Real Rust/Wasm Clean + Re-Scan Proof ---------------- */
  const handleClean = useCallback(
    async (options?: Partial<CleanOptions>) => {
      if (current?.kind !== "file" || !current.file) return;
      const seq = ++fileOpSeqRef.current;
      const targetFile = current.file;
      setFileError("");
      setBusy(`Cleaning and re-scanning a copy of ${targetFile.name}…`);
      try {
        const cleanRes = await engine.clean(targetFile, options);
        if (seq !== fileOpSeqRef.current) return;
        if (engine.engineVersion && !engineVer) setEngineVer(engine.engineVersion);
        const updated: Scan = {
          ...current,
          subtitle: `${fileTypeLabel(cleanRes.report.file_type)} · ${cleanRes.report.status ?? "ERROR"} · ${cleanRes.report.after.length} remaining`,
          cleanOutcome: {
            report: cleanRes.report,
            outputBytes: cleanRes.outputBytes,
            outputName: cleanRes.outputName,
          },
          warnings: cleanRes.report.warnings,
        };
        setCurrent(updated);
        setRecent((prev) => prev.map((s) => (s.localId === updated.localId ? updated : s)));
      } catch (e) {
        if (seq !== fileOpSeqRef.current) return;
        setFileError(e instanceof Error ? e.message : "Cleaning failed in the background worker.");
      } finally {
        if (seq === fileOpSeqRef.current) setBusy("");
      }
    },
    [current, engine, engineVer],
  );

  /* ---------------- Real Rust/Wasm Opt-In Metadata Edit + Re-Scan Proof ---------------- */
  const handleEdit = useCallback(
    async (patch: MetadataEditPatch) => {
      if (current?.kind !== "file" || !current.file) return;
      const seq = ++fileOpSeqRef.current;
      const targetFile = current.file;
      setFileError("");
      setBusy(`Writing & verifying edited metadata copy of ${targetFile.name}…`);
      try {
        const editRes = await engine.edit(targetFile, patch);
        if (seq !== fileOpSeqRef.current) return;
        if (engine.engineVersion && !engineVer) setEngineVer(engine.engineVersion);
        const updated: Scan = {
          ...current,
          subtitle: `${fileTypeLabel(editRes.report.file_type)} · EDITED · ${editRes.report.status ?? "ERROR"} · ${editRes.report.after.length} field(s)`,
          cleanOutcome: {
            report: editRes.report,
            outputBytes: editRes.outputBytes,
            outputName: editRes.outputName,
          },
          warnings: editRes.report.warnings,
        };
        setCurrent(updated);
        setRecent((prev) => prev.map((s) => (s.localId === updated.localId ? updated : s)));
      } catch (e) {
        if (seq !== fileOpSeqRef.current) return;
        setFileError(e instanceof Error ? e.message : "Editing failed in the background worker.");
      } finally {
        if (seq === fileOpSeqRef.current) setBusy("");
      }
    },
    [current, engine, engineVer],
  );

  const handleBackToInspection = useCallback(() => {
    setCurrent((prev) => (prev && prev.kind === "file" ? { ...prev, cleanOutcome: null } : prev));
  }, []);

  const resetFileWorkbench = useCallback(() => {
    fileOpSeqRef.current += 1;
    setBusy("");
    setPreviewUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
    setFileError("");
    setRemoveJoiners(false);
    setCurrent((prev) => (prev?.kind === "file" ? null : prev));
  }, []);

  const clearSession = useCallback(() => {
    setPreviewUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
    setCurrent(null);
    setRecent([]);
    setFileError("");
    setWebNotice("");
    setHtml("");
    setUrl("");
    setAiText("");
    setRemoveJoiners(false);
    setExportMsg("All session data cleared from memory.");
  }, []);

  /* ---------------- Offline AI & AI-Humanizer Audit (Rust Wasm) ---------------- */
  const handleAuditAi = useCallback(
    async (sourceText: string) => {
      if (!sourceText.trim()) return;
      setBusy("Auditing writing & AI-humanizer patterns in Rust WebAssembly…");
      try {
        const aiReport = await engine.auditAiText(sourceText);
        if (engine.engineVersion && !engineVer) setEngineVer(engine.engineVersion);
        const firstLine = sourceText.trim().split(/\r?\n/)[0]?.slice(0, 48) ?? "Pasted text";
        registerScan({
          localId: makeLocalId(),
          kind: "ai",
          title: firstLine.length >= 48 ? `${firstLine}…` : firstLine,
          subtitle: `AI ${aiReport.ai_score}/100 · Humanizer ${aiReport.humanizer_score}/100 · ${aiReport.findings.length} signal(s)`,
          at: nowLabel(),
          aiText: sourceText,
          aiReport,
          aiClean: null,
          warnings: aiReport.warnings,
        });
      } finally {
        setBusy("");
      }
    },
    [engine, engineVer, registerScan],
  );

  const handleCleanAi = useCallback(
    async (sourceText: string, opts: AiCleanOptions) => {
      if (!sourceText.trim()) return;
      setBusy("Cleaning AI tells & running second-pass re-audit in Rust WebAssembly…");
      try {
        const outcome = await engine.cleanAiText(sourceText, opts);
        if (engine.engineVersion && !engineVer) setEngineVer(engine.engineVersion);
        const firstLine = sourceText.trim().split(/\r?\n/)[0]?.slice(0, 48) ?? "Pasted text";
        const nextScan: Scan = {
          localId: current?.kind === "ai" ? current.localId : makeLocalId(),
          kind: "ai",
          title: firstLine.length >= 48 ? `${firstLine}…` : firstLine,
          subtitle: `Cleaned: AI ${outcome.before.ai_score}→${outcome.after.ai_score} · Humanizer ${outcome.before.humanizer_score}→${outcome.after.humanizer_score}`,
          at: nowLabel(),
          aiText: sourceText,
          aiReport: outcome.before,
          aiClean: outcome,
          warnings: outcome.after.warnings,
        };
        registerScan(nextScan);
      } finally {
        setBusy("");
      }
    },
    [current, engine, engineVer, registerScan],
  );

  const loadSampleAiHumanized = useCallback(async () => {
    const { SAMPLE_AI_HUMANIZED } = await import("./lib/fileSamples");
    setAiText(SAMPLE_AI_HUMANIZED);
    setToolCategory("text");
    setToolOption("text-ai-audit");
    if (page !== "tools") {
      handleRouteIntent("tools");
      navigate("tools");
    }
    await handleAuditAi(SAMPLE_AI_HUMANIZED);
  }, [handleAuditAi, handleRouteIntent, navigate, page]);

  const loadSampleAiRaw = useCallback(async () => {
    const { SAMPLE_AI_RAW } = await import("./lib/fileSamples");
    setAiText(SAMPLE_AI_RAW);
    setToolCategory("text");
    setToolOption("text-ai-audit");
    if (page !== "tools") {
      handleRouteIntent("tools");
      navigate("tools");
    }
    await handleAuditAi(SAMPLE_AI_RAW);
  }, [handleAuditAi, handleRouteIntent, navigate, page]);

  const clearAiAudit = useCallback(() => {
    setAiText("");
    setCurrent((prev) => (prev?.kind === "ai" ? null : prev));
  }, []);

  /* ---------------- Local HTML Markup Scraper (zero fetches) ---------------- */
  const runScrape = useCallback(
    async (sourceHtml: string, sourceUrl: string) => {
      const trimmedUrl = sourceUrl.trim();
      const { MAX_SCRAPER_HTML_BYTES, validatePublicHttpUrl } = await import("./lib/urlSafety");
      let validatedUrl = "";
      if (trimmedUrl) {
        const check = validatePublicHttpUrl(trimmedUrl);
        if (!check.ok) {
          setWebNotice(
            `${check.reason} MetScar never fetches URLs over the network — paste safe HTML source locally instead.`,
          );
          return false;
        }
        validatedUrl = check.normalized;
      }
      if (!sourceHtml.trim()) {
        setWebNotice(
          trimmedUrl
            ? "MetScar makes zero network requests and will not fetch external URLs. Open the page, copy its view-source HTML, and paste it here — or click Load sample page."
            : "Paste the page HTML source to inspect it locally, or click Load sample page.",
        );
        return false;
      }
      if (new TextEncoder().encode(sourceHtml).byteLength > MAX_SCRAPER_HTML_BYTES) {
        setWebNotice("Blocked: pasted HTML exceeds the 2 MB local markup inspection limit.");
        return false;
      }
      setWebNotice("");
      setBusy("Parsing HTML markup locally…");
      try {
        const { parseHtml } = await import("./lib/htmlScraper");
        const web = parseHtml(sourceHtml, validatedUrl);
        const warnings = web.checks.filter((c) => !c.ok).map((c) => `${c.label}: ${c.note}`);
        registerScan({
          localId: makeLocalId(),
          kind: "web",
          title: web.title || validatedUrl || "Untitled page",
          subtitle: `Metadata completeness ${web.score}% · ${web.og.length} OG · ${web.jsonLdCount} JSON-LD`,
          at: nowLabel(),
          web,
          warnings,
        });
        return true;
      } catch {
        setWebNotice("That markup could not be parsed. Check that you pasted valid HTML source.");
        return false;
      } finally {
        setBusy("");
      }
    },
    [registerScan],
  );

  /* ---------------- Offline Specimens ---------------- */
  const loadSampleHtml = useCallback(async () => {
    const { SAMPLE_HTML } = await import("./lib/htmlScraper");
    setHtml(SAMPLE_HTML);
    setUrl("https://fieldnotes.example/journal/printed-map");
    handleRouteIntent("scraper");
    navigate("scraper");
    return runScrape(SAMPLE_HTML, "https://fieldnotes.example/journal/printed-map");
  }, [handleRouteIntent, navigate, runScrape]);

  const loadSampleText = useCallback(async () => {
    const { SAMPLE_TEXT } = await import("./lib/fileSamples");
    if (page !== "home" && page !== "inspect" && page !== "cleaner") navigate("inspect");
    await handlePickFile(new File([SAMPLE_TEXT], "field-notes.txt", { type: "text/plain", lastModified: Date.now() }));
  }, [handlePickFile, navigate, page]);

  const loadSampleImage = useCallback(async () => {
    const { makeSamplePlantedPng } = await import("./lib/fileSamples");
    if (page !== "home" && page !== "inspect" && page !== "cleaner") navigate("inspect");
    const f = await makeSamplePlantedPng("north-ridge-plate.png", "image/png");
    await handlePickFile(f);
  }, [handlePickFile, navigate, page]);

  const loadMismatched = useCallback(async () => {
    const { makeSamplePlantedPng } = await import("./lib/fileSamples");
    if (page !== "home" && page !== "inspect" && page !== "cleaner") navigate("inspect");
    const f = await makeSamplePlantedPng("holiday-photo.jpg", "image/jpeg");
    await handlePickFile(f);
  }, [handlePickFile, navigate, page]);

  const reopenScan = useCallback(
    (scan: Scan) => {
      setCurrent(scan);
      if (scan.kind === "web" && scan.web) {
        setUrl(scan.web.url || "");
        navigate("scraper");
      } else if (scan.kind === "ai") {
        if (scan.aiText) setAiText(scan.aiText);
        setToolCategory("text");
        setToolOption("text-ai-audit");
        navigate("tools");
      } else {
        if (page !== "home" && page !== "inspect" && page !== "cleaner" && page !== "tools") {
          navigate("inspect");
        }
      }
    },
    [navigate, page],
  );

  const reportJson = useMemo(() => {
    if (!current) return "";
    if (current.kind === "file") {
      return JSON.stringify(
        {
          tool: "MetScar — Offline Rust/Wasm Metadata Inspector & Cleaner",
          engineVersion: engineVer || engine.engineVersion || "0.1.0",
          scannedAt: current.at,
          report: current.cleanOutcome?.report ?? current.report,
        },
        null,
        2,
      );
    }
    if (current.kind === "ai") {
      return JSON.stringify(
        {
          tool: "MetScar — Offline Rust/Wasm AI & Humanizer Pattern Audit",
          engineVersion: engineVer || engine.engineVersion || "0.1.0",
          scannedAt: current.at,
          audit: current.aiClean ?? current.aiReport,
        },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        tool: "MetScar — Local HTML Markup Audit",
        scannedAt: current.at,
        web: current.web,
        warnings: current.warnings,
      },
      null,
      2,
    );
  }, [current, engine, engineVer]);

  const downloadJson = useCallback(() => {
    if (!current || !reportJson) return;
    const blob = new Blob([reportJson], { type: "application/json" });
    const res = triggerBlobDownload(blob, `metscar-report-${current.kind}-${Date.now()}.json`);
    setExportMsg(res.ok ? "JSON report downloaded." : res.error);
  }, [current, reportJson]);

  const versionText = engineVer || engine.engineVersion;
  const activeFileReport = current?.kind === "file" ? (current.report ?? null) : null;
  const activeFileExtras = current?.kind === "file" ? (current.extras ?? null) : null;
  const activeCleanOutcome = current?.kind === "file" ? (current.cleanOutcome ?? null) : null;
  const activeFile = current?.kind === "file" ? (current.file ?? null) : null;

  return (
    <div
      data-safe-area-inset-root
      className="paper-grain min-h-screen overflow-x-clip bg-[var(--paper)] text-[var(--ink)]"
      style={{ boxSizing: "border-box", paddingTop: "var(--safe-area-inset-top)" }}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[90] focus:rounded-full focus:bg-[var(--ink)] focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-[var(--paper)]"
      >
        Skip to main content
      </a>

      {/* Non-blocking editorial intro veil */}
      {!bootGone && (
        <div
          aria-hidden="true"
          className={`pointer-events-none fixed inset-0 z-[80] flex flex-col items-center justify-center bg-[var(--paper)] pt-[max(1rem,var(--safe-area-inset-top))] transition-opacity duration-300 ${
            boot ? "opacity-100" : "opacity-0"
          }`}
        >
          <p className="flex items-center gap-2.5 text-[30px] font-extrabold tracking-[-0.03em]">
            <span className="relative flex h-9 w-9 items-center justify-center rounded-[11px] bg-[var(--ink)]">
              <span className="h-3 w-3 rounded-full border-2 border-[var(--paper)]" />
              <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[var(--vermilion)] ring-2 ring-[var(--paper)]" />
            </span>
            <span>
              Met<span className="serif-accent font-medium text-[var(--vermilion)]">Scar</span>
            </span>
          </p>
          <div className="mt-7 h-[2px] w-44 overflow-hidden rounded-full bg-[var(--line)]">
            <div className="boot-line h-full w-full bg-[var(--vermilion)]" />
          </div>
          <p className="mt-4 font-mono-d text-[10px] uppercase tracking-[0.22em] text-[var(--ink-3)]">
            Offline Rust WebAssembly · Zero uploads
          </p>
        </div>
      )}

      {/* Sticky Editorial Topbar — never collapses during page transitions */}
      <header
        data-safe-area-sticky-top
        className="sticky z-40 overflow-clip border-b border-[var(--line)] bg-[var(--paper)]/90 backdrop-blur-md"
        style={{ top: "var(--safe-area-inset-top)" }}
      >
        <div className="mx-auto flex max-w-[1440px] items-center gap-x-4 px-4 py-3.5 sm:px-6 xl:gap-x-6">
          <button
            ref={(el) => registerNavElement("home", el)}
            type="button"
            onClick={(e) => navigate("home", e.currentTarget)}
            aria-label="MetScar — home"
            className="flex shrink-0 items-center gap-2.5 text-[21px] font-extrabold tracking-[-0.03em]"
          >
            <span
              aria-hidden="true"
              className="relative flex h-7 w-7 items-center justify-center rounded-[9px] bg-[var(--ink)]"
            >
              <span className="h-2.5 w-2.5 rounded-full border-2 border-[var(--paper)]" />
              <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[var(--vermilion)] ring-2 ring-[var(--paper)]" />
            </span>
            <span>
              Met<span className="serif-accent font-medium text-[var(--vermilion)]">Scar</span>
            </span>
          </button>

          <nav
            ref={navTrackRef}
            className="relative hidden items-center gap-x-3.5 font-mono-d text-[clamp(13.5px,1.38vw,17px)] font-semibold uppercase tracking-[0.025em] lg:flex xl:gap-x-5"
            aria-label="Primary"
          >
            <span
              ref={navBarRef}
              aria-hidden="true"
              className="nav-glide-bar"
              style={{
                width: navBar.width,
                transform: `translate3d(${navBar.left}px, 0, 0)`,
                opacity: navBar.visible ? 1 : 0,
              }}
            />
            {PAGES.slice(1).map((p, i) => (
              <button
                key={p.id}
                ref={(el) => {
                  navBtnRefs.current[i] = el;
                  registerNavElement(p.id, el);
                }}
                type="button"
                onPointerEnter={() => handleRouteIntent(p.id)}
                onFocus={() => handleRouteIntent(p.id)}
                onClick={(e) => navigate(p.id, e.currentTarget)}
                aria-current={activeNavPage === p.id ? "page" : undefined}
                className={`relative shrink-0 whitespace-nowrap py-1.5 transition-colors duration-200 ${
                  activeNavPage === p.id ? "text-[var(--accent-ink)]" : "text-[var(--ink)] hover:text-[var(--accent-ink)]"
                }`}
              >
                <span aria-hidden="true" className="mr-1.5 text-[clamp(11.5px,1.15vw,14.5px)] text-[var(--ink-3)]">
                  {p.num}
                </span>
                {p.name}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2.5">
            <button
              ref={menuBtnRef}
              type="button"
              aria-label="Open menu"
              aria-expanded={menuOpen}
              onClick={(e) => {
                setMenuOrigin(`${e.clientX}px ${e.clientY}px`);
                setMenuOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3.5 py-2 text-[12.5px] font-bold lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" /> Menu
            </button>

            <ThemeToggleSwitch theme={theme} onToggle={onToggleTheme} />
          </div>
        </div>
        {navTick > 0 && <div key={navTick} aria-hidden="true" className="header-sweep" />}
      </header>

      {/* Mobile Editorial Full-Screen Menu */}
      {menuOpen && (
        <div
          className="menu-in origin-in fixed inset-0 z-50 overflow-y-auto bg-[var(--paper)] pt-[max(1rem,var(--safe-area-inset-top))] text-[var(--ink)]"
          style={{ transformOrigin: menuOrigin }}
          role="dialog"
          aria-modal="true"
          aria-label="Site menu"
        >
          <div className="mx-auto flex min-h-full max-w-[1220px] flex-col px-5 pb-10 sm:px-8">
            <div className="flex items-center justify-between py-3">
              <span className="flex items-center gap-2.5 text-[19px] font-extrabold tracking-[-0.03em]">
                <span
                  aria-hidden="true"
                  className="relative flex h-7 w-7 items-center justify-center rounded-[9px] bg-[var(--ink)]"
                >
                  <span className="h-2.5 w-2.5 rounded-full border-2 border-[var(--paper)]" />
                  <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[var(--vermilion)] ring-2 ring-[var(--paper)]" />
                </span>
                <span>
                  Met<span className="serif-accent font-medium text-[var(--vermilion)]">Scar</span>
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  requestAnimationFrame(() => menuBtnRef.current?.focus());
                }}
                aria-label="Close menu"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-2 text-[12.5px] font-bold"
              >
                <X className="h-4 w-4" aria-hidden="true" /> Close
              </button>
            </div>
            <nav aria-label="Pages" className="mt-8 flex-1">
              {PAGES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={(e) => navigate(p.id, e.currentTarget)}
                  aria-current={activeNavPage === p.id ? "page" : undefined}
                  className="group flex w-full items-baseline gap-5 border-b border-[var(--line)] py-4 text-left last:border-b-0"
                >
                  <span className="font-mono-d text-[12px] font-semibold text-[var(--vermilion)]">{p.num}</span>
                  <span
                    className={`font-serif-d flex-1 text-[clamp(2rem,8vw,3.2rem)] font-bold leading-none ${
                      activeNavPage === p.id ? "text-[var(--vermilion)]" : ""
                    }`}
                  >
                    {p.name}
                  </span>
                  <span className="hidden font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--ink-3)] sm:block">
                    {p.sub}
                  </span>
                </button>
              ))}
            </nav>
            <p className="mt-10 font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--ink-3)]">
              MetScar — Offline Rust WebAssembly Engine · Nothing uploaded
            </p>
          </div>
        </div>
      )}

      <div ref={stageRef}>
      <main id="main-content" className="mx-auto max-w-[1220px] px-5 sm:px-8">
        {engineError && (
          <div
            role="alert"
            data-testid="engine-load-error"
            className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--bad)] bg-[var(--tint-bad)] px-5 py-4 text-[13.5px] text-[var(--ink)]"
          >
            <span className="flex items-center gap-2.5 text-[var(--bad)]">
              <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{engineError}</span>
            </span>
            <button
              type="button"
              onClick={retryEngine}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 py-2 text-[12px] font-bold text-[var(--paper)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Retry engine
            </button>
          </div>
        )}

        {page === "home" && (
          <div>
            <section className="relative pb-14 pt-14 text-center sm:pt-24">
              <div aria-hidden="true" className="dot-grid pointer-events-none absolute -inset-x-8 -top-16 h-[460px]" />
              <div className="relative">
                <h1 className="font-serif-d mx-auto max-w-[14ch] text-[clamp(3.1rem,8.8vw,6.8rem)] font-bold leading-[0.96]">
                  <span data-fountain-item className="block">
                    What is hiding in
                  </span>
                  <span data-fountain-item className="block">
                    this file, <em className="text-[var(--accent-ink)]">exactly</em>
                    <span className="text-[var(--vermilion)]">?</span>
                  </span>
                </h1>
                <p
                  data-fountain-item
                  className="mx-auto mt-6 max-w-[62ch] text-[16.5px] leading-[1.7] text-[var(--ink-2)]"
                >
                  MetScar X-Rays 12 formats — JPEG, PNG, PDF, DOCX, TXT, MP3, M4A, WAV, FLAC, OGG/Opus,
                  MP4/MOV/M4V, and WebM/MKV — strictly inside your browser, strips hidden metadata into a new
                  copy, and re-scans every output before offering a download.
                </p>
                <div className="mt-8 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  data-magnetic
                  data-fountain-item
                  onPointerEnter={() => handleRouteIntent("inspect")}
                  onFocus={() => handleRouteIntent("inspect")}
                  onClick={(e) => navigate("inspect", e.currentTarget)}
                  className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-7 py-4 text-[14px] font-bold text-[var(--paper)] shadow-[var(--shadow-soft)]"
                >
                  Inspect a file <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-fountain-item
                  onPointerEnter={() => handleRouteIntent("cleaner")}
                  onFocus={() => handleRouteIntent("cleaner")}
                  onClick={(e) => navigate("cleaner", e.currentTarget)}
                  className="btn-fill btn-ink inline-flex items-center gap-2 border border-[var(--line-strong)] bg-[var(--surface)] px-7 py-[15px] text-[14px] font-bold"
                >
                  Open Cleaner
                </button>
                </div>
              </div>
              <dl className="relative mx-auto mt-14 grid max-w-[880px] grid-cols-2 gap-x-6 gap-y-6 text-left font-mono-d lg:grid-cols-4">
                {[
                  ["01 / Formats", "12 formats · JPEG, PNG, PDF, DOCX, Audio, Video & TXT"],
                  ["02 / Engine", "Pure Rust in a Web Worker"],
                  ["03 / Proof", "Re-scanned before download"],
                  ["04 / Uploads", "None. 0 bytes leave this tab"],
                ].map(([k, v]) => (
                  <div key={k} data-fountain-item>
                    <dt className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--accent-ink)]">{k}</dt>
                    <dd className="mt-2 text-[12.5px] leading-snug">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>

            {/* Live Instrument Window with Floating Parallax Cards (rAF + CSS custom properties, 0 React re-renders) */}
            <section
              ref={parallaxSectionRef}
              className="relative pb-24"
              onPointerMove={handleParallaxMove}
              onPointerLeave={handleParallaxLeave}
            >
              {!current && (
                <>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -left-10 top-24 z-20 hidden 2xl:block"
                    style={{
                      transform:
                        "perspective(700px) translate(calc(var(--par-x, 0) * -14px), calc(var(--par-y, 0) * -10px)) rotateX(calc(var(--par-y, 0) * -7deg)) rotateY(calc(var(--par-x, 0) * 7deg))",
                      transition: "transform .4s cubic-bezier(.22,1,.36,1)",
                    }}
                  >
                    <div className="float-drift rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3 shadow-[var(--shadow-lift)]">
                      <p className="flex items-center gap-1.5 text-[12px] font-bold text-[var(--good)]">
                        <Check className="h-3.5 w-3.5" aria-hidden="true" /> Re-scan verified
                      </p>
                      <p className="mt-1 font-mono-d text-[10px] text-[var(--ink-3)]">name.clean.ext</p>
                    </div>
                  </div>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-10 top-64 z-20 hidden 2xl:block"
                    style={{
                      transform:
                        "perspective(700px) translate(calc(var(--par-x, 0) * 18px), calc(var(--par-y, 0) * 12px)) rotateX(calc(var(--par-y, 0) * -7deg)) rotateY(calc(var(--par-x, 0) * 7deg))",
                      transition: "transform .4s cubic-bezier(.22,1,.36,1)",
                    }}
                  >
                    <div className="float-drift-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3 shadow-[var(--shadow-lift)]">
                      <p className="font-mono-d text-[10px] uppercase tracking-wider text-[var(--ink-3)]">
                        Network sent
                      </p>
                      <p className="mt-1 text-[22px] font-bold leading-none tracking-[-0.03em]">
                        0<span className="text-[13px] text-[var(--ink-3)]"> bytes</span>
                      </p>
                    </div>
                  </div>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -left-8 bottom-40 z-20 hidden 2xl:block"
                    style={{
                      transform:
                        "perspective(700px) translate(calc(var(--par-x, 0) * 10px), calc(var(--par-y, 0) * -14px)) rotateX(calc(var(--par-y, 0) * 6deg)) rotateY(calc(var(--par-x, 0) * -6deg))",
                      transition: "transform .4s cubic-bezier(.22,1,.36,1)",
                    }}
                  >
                    <div className="float-drift-2 flex gap-1.5 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3 shadow-[var(--shadow-lift)]">
                      {["#ECE5D3", "#B34A1F", "#2E5E3A", "#171512"].map((c) => (
                        <span
                          key={c}
                          className="h-7 w-7 rounded-lg border border-[var(--line)]"
                          style={{ background: c }}
                        />
                      ))}
                    </div>
                  </div>
                </>
              )}

              <div
                data-fountain-item
                className="overflow-hidden rounded-[32px] border border-[var(--line)] bg-[var(--surface)] shadow-[var(--shadow-lift)]"
              >
                <div className="flex items-center gap-3 border-b border-[var(--line)] bg-[var(--paper)] px-5 py-3.5">
                  <span className="flex gap-1.5" aria-hidden="true">
                    <span className="h-2.5 w-2.5 rounded-full bg-[var(--line-strong)]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[var(--line-strong)]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[var(--vermilion)]" />
                  </span>
                  <span className="rounded-full border border-[var(--line)] bg-[var(--surface)] px-4 py-1 font-mono-d text-[11px] text-[var(--ink-2)]">
                    metscar — local rust wasm workbench
                  </span>
                  <span className="ml-auto hidden font-mono-d text-[10px] uppercase tracking-[0.16em] text-[var(--ink-3)] sm:block">
                    Live offline tool
                  </span>
                </div>
                <div className="grid gap-12 p-5 sm:p-8 lg:grid-cols-12 lg:gap-0">
                  <div className="relative min-w-0 lg:col-span-7 lg:pr-10">
                    {activeFileReport || activeCleanOutcome ? (
                      <RouteErrorBoundary
                        resetKey="home-workbench"
                        label="file workbench"
                        onRetry={() => FILE_WORKBENCH_ENTRY.resetCache()}
                      >
                        <Suspense fallback={<RouteSkeletonFallback label="Loading file workbench" />}>
                          {(() => {
                            const Workbench = FILE_WORKBENCH_ENTRY.getResolved() ?? FILE_WORKBENCH_ENTRY.Lazy;
                            return (
                              <Workbench
                                mode="combined"
                                file={activeFile}
                                report={activeFileReport}
                                extras={activeFileExtras}
                                cleanOutcome={activeCleanOutcome}
                                previewUrl={previewUrl}
                                dragging={dragging}
                                setDragging={setDragging}
                                busy={busy}
                                fileError={fileError}
                                removeJoiners={removeJoiners}
                                copied={copied}
                                setCopied={setCopied}
                                onPickFile={(f) => void handlePickFile(f)}
                                onToggleJoiners={(next) => void handleToggleJoiners(next)}
                                onClean={(opts) => void handleClean(opts)}
                                onBackToInspection={handleBackToInspection}
                                onReset={resetFileWorkbench}
                                onOpenCleaner={(el) => navigate("cleaner", el)}
                                onOpenInspect={(el) => navigate("inspect", el)}
                              />
                            );
                          })()}
                        </Suspense>
                      </RouteErrorBoundary>
                    ) : (
                      <HomeDropzoneCard
                        dragging={dragging}
                        setDragging={setDragging}
                        busy={busy}
                        fileError={fileError}
                        onPickFile={(f) => void handlePickFile(f)}
                        onIntent={handleHomeDropzoneIntent}
                      />
                    )}
                    <div className="mt-14">
                      <Label>Offline specimens</Label>
                      <div className="mt-4">
                        <SamplesList
                          onSampleImage={loadSampleImage}
                          onMismatched={loadMismatched}
                          onSampleText={loadSampleText}
                          onSampleHtml={loadSampleHtml}
                          onSampleAiHumanized={loadSampleAiHumanized}
                        />
                      </div>
                    </div>
                  </div>
                  <aside className="min-w-0 lg:col-span-5 lg:border-l lg:border-[var(--line)] lg:pl-10">
                    <div className="space-y-8 lg:sticky" style={{ top: "calc(var(--safe-area-inset-top) + 104px)" }}>
                      <InspectorCard
                        current={current}
                        busy={busy}
                        copied={copied}
                        setCopied={setCopied}
                        exportMsg={exportMsg}
                        setExportMsg={setExportMsg}
                        reportJson={reportJson}
                        downloadJson={downloadJson}
                      />
                      <RecentCard
                        recent={recent}
                        currentId={current?.localId}
                        onReopen={reopenScan}
                        onClearSession={clearSession}
                      />
                    </div>
                  </aside>
                </div>
              </div>
            </section>
          </div>
        )}

        {page !== "home" && (
          <RouteErrorBoundary
            resetKey={page}
            label={PAGES.find((p) => p.id === page)?.name ?? page}
            onRetry={() => resetRouteCache(page)}
          >
            <Suspense
              fallback={<RouteSkeletonFallback label={`Loading ${PAGES.find((p) => p.id === page)?.name ?? page}`} />}
            >
              {page === "inspect" &&
                (() => {
                  const InspectComp = ROUTE_ENTRIES.inspect.getResolved() ?? ROUTE_ENTRIES.inspect.Lazy;
                  return (
                    <InspectComp
                      navigate={navigate}
                      onPrefetchRoute={handleRouteIntent}
                      file={activeFile}
                      report={activeFileReport}
                      extras={activeFileExtras}
                      cleanOutcome={activeCleanOutcome}
                      previewUrl={previewUrl}
                      dragging={dragging}
                      setDragging={setDragging}
                      busy={busy}
                      fileError={fileError}
                      removeJoiners={removeJoiners}
                      copied={copied}
                      setCopied={setCopied}
                      onPickFile={(f) => void handlePickFile(f)}
                      onToggleJoiners={(next) => void handleToggleJoiners(next)}
                      onClean={(opts) => void handleClean(opts)}
                      onBackToInspection={handleBackToInspection}
                      onReset={resetFileWorkbench}
                      onSampleImage={loadSampleImage}
                      onMismatched={loadMismatched}
                      onSampleText={loadSampleText}
                      onSampleHtml={loadSampleHtml}
                      current={current}
                      recent={recent}
                      exportMsg={exportMsg}
                      setExportMsg={setExportMsg}
                      reportJson={reportJson}
                      downloadJson={downloadJson}
                      onReopenScan={reopenScan}
                      onClearSession={clearSession}
                    />
                  );
                })()}

              {page === "cleaner" &&
                (() => {
                  const CleanerComp = ROUTE_ENTRIES.cleaner.getResolved() ?? ROUTE_ENTRIES.cleaner.Lazy;
                  return (
                    <CleanerComp
                      navigate={navigate}
                      onPrefetchRoute={handleRouteIntent}
                      file={activeFile}
                      report={activeFileReport}
                      extras={activeFileExtras}
                      cleanOutcome={activeCleanOutcome}
                      previewUrl={previewUrl}
                      dragging={dragging}
                      setDragging={setDragging}
                      busy={busy}
                      fileError={fileError}
                      removeJoiners={removeJoiners}
                      copied={copied}
                      setCopied={setCopied}
                      onPickFile={(f) => void handlePickFile(f)}
                      onToggleJoiners={(next) => void handleToggleJoiners(next)}
                      onClean={(opts) => void handleClean(opts)}
                      onBackToInspection={handleBackToInspection}
                      onReset={resetFileWorkbench}
                      onSampleImage={loadSampleImage}
                      onMismatched={loadMismatched}
                      onSampleText={loadSampleText}
                      onSampleHtml={loadSampleHtml}
                      current={current}
                      recent={recent}
                      exportMsg={exportMsg}
                      setExportMsg={setExportMsg}
                      reportJson={reportJson}
                      downloadJson={downloadJson}
                      onReopenScan={reopenScan}
                      onClearSession={clearSession}
                    />
                  );
                })()}

              {page === "scraper" &&
                (() => {
                  const ScraperComp = ROUTE_ENTRIES.scraper.getResolved() ?? ROUTE_ENTRIES.scraper.Lazy;
                  return (
                    <ScraperComp
                      navigate={navigate}
                      web={current?.kind === "web" ? current.web : undefined}
                      url={url}
                      setUrl={setUrl}
                      html={html}
                      setHtml={setHtml}
                      webNotice={webNotice}
                      setWebNotice={setWebNotice}
                      busy={busy}
                      onScrape={runScrape}
                      onLoadSampleHtml={loadSampleHtml}
                      current={current}
                      recent={recent}
                      copied={copied}
                      setCopied={setCopied}
                      exportMsg={exportMsg}
                      setExportMsg={setExportMsg}
                      reportJson={reportJson}
                      downloadJson={downloadJson}
                      onReopenScan={reopenScan}
                      onClearSession={clearSession}
                    />
                  );
                })()}

              {page === "tools" &&
                (() => {
                  const ToolsComp = ROUTE_ENTRIES.tools.getResolved() ?? ROUTE_ENTRIES.tools.Lazy;
                  return (
                    <ToolsComp
                      category={toolCategory}
                      option={toolOption}
                      onSelectCategory={setToolCategory}
                      onSelectOption={setToolOption}
                      navigate={navigate}
                      file={activeFile}
                      report={activeFileReport}
                      extras={activeFileExtras}
                      cleanOutcome={activeCleanOutcome}
                      previewUrl={previewUrl}
                      dragging={dragging}
                      setDragging={setDragging}
                      busy={busy}
                      fileError={fileError}
                      removeJoiners={removeJoiners}
                      copied={copied}
                      setCopied={setCopied}
                      onPickFile={(f) => void handlePickFile(f)}
                      onToggleJoiners={(next) => void handleToggleJoiners(next)}
                      onClean={(opts) => void handleClean(opts)}
                      onEdit={(patch) => void handleEdit(patch)}
                      onBackToInspection={handleBackToInspection}
                      onResetFile={resetFileWorkbench}
                      aiText={aiText}
                      setAiText={setAiText}
                      aiReport={current?.kind === "ai" ? current.aiReport : undefined}
                      aiClean={current?.kind === "ai" ? current.aiClean : undefined}
                      aiOptions={aiOptions}
                      setAiOptions={setAiOptions}
                      onAuditAi={handleAuditAi}
                      onCleanAi={handleCleanAi}
                      onLoadAiHumanized={loadSampleAiHumanized}
                      onLoadAiRaw={loadSampleAiRaw}
                      onClearAi={clearAiAudit}
                      current={current}
                      recent={recent}
                      exportMsg={exportMsg}
                      setExportMsg={setExportMsg}
                      reportJson={reportJson}
                      downloadJson={downloadJson}
                      onReopenScan={reopenScan}
                      onClearSession={clearSession}
                    />
                  );
                })()}

              {page === "api" &&
                (() => {
                  const ApiComp = ROUTE_ENTRIES.api.getResolved() ?? ROUTE_ENTRIES.api.Lazy;
                  return <ApiComp version={versionText} />;
                })()}

              {page === "engine" &&
                (() => {
                  const EngineComp = ROUTE_ENTRIES.engine.getResolved() ?? ROUTE_ENTRIES.engine.Lazy;
                  return <EngineComp navigate={navigate} version={versionText} />;
                })()}

              {page === "docs" &&
                (() => {
                  const DocsComp = ROUTE_ENTRIES.docs.getResolved() ?? ROUTE_ENTRIES.docs.Lazy;
                  return <DocsComp activeTab={docsTab} onChangeTab={setDocsTab} navigate={navigate} />;
                })()}
            </Suspense>
          </RouteErrorBoundary>
        )}
      </main>

      {page === "home" && (
        <>
          <div className="mx-auto max-w-[1220px] px-5 sm:px-8">
            <FormatStrip />
            <ProjectOverviewGrid navigate={navigate} />
            <ToolsSuiteDirectory onOpenTool={openTool} />
            <Showcase navigate={navigate} />
            <Bento navigate={navigate} />
            <Workflow />
            <EngineTeaser navigate={navigate} />
          </div>

          <section className="mx-auto grid max-w-[1220px] gap-14 border-t border-[var(--line)] px-5 py-24 sm:px-8 lg:grid-cols-2">
            <div className="reveal">
              <Label>Privacy guarantee</Label>
              <p className="font-serif-d mt-4 text-[clamp(2rem,4.5vw,3.1rem)] font-bold leading-[1.08]">
                Free &amp; local forever.
                <br />
                <em className="italic">No server</em> to trust.
              </p>
              <p className="mt-5 max-w-[48ch] text-[15px] leading-[1.8] text-[var(--ink-2)]">
                Because MetScar runs as pure Rust WebAssembly inside your tab, you can switch off Wi-Fi or turn on
                airplane mode after loading the page and clean every file with zero network traffic.
              </p>
              <button
                type="button"
                onClick={(e) => openDocs("how", e.currentTarget)}
                className="btn-fill mt-8 inline-flex items-center gap-2 bg-[var(--ink)] px-6 py-3.5 text-[13px] font-bold text-[var(--paper)]"
              >
                How it works &amp; limits <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="reveal">
              <Label>Questions</Label>
              <div className="mt-4">
                <Faq items={FAQ_ITEMS.slice(0, 3)} open={homeFaq} setOpen={setHomeFaq} />
              </div>
              <button
                type="button"
                onClick={(e) => openDocs("how", e.currentTarget)}
                className="mt-5 inline-flex items-center gap-1.5 text-[13px] font-bold text-[var(--accent-ink)] underline underline-offset-4"
              >
                All limits, stated plainly <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </section>

          <Manifesto navigate={navigate} />
        </>
      )}

      <footer className="overflow-hidden border-t border-[var(--line)] bg-[var(--paper)]">
        <div className="mx-auto max-w-[1220px] px-5 pt-16 sm:px-8">
          <div className="grid gap-12 border-b border-[var(--line)] pb-14 md:grid-cols-12">
            <div className="md:col-span-4">
              <p className="flex items-center gap-2.5 text-[20px] font-extrabold tracking-[-0.03em]">
                <span
                  aria-hidden="true"
                  className="relative flex h-7 w-7 items-center justify-center rounded-[9px] bg-[var(--ink)]"
                >
                  <span className="h-2.5 w-2.5 rounded-full border-2 border-[var(--paper)]" />
                  <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[var(--vermilion)] ring-2 ring-[var(--paper)]" />
                </span>
                <span>
                  Met<span className="serif-accent font-medium text-[var(--vermilion)]">Scar</span>
                </span>
              </p>
              <p className="mt-4 max-w-[36ch] text-[13.5px] leading-[1.8] text-[var(--ink-2)]">
                Offline File X-Ray &amp; Metadata Cleaner powered by Rust + WebAssembly. Files never leave your device.
                No cookies, browser storage, analytics or uploads.
              </p>
              <p className="mt-5 font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--ink-3)]">
                {versionText ? `Engine v${versionText}` : "Local Rust/Wasm engine · Loads on demand"}
              </p>
            </div>
            <nav aria-label="Sitemap" className="md:col-span-5">
              <Label>Sitemap</Label>
              <div className="mt-4 grid grid-cols-2 gap-x-8">
                {PAGES.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={(e) => navigate(p.id, e.currentTarget)}
                    className={`flex items-baseline gap-2.5 py-2 text-left text-[14px] font-medium hover:text-[var(--vermilion)] ${
                      activeNavPage === p.id ? "text-[var(--vermilion)]" : ""
                    }`}
                  >
                    <span aria-hidden="true" className="font-mono-d text-[10px] text-[var(--ink-3)]">
                      {p.num}
                    </span>
                    {p.name}
                  </button>
                ))}
              </div>
            </nav>
            <div className="md:col-span-3">
              <Label>Offline specimens</Label>
              <div className="mt-4 flex flex-col items-start">
                <button
                  type="button"
                  onClick={() => void loadSampleImage()}
                  className="py-2 text-left text-[14px] font-medium hover:text-[var(--vermilion)]"
                >
                  Planted PNG specimen
                </button>
                <button
                  type="button"
                  onClick={() => void loadMismatched()}
                  className="py-2 text-left text-[14px] font-medium hover:text-[var(--vermilion)]"
                >
                  The lying .jpg
                </button>
                <button
                  type="button"
                  onClick={() => void loadSampleText()}
                  className="py-2 text-left text-[14px] font-medium hover:text-[var(--vermilion)]"
                >
                  Field notes .txt
                </button>
                <button
                  type="button"
                  onClick={loadSampleHtml}
                  className="py-2 text-left text-[14px] font-medium hover:text-[var(--vermilion)]"
                >
                  Sample HTML page
                </button>
                <button
                  type="button"
                  onClick={() => void loadSampleAiHumanized()}
                  className="py-2 text-left text-[14px] font-medium hover:text-[var(--vermilion)]"
                >
                  AI-humanized text
                </button>
              </div>
            </div>
          </div>
          <p
            aria-hidden="true"
            className="mt-10 select-none text-center text-[clamp(3rem,12.5vw,10.5rem)] font-extrabold leading-[0.85] tracking-[-0.04em] text-[var(--ink)]/10"
          >
            Met<span className="serif-accent font-medium text-[var(--vermilion)]/35">Scar</span>
          </p>
          <div className="flex flex-wrap justify-between gap-2 border-t border-[var(--line)] py-6 font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--ink-3)]">
            <span>MetScar — read the bytes, verify the copy</span>
            <span>{versionText ? `Engine v${versionText} · Zero uploads` : "Zero uploads"}</span>
          </div>
        </div>
      </footer>
      </div>

      {(copied || exportMsg) && (
        <div
          role="status"
          className="toast-in fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-full bg-[var(--dark)] px-5 py-3 text-[13px] font-semibold text-[var(--cream)] shadow-[var(--shadow-lift)]"
        >
          <Check className="h-4 w-4 text-[var(--vermilion)]" aria-hidden="true" /> {exportMsg || "Copied to clipboard"}
        </div>
      )}
    </div>
  );
}
export default App;
