import type { FileWorkbenchProps } from "../components/FileWorkbench";
import type { CleanerPageProps } from "../pages/CleanerPage";
import type { InspectPageProps } from "../pages/InspectPage";
import type { NotFoundPageProps } from "../pages/NotFoundPage";
import type { ScraperPageProps } from "../pages/ScraperPage";
import type { ToolsWorkspaceProps } from "../pages/ToolsWorkspacePage";
import type { DocsTab, Page } from "./editorial";
import { createLazyEntry, shouldPrewarmEngineForRoute } from "./routePrefetch";

export { createLazyEntry, shouldPrewarmEngineForRoute };

/** Central route import map — shared by React.lazy rendering and intent prefetching. */
export const ROUTE_ENTRIES = {
  inspect: createLazyEntry<InspectPageProps>(() => import("../pages/InspectPage")),
  cleaner: createLazyEntry<CleanerPageProps>(() => import("../pages/CleanerPage")),
  scraper: createLazyEntry<ScraperPageProps>(() => import("../pages/ScraperPage")),
  tools: createLazyEntry<ToolsWorkspaceProps>(() => import("../pages/ToolsWorkspacePage")),
  api: createLazyEntry<{ version: string }>(() => import("../pages/ApiPage")),
  engine: createLazyEntry<{ navigate: (p: Page, sourceEl?: HTMLElement | null) => void; version: string }>(
    () => import("../pages/EngineCliPage"),
  ),
  docs: createLazyEntry<{
    activeTab: DocsTab;
    onChangeTab: (tab: DocsTab) => void;
    navigate: (p: Page, sourceEl?: HTMLElement | null) => void;
  }>(() => import("../pages/UnifiedDocsPage")),
  "not-found": createLazyEntry<NotFoundPageProps>(() => import("../pages/NotFoundPage")),
} as const;

/** Central docs-tab import map — keeps Guides, HowItWorks, and Reference in separate chunks. */
export const DOCS_TAB_ENTRIES = {
  guides: createLazyEntry<{ navigate: (p: Page, sourceEl?: HTMLElement | null) => void; embedded?: boolean }>(
    () => import("../pages/GuidesPage"),
  ),
  how: createLazyEntry<{ navigate: (p: Page, sourceEl?: HTMLElement | null) => void; embedded?: boolean }>(
    () => import("../pages/HowItWorksPage"),
  ),
  reference: createLazyEntry<{ embedded?: boolean }>(() => import("../pages/ReferencePage")),
} as const;

/** Lazy FileWorkbench chunk used on Home only after the user drops/picks a file or hovers intent. */
export const FILE_WORKBENCH_ENTRY = createLazyEntry<FileWorkbenchProps>(() => import("../components/FileWorkbench"));

export function prefetchRoute(page: Page): Promise<unknown> | null {
  if (page === "home") return null;
  const entry = ROUTE_ENTRIES[page];
  const p = entry.load();
  if (page === "docs") {
    void DOCS_TAB_ENTRIES.guides.load().catch(() => undefined);
  }
  if (page === "inspect" || page === "cleaner" || page === "tools") {
    void import("./fileSamples").catch(() => undefined);
  }
  return p.catch(() => undefined);
}

export function prefetchDocsTab(tab: DocsTab): Promise<unknown> {
  return DOCS_TAB_ENTRIES[tab].load().catch(() => undefined);
}

export function prefetchFileWorkbench(): Promise<unknown> {
  void import("./fileSamples").catch(() => undefined);
  return FILE_WORKBENCH_ENTRY.load().catch(() => undefined);
}

export function resetRouteCache(page: Page): void {
  if (page === "home") return;
  ROUTE_ENTRIES[page].resetCache();
}
