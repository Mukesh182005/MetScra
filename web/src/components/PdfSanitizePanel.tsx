import { useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  Check,
  FileUp,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import type { CleanOptions } from "../generated/CleanOptions";
import type { PdfSanitizeOptions } from "../generated/PdfSanitizeOptions";
import type { Report } from "../generated/Report";
import { triggerBlobDownload, type CleanOutcome } from "../lib/editorial";
import { allowsDownload, fileTypeLabel, formatBytes, mimeForType, statusLabel } from "../lib/status";
import { sanitizeDownloadFileName } from "../lib/urlSafety";
import { Label, SkeletonPanel } from "./EditorialUI";
import { FindingsList } from "./FileWorkbench";

const DEFAULT_SANITIZE: PdfSanitizeOptions = {
  strip_metadata: true,
  strip_javascript: true,
  strip_attachments: true,
  strip_annotations: true,
  clear_form_values: true,
  strip_thumbnails: true,
  clean_embedded_images: true,
  strip_trailing_bytes: true,
};

type SanitizeToggleDef = {
  key: keyof PdfSanitizeOptions;
  label: string;
  desc: string;
  matchCount: (r: Report) => number;
};

const SANITIZE_TOGGLES: SanitizeToggleDef[] = [
  {
    key: "strip_metadata",
    label: "Strip /Info, XMP & /PieceInfo metadata",
    desc: "Removes trailer /Info, file /ID, all XMP XML streams and private editor state.",
    matchCount: (r) =>
      r.before.filter(
        (f) => f.location === "PDF /Info" || f.location === "PDF /PieceInfo" || f.location.startsWith("PDF XMP"),
      ).length,
  },
  {
    key: "strip_javascript",
    label: "Remove JavaScript, /OpenAction, /AA & /Launch",
    desc: "Strips embedded scripts, auto-open triggers and command-launch actions.",
    matchCount: (r) => r.before.filter((f) => f.field === "PDF JavaScript / Automatic Actions").length,
  },
  {
    key: "strip_attachments",
    label: "Remove embedded file attachments",
    desc: "Strips /EmbeddedFiles name trees, /AF, /Filespec objects and FileAttachment annotations.",
    matchCount: (r) => r.before.filter((f) => f.field === "PDF File Attachments").length,
  },
  {
    key: "strip_annotations",
    label: "Remove annotations & reviewer comments",
    desc: "Strips non-widget page comments, highlights, sticky notes and reviewer names.",
    matchCount: (r) => r.before.filter((f) => f.field === "PDF Annotations / Comments").length,
  },
  {
    key: "clear_form_values",
    label: "Clear populated form field values & XFA",
    desc: "Clears /V, /RV and cached /AP appearance streams from AcroForm fields and strips dynamic XFA XML.",
    matchCount: (r) => r.before.filter((f) => f.field === "PDF Form Values").length,
  },
  {
    key: "strip_thumbnails",
    label: "Remove embedded page thumbnails (/Thumb)",
    desc: "Drops cached page preview images that can retain unredacted snapshots.",
    matchCount: () => 0,
  },
  {
    key: "clean_embedded_images",
    label: "Clean EXIF/GPS inside embedded JPEG images",
    desc: "Losslessly strips EXIF, GPS, XMP & thumbnails inside DCTDecode page images (keeps ICC & orientation).",
    matchCount: (r) => r.before.filter((f) => f.location.startsWith("PDF Image XObject")).length,
  },
  {
    key: "strip_trailing_bytes",
    label: "Strip leading/trailing bytes & incremental history",
    desc: "Prunes unreferenced objects and rewrites a clean single-revision PDF ending at %%EOF.",
    matchCount: (r) =>
      r.before.filter(
        (f) =>
          f.field === "Trailing data after %%EOF" ||
          f.field === "Leading data before %PDF-" ||
          f.field === "Incremental Update History",
      ).length,
  },
];

export type PdfSanitizePanelProps = {
  file: File | null;
  report: Report | null;
  cleanOutcome: CleanOutcome | null;
  dragging: boolean;
  setDragging: (b: boolean) => void;
  busy: string;
  fileError: string;
  onPickFile: (f: File) => void;
  onClean: (options?: Partial<CleanOptions>) => void;
  onBackToInspection: () => void;
  onReset: () => void;
};

export function PdfSanitizePanel({
  file,
  report,
  cleanOutcome,
  dragging,
  setDragging,
  busy,
  fileError,
  onPickFile,
  onClean,
  onBackToInspection,
  onReset,
}: PdfSanitizePanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [opts, setOpts] = useState<PdfSanitizeOptions>(DEFAULT_SANITIZE);

  const isPdf = report?.file_type === "pdf";
  const hasErrors = Boolean(report && report.errors.length > 0);
  const selectedCount = Object.values(opts).filter(Boolean).length;

  const [downloadError, setDownloadError] = useState("");
  const triggerDownload = () => {
    if (!cleanOutcome?.outputBytes || !allowsDownload(cleanOutcome.report.status)) return;
    setDownloadError("");
    const blob = new Blob([new Uint8Array(cleanOutcome.outputBytes)], {
      type: mimeForType(cleanOutcome.report.file_type),
    });
    const res = triggerBlobDownload(
      blob,
      sanitizeDownloadFileName(cleanOutcome.outputName, "document.sanitized.pdf"),
    );
    if (!res.ok) setDownloadError(res.error);
  };

  if (busy) {
    return <SkeletonPanel />;
  }

  if (cleanOutcome && cleanOutcome.outputName.includes(".sanitized.")) {
    const st = cleanOutcome.report.status;
    const ok = allowsDownload(st);
    return (
      <div className="tab-panel space-y-6">
        <div
          data-testid="pdf-sanitize-result"
          className={`rounded-[24px] border p-6 shadow-[var(--shadow-soft)] ${
            ok ? "border-[var(--good)] bg-[var(--tint-good)]" : "border-[var(--bad)] bg-[var(--tint-bad)]"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 font-mono-d text-[11px] font-bold uppercase tracking-[0.16em]">
              {ok ? (
                <ShieldCheck className="h-4 w-4 text-[var(--good)]" aria-hidden="true" />
              ) : (
                <TriangleAlert className="h-4 w-4 text-[var(--bad)]" aria-hidden="true" />
              )}
              {statusLabel(st)}
            </span>
            <span className="font-mono-d text-[11px] text-[var(--ink-2)]">{cleanOutcome.outputName}</span>
          </div>
          <p className="mt-2.5 text-[14px] leading-relaxed text-[var(--ink)]">
            {ok
              ? "Sanitized PDF was rewritten from scratch and re-scanned. Original file was never modified."
              : cleanOutcome.report.errors.join(" ") || "Sanitized PDF did not pass verification."}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            {ok && cleanOutcome.outputBytes && (
              <button
                type="button"
                data-testid="sanitize-download-btn"
                onClick={triggerDownload}
                className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-6 py-3 text-[13px] font-bold text-[var(--paper)]"
              >
                <ArrowDownToLine className="h-4 w-4" aria-hidden="true" />
                <span>Download {cleanOutcome.outputName}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onBackToInspection}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-2.5 text-[12.5px] font-semibold text-[var(--ink)] hover:bg-[var(--paper-2)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to options
            </button>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-2.5 text-[12.5px] font-semibold text-[var(--ink)] hover:bg-[var(--paper-2)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Choose another PDF
            </button>
          </div>
          {downloadError && (
            <p role="alert" className="mt-3 text-[13px] font-medium text-[var(--bad)]">
              {downloadError}
            </p>
          )}
        </div>

        <div>
          <div className="mb-3 flex items-baseline justify-between border-b border-[var(--line)] pb-2">
            <Label>Remaining items after re-scan</Label>
            <span className="font-mono-d text-[11px] font-semibold text-[var(--good)]">
              {cleanOutcome.report.after.length}
            </span>
          </div>
          {cleanOutcome.report.after.length === 0 ? (
            <div className="rounded-2xl border border-[var(--good)]/40 bg-[var(--tint-good)] p-5 text-[13.5px] text-[var(--good)]">
              <p className="flex items-center gap-2">
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> 0 known risky fields found by MetScar in the
                sanitized PDF.
              </p>
            </div>
          ) : (
            <FindingsList findings={cleanOutcome.report.after} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <input
        ref={inputRef}
        type="file"
        data-testid="sanitize-file-input"
        accept=".pdf,application/pdf"
        className="sr-only"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) onPickFile(picked);
          e.target.value = "";
        }}
      />

      {!file || !report || !isPdf ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const dropped = e.dataTransfer.files[0];
            if (dropped) onPickFile(dropped);
          }}
          className={`rounded-[24px] border-2 border-dashed p-10 text-center transition-colors ${
            dragging
              ? "border-[var(--vermilion)] bg-[var(--tint-accent)]"
              : "border-[var(--line-strong)] bg-[var(--surface)]"
          }`}
        >
          <FileUp className="mx-auto h-8 w-8 text-[var(--accent-ink)]" aria-hidden="true" />
          <h2 className="font-serif-d mt-4 text-[1.7rem] font-bold">Drop a PDF for deep sanitization</h2>
          <p className="mx-auto mt-2 max-w-[48ch] text-[13.5px] leading-relaxed text-[var(--ink-2)]">
            {report && !isPdf
              ? `Currently loaded file is ${fileTypeLabel(report.file_type)}. Choose a PDF to use Sanitize PDF.`
              : "Selectively strip JavaScript, attachments, comments, form values, page thumbnails, embedded JPEG EXIF, and metadata into a freshly rewritten name.sanitized.pdf."}
          </p>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="btn-fill mt-6 inline-flex items-center gap-2 bg-[var(--ink)] px-6 py-3 text-[13px] font-bold text-[var(--paper)]"
          >
            Choose PDF
          </button>
          {fileError && <p className="mt-4 text-[13px] font-medium text-[var(--bad)]">{fileError}</p>}
        </div>
      ) : (
        <div className="rounded-[24px] border border-[var(--line-strong)] bg-[var(--surface)] p-6 shadow-[var(--shadow-soft)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-4">
            <div>
              <Label>Deep PDF Sanitizer (8 checks)</Label>
              <p className="mt-1 font-mono-d text-[12.5px] font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
                {report.file_name} · {formatBytes(report.size)} · {report.before.length} finding(s) detected
              </p>
            </div>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-3.5 py-1.5 text-[12px] font-semibold text-[var(--ink)] hover:bg-[var(--paper-2)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Change PDF
            </button>
          </div>

          {hasErrors ? (
            <div role="alert" className="mt-5 rounded-2xl border border-[var(--bad)] bg-[var(--tint-bad)] p-4 text-[13.5px]">
              {report.errors.join(" ")}
            </div>
          ) : (
            <>
              <div className="mt-5 space-y-2.5">
                {SANITIZE_TOGGLES.map((t) => {
                  const hits = t.matchCount(report);
                  const checked = opts[t.key];
                  return (
                    <label
                      key={t.key}
                      className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3.5 transition-colors hover:border-[var(--line-strong)]"
                    >
                      <input
                        type="checkbox"
                        data-testid={`sanitize-opt-${t.key}`}
                        checked={checked}
                        onChange={(e) => setOpts((prev) => ({ ...prev, [t.key]: e.target.checked }))}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--vermilion)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2 text-[13.5px] font-bold text-[var(--ink)]">
                          <span>{t.label}</span>
                          {hits > 0 && (
                            <span className="rounded-full border border-[var(--bad)] bg-[var(--tint-bad)] px-2 py-0.5 font-mono-d text-[10px] font-bold uppercase tracking-wider text-[var(--bad)]">
                              {hits} found
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-[12.5px] leading-relaxed text-[var(--ink-2)]">{t.desc}</span>
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-5">
                <p className="text-[12px] text-[var(--ink-3)]">
                  Refuses encrypted &amp; signed PDFs. Outputs verified <code>name.sanitized.pdf</code>.
                </p>
                <button
                  type="button"
                  data-testid="pdf-sanitize-btn"
                  disabled={selectedCount === 0}
                  onClick={() => onClean({ mode: "pdf_sanitize", pdf_sanitize: opts })}
                  className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-6 py-3.5 text-[13.5px] font-bold text-[var(--paper)] disabled:opacity-45"
                >
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  <span>Sanitize PDF ({selectedCount} rules) &amp; verify</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
