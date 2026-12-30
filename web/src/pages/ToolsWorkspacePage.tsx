import {
  ArrowUpRight,
  Clock,
  FileAudio,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Sparkles,
} from "lucide-react";
import { AiAuditTool } from "../components/AiAuditTool";
import { GlideTabs, Label, PageHero } from "../components/EditorialUI";
import { FileWorkbench } from "../components/FileWorkbench";
import { InspectorCard, RecentCard } from "../components/InspectorSidebar";
import { MetadataEditorPanel, type EditorKind } from "../components/MetadataEditorPanel";
import { PdfSanitizePanel } from "../components/PdfSanitizePanel";
import type { AiAuditReport } from "../generated/AiAuditReport";
import type { AiCleanOptions } from "../generated/AiCleanOptions";
import type { AiCleanOutcome } from "../generated/AiCleanOutcome";
import type { CleanMode } from "../generated/CleanMode";
import type { CleanOptions } from "../generated/CleanOptions";
import type { MetadataEditPatch } from "../generated/MetadataEditPatch";
import type { Report } from "../generated/Report";
import {
  TOOL_SUITES,
  defaultOptionForCategory,
  type CleanOutcome,
  type FileExtras,
  type Page,
  type Scan,
  type ToolCategory,
  type ToolOptionId,
} from "../lib/editorial";

const CATEGORY_ICONS: Record<ToolCategory, typeof FileImage> = {
  image: FileImage,
  pdf: FileText,
  docs: FileSpreadsheet,
  video: FileVideo,
  audio: FileAudio,
  text: Sparkles,
};

export type ToolsWorkspaceProps = {
  category: ToolCategory;
  option: ToolOptionId;
  onSelectCategory: (cat: ToolCategory) => void;
  onSelectOption: (opt: ToolOptionId) => void;
  navigate: (p: Page, sourceEl?: HTMLElement | null) => void;
  // Shared file workbench props (loaded file stays in memory when switching options)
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
  onEdit: (patch: MetadataEditPatch) => void;
  onBackToInspection: () => void;
  onResetFile: () => void;
  // Text & AI props
  aiText: string;
  setAiText: (s: string) => void;
  aiReport: AiAuditReport | undefined;
  aiClean: AiCleanOutcome | null | undefined;
  aiOptions: AiCleanOptions;
  setAiOptions: (opts: AiCleanOptions) => void;
  onAuditAi: (text: string) => Promise<void>;
  onCleanAi: (text: string, opts: AiCleanOptions) => Promise<void>;
  onLoadAiHumanized: () => Promise<void>;
  onLoadAiRaw: () => Promise<void>;
  onClearAi: () => void;
  // Sidebar props
  current: Scan | null;
  recent: Scan[];
  exportMsg: string;
  setExportMsg: (s: string) => void;
  reportJson: string;
  downloadJson: () => void;
  onReopenScan: (s: Scan) => void;
  onClearSession: () => void;
};

