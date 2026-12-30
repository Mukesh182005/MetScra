import { GlideTabs, PageHero } from "../components/EditorialUI";
import { InspectorCard, RecentCard } from "../components/InspectorSidebar";
import { WebScraperTool } from "../components/WebScraperTool";
import type { Page, Scan, WebResult } from "../lib/editorial";

export type ScraperPageProps = {
  navigate: (p: Page, sourceEl?: HTMLElement | null) => void;
  web: WebResult | undefined;
  url: string;
  setUrl: (s: string) => void;
  html: string;
  setHtml: (s: string) => void;
  webNotice: string;
  setWebNotice: (s: string) => void;
  busy: string;
  onScrape: (sourceHtml: string, sourceUrl: string) => Promise<boolean> | boolean;
  onLoadSampleHtml: () => Promise<boolean> | boolean;
  current: Scan | null;
  recent: Scan[];
  copied: string;
  setCopied: (s: string) => void;
  exportMsg: string;
  setExportMsg: (s: string) => void;
  reportJson: string;
  downloadJson: () => void;
  onReopenScan: (s: Scan) => void;
  onClearSession: () => void;
};

export function ScraperPage({
  navigate,
  web,
  url,
  setUrl,
  html,
  setHtml,
  webNotice,
  setWebNotice,
  busy,
  onScrape,
  onLoadSampleHtml,
  current,
  recent,
  copied,
  setCopied,
  exportMsg,
  setExportMsg,
  reportJson,
  downloadJson,
  onReopenScan,
  onClearSession,
}: ScraperPageProps) {
  return (
    <div>
      <PageHero
        num="03"
        kicker="Markup Scraper"
        title={
          <>
            <em className="italic">Audit</em> page markup<span className="text-[var(--vermilion)]">.</span>
          </>
        }
        lede="Paste any page's HTML source to inventory title, canonical, Open Graph, Twitter Card and JSON-LD tags locally via DOMParser — zero network fetches."
        right={
          <div className="mt-6">
            <GlideTabs
              ariaLabel="Tool mode"
              semantics="tab"
              value="scraper"
              options={[
                { id: "inspect", label: "Inspect" },
                { id: "cleaner", label: "Cleaner" },
                { id: "scraper", label: "Scraper" },
                { id: "tools", label: "Tools" },
              ]}
              onChange={(id) => navigate(id as Page)}
              btnClassName="px-3.5 py-2.5 text-[12px]"
            />
            <p className="mt-4 font-mono-d text-[11px] uppercase tracking-[0.16em] text-[var(--ink-3)]">
              Local DOMParser · Offline
            </p>
          </div>
        }
      />
      <section className="relative grid gap-12 pb-20 lg:grid-cols-12 lg:gap-0">
        <div className="relative min-w-0 lg:col-span-7 lg:pr-12">
          <div data-fountain-item>
            <WebScraperTool
              web={web}
              url={url}
              setUrl={setUrl}
              html={html}
              setHtml={setHtml}
              webNotice={webNotice}
              setWebNotice={setWebNotice}
              busy={busy}
              onScrape={(sourceHtml, sourceUrl) => {
                void onScrape(sourceHtml, sourceUrl);
                return true;
              }}
              onLoadSampleHtml={() => {
                void onLoadSampleHtml();
                return true;
              }}
            />
          </div>
        </div>
        <aside className="min-w-0 lg:col-span-5 lg:border-l lg:border-[var(--line-strong)] lg:pl-12">
          <div className="space-y-8 lg:sticky" style={{ top: "calc(var(--safe-area-inset-top) + 104px)" }}>
            <div data-fountain-item>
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
            </div>
            <div data-fountain-item>
              <RecentCard
                recent={recent}
                currentId={current?.localId}
                onReopen={onReopenScan}
                onClearSession={onClearSession}
              />
            </div>
          </div>
        </aside>
      </section>
    </div>
  );
}

export default ScraperPage;
