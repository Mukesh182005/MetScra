import { GlideTabs, Label, PageHero } from "../components/EditorialUI";
import { FileWorkbench } from "../components/FileWorkbench";
import { InspectorCard, RecentCard, SamplesList } from "../components/InspectorSidebar";
import type { InspectPageProps } from "./InspectPage";
import type { Page } from "../lib/editorial";

export type CleanerPageProps = InspectPageProps;

export function CleanerPage({
  navigate,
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
}: CleanerPageProps) {
  return (
    <div>
      <PageHero
        num="02"
        kicker="Cleaner & Proof"
        title={
          <>
            Clean &amp; <em className="italic">verify</em>
            <span className="text-[var(--vermilion)]">.</span>
          </>
        }
        lede="Every cleanable metadata tag and hidden trace found in your file is listed right here. Click Clear all things to strip all cleanable data into a re-scanned copy."
        right={
          <div className="mt-6">
            <GlideTabs
              ariaLabel="Tool mode"
              semantics="tab"
              value="cleaner"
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
              Re-scanned before download · Zero uploads
            </p>
          </div>
        }
      />
      <section className="relative grid gap-12 pb-20 lg:grid-cols-12 lg:gap-0">
        <div className="relative min-w-0 lg:col-span-7 lg:pr-12">
          <div data-fountain-item>
            <FileWorkbench
              mode="clean"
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
              onOpenInspect={(el) => navigate("inspect", el)}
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
    </div>
  );
}

export default CleanerPage;
