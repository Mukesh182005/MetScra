import { Suspense, useEffect } from "react";
import { GlideTabs, PageHero } from "../components/EditorialUI";
import { RouteErrorBoundary, RouteSkeletonFallback } from "../components/RouteBoundary";
import type { DocsTab, Page } from "../lib/editorial";
import { DOCS_TAB_ENTRIES, prefetchDocsTab } from "../lib/routeRegistry";

type NavFn = (p: Page, sourceEl?: HTMLElement | null) => void;

export function UnifiedDocsPage({
  activeTab,
  onChangeTab,
  navigate,
}: {
  activeTab: DocsTab;
  onChangeTab: (tab: DocsTab) => void;
  navigate: NavFn;
}) {
  useEffect(() => {
    void prefetchDocsTab(activeTab);
  }, [activeTab]);

  const renderTabPanel = () => {
    if (activeTab === "guides") {
      const Resolved = DOCS_TAB_ENTRIES.guides.getResolved();
      const Comp = Resolved ?? DOCS_TAB_ENTRIES.guides.Lazy;
      return <Comp navigate={navigate} embedded />;
    }
    if (activeTab === "how") {
      const Resolved = DOCS_TAB_ENTRIES.how.getResolved();
      const Comp = Resolved ?? DOCS_TAB_ENTRIES.how.Lazy;
      return <Comp navigate={navigate} embedded />;
    }
    const Resolved = DOCS_TAB_ENTRIES.reference.getResolved();
    const Comp = Resolved ?? DOCS_TAB_ENTRIES.reference.Lazy;
    return <Comp embedded />;
  };

  return (
    <div>
      <PageHero
        num="07"
        kicker="Guides, Architecture & Reference"
        title={
          <>
            Guides &amp; <em className="italic">Docs</em>
            <span className="text-[var(--vermilion)]">.</span>
          </>
        }
        lede="Field notes on metadata privacy, how our local Rust WebAssembly pipeline works (with honest limits), and the complete magic-byte signature index — all in one place."
        right={
          <div className="mt-6">
            <GlideTabs
              ariaLabel="Documentation section"
              semantics="tab"
              value={activeTab}
              options={[
                { id: "guides", label: "Field Guides" },
                { id: "how", label: "How it works" },
                { id: "reference", label: "Signatures" },
              ]}
              onOptionIntent={(id) => void prefetchDocsTab(id as DocsTab)}
              onChange={(id) => {
                const next = id as DocsTab;
                void prefetchDocsTab(next);
                onChangeTab(next);
              }}
              btnClassName="px-3.5 py-2.5 text-[12px]"
            />
            <p className="mt-4 font-mono-d text-[11px] uppercase tracking-[0.16em] text-[var(--ink-3)]">
              Unified knowledge hub · Zero uploads
            </p>
          </div>
        }
      />

      <div key={activeTab} className="tab-panel">
        <RouteErrorBoundary
          resetKey={activeTab}
          label={`${activeTab} documentation`}
          onRetry={() => DOCS_TAB_ENTRIES[activeTab].resetCache()}
        >
          <Suspense fallback={<RouteSkeletonFallback label={`Loading ${activeTab}`} />}>{renderTabPanel()}</Suspense>
        </RouteErrorBoundary>
      </div>
    </div>
  );
}

export default UnifiedDocsPage;
