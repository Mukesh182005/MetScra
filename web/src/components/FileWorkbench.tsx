import { useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpRight,
  Check,
  Eraser,
  FileSearch,
  Layers,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import type { CleanMode } from "../generated/CleanMode";
import type { CleanOptions } from "../generated/CleanOptions";
import type { FileDetails } from "../generated/FileDetails";
import type { Finding } from "../generated/Finding";
import type { Report } from "../generated/Report";
import type { Risk } from "../generated/Risk";
import type { StructureAction } from "../generated/StructureAction";
import { copyText, triggerBlobDownload, type CleanOutcome, type FileExtras } from "../lib/editorial";
import { allowsDownload, fileTypeLabel, formatBytes, mimeForType, riskWord, statusLabel } from "../lib/status";
import { isTrustedPreviewUrl, sanitizeDownloadFileName } from "../lib/urlSafety";
import { CopyBtn, Cross, GlideTabs, Label, SkeletonPanel } from "./EditorialUI";

export type WorkbenchMode = "inspect" | "clean" | "combined";
type SubTab = "all" | "risks" | "overview" | "structure";
type StructFilter = "all" | "removed" | "kept" | "changed" | "warning";

export type FileWorkbenchProps = {
  mode: WorkbenchMode;
  cleanMode?: CleanMode;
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
  onOpenCleaner?: (sourceEl?: HTMLElement | null) => void;
  onOpenInspect?: (sourceEl?: HTMLElement | null) => void;
};

function riskPillClasses(risk: Risk): string {
  switch (risk) {
    case "high":
      return "border-[var(--bad)] bg-[var(--tint-bad)] text-[var(--bad)]";
    case "medium":
      return "border-[var(--warn)] bg-[var(--tint-warn)] text-[var(--warn)]";
    case "low":
      return "border-[var(--line-strong)] bg-[var(--paper-2)] text-[var(--ink-2)]";
  }
}

function riskBorderClasses(risk: Risk): string {
  switch (risk) {
    case "high":
      return "border-l-[3px] border-l-[var(--bad)]";
    case "medium":
      return "border-l-[3px] border-l-[var(--warn)]";
    case "low":
      return "border-l-[3px] border-l-[var(--ink-3)]";
  }
}

function actionWord(a: StructureAction): string {
  switch (a) {
    case "kept":
      return "KEPT";
    case "removed":
      return "REMOVED";
    case "cleaned":
      return "CLEANED";
    case "emptied":
      return "EMPTIED";
    case "warning":
      return "WARNING";
    case "info":
      return "INFO";
  }
}

function actionClasses(a: StructureAction): string {
  switch (a) {
    case "removed":
      return "border-[var(--bad)] bg-[var(--tint-bad)] text-[var(--bad)]";
    case "cleaned":
    case "emptied":
      return "border-[var(--good)] bg-[var(--tint-good)] text-[var(--good)]";
    case "warning":
      return "border-[var(--warn)] bg-[var(--tint-warn)] text-[var(--warn)]";
    case "kept":
    case "info":
      return "border-[var(--line-strong)] bg-[var(--paper-2)] text-[var(--ink-2)]";
  }
}

// Every file-derived value (`file_name`, `field`, `value`, `location`, `detail`, `text_preview`)
// is rendered strictly as React text nodes — never as HTML.
export function FindingsList({
  findings,
  selectable = false,
  selectedIds,
  onToggleSelect,
}: {
  findings: Finding[];
  selectable?: boolean;
  selectedIds?: Record<string, boolean>;
  onToggleSelect?: (id: string, checked: boolean) => void;
}) {
  return (
    <ul className="findings-list space-y-3">
      {findings.map((f) => {
        const canSelect = selectable && f.removable && Boolean(onToggleSelect);
        const checked = Boolean(selectedIds?.[f.id]);
        return (
          <li
            key={f.id}
            className={`row-in rounded-[18px] border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow-soft)] ${riskBorderClasses(
              f.risk,
            )}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              {canSelect && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-2.5 py-1 font-mono-d text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => onToggleSelect?.(f.id, e.target.checked)}
                    aria-label={`Remove ${f.field} at ${f.location}`}
                    className="h-3.5 w-3.5 accent-[var(--vermilion)]"
                  />
                  <span>Remove</span>
                </label>
              )}
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono-d text-[10px] font-bold uppercase tracking-[0.14em] ${riskPillClasses(
                  f.risk,
                )}`}
              >
                {riskWord(f.risk)}
              </span>
              <strong className="text-[14.5px] font-bold tracking-[-0.01em] text-[var(--ink)] [overflow-wrap:anywhere]">
                {f.field}
              </strong>
              <span className="font-mono-d text-[11px] text-[var(--ink-3)] [overflow-wrap:anywhere]">
                {f.category} · {f.location}
              </span>
              {!canSelect && (
                <span
                  className={`ml-auto rounded-full border px-2.5 py-0.5 font-mono-d text-[10px] font-semibold uppercase tracking-wider ${
                    f.removable
                      ? "border-[var(--vermilion)]/40 bg-[var(--tint-accent)] text-[var(--accent-ink)]"
                      : "border-[var(--line-strong)] bg-[var(--paper-2)] text-[var(--ink-2)]"
                  }`}
                >
                  {f.removable ? "Cleanable" : "Kept / Not removed"}
                </span>
              )}
            </div>
            <div className="mt-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] px-3.5 py-2.5 font-mono-d text-[12px] leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]">
              {f.value || "(empty)"}
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-2)]">{f.explanation}</p>
          </li>
        );
      })}
    </ul>
  );
}