export function ToolsWorkspacePage({
  category,
  option,
  onSelectCategory,
  onSelectOption,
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
  onEdit,
  onBackToInspection,
  onResetFile,
  aiText,
  setAiText,
  aiReport,
  aiClean,
  aiOptions,
  setAiOptions,
  onAuditAi,
  onCleanAi,
  onLoadAiHumanized,
  onLoadAiRaw,
  onClearAi,
  current,
  recent,
  exportMsg,
  setExportMsg,
  reportJson,
  downloadJson,
  onReopenScan,
  onClearSession,
}: ToolsWorkspaceProps) {
  const suite = TOOL_SUITES.find((s) => s.id === category) ?? TOOL_SUITES[0]!;
  const activeOption = suite.options.find((o) => o.id === option) ?? suite.options[0]!;
  const SuiteIcon = CATEGORY_ICONS[suite.id];

  const isViewerOption =
    activeOption.id === "image-viewer" ||
    activeOption.id === "pdf-viewer" ||
    activeOption.id === "docs-viewer" ||
    activeOption.id === "video-viewer" ||
    activeOption.id === "audio-viewer";
  const isCleanerOption =
    activeOption.id === "image-remover" ||
    activeOption.id === "image-exif" ||
    activeOption.id === "image-ai" ||
    activeOption.id === "pdf-remover" ||
    activeOption.id === "docs-remover" ||
    activeOption.id === "video-remover" ||
    activeOption.id === "audio-remover" ||
    activeOption.id === "text-pii-cleaner";
  const isPdfSanitizeOption = activeOption.id === "pdf-sanitize";
  const editorKind: EditorKind | null =
    activeOption.id === "image-editor"
      ? "image"
      : activeOption.id === "pdf-editor"
        ? "pdf"
        : activeOption.id === "docs-editor"
          ? "docs"
          : activeOption.id === "video-editor"
            ? "video"
            : activeOption.id === "audio-editor"
              ? "audio"
              : null;
  const isAiTextOption = activeOption.id === "text-ai-audit" || activeOption.id === "text-ai-changer";
  const activeCleanMode: CleanMode =
    activeOption.id === "image-exif"
      ? "exif_only"
      : activeOption.id === "image-ai"
        ? "ai_metadata_only"
        : "all_metadata";

  const firstLiveOption = suite.options.find((o) => o.live);

  return (
    <div>
      <PageHero
        num="04"
        kicker="Unified Tools Suite"
        title={
          <>
            All tools, <em className="italic">one desk</em>
            <span className="text-[var(--vermilion)]">.</span>
          </>
        }
        lede="Switch seamlessly between Image, PDF, Docs, Video, Audio, and Text & AI tools inside a single offline workspace. Your loaded file stays in tab memory as you move between options."
        right={
          <div className="mt-6">
            <GlideTabs
              ariaLabel="Primary workbench"
              semantics="tab"
              value="tools"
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
              6 suites · 21 options · 100% local Wasm
            </p>
          </div>
        }
      />

      {/* Two-Tier Unified Multi-Option Selector Bar */}
      <section
        data-fountain-item
        className="mb-10 rounded-[24px] border border-[var(--line-strong)] bg-[var(--surface)] p-5 shadow-[var(--shadow-soft)] sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--line)] pb-5">
          <div>
            <Label>Step 1 — Choose tool category</Label>
            <div data-testid="tools-category-bar" className="mt-2.5">
              <GlideTabs
                ariaLabel="Tool category"
                semantics="tab"
                value={suite.id}
                options={TOOL_SUITES.map((s) => ({ id: s.id, label: s.label }))}
                onChange={(id) => {
                  const nextCat = id as ToolCategory;
                  onSelectCategory(nextCat);
                  onSelectOption(defaultOptionForCategory(nextCat));
                }}
                btnClassName="px-4 py-2 text-[12.5px]"
              />
            </div>
          </div>
          <div className="text-left sm:text-right">
            <p className="flex items-center gap-2 font-mono-d text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--accent-ink)] sm:justify-end">
              <SuiteIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {suite.num} · {suite.formats}
            </p>
            <p className="mt-1 max-w-[44ch] text-[12.5px] leading-relaxed text-[var(--ink-2)]">{suite.summary}</p>
          </div>
        </div>

        <div className="pt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Label>Step 2 — Choose {suite.label} option ({suite.options.length})</Label>
            <span className="font-mono-d text-[10.5px] uppercase tracking-wider text-[var(--ink-3)]">
              {activeOption.live ? "Live in Rust Wasm" : activeOption.phaseNote ?? "Upcoming"}
            </span>
          </div>
          <div data-testid="tools-option-bar" className="mt-3 flex flex-wrap gap-2">
            {suite.options.map((opt) => {
              const selected = opt.id === activeOption.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`tool-opt-${opt.id}`}
                  aria-pressed={selected}
                  onClick={() => onSelectOption(opt.id)}
                  className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-[12.5px] font-semibold transition-[background-color,border-color,color,box-shadow] ${
                    selected
                      ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] shadow-[var(--shadow-soft)]"
                      : "border-[var(--line-strong)] bg-[var(--paper)] text-[var(--ink)] hover:border-[var(--ink)]"
                  }`}
                >
                  <span>{opt.label}</span>
                  {!opt.live && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono-d text-[9px] uppercase tracking-wider ${
                        selected ? "bg-[var(--paper)]/15 text-[var(--paper)]" : "bg-[var(--paper-2)] text-[var(--ink-3)]"
                      }`}
                    >
                      Soon
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-[13px] leading-relaxed text-[var(--ink-2)]">{activeOption.desc}</p>
        </div>
      </section>

      {/* Main Two-Column Active Tool Workspace */}
      <section className="relative grid gap-12 pb-20 lg:grid-cols-12 lg:gap-0">
        <div className="relative min-w-0 lg:col-span-7 lg:pr-12">
          <div data-fountain-item key={activeOption.id} className="tab-panel">
            {isAiTextOption && (
              <AiAuditTool
                mode={activeOption.id === "text-ai-changer" ? "changer" : "audit"}
                text={aiText}
                setText={setAiText}
                report={aiReport}
                cleanOutcome={aiClean}
                options={aiOptions}
                setOptions={setAiOptions}
                busy={busy}
                onAudit={onAuditAi}
                onClean={onCleanAi}
                onLoadHumanizedSample={onLoadAiHumanized}
                onLoadRawSample={onLoadAiRaw}
                onClear={onClearAi}
                onNotify={setExportMsg}
              />
            )}

            {isViewerOption && (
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
                onReset={onResetFile}
                onOpenCleaner={() => {
                  const remover = suite.options.find((o) => o.id.endsWith("-remover"));
                  if (remover) onSelectOption(remover.id);
                }}
              />
            )}

            {isCleanerOption && (
              <FileWorkbench
                mode="clean"
                cleanMode={activeCleanMode}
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
                onReset={onResetFile}
                onOpenInspect={() => {
                  const viewer = suite.options.find((o) => o.id.endsWith("-viewer"));
                  if (viewer) onSelectOption(viewer.id);
                }}
              />
            )}

            {isPdfSanitizeOption && (
              <PdfSanitizePanel
                file={file}
                report={report}
                cleanOutcome={cleanOutcome}
                dragging={dragging}
                setDragging={setDragging}
                busy={busy}
                fileError={fileError}
                onPickFile={onPickFile}
                onClean={onClean}
                onBackToInspection={onBackToInspection}
                onReset={onResetFile}
              />
            )}

            {editorKind && (
              <MetadataEditorPanel
                kind={editorKind}
                file={file}
                report={report}
                cleanOutcome={cleanOutcome}
                dragging={dragging}
                setDragging={setDragging}
                busy={busy}
                fileError={fileError}
                onPickFile={onPickFile}
                onEdit={onEdit}
                onBackToInspection={onBackToInspection}
                onReset={onResetFile}
              />
            )}

            {!activeOption.live && (
              <div
                data-testid="tool-not-supported-yet"
                className="rounded-[24px] border border-[var(--line-strong)] bg-[var(--surface)] p-8 shadow-[var(--shadow-soft)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-5">
                  <span className="inline-flex items-center gap-2 rounded-full border border-[var(--warn)] bg-[var(--tint-warn)] px-3.5 py-1 font-mono-d text-[10.5px] font-bold uppercase tracking-[0.14em] text-[var(--warn)]">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    Not supported yet · {activeOption.phaseNote ?? "Scheduled"}
                  </span>
                  <span className="font-mono-d text-[11px] uppercase tracking-wider text-[var(--ink-3)]">
                    {suite.formats}
                  </span>
                </div>
                <h2 className="font-serif-d mt-6 text-[clamp(1.7rem,3.6vw,2.4rem)] font-bold leading-tight">
                  {suite.label} — {activeOption.label}
                </h2>
                <p className="mt-3 max-w-[58ch] text-[14.5px] leading-[1.8] text-[var(--ink-2)]">
                  {activeOption.desc}
                </p>
                <p className="mt-4 rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-4 py-3.5 font-mono-d text-[11.5px] leading-relaxed text-[var(--ink-2)]">
                  MetScar never fakes or stubs results: this option will run 100% locally in our pure-Rust
                  WebAssembly worker with mandatory round-trip verification once its phase is built and tested.
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                  {firstLiveOption && (
                    <button
                      type="button"
                      onClick={() => onSelectOption(firstLiveOption.id)}
                      className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-6 py-3 text-[13px] font-bold text-[var(--paper)]"
                    >
                      Use {firstLiveOption.label} now <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => navigate("inspect", e.currentTarget)}
                    className="btn-fill btn-ink inline-flex items-center gap-2 border border-[var(--ink)] px-6 py-[11px] text-[13px] font-bold"
                  >
                    Open universal Inspect
                  </button>
                </div>
              </div>
            )}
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

export default ToolsWorkspacePage;
