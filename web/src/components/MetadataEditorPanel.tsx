import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  Check,
  FileUp,
  Plus,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import type { MetadataEditPatch } from "../generated/MetadataEditPatch";
import type { Report } from "../generated/Report";
import type { CleanOutcome } from "../lib/editorial";
import { allowsDownload, fileTypeLabel, formatBytes, mimeForType, statusLabel } from "../lib/status";
import { Label, SkeletonPanel } from "./EditorialUI";
import { FindingsList } from "./FileWorkbench";

type FieldKey =
  | "title"
  | "author"
  | "copyright"
  | "description"
  | "keywords"
  | "comment"
  | "software"
  | "datetime";

const IMAGE_EDIT_FIELDS: { key: FieldKey; label: string; placeholder: string; hint: string }[] = [
  { key: "title", label: "Title", placeholder: "e.g. North Ridge Study", hint: "PNG Title / JPEG XMP dc:title" },
  { key: "author", label: "Author / Artist", placeholder: "e.g. Field Desk", hint: "PNG Author / JPEG EXIF Artist" },
  { key: "copyright", label: "Copyright", placeholder: "e.g. © 2026 Studio", hint: "PNG Copyright / JPEG EXIF Copyright" },
  { key: "software", label: "Software", placeholder: "e.g. Darktable", hint: "PNG Software / JPEG EXIF Software" },
  { key: "datetime", label: "Creation Date", placeholder: "e.g. 2026:12:30 12:00:00", hint: "PNG Creation Time / JPEG EXIF DateTime" },
  { key: "keywords", label: "Keywords", placeholder: "e.g. landscape, fog, film", hint: "Comma-separated keywords" },
  { key: "description", label: "Description", placeholder: "Short caption or image description", hint: "PNG Description / JPEG ImageDescription" },
  { key: "comment", label: "Comment", placeholder: "Optional image comment", hint: "PNG Comment / JPEG COM segment" },
];

function extractInitialFields(report: Report | null): Record<FieldKey, string> {
  const init: Record<FieldKey, string> = {
    title: "",
    author: "",
    copyright: "",
    description: "",
    keywords: "",
    comment: "",
    software: "",
    datetime: "",
  };
  if (!report) return init;
  const kwList: string[] = [];

  for (const f of report.before) {
    const low = f.field.toLowerCase();
    if (!init.title && (low === "title" || low === "dc:title")) {
      init.title = f.value;
    } else if (!init.author && (low === "author" || low === "artist" || low === "dc:creator")) {
      init.author = f.value;
    } else if (!init.copyright && (low === "copyright" || low === "dc:rights")) {
      init.copyright = f.value;
    } else if (!init.description && (low === "description" || low === "imagedescription" || low === "dc:description")) {
      init.description = f.value;
    } else if (low === "keywords" || low === "dc:subject") {
      if (f.value && !kwList.includes(f.value)) kwList.push(f.value);
    } else if (!init.comment && low === "comment") {
      init.comment = f.value;
    } else if (!init.software && (low === "software" || low === "xmp:creatortool")) {
      init.software = f.value;
    } else if (!init.datetime && (low === "creation time" || low === "datetime" || low === "xmp:createdate")) {
      init.datetime = f.value;
    }
  }
  if (kwList.length > 0) {
    init.keywords = kwList.join(", ");
  }
  return init;
}

export type MetadataEditorPanelProps = {
  file: File | null;
  report: Report | null;
  cleanOutcome: CleanOutcome | null;
  dragging: boolean;
  setDragging: (b: boolean) => void;
  busy: string;
  fileError: string;
  onPickFile: (f: File) => void;
  onEdit: (patch: MetadataEditPatch) => void;
  onBackToInspection: () => void;
  onReset: () => void;
};

