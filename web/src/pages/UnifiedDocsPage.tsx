import { GlideTabs, PageHero } from "../components/EditorialUI";
import type { DocsTab, Page } from "../lib/editorial";
import { GuidesPage, HowItWorksPage, ReferencePage } from "./SecondaryPages";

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
              onChange={(id) => onChangeTab(id as DocsTab)}
              btnClassName="px-3.5 py-2.5 text-[12px]"
            />
            <p className="mt-4 font-mono-d text-[11px] uppercase tracking-[0.16em] text-[var(--ink-3)]">
              Unified knowledge hub · Zero uploads
            </p>
          </div>
        }
      />

      <div key={activeTab} className="tab-panel">
        {activeTab === "guides" && <GuidesPage navigate={navigate} embedded />}
        {activeTab === "how" && <HowItWorksPage navigate={navigate} embedded />}
        {activeTab === "reference" && <ReferencePage embedded />}
      </div>
    </div>
  );
}