function OverviewPanel({
  details,
  hexDumpText,
  copied,
  setCopied,
}: {
  details: FileDetails;
  hexDumpText?: string;
  copied: string;
  setCopied: (s: string) => void;
}) {
  return (
    <div className="tab-panel space-y-6">
      <section className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-soft)]">
        <Label>Cryptographic identity &amp; header</Label>
        <div className="mt-3 space-y-3">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] pb-3">
            <div className="min-w-0">
              <p className="font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--ink-3)]">
                SHA-256 fingerprint
              </p>
              <p
                data-testid="sha256-value"
                className="mt-1 break-all font-mono-d text-[12px] leading-relaxed text-[var(--ink)]"
              >
                {details.sha256}
              </p>
            </div>
            <CopyBtn value={details.sha256} id={`sha-${details.sha256}`} copied={copied} setCopied={setCopied} />
          </div>
          <div>
            <p className="font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--ink-3)]">
              Header bytes (first 16 bytes, hex)
            </p>
            <p className="mt-1 font-mono-d text-[12px] tracking-wide text-[var(--ink)] [overflow-wrap:anywhere]">
              {details.magic_hex || "(empty)"}
            </p>
          </div>
        </div>
      </section>

      {hexDumpText && (
        <div>
          <div className="flex justify-between">
            <Label>Fig. 02 — First 64 bytes</Label>
            <Label>Offset / Hex / ASCII</Label>
          </div>
          <pre className="fine-grid mt-2.5 overflow-x-auto rounded-[18px] border border-[var(--dark)] bg-[var(--dark)] px-5 py-4 text-[11.5px] leading-[1.8] text-[#e9e2cf]">
            {hexDumpText}
          </pre>
        </div>
      )}

      {details.summary.length > 0 && (
        <section>
          <Label>File summary</Label>
          <dl className="mt-2.5 grid grid-cols-2 gap-px overflow-hidden rounded-[20px] border border-[var(--line-strong)] bg-[var(--line-strong)] sm:grid-cols-3">
            {details.summary.map((item, idx) => (
              <div key={idx} className="bg-[var(--surface)] px-4 py-4">
                <dt>
                  <Label>{item.label}</Label>
                </dt>
                <dd className="mt-1.5 font-mono-d text-[13.5px] font-semibold leading-snug text-[var(--ink)] [overflow-wrap:anywhere]">
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {details.contents.map((section, sIdx) => (
        <section
          key={sIdx}
          className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-soft)]"
        >
          <h3 className="font-serif-d text-[18px] font-bold tracking-[-0.02em] text-[var(--ink)]">{section.title}</h3>
          <dl className="mt-3 divide-y divide-[var(--line)]">
            {section.items.map((item, iIdx) => (
              <div
                key={iIdx}
                className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
              >
                <dt className="font-mono-d text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-3)]">
                  {item.label}
                </dt>
                <dd className="font-mono-d text-[12.5px] text-[var(--ink)] sm:text-right [overflow-wrap:anywhere]">
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}

      {(details.text_preview !== null || details.text_preview_note !== null) && (
        <section className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-soft)]">
          <Label>Extracted plain-text content preview</Label>
          {details.text_preview_note && (
            <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-2)]">{details.text_preview_note}</p>
          )}
          {details.text_preview !== null && (
            <pre
              data-testid="text-preview"
              className="mt-3 max-h-[260px] overflow-auto whitespace-pre-wrap rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 font-mono-d text-[12px] leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]"
            >
              {details.text_preview}
            </pre>
          )}
        </section>
      )}
    </div>
  );
}

function StructurePanel({ details }: { details: FileDetails }) {
  const [filter, setFilter] = useState<StructFilter>("all");
  const filtered = details.structure.filter((n) => {
    if (filter === "all") return true;
    if (filter === "removed") return n.action === "removed";
    if (filter === "kept") return n.action === "kept";
    if (filter === "changed") return n.action === "cleaned" || n.action === "emptied";
    return n.action === "warning";
  });
  const hasOffsets = details.structure.some((n) => n.offset !== null);

  return (
    <section className="tab-panel space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Label>Internal file map</Label>
          <p className="mt-1 text-[13.5px] text-[var(--ink-2)]">
            {details.structure.length} segment(s), chunk(s), object(s), or ZIP entries scrutinized.
          </p>
        </div>
        <GlideTabs
          ariaLabel="Filter structure entries"
          value={filter}
          onChange={(id) => setFilter(id as StructFilter)}
          options={[
            { id: "all", label: "All" },
            { id: "removed", label: "Removed" },
            { id: "changed", label: "Cleaned" },
            { id: "kept", label: "Kept" },
            { id: "warning", label: "Warnings" },
          ]}
          btnClassName="px-3 py-1.5 text-[11.5px]"
        />
      </div>

      {filtered.length === 0 ? (
        <p className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-5 py-8 text-center text-[13.5px] text-[var(--ink-3)]">
          No structural entries match this filter.
        </p>
      ) : (
        <div className="table-frame overflow-x-auto border border-[var(--line-strong)] bg-[var(--surface)]">
          <table className="w-full min-w-[580px] border-collapse text-left" data-testid="structure-table">
            <thead>
              <tr className="bg-[var(--dark)] font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--cream)]">
                <th className="px-3.5 py-3 font-semibold">Kind</th>
                <th className="px-3.5 py-3 font-semibold">Name</th>
                {hasOffsets && <th className="px-3.5 py-3 font-semibold">Offset</th>}
                <th className="px-3.5 py-3 font-semibold">Size</th>
                <th className="px-3.5 py-3 font-semibold">Action</th>
                <th className="px-3.5 py-3 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((node, idx) => (
                <tr key={idx} className="row-invert border-b border-[var(--line)] last:border-b-0">
                  <td className="px-3.5 py-2.5 text-[12.5px] text-[var(--ink-2)]">{node.kind}</td>
                  <td className="px-3.5 py-2.5 font-mono-d text-[12px] font-semibold text-[var(--ink)]">
                    {node.name}
                  </td>
                  {hasOffsets && (
                    <td className="px-3.5 py-2.5 font-mono-d text-[11.5px] text-[var(--ink-2)]">
                      {node.offset !== null ? `0x${node.offset.toString(16).toUpperCase()}` : "—"}
                    </td>
                  )}
                  <td className="px-3.5 py-2.5 font-mono-d text-[11.5px] text-[var(--ink-2)]">
                    {formatBytes(node.size)}
                  </td>
                  <td className="px-3.5 py-2.5">
                    <span
                      className={`inline-block rounded-full border px-2 py-0.5 font-mono-d text-[9.5px] font-bold uppercase tracking-wider ${actionClasses(
                        node.action,
                      )}`}
                    >
                      {actionWord(node.action)}
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 text-[12.5px] leading-snug text-[var(--ink-2)] [overflow-wrap:anywhere]">
                    {node.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function FileWorkbench(props: FileWorkbenchProps) {
  const {
    mode,
    cleanMode = "all_metadata",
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
    onOpenCleaner,
    onOpenInspect,
  } = props;

  const isInspectOnly = mode === "inspect";
  const isCleanOnly = mode === "clean";
  const defaultTab: SubTab = isInspectOnly ? "all" : "risks";

  const fileInput = useRef<HTMLInputElement>(null);
  const [subTab, setSubTab] = useState<SubTab>(defaultTab);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [showAfterXray, setShowAfterXray] = useState(false);

  const [downloadError, setDownloadError] = useState("");
  const [prevReset, setPrevReset] = useState<{ report: Report | null; isInspectOnly: boolean }>({
    report,
    isInspectOnly,
  });
  if (prevReset.report !== report || prevReset.isInspectOnly !== isInspectOnly) {
    setPrevReset({ report, isInspectOnly });
    setSelectedIds({});
    setSubTab(isInspectOnly ? "all" : "risks");
    setShowAfterXray(false);
    setDownloadError("");
  }

  function triggerDownload() {
    if (!cleanOutcome) return;
    const { report: cleanRep, outputBytes, outputName } = cleanOutcome;
    if (!allowsDownload(cleanRep.status) || !outputBytes || !outputName) return;
    setDownloadError("");
    const copy = new Uint8Array(outputBytes.byteLength);
    copy.set(outputBytes);
    const blob = new Blob([copy.buffer], { type: mimeForType(cleanRep.file_type) });
    const res = triggerBlobDownload(blob, sanitizeDownloadFileName(outputName, `file.clean.${cleanRep.file_type}`));
    if (!res.ok) setDownloadError(res.error);
  }

  const hasErrors = Boolean(report && (report.errors.length > 0 || report.status === "ERROR"));
  const isText = report?.file_type === "text";
  const highCount = report ? report.before.filter((f) => f.risk === "high").length : 0;
  const mediumCount = report ? report.before.filter((f) => f.risk === "medium").length : 0;
  const lowCount = report ? report.before.filter((f) => f.risk === "low").length : 0;
  const totalCount = report ? report.before.length : 0;
  const removableFindings = report ? report.before.filter((f) => f.removable) : [];
  const nonRemovableFindings = report ? report.before.filter((f) => !f.removable) : [];
  const approvedIds = removableFindings.filter((f) => Boolean(selectedIds[f.id])).map((f) => f.id);
  const mismatchWarning = report?.warnings.some((w) => w.toLowerCase().includes("trusts the content")) ?? false;

  const selectAllText = (checked: boolean) => {
    const next: Record<string, boolean> = {};
    if (checked) {
      for (const f of removableFindings) next[f.id] = true;
    }
    setSelectedIds(next);
  };

  // On Inspect mode, always show full inspection even if a previous clean outcome exists
  const showCleanResult = !isInspectOnly && Boolean(cleanOutcome);

  const figLeft = isInspectOnly
    ? "Fig. 01 — Full File X-Ray & deep scrutiny"
    : isCleanOnly
      ? "Fig. 01 — Metadata & hidden data cleaner"
      : "Fig. 01 — File signature, X-Ray & cleaner";
  const figRight = isInspectOnly
    ? "Inspect only · Rust Wasm"
    : isCleanOnly
      ? "Clean & Verify · Rust Wasm"
      : "Rust Wasm Worker / A";

  return (
    <div>
      <div className="mb-3 flex justify-between font-mono-d text-[10px] uppercase tracking-[0.2em] text-[var(--ink-3)]">
        <span>{figLeft}</span>
        <span>{figRight}</span>
      </div>

      {/* Drop zone when no file is currently loaded */}
      {!report && !showCleanResult && (
        <div
          role="button"
          tabIndex={0}
          aria-label="Drop a file here, or press Enter to choose one"
          onClick={() => fileInput.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInput.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) onPickFile(dropped);
          }}
          className={`dropzone relative cursor-pointer overflow-hidden rounded-[28px] border px-6 py-16 text-center sm:py-20 ${
            dragging
              ? "scale-[1.01] border-[var(--vermilion)] bg-[var(--tint-accent)] text-[var(--ink)]"
              : "border-dashed border-[var(--line-strong)] bg-[var(--surface)]"
          }`}
        >
          {(dragging || busy) && <span className="scan-line" aria-hidden="true" />}
          <Cross className="left-2 top-2" />
          <Cross className="right-2 top-2" />
          <Cross className="bottom-2 left-2" />
          <Cross className="bottom-2 right-2" />
          {isCleanOnly ? (
            <Eraser
              className={`mx-auto h-9 w-9 ${dragging ? "text-[var(--vermilion)]" : "text-[var(--ink-2)]"}`}
              strokeWidth={1.15}
              aria-hidden="true"
            />
          ) : (
            <FileSearch
              className={`mx-auto h-9 w-9 ${dragging ? "text-[var(--vermilion)]" : "text-[var(--ink-2)]"}`}
              strokeWidth={1.15}
              aria-hidden="true"
            />
          )}
          <p className="font-serif-d mt-6 text-[clamp(1.8rem,4.5vw,2.7rem)] font-light leading-tight">
            {dragging ? (
              <>
                Release to <em className="italic text-[var(--vermilion)]">{isCleanOnly ? "scan & clean" : "X-Ray"}</em>
              </>
            ) : isInspectOnly ? (
              <>
                Drop a file to <em className="italic">inspect</em> every detail
              </>
            ) : isCleanOnly ? (
              <>
                Drop a file to <em className="italic">clear all</em> metadata
              </>
            ) : (
              <>
                Drop a file to <em className="italic">inspect &amp; clean</em>
              </>
            )}
          </p>
          <p className="mx-auto mt-4 max-w-[52ch] text-[14px] leading-relaxed text-[var(--ink-2)]">
            {isInspectOnly
              ? "Scrutinizes every byte, header, embedded object, hidden layer, EXIF/XMP/IPTC block, ZIP entry and plain-text trace without changing your file. Or "
              : isCleanOnly
                ? "Lists every cleanable field and hidden trace right here so you can review them and click Clear all things to produce a re-scanned clean copy. Or "
                : "Reads magic bytes, exposes hidden metadata and internal structure, clears removable risks into a fresh copy, and re-scans before download. Or "}
            <span className="font-semibold text-[var(--accent-ink)] underline underline-offset-4">
              browse your device
            </span>
            .
          </p>
          <p className="mt-8 font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--ink-3)]">
            JPEG · PNG · PDF · DOCX · Audio (MP3/M4A/WAV/FLAC/OGG) · Video (MP4/MOV/WebM) · TXT · Up to 50 MB · 100% offline
          </p>
        </div>
      )}

      <input
        ref={fileInput}
        data-testid="file-input"
        type="file"
        className="sr-only"
        aria-label="Choose a file to inspect and clean"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) onPickFile(picked);
          e.target.value = "";
        }}
      />

      {busy && (
        <div
          role="status"
          className="mt-3 flex items-center gap-3 rounded-2xl border border-[var(--dark)] bg-[var(--dark)] px-4 py-3 font-mono-d text-[11px] uppercase tracking-[0.16em] text-[var(--cream)]"
        >
          <span className="blink h-2 w-2 rounded-full bg-[var(--vermilion)]" aria-hidden="true" /> {busy}
        </div>
      )}

      {fileError && (
        <p
          role="alert"
          className="mt-4 rounded-2xl border border-[var(--bad)] bg-[var(--tint-bad)] px-4 py-3 text-[13.5px] text-[var(--bad)]"
        >
          {fileError}
        </p>
      )}

      {busy ? (
        <SkeletonPanel />
      ) : showCleanResult && cleanOutcome ? (
        /* ==================== CLEANED COPY & VERIFICATION PROOF ==================== */
        <div className="tab-panel space-y-7">
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b-2 border-[var(--ink)] pb-5">
            <div className="min-w-0">
              <Label>Cleaned copy &amp; re-scan proof</Label>
              <h2 className="font-serif-d mt-2 text-[clamp(1.8rem,4.5vw,2.8rem)] font-bold leading-tight [overflow-wrap:anywhere]">
                {cleanOutcome.outputName || cleanOutcome.report.file_name}
              </h2>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onBackToInspection}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-2 text-[12.5px] font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--paper-2)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to items
              </button>
              <button
                type="button"
                onClick={onReset}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-2 text-[12.5px] font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--paper-2)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Choose another file
              </button>
            </div>
          </div>

          <div
            role="status"
            data-testid="result-status"
            className={`rounded-[22px] border p-5 ${
              cleanOutcome.report.status === "PASS"
                ? "border-[var(--good)] bg-[var(--tint-good)] text-[var(--good)]"
                : cleanOutcome.report.status === "PASS_WITH_WARNINGS"
                  ? "border-[var(--warn)] bg-[var(--tint-warn)] text-[var(--warn)]"
                  : "border-[var(--bad)] bg-[var(--tint-bad)] text-[var(--bad)]"
            }`}
          >
            <p className="flex items-start gap-2.5 text-[15px] font-bold leading-snug">
              {allowsDownload(cleanOutcome.report.status) ? (
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              ) : (
                <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              )}
              <span>{statusLabel(cleanOutcome.report.status)}</span>
            </p>
            <p className="mt-2 pl-7 text-[13px] leading-relaxed text-[var(--ink-2)]">
              MetScar parsed the newly written bytes from scratch. Remember: visible faces, text, watermarks, camera
              sensor noise and writing style inside the file itself are not changed.
            </p>
          </div>

          {cleanOutcome.report.warnings.length > 0 && (
            <div
              role="note"
              className="rounded-2xl border border-[var(--warn)] bg-[var(--tint-warn)] px-5 py-4 text-[13.5px]"
            >
              <p className="font-mono-d text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--warn)]">
                Warnings
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--ink)]">
                {cleanOutcome.report.warnings.map((w, idx) => (
                  <li key={idx} className="[overflow-wrap:anywhere]">
                    {w}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {cleanOutcome.report.errors.length > 0 && (
            <div
              role="alert"
              className="rounded-2xl border border-[var(--bad)] bg-[var(--tint-bad)] px-5 py-4 text-[13.5px]"
            >
              <p className="font-mono-d text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--bad)]">Errors</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--ink)]">
                {cleanOutcome.report.errors.map((err, idx) => (
                  <li key={idx} className="[overflow-wrap:anywhere]">
                    {err}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {allowsDownload(cleanOutcome.report.status) && cleanOutcome.outputBytes && cleanOutcome.outputName && (
            <div className="fine-grid flex flex-wrap items-center justify-between gap-4 rounded-[24px] border border-[var(--dark)] bg-[var(--dark)] p-6 text-[var(--cream)] shadow-[var(--shadow-lift)]">
              <div className="min-w-0">
                <Label light>Verified clean copy ready</Label>
                <p className="mt-1.5 font-serif-d text-[22px] font-bold leading-tight [overflow-wrap:anywhere]">
                  {cleanOutcome.outputName}
                </p>
                <p className="mt-1 font-mono-d text-[11.5px] text-[var(--cream)]/70">
                  {fileTypeLabel(cleanOutcome.report.file_type)} · {formatBytes(cleanOutcome.outputBytes.byteLength)}{" "}
                  (original was {formatBytes(cleanOutcome.report.size)})
                </p>
              </div>
              <button
                type="button"
                data-testid="download-btn"
                data-magnetic
                onClick={triggerDownload}
                className="btn-fill inline-flex items-center gap-2 bg-[var(--cream)] px-6 py-3.5 text-[13.5px] font-bold text-[var(--dark)]"
              >
                <ArrowDownToLine className="h-4 w-4" aria-hidden="true" />
                <span>Download {cleanOutcome.outputName}</span>
              </button>
              {downloadError && (
                <p role="alert" className="w-full text-[13px] text-[var(--vermilion)]">
                  {downloadError}
                </p>
              )}
            </div>
          )}

          {cleanOutcome.report.details_before && cleanOutcome.report.details_after && (
            <div className="grid gap-3 rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-5 sm:grid-cols-2">
              <div className="min-w-0">
                <Label>Original SHA-256</Label>
                <p className="mt-1 break-all font-mono-d text-[11.5px] text-[var(--ink-2)]">
                  {cleanOutcome.report.details_before.sha256}
                </p>
              </div>
              <div className="min-w-0">
                <Label>Cleaned copy SHA-256</Label>
                <p className="mt-1 break-all font-mono-d text-[11.5px] text-[var(--ink)]">
                  {cleanOutcome.report.details_after.sha256}
                </p>
              </div>
            </div>
          )}

          <div className="grid gap-6 md:grid-cols-2">
            <section>
              <div className="mb-3 flex items-baseline justify-between border-b border-[var(--line)] pb-2">
                <Label>Removed from original</Label>
                <span className="font-mono-d text-[11px] font-semibold text-[var(--accent-ink)]">
                  {cleanOutcome.report.before.filter((f) => f.removable).length}
                </span>
              </div>
              {cleanOutcome.report.before.filter((f) => f.removable).length === 0 ? (
                <p className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 text-[13px] text-[var(--ink-3)]">
                  No removable metadata fields were present in the original file.
                </p>
              ) : (
                <FindingsList findings={cleanOutcome.report.before.filter((f) => f.removable)} />
              )}
            </section>

            <section>
              <div className="mb-3 flex items-baseline justify-between border-b border-[var(--line)] pb-2">
                <Label>Remaining in cleaned copy</Label>
                <span className="font-mono-d text-[11px] font-semibold text-[var(--good)]">
                  {cleanOutcome.report.after.length}
                </span>
              </div>
              {cleanOutcome.report.after.length === 0 ? (
                <div
                  data-testid="after-empty"
                  className="rounded-2xl border border-[var(--good)]/40 bg-[var(--tint-good)] p-5 text-[13.5px] font-medium text-[var(--good)]"
                >
                  <p className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> 0 metadata fields found when re-scanning
                    the cleaned copy.
                  </p>
                </div>
              ) : (
                <FindingsList findings={cleanOutcome.report.after} />
              )}
            </section>
          </div>

          {cleanOutcome.report.details_after && (
            <div className="space-y-5 border-t border-[var(--line)] pt-5">
              <button
                type="button"
                onClick={() => setShowAfterXray((v) => !v)}
                className="btn-fill btn-ink inline-flex items-center gap-2 border border-[var(--ink)] px-5 py-2.5 text-[13px] font-bold"
              >
                <Layers className="h-4 w-4" aria-hidden="true" />
                <span>
                  {showAfterXray ? "Hide cleaned copy X-Ray & structure" : "Inspect cleaned copy X-Ray & structure"}
                </span>
              </button>
              {showAfterXray && (
                <div className="space-y-6">
                  <OverviewPanel details={cleanOutcome.report.details_after} copied={copied} setCopied={setCopied} />
                  <StructurePanel details={cleanOutcome.report.details_after} />
                </div>
              )}
            </div>
          )}
        </div>
      ) : report ? (
        /* ==================== INSPECTED FILE (INSPECT / CLEAN / COMBINED) ==================== */
        <div className="tab-panel space-y-7">
          <div className="border-b-2 border-[var(--ink)] pb-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="font-mono-d text-[10px] uppercase tracking-[0.2em] text-[var(--ink-3)]">Verdict</span>
                <h2
                  data-testid="detected-type"
                  className="font-serif-d row-in min-w-0 text-[clamp(2rem,5vw,3.3rem)] font-bold leading-none [overflow-wrap:anywhere]"
                >
                  {fileTypeLabel(report.file_type)}
                </h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {isCleanOnly && onOpenInspect && (
                  <button
                    type="button"
                    onClick={(e) => onOpenInspect(e.currentTarget)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-2 text-[12.5px] font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--paper-2)]"
                  >
                    <FileSearch className="h-3.5 w-3.5" aria-hidden="true" /> Full X-Ray in Inspect
                  </button>
                )}
                <button
                  type="button"
                  onClick={onReset}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-2 text-[12.5px] font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--paper-2)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Choose another file
                </button>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[14px] text-[var(--ink-2)] [overflow-wrap:anywhere]">
                <span className="font-mono-d text-[13px] font-semibold text-[var(--ink)]">
                  {report.file_name || "(unnamed file)"}
                </span>{" "}
                · {formatBytes(report.size)} · {totalCount} finding(s) ({removableFindings.length} cleanable)
              </p>
              <span
                className={`font-mono-d text-[11px] font-semibold uppercase tracking-[0.14em] ${
                  hasErrors
                    ? "text-[var(--bad)]"
                    : mismatchWarning
                      ? "text-[var(--warn)]"
                      : "text-[var(--good)]"
                }`}
              >
                {hasErrors
                  ? "✕ Cannot clean"
                  : mismatchWarning
                    ? "⚠ Extension ≠ content"
                    : "✓ Detected from content"}
              </span>
            </div>
          </div>

          {report.warnings.length > 0 && (
            <div
              role="note"
              className="rounded-2xl border border-[var(--warn)] bg-[var(--tint-warn)] px-5 py-4 text-[13.5px]"
            >
              <p className="font-mono-d text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--warn)]">
                Warnings
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--ink)]">
                {report.warnings.map((w, idx) => (
                  <li key={idx} className="[overflow-wrap:anywhere]">
                    {w}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {hasErrors && (
            <div
              role="alert"
              className="rounded-2xl border border-[var(--bad)] bg-[var(--tint-bad)] px-5 py-4 text-[13.5px]"
            >
              <p className="font-mono-d text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--bad)]">
                Cannot clean this file
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--ink)]">
                {report.errors.map((err, idx) => (
                  <li key={idx} className="[overflow-wrap:anywhere]">
                    {err}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* INSPECT-ONLY MODE: Scrutiny Summary + Handoff Banner to 02 Cleaner */}
          {!hasErrors && isInspectOnly && (
            <div className="rounded-[24px] border border-[var(--line-strong)] bg-[var(--surface)] p-5 shadow-[var(--shadow-soft)]">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2" aria-label="Findings by risk level">
                    <span className="rounded-full border border-[var(--bad)] bg-[var(--tint-bad)] px-3 py-1 font-mono-d text-[10.5px] font-bold text-[var(--bad)]">
                      HIGH: {highCount}
                    </span>
                    <span className="rounded-full border border-[var(--warn)] bg-[var(--tint-warn)] px-3 py-1 font-mono-d text-[10.5px] font-bold text-[var(--warn)]">
                      MEDIUM: {mediumCount}
                    </span>
                    <span className="rounded-full border border-[var(--line-strong)] bg-[var(--paper-2)] px-3 py-1 font-mono-d text-[10.5px] font-bold text-[var(--ink-2)]">
                      LOW: {lowCount}
                    </span>
                  </div>
                  <p className="mt-3 text-[13.5px] text-[var(--ink-2)]">
                    <strong className="text-[var(--ink)]">{removableFindings.length} cleanable item(s)</strong> and{" "}
                    <strong className="text-[var(--ink)]">{nonRemovableFindings.length} remaining note(s)</strong>{" "}
                    found across {report.details_before?.structure.length ?? 0} internal file parts.
                  </p>
                </div>
                {onOpenCleaner && (
                  <button
                    type="button"
                    data-testid="goto-cleaner-btn"
                    data-magnetic
                    onClick={(e) => onOpenCleaner(e.currentTarget)}
                    className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-6 py-3.5 text-[13.5px] font-bold text-[var(--paper)]"
                  >
                    <span>Open in Cleaner</span>
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>

              {totalCount > 0 && (
                <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-[var(--paper-2)]" aria-hidden="true">
                  {highCount > 0 && (
                    <span className="bg-[var(--bad)]" style={{ width: `${(highCount / totalCount) * 100}%` }} />
                  )}
                  {mediumCount > 0 && (
                    <span className="bg-[var(--warn)]" style={{ width: `${(mediumCount / totalCount) * 100}%` }} />
                  )}
                  {lowCount > 0 && (
                    <span className="bg-[var(--ink-3)]" style={{ width: `${(lowCount / totalCount) * 100}%` }} />
                  )}
                </div>
              )}
            </div>
          )}

          {/* CLEAN / COMBINED MODE: Action Panel with "Clear all things" + Selective Text Cleaning */}
          {!hasErrors && !isInspectOnly && (
            <div className="rounded-[24px] border border-[var(--line-strong)] bg-[var(--surface)] p-5 shadow-[var(--shadow-soft)]">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-2" aria-label="Findings by risk level">
                  <span className="rounded-full border border-[var(--bad)] bg-[var(--tint-bad)] px-3 py-1 font-mono-d text-[10.5px] font-bold text-[var(--bad)]">
                    HIGH: {highCount}
                  </span>
                  <span className="rounded-full border border-[var(--warn)] bg-[var(--tint-warn)] px-3 py-1 font-mono-d text-[10.5px] font-bold text-[var(--warn)]">
                    MEDIUM: {mediumCount}
                  </span>
                  <span className="rounded-full border border-[var(--line-strong)] bg-[var(--paper-2)] px-3 py-1 font-mono-d text-[10.5px] font-bold text-[var(--ink-2)]">
                    LOW: {lowCount}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {isText ? (
                    <>
                      <button
                        type="button"
                        data-testid="clean-btn"
                        onClick={() => onClean({ approved_ids: approvedIds, remove_joiners: removeJoiners })}
                        className="btn-fill btn-ink inline-flex items-center gap-2 border border-[var(--ink)] px-5 py-3 text-[13px] font-bold"
                      >
                        <span>Clean selected ({approvedIds.length}) &amp; verify</span>
                      </button>
                      <button
                        type="button"
                        data-testid="clear-all-btn"
                        data-magnetic
                        onClick={() =>
                          onClean({
                            approved_ids: removableFindings.map((f) => f.id),
                            remove_joiners: removeJoiners,
                          })
                        }
                        className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-6 py-3.5 text-[13.5px] font-bold text-[var(--paper)]"
                      >
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                        <span>Clear all things</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      data-testid="clean-btn"
                      data-magnetic
                      onClick={() => onClean({ mode: cleanMode })}
                      className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-6 py-3.5 text-[13.5px] font-bold text-[var(--paper)]"
                    >
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {cleanMode === "exif_only"
                          ? "Strip EXIF & GPS"
                          : cleanMode === "ai_metadata_only"
                            ? "Strip AI Metadata & C2PA"
                            : "Clear all things"}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              <p className="mt-3 text-[13px] leading-relaxed text-[var(--ink-2)]">
                {isText
                  ? "Tick individual items below and click Clean selected, or click Clear all things to remove every cleanable email, phone number and invisible character into a verified copy."
                  : cleanMode === "exif_only"
                    ? "Removes EXIF, GPS coordinates, camera serials, MakerNotes and embedded thumbnails while preserving orientation, ICC profile, and non-EXIF chunks (XMP/IPTC/tEXt)."
                    : cleanMode === "ai_metadata_only"
                      ? "Removes Stable Diffusion parameters, ComfyUI prompts/workflows, Midjourney/DALL-E tags, DigitalSourceType XMP and C2PA manifests. Honest limit: metadata removal cannot strip pixel-level watermarks (such as SynthID)."
                      : `Clicking Clear all things removes all ${removableFindings.length} cleanable metadata & hidden item(s) into a fresh copy (name.clean.ext) and re-scans the output from scratch.`}
              </p>

              {totalCount > 0 && (
                <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-[var(--paper-2)]" aria-hidden="true">
                  {highCount > 0 && (
                    <span className="bg-[var(--bad)]" style={{ width: `${(highCount / totalCount) * 100}%` }} />
                  )}
                  {mediumCount > 0 && (
                    <span className="bg-[var(--warn)]" style={{ width: `${(mediumCount / totalCount) * 100}%` }} />
                  )}
                  {lowCount > 0 && (
                    <span className="bg-[var(--ink-3)]" style={{ width: `${(lowCount / totalCount) * 100}%` }} />
                  )}
                </div>
              )}

              {isText && (
                <div className="mt-4 border-t border-[var(--line)] pt-4">
                  <p className="text-[12.5px] leading-relaxed text-[var(--ink-2)]">
                    U+200C and U+200D joiners (needed for Kannada, Indic scripts and emoji) are preserved by default.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => selectAllText(true)}
                        className="rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-3.5 py-1.5 font-mono-d text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--paper-2)]"
                      >
                        Select all ({removableFindings.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => selectAllText(false)}
                        className="rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-3.5 py-1.5 font-mono-d text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--paper-2)]"
                      >
                        Clear selection
                      </button>
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--ink-2)]">
                      <input
                        type="checkbox"
                        checked={removeJoiners}
                        onChange={(e) => onToggleJoiners(e.target.checked)}
                        className="h-4 w-4 accent-[var(--vermilion)]"
                      />
                      <span>Also scan U+200C / U+200D joiners</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Editorial Plate & Sampled Palette for JPEG/PNG */}
          {isTrustedPreviewUrl(previewUrl) && previewUrl && (report.file_type === "jpeg" || report.file_type === "png") && (
            <figure className="relative border border-[var(--line-strong)] bg-[var(--surface)] p-3 shadow-[var(--shadow-soft)]">
              <Cross className="-left-2 -top-2" />
              <Cross className="-right-2 -top-2" />
              <img
                src={previewUrl}
                alt={`Preview of ${report.file_name}`}
                width={extras?.width ?? undefined}
                height={extras?.height ?? undefined}
                loading="lazy"
                decoding="async"
                style={
                  extras?.width && extras?.height
                    ? { aspectRatio: `${extras.width} / ${extras.height}` }
                    : undefined
                }
                className="max-h-[340px] w-full rounded-xl object-contain"
              />
              <figcaption className="mt-3 flex flex-wrap justify-between gap-2 border-t border-[var(--line)] pt-3 font-mono-d text-[10.5px] uppercase tracking-[0.14em] text-[var(--ink-2)]">
                <span>Plate — {report.file_name}</span>
                <span>
                  {extras?.width && extras?.height
                    ? `${extras.width} × ${extras.height} px`
                    : fileTypeLabel(report.file_type)}
                  {extras?.aspect ? ` · ${extras.aspect}` : ""}
                </span>
              </figcaption>
            </figure>
          )}

          {extras?.palette && extras.palette.length > 0 && (
            <div>
              <div className="flex justify-between">
                <Label>Dominant colours — sampled</Label>
                <Label>Tap to copy</Label>
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-px overflow-hidden rounded-2xl border border-[var(--line-strong)] bg-[var(--line-strong)] sm:grid-cols-6">
                {extras.palette.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    title={`Copy ${hex}`}
                    onClick={() => {
                      if (copyText(hex)) {
                        setCopied(hex);
                        setTimeout(() => setCopied(""), 1400);
                      }
                    }}
                    className="group bg-[var(--surface)] p-2 text-left"
                  >
                    <span
                      className="block h-12 w-full rounded-lg transition-transform duration-300 group-hover:scale-[0.96]"
                      style={{ background: hex }}
                    />
                    <span className="mt-1.5 block font-mono-d text-[10px] tracking-wide">
                      {copied === hex ? "Copied ✓" : hex}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Gliding Inspection Views */}
          <div className="pt-2">
            <GlideTabs
              semantics="tab"
              ariaLabel="Inspection views"
              value={subTab}
              onChange={(id) => setSubTab(id as SubTab)}
              options={[
                ...(isInspectOnly ? [{ id: "all", label: "Full X-Ray (All)", testId: "tab-all" }] : []),
                {
                  id: "risks",
                  label: isCleanOnly
                    ? `Cleanable & Risks (${removableFindings.length}/${totalCount})`
                    : `Metadata & Risks (${totalCount})`,
                  testId: "tab-risks",
                },
                ...(report.details_before
                  ? [
                      { id: "overview", label: "Overview & Contents", testId: "tab-overview" },
                      {
                        id: "structure",
                        label: `File Structure (${report.details_before.structure.length})`,
                        testId: "tab-structure",
                      },
                    ]
                  : []),
              ]}
              btnClassName="px-4 py-2.5 text-[12.5px]"
            />
          </div>

          {/* FULL X-RAY (ALL) — Dedicated Inspect default shows EVERY detail & part together */}
          {subTab === "all" && (
            <div className="tab-panel space-y-10">
              {!hasErrors && (
                <section aria-label="Discovered metadata and hidden risks">
                  <div className="mb-3 flex items-baseline justify-between border-b border-[var(--line)] pb-2">
                    <Label>01 — Metadata &amp; hidden risks</Label>
                    <span className="font-mono-d text-[11px] font-semibold text-[var(--accent-ink)]">
                      {totalCount} found ({removableFindings.length} cleanable)
                    </span>
                  </div>
                  {totalCount === 0 ? (
                    <p className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 text-[14px] text-[var(--ink-2)]">
                      No known metadata or hidden risks were detected in this file. Full structural &amp; content
                      breakdown follows below.
                    </p>
                  ) : (
                    <FindingsList findings={report.before} />
                  )}
                </section>
              )}

              {report.details_before && (
                <>
                  <section aria-label="Overview, cryptographic fingerprint and contents">
                    <div className="mb-4 border-b border-[var(--line)] pb-2">
                      <Label>02 — Overview, hex header &amp; contents</Label>
                    </div>
                    <OverviewPanel
                      details={report.details_before}
                      hexDumpText={extras?.hexDump}
                      copied={copied}
                      setCopied={setCopied}
                    />
                  </section>

                  <section aria-label="Internal file structure">
                    <div className="mb-4 border-b border-[var(--line)] pb-2">
                      <Label>03 — Internal file structure map</Label>
                    </div>
                    <StructurePanel details={report.details_before} />
                  </section>
                </>
              )}
            </div>
          )}

          {subTab === "risks" && !hasErrors && (
            <section className="tab-panel space-y-6" aria-label="Discovered metadata and hidden risks">
              {isCleanOnly ? (
                <>
                  <div>
                    <div className="mb-3 flex items-baseline justify-between border-b border-[var(--line)] pb-2">
                      <Label>Cleanable items removed by Clear all things</Label>
                      <span className="font-mono-d text-[11px] font-semibold text-[var(--accent-ink)]">
                        {removableFindings.length}
                      </span>
                    </div>
                    {removableFindings.length === 0 ? (
                      <p className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 text-[14px] leading-relaxed text-[var(--ink-2)]">
                        0 removable metadata fields were found in this file. You can still click{" "}
                        <strong className="text-[var(--ink)]">Clear all things</strong> to generate a verified clean
                        copy.
                      </p>
                    ) : (
                      <FindingsList
                        findings={removableFindings}
                        selectable={isText}
                        selectedIds={selectedIds}
                        onToggleSelect={(id, checked) => setSelectedIds((prev) => ({ ...prev, [id]: checked }))}
                      />
                    )}
                  </div>

                  {nonRemovableFindings.length > 0 && (
                    <div>
                      <div className="mb-3 flex items-baseline justify-between border-b border-[var(--line)] pb-2">
                        <Label>Remaining risks / preserved info (not auto-removed)</Label>
                        <span className="font-mono-d text-[11px] font-semibold text-[var(--warn)]">
                          {nonRemovableFindings.length}
                        </span>
                      </div>
                      <FindingsList findings={nonRemovableFindings} />
                    </div>
                  )}
                </>
              ) : totalCount === 0 ? (
                <p className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 text-[14px] leading-relaxed text-[var(--ink-2)]">
                  No metadata or hidden risks were detected in this file. Open{" "}
                  <strong className="text-[var(--ink)]">Overview &amp; Contents</strong> or{" "}
                  <strong className="text-[var(--ink)]">File Structure</strong> above to inspect every chunk, object, or
                  entry inside this file.
                </p>
              ) : (
                <FindingsList
                  findings={report.before}
                  selectable={isText}
                  selectedIds={selectedIds}
                  onToggleSelect={(id, checked) => setSelectedIds((prev) => ({ ...prev, [id]: checked }))}
                />
              )}
            </section>
          )}

          {subTab === "overview" && report.details_before && (
            <OverviewPanel
              details={report.details_before}
              hexDumpText={extras?.hexDump}
              copied={copied}
              setCopied={setCopied}
            />
          )}

          {subTab === "structure" && report.details_before && <StructurePanel details={report.details_before} />}
        </div>
      ) : (
        <p className="mt-7 text-[14px] leading-relaxed text-[var(--ink-3)]">
          {isInspectOnly
            ? "No file inspected yet. Drop any JPEG, PNG, PDF, DOCX, audio, video, or plain-text file above to run a complete structural X-Ray — or try an offline specimen below."
            : isCleanOnly
              ? "No file loaded yet. Drop a file above (or inspect one first on 01 Inspect) to see every cleanable detail and clear them in one click."
              : "No file inspected yet. Drop any JPEG, PNG, PDF, DOCX, audio, video, or plain-text file above — or try one of the offline specimens below."}
        </p>
      )}
    </div>
  );
}

export default FileWorkbench;
