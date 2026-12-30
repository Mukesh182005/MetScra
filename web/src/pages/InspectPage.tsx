import { ArrowUpRight } from "lucide-react";
import { GlideTabs, Label, PageHero, SectionHead } from "../components/EditorialUI";
import { FileWorkbench } from "../components/FileWorkbench";
import { InspectorCard, RecentCard, SamplesList } from "../components/InspectorSidebar";
import type { CleanOptions } from "../generated/CleanOptions";
import type { Report } from "../generated/Report";
import type { CleanOutcome, FileExtras, Page, Scan } from "../lib/editorial";

export type InspectPageProps = {
  navigate: (p: Page, sourceEl?: HTMLElement | null) => void;
  onPrefetchRoute?: (p: Page) => void;
  file: File | null;
  report: Report | null;
  extras: FileExtras | null;
  cleanOutcome: CleanOutcome | null;
  previewUrl: string | null;
  dragging: boolean;
  setDragging: (b: boolean) => void;
  busy: string;
  fileError: string;
  removeJoiners: boolean;
  copied: string;
  setCopied: (s: string) => void;
  onPickFile: (f: File) => void;
  onToggleJoiners: (next: boolean) => void;
  onClean: (options?: Partial<CleanOptions>) => void;
  onBackToInspection: () => void;
  onReset: () => void;
  onSampleImage: () => Promise<void>;
  onMismatched: () => Promise<void>;
  onSampleText: () => Promise<void>;
  onSampleHtml: () => Promise<boolean> | boolean;
  current: Scan | null;
  recent: Scan[];
  exportMsg: string;
  setExportMsg: (s: string) => void;
  reportJson: string;
  downloadJson: () => void;
  onReopenScan: (s: Scan) => void;
  onClearSession: () => void;
};

export function InspectPage({
  navigate,
  onPrefetchRoute,
  file,
  report,
  extras,
  cleanOutcome,
  previewUrl,
  dragging,
  setDragging,
  busy,
  fileError,
  removeJoiners,
  copied,
  setCopied,
  onPickFile,
  onToggleJoiners,
  onClean,
  onBackToInspection,
  onReset,
  onSampleImage,
  onMismatched,
  onSampleText,
  onSampleHtml,
  current,
  recent,
  exportMsg,
  setExportMsg,
  reportJson,
  downloadJson,
  onReopenScan,
  onClearSession,
}: InspectPageProps) {
  return (
    <div>
      <PageHero
        num="01"
        kicker="Inspect & Full X-Ray"
        title={
          <>
            Inspect<span className="text-[var(--vermilion)]">.</span>
          </>
        }
        lede="Scrutinize every single part of a file — magic bytes, SHA-256, 64-byte hex header, EXIF/XMP/IPTC, PDF objects & hidden layers, DOCX entries, embedded images, and safe text previews."
        right={
          <div className="mt-6">
            <GlideTabs
              ariaLabel="Tool mode"
              semantics="tab"
              value="inspect"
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
              Read-only X-Ray · Rust WebAssembly Worker
            </p>
          </div>
        }
      />
      <section className="relative grid gap-12 pb-20 lg:grid-cols-12 lg:gap-0">
        <div className="relative min-w-0 lg:col-span-7 lg:pr-12">
          <div data-fountain-item>
            <FileWorkbench
              mode="inspect"
              file={file}
              report={report}
              extras={extras}
              cleanOutcome={cleanOutcome}
              previewUrl={previewUrl}
              dragging={dragging}
              setDragging={setDragging}
              busy={busy}
              fileError={fileError}
              removeJoiners={removeJoiners}
              copied={copied}
              setCopied={setCopied}
              onPickFile={onPickFile}
              onToggleJoiners={onToggleJoiners}
              onClean={onClean}
              onBackToInspection={onBackToInspection}
              onReset={onReset}
              onOpenCleaner={(el) => navigate("cleaner", el)}
            />
          </div>
          <div data-fountain-item className="mt-16">
            <Label>Offline specimens</Label>
            <div className="mt-4">
              <SamplesList
                onSampleImage={onSampleImage}
                onMismatched={onMismatched}
                onSampleText={onSampleText}
                onSampleHtml={onSampleHtml}
              />
            </div>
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
      <section className="border-t border-[var(--line-strong)] py-20">
        <SectionHead
          no="01.1"
          kicker="Method"
          title={
            <>
              Magic bytes vs <em className="italic">extension</em>
            </>
          }
        />
        <div className="mt-12 grid gap-12 md:grid-cols-2">
          <div>
            <p className="font-mono-d text-[13px] leading-loose">
              <span className="text-[var(--accent-ink)]">89 50 4E 47</span> 0D 0A 1A 0A
              <br />
              <span className="text-[var(--ink-3)]">└─ PNG, whatever the filename claims</span>
            </p>
            <p className="mt-6 max-w-[56ch] text-[15px] leading-[1.85] text-[var(--ink-2)]">
              An extension is only a label. MetScar identifies every file strictly from its opening bytes and structure,
              warns whenever the name disagrees with the contents, and inspects every hidden block.
            </p>
          </div>
          <div>
            <p className="max-w-[56ch] text-[15px] leading-[1.85] text-[var(--ink-2)]">
              Once you finish inspecting, open <strong>02 Cleaner</strong> to see every cleanable field gathered in one
              list and clear all removable details into a freshly verified copy.
            </p>
            <button
              type="button"
              onPointerEnter={() => onPrefetchRoute?.("cleaner")}
              onFocus={() => onPrefetchRoute?.("cleaner")}
              onClick={(e) => navigate("cleaner", e.currentTarget)}
              className="btn-fill btn-ink mt-7 inline-flex items-center gap-2 border border-[var(--ink)] px-6 py-3.5 text-[13px] font-bold"
            >
              Go to Cleaner <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

export default InspectPage;