export function MetadataEditorPanel({
  file,
  report,
  cleanOutcome,
  dragging,
  setDragging,
  busy,
  fileError,
  onPickFile,
  onEdit,
  onBackToInspection,
  onReset,
}: MetadataEditorPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [values, setValues] = useState<Record<FieldKey, string>>(() => extractInitialFields(report));
  const [initialValues, setInitialValues] = useState<Record<FieldKey, string>>(() => extractInitialFields(report));
  const [customRows, setCustomRows] = useState<{ id: number; key: string; value: string }[]>([]);
  const [stripOtherTags, setStripOtherTags] = useState(true);
  const nextRowId = useRef(1);

  const reportKey = report ? `${report.file_name}:${report.size}:${report.before.length}` : "";
  useEffect(() => {
    const seeded = extractInitialFields(report);
    setValues(seeded);
    setInitialValues(seeded);
    setCustomRows([]);
  }, [reportKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const isSupportedImage = report?.file_type === "jpeg" || report?.file_type === "png";
  const hasErrors = Boolean(report && report.errors.length > 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fields: Record<string, string> = {};
    for (const def of IMAGE_EDIT_FIELDS) {
      const cur = values[def.key].trim();
      const orig = initialValues[def.key].trim();
      if (stripOtherTags) {
        if (cur) fields[def.key] = cur;
      } else if (cur !== orig) {
        // Send empty string when user explicitly cleared a pre-existing field (single-field removal!)
        fields[def.key] = cur;
      } else if (cur && !orig) {
        fields[def.key] = cur;
      }
    }
    const custom_fields: Record<string, string> = {};
    for (const row of customRows) {
      const k = row.key.trim();
      if (k) custom_fields[k] = row.value.trim();
    }
    onEdit({
      strip_other_tags: stripOtherTags,
      strip_cover_art: false,
      fields,
      custom_fields,
    });
  };

  const triggerDownload = () => {
    if (!cleanOutcome?.outputBytes || !allowsDownload(cleanOutcome.report.status)) return;
    const blob = new Blob([new Uint8Array(cleanOutcome.outputBytes)], {
      type: mimeForType(cleanOutcome.report.file_type),
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = cleanOutcome.outputName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2_000);
  };

  if (busy) {
    return <SkeletonPanel />;
  }

  // Verified Edited Output View
  if (cleanOutcome && cleanOutcome.outputName.includes(".edited.")) {
    const st = cleanOutcome.report.status;
    const ok = allowsDownload(st);
    return (
      <div className="tab-panel space-y-6">
        <div
          data-testid="edit-result-status"
          className={`rounded-[24px] border p-6 shadow-[var(--shadow-soft)] ${
            ok
              ? "border-[var(--good)] bg-[var(--tint-good)]"
              : "border-[var(--bad)] bg-[var(--tint-bad)]"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 font-mono-d text-[11px] font-bold uppercase tracking-[0.16em]">
              {ok ? (
                <ShieldCheck className="h-4 w-4 text-[var(--good)]" aria-hidden="true" />
              ) : (
                <TriangleAlert className="h-4 w-4 text-[var(--bad)]" aria-hidden="true" />
              )}
              {ok ? "EDIT VERIFIED — Re-scanned from scratch" : statusLabel(st)}
            </span>
            <span className="font-mono-d text-[11px] text-[var(--ink-2)]">{cleanOutcome.outputName}</span>
          </div>
          <p className="mt-2.5 text-[14px] leading-relaxed text-[var(--ink)]">
            {ok
              ? "Your edited copy was built losslessly without modifying the original file, then re-parsed from scratch to verify every requested field."
              : cleanOutcome.report.errors.join(" ") || "The edited copy did not pass verification."}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            {ok && cleanOutcome.outputBytes && (
              <button
                type="button"
                data-testid="edit-download-btn"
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
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to editor
            </button>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-2.5 text-[12.5px] font-semibold text-[var(--ink)] hover:bg-[var(--paper-2)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Choose another file
            </button>
          </div>
        </div>

        {cleanOutcome.report.warnings.length > 0 && (
          <div className="rounded-2xl border border-[var(--warn)] bg-[var(--tint-warn)] px-5 py-4 text-[13px]">
            <p className="font-mono-d text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--warn)]">Notes</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">
              {cleanOutcome.report.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <div className="mb-3 flex items-baseline justify-between border-b border-[var(--line)] pb-2">
            <Label>Verified fields in edited copy</Label>
            <span className="font-mono-d text-[11px] font-semibold text-[var(--good)]">
              {cleanOutcome.report.after.length}
            </span>
          </div>
          {cleanOutcome.report.after.length === 0 ? (
            <div className="rounded-2xl border border-[var(--good)]/40 bg-[var(--tint-good)] p-5 text-[13.5px] text-[var(--good)]">
              <p className="flex items-center gap-2">
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> 0 metadata fields remain in the edited copy.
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
      {/* Hidden input + Dropzone when no supported image is loaded */}
      <input
        ref={inputRef}
        type="file"
        data-testid="editor-file-input"
        accept=".jpg,.jpeg,.png,image/jpeg,image/png"
        className="sr-only"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) onPickFile(picked);
          e.target.value = "";
        }}
      />

      {!file || !report || !isSupportedImage ? (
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
          <h2 className="font-serif-d mt-4 text-[1.7rem] font-bold">Drop a JPEG or PNG to edit metadata</h2>
          <p className="mx-auto mt-2 max-w-[46ch] text-[13.5px] leading-relaxed text-[var(--ink-2)]">
            {report && !isSupportedImage
              ? `Currently loaded file is ${fileTypeLabel(report.file_type)}. Choose a JPEG or PNG to use the Image Metadata Editor.`
              : "Writes your explicit metadata fields losslessly into a new verified copy (name.edited.jpg / name.edited.png) without modifying the original."}
          </p>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="btn-fill mt-6 inline-flex items-center gap-2 bg-[var(--ink)] px-6 py-3 text-[13px] font-bold text-[var(--paper)]"
          >
            Choose JPEG or PNG
          </button>
          {fileError && <p className="mt-4 text-[13px] font-medium text-[var(--bad)]">{fileError}</p>}
        </div>
      ) : (
        <form
          onSubmit={handleSubmit}
          className="rounded-[24px] border border-[var(--line-strong)] bg-[var(--surface)] p-6 shadow-[var(--shadow-soft)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-4">
            <div>
              <Label>Lossless Image Metadata Editor</Label>
              <p className="mt-1 font-mono-d text-[12.5px] font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
                {report.file_name} · {fileTypeLabel(report.file_type)} · {formatBytes(report.size)}
              </p>
            </div>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-3.5 py-1.5 text-[12px] font-semibold text-[var(--ink)] hover:bg-[var(--paper-2)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Change image
            </button>
          </div>

          {hasErrors ? (
            <div role="alert" className="mt-5 rounded-2xl border border-[var(--bad)] bg-[var(--tint-bad)] p-4 text-[13.5px]">
              {report.errors.join(" ")}
            </div>
          ) : (
            <>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                {IMAGE_EDIT_FIELDS.map((field) => (
                  <div key={field.key} className={field.key === "description" || field.key === "comment" ? "sm:col-span-2" : ""}>
                    <label
                      htmlFor={`meta-edit-${field.key}`}
                      className="flex items-baseline justify-between gap-2 font-mono-d text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-2)]"
                    >
                      <span>{field.label}</span>
                      <span className="text-[9.5px] font-normal normal-case tracking-normal text-[var(--ink-3)]">
                        {field.hint}
                      </span>
                    </label>
                    <input
                      id={`meta-edit-${field.key}`}
                      data-testid={`edit-field-${field.key}`}
                      type="text"
                      value={values[field.key]}
                      placeholder={field.placeholder}
                      onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      className="mt-1.5 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--paper)] px-3.5 py-2.5 text-[13.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)]"
                    />
                  </div>
                ))}
              </div>

              {/* Custom key/value fields */}
              <div className="mt-6 border-t border-[var(--line)] pt-5">
                <div className="flex items-center justify-between gap-2">
                  <Label>Custom tags (optional)</Label>
                  <button
                    type="button"
                    onClick={() =>
                      setCustomRows((prev) => [...prev, { id: nextRowId.current++, key: "", value: "" }])
                    }
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-3 py-1 font-mono-d text-[10.5px] font-semibold text-[var(--ink)] hover:bg-[var(--paper-2)]"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" /> Add custom field
                  </button>
                </div>
                {customRows.length > 0 && (
                  <div className="mt-3 space-y-2.5">
                    {customRows.map((row) => (
                      <div key={row.id} className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          aria-label="Custom field key"
                          placeholder="Key (e.g. Project)"
                          value={row.key}
                          onChange={(e) =>
                            setCustomRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r)),
                            )
                          }
                          className="min-w-[140px] flex-1 rounded-xl border border-[var(--line-strong)] bg-[var(--paper)] px-3 py-2 font-mono-d text-[12.5px]"
                        />
                        <input
                          type="text"
                          aria-label="Custom field value"
                          placeholder="Value"
                          value={row.value}
                          onChange={(e) =>
                            setCustomRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r)),
                            )
                          }
                          className="min-w-[180px] flex-[2] rounded-xl border border-[var(--line-strong)] bg-[var(--paper)] px-3 py-2 text-[13px]"
                        />
                        <button
                          type="button"
                          aria-label="Remove custom field"
                          onClick={() => setCustomRows((prev) => prev.filter((r) => r.id !== row.id))}
                          className="rounded-xl border border-[var(--line)] p-2 text-[var(--ink-3)] hover:text-[var(--bad)]"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Safety toggle */}
              <div className="mt-5 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4">
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    data-testid="edit-strip-other-checkbox"
                    checked={stripOtherTags}
                    onChange={(e) => setStripOtherTags(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--vermilion)]"
                  />
                  <span className="text-[13px] leading-relaxed text-[var(--ink)]">
                    <strong>Strip all other unedited metadata</strong> (recommended — removes GPS, camera serials,
                    thumbnails &amp; trailing bytes while preserving ICC colour profile and orientation). Uncheck to
                    add or clear only the individual fields you change above.
                  </span>
                </label>
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                <p className="text-[12px] text-[var(--ink-3)]">
                  Outputs a brand-new verified copy (<code>name.edited.{report.file_type === "png" ? "png" : "jpg"}</code>). Original is never modified.
                </p>
                <button
                  type="submit"
                  data-testid="edit-save-btn"
                  className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-6 py-3.5 text-[13.5px] font-bold text-[var(--paper)]"
                >
                  <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                  <span>Write &amp; verify edited copy</span>
                </button>
              </div>
            </>
          )}
        </form>
      )}
    </div>
  );
}
