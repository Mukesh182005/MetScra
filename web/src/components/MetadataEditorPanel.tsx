import { useRef, useState } from "react";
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
import type { FileType } from "../generated/FileType";
import type { MetadataEditPatch } from "../generated/MetadataEditPatch";
import type { Report } from "../generated/Report";
import { triggerBlobDownload, type CleanOutcome } from "../lib/editorial";
import { allowsDownload, fileTypeLabel, formatBytes, mimeForType, statusLabel } from "../lib/status";
import { sanitizeDownloadFileName } from "../lib/urlSafety";
import { Label, SkeletonPanel } from "./EditorialUI";
import { FindingsList } from "./FileWorkbench";

export type EditorKind = "image" | "pdf" | "docs" | "audio" | "video";

type FieldDef = {
  key: string;
  label: string;
  placeholder: string;
  hint: string;
  wide?: boolean;
  matchFields: string[];
};

const SCHEMAS: Record<
  EditorKind,
  {
    title: string;
    accept: string;
    formatLabel: string;
    extHint: string;
    supportedTypes: FileType[];
    stripNote: string;
    fields: FieldDef[];
  }
> = {
  image: {
    title: "Lossless Image Metadata Editor",
    accept: ".jpg,.jpeg,.png,image/jpeg,image/png",
    formatLabel: "JPEG or PNG",
    extHint: "jpg / png",
    supportedTypes: ["jpeg", "png"],
    stripNote:
      "Removes GPS, camera serials, thumbnails & trailing bytes while preserving ICC colour profile and orientation.",
    fields: [
      { key: "title", label: "Title", placeholder: "e.g. North Ridge Study", hint: "PNG Title / JPEG XMP dc:title", matchFields: ["title", "dc:title"] },
      { key: "author", label: "Author / Artist", placeholder: "e.g. Field Desk", hint: "PNG Author / JPEG EXIF Artist", matchFields: ["author", "artist", "dc:creator"] },
      { key: "copyright", label: "Copyright", placeholder: "e.g. © 2026 Studio", hint: "PNG Copyright / JPEG EXIF Copyright", matchFields: ["copyright", "dc:rights"] },
      { key: "software", label: "Software", placeholder: "e.g. Darktable", hint: "PNG Software / JPEG EXIF Software", matchFields: ["software", "xmp:creatortool"] },
      { key: "datetime", label: "Creation Date", placeholder: "e.g. 2026:12:30 12:00:00", hint: "PNG Creation Time / JPEG DateTime", matchFields: ["creation time", "datetime", "xmp:createdate"] },
      { key: "keywords", label: "Keywords", placeholder: "e.g. landscape, fog, film", hint: "Comma-separated keywords", matchFields: ["keywords", "dc:subject"] },
      { key: "description", label: "Description", placeholder: "Short caption or image description", hint: "PNG Description / JPEG ImageDescription", wide: true, matchFields: ["description", "imagedescription", "dc:description"] },
      { key: "comment", label: "Comment", placeholder: "Optional image comment", hint: "PNG Comment / JPEG COM segment", wide: true, matchFields: ["comment"] },
    ],
  },
  pdf: {
    title: "PDF /Info Metadata Editor",
    accept: ".pdf,application/pdf",
    formatLabel: "PDF",
    extHint: "pdf",
    supportedTypes: ["pdf"],
    stripNote:
      "Removes unedited /Info keys, stale XMP streams, file /ID, /PieceInfo & trailing bytes (refuses encrypted/signed PDFs).",
    fields: [
      { key: "title", label: "Title", placeholder: "e.g. Annual Field Report", hint: "PDF /Info /Title", matchFields: ["title", "dc:title"] },
      { key: "author", label: "Author", placeholder: "e.g. Field Desk", hint: "PDF /Info /Author", matchFields: ["author", "dc:creator"] },
      { key: "subject", label: "Subject", placeholder: "e.g. Quarterly Summary", hint: "PDF /Info /Subject", matchFields: ["subject", "dc:description"] },
      { key: "keywords", label: "Keywords", placeholder: "e.g. finance, report, 2026", hint: "PDF /Info /Keywords", matchFields: ["keywords", "dc:subject", "pdf:keywords"] },
      { key: "creator", label: "Creator", placeholder: "e.g. Typst", hint: "PDF /Info /Creator", matchFields: ["creator", "xmp:creatortool"] },
      { key: "producer", label: "Producer", placeholder: "e.g. MetScar", hint: "PDF /Info /Producer", matchFields: ["producer", "pdf:producer"] },
      { key: "creation_date", label: "Creation Date", placeholder: "e.g. D:20261230120000Z", hint: "PDF /Info /CreationDate", matchFields: ["creationdate", "xmp:createdate"] },
      { key: "mod_date", label: "Modification Date", placeholder: "e.g. D:20261230120000Z", hint: "PDF /Info /ModDate", matchFields: ["moddate", "xmp:modifydate"] },
    ],
  },
  docs: {
    title: "DOCX Properties Editor",
    accept: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    formatLabel: "DOCX",
    extHint: "docx",
    supportedTypes: ["docx"],
    stripNote:
      "Empties unedited docProps fields, strips document thumbnail, cleans embedded JPEG/PNG images & sets ZIP timestamps to 1980-01-01.",
    fields: [
      { key: "title", label: "Title", placeholder: "e.g. Project Brief", hint: "docProps/core.xml dc:title", matchFields: ["dc:title", "title"] },
      { key: "author", label: "Author / Creator", placeholder: "e.g. Editorial Desk", hint: "docProps/core.xml dc:creator", matchFields: ["dc:creator", "creator", "author"] },
      { key: "subject", label: "Subject", placeholder: "e.g. Architecture", hint: "docProps/core.xml dc:subject", matchFields: ["dc:subject", "subject"] },
      { key: "keywords", label: "Keywords", placeholder: "e.g. draft, spec", hint: "docProps/core.xml cp:keywords", matchFields: ["cp:keywords", "keywords"] },
      { key: "last_modified_by", label: "Last Modified By", placeholder: "e.g. Reviewer", hint: "docProps/core.xml cp:lastModifiedBy", matchFields: ["cp:lastmodifiedby", "lastmodifiedby"] },
      { key: "category", label: "Category", placeholder: "e.g. Internal", hint: "docProps/core.xml cp:category", matchFields: ["cp:category", "category"] },
      { key: "company", label: "Company", placeholder: "e.g. Field Studio", hint: "docProps/app.xml Company", matchFields: ["company"] },
      { key: "manager", label: "Manager", placeholder: "e.g. Desk Lead", hint: "docProps/app.xml Manager", matchFields: ["manager"] },
      { key: "application", label: "Application", placeholder: "e.g. LibreOffice Writer", hint: "docProps/app.xml Application", matchFields: ["application"] },
      { key: "description", label: "Description", placeholder: "Summary or document comments", hint: "docProps/core.xml dc:description", wide: true, matchFields: ["dc:description", "description"] },
    ],
  },
  audio: {
    title: "Lossless Audio Tag Editor",
    accept: ".mp3,.m4a,.wav,.flac,.ogg,.opus,audio/*",
    formatLabel: "MP3, M4A, WAV, FLAC, or OGG",
    extHint: "mp3 / m4a / wav / flac / ogg",
    supportedTypes: ["mp3", "m4a", "wav", "flac", "ogg"],
    stripNote: "Strips unedited tags & cover art while leaving raw audio frames bit-identical.",
    fields: [
      { key: "title", label: "Title", placeholder: "e.g. Dawn Field Recording", hint: "Track title", matchFields: ["title"] },
      { key: "artist", label: "Artist", placeholder: "e.g. Field Ensemble", hint: "Track artist", matchFields: ["artist"] },
      { key: "album", label: "Album", placeholder: "e.g. Acoustic Notes", hint: "Album title", matchFields: ["album"] },
      { key: "album_artist", label: "Album Artist", placeholder: "e.g. Various Artists", hint: "Album artist", matchFields: ["album artist"] },
      { key: "track", label: "Track #", placeholder: "e.g. 1", hint: "Track number", matchFields: ["track"] },
      { key: "year", label: "Year", placeholder: "e.g. 2026", hint: "Recording year", matchFields: ["year"] },
      { key: "genre", label: "Genre", placeholder: "e.g. Field Recording", hint: "Genre", matchFields: ["genre"] },
      { key: "composer", label: "Composer", placeholder: "e.g. Studio Desk", hint: "Composer", matchFields: ["composer"] },
      { key: "copyright", label: "Copyright", placeholder: "e.g. © 2026 Studio", hint: "Copyright", matchFields: ["copyright"] },
      { key: "encoder", label: "Encoder", placeholder: "e.g. FLAC 1.4", hint: "Encoder software", matchFields: ["encoder"] },
      { key: "comment", label: "Comment", placeholder: "Optional audio notes", hint: "Comment tag", wide: true, matchFields: ["comment"] },
    ],
  },
  video: {
    title: "Lossless Video Metadata Editor",
    accept: ".mp4,.mov,.m4v,.3gp,.webm,.mkv,video/*",
    formatLabel: "MP4, MOV, M4V, WebM, or MKV",
    extHint: "mp4 / webm",
    supportedTypes: ["mp4", "webm"],
    stripNote:
      "Strips unedited GPS/XMP/udta/meta atoms with exact stco/co64 offset repair (MP4/MOV) or overwrites Info/Tags/Attachments in-place with EBML Void (WebM/MKV) — zero re-encoding.",
    fields: [
      { key: "title", label: "Title", placeholder: "e.g. North Ridge Timelapse", hint: "MP4 ©nam / MKV TITLE", matchFields: ["title"] },
      { key: "artist", label: "Artist / Creator", placeholder: "e.g. Field Desk", hint: "MP4 ©ART / MKV ARTIST", matchFields: ["artist", "author"] },
      { key: "album", label: "Album / Series", placeholder: "e.g. Coastal Survey", hint: "MP4 ©alb / MKV ALBUM", matchFields: ["album"] },
      { key: "year", label: "Year / Release Date", placeholder: "e.g. 2026", hint: "MP4 ©day / MKV DATE_RELEASED", matchFields: ["year", "date_released"] },
      { key: "genre", label: "Genre", placeholder: "e.g. Documentary", hint: "MP4 ©gen / MKV GENRE", matchFields: ["genre"] },
      { key: "composer", label: "Composer", placeholder: "e.g. Studio Desk", hint: "MP4 ©wrt / MKV COMPOSER", matchFields: ["composer"] },
      { key: "copyright", label: "Copyright", placeholder: "e.g. © 2026 Studio", hint: "MP4 cprt / MKV COPYRIGHT", matchFields: ["copyright"] },
      { key: "encoder", label: "Encoder / Software", placeholder: "e.g. FFmpeg", hint: "MP4 ©too / MKV ENCODER", matchFields: ["encoder", "software", "writingapp", "muxingapp"] },
      { key: "description", label: "Description", placeholder: "Short clip synopsis", hint: "MP4 desc / MKV DESCRIPTION", wide: true, matchFields: ["description"] },
      { key: "comment", label: "Comment", placeholder: "Optional container notes", hint: "MP4 ©cmt / MKV COMMENT", wide: true, matchFields: ["comment"] },
    ],
  },
};

function extractInitialFields(kind: EditorKind, report: Report | null): Record<string, string> {
  const schema = SCHEMAS[kind];
  const init: Record<string, string> = {};
  for (const f of schema.fields) init[f.key] = "";
  if (!report) return init;

  const kwList: string[] = [];
  for (const finding of report.before) {
    const low = finding.field.toLowerCase();
    for (const def of schema.fields) {
      if (def.matchFields.includes(low)) {
        if (def.key === "keywords") {
          if (finding.value && !kwList.includes(finding.value)) kwList.push(finding.value);
        } else if (!init[def.key]) {
          init[def.key] = finding.value;
        }
      }
    }
  }
  if (kwList.length > 0 && "keywords" in init) {
    init.keywords = kwList.join(", ");
  }
  return init;
}

export type MetadataEditorPanelProps = {
  kind: EditorKind;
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
  kind,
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
  const schema = SCHEMAS[kind];
  const inputRef = useRef<HTMLInputElement>(null);
  const [values, setValues] = useState<Record<string, string>>(() => extractInitialFields(kind, report));
  const [initialValues, setInitialValues] = useState<Record<string, string>>(() => extractInitialFields(kind, report));
  const [customRows, setCustomRows] = useState<{ id: number; key: string; value: string }[]>([]);
  const [stripOtherTags, setStripOtherTags] = useState(true);
  const [stripCoverArt, setStripCoverArt] = useState(true);
  const nextRowId = useRef(1);

  const reportKey = `${kind}:${report ? `${report.file_name}:${report.size}:${report.before.length}` : ""}`;
  const [prevReportKey, setPrevReportKey] = useState(reportKey);
  if (reportKey !== prevReportKey) {
    setPrevReportKey(reportKey);
    const seeded = extractInitialFields(kind, report);
    setValues(seeded);
    setInitialValues(seeded);
    setCustomRows([]);
  }

  const isSupportedFile = Boolean(report && schema.supportedTypes.includes(report.file_type));
  const hasErrors = Boolean(report && report.errors.length > 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fields: Record<string, string> = {};
    for (const def of schema.fields) {
      const cur = (values[def.key] ?? "").trim();
      const orig = (initialValues[def.key] ?? "").trim();
      if (stripOtherTags) {
        if (cur) fields[def.key] = cur;
      } else if (cur !== orig) {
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
      strip_cover_art: kind === "audio" ? stripCoverArt : false,
      fields,
      custom_fields,
    });
  };

  const [downloadError, setDownloadError] = useState("");
  const triggerDownload = () => {
    if (!cleanOutcome?.outputBytes || !allowsDownload(cleanOutcome.report.status)) return;
    setDownloadError("");
    const blob = new Blob([new Uint8Array(cleanOutcome.outputBytes)], {
      type: mimeForType(cleanOutcome.report.file_type),
    });
    const res = triggerBlobDownload(blob, sanitizeDownloadFileName(cleanOutcome.outputName, "file.edited"));
    if (!res.ok) setDownloadError(res.error);
  };

  if (busy) {
    return <SkeletonPanel />;
  }

  if (cleanOutcome && cleanOutcome.outputName.includes(".edited.")) {
    const st = cleanOutcome.report.status;
    const ok = allowsDownload(st);
    return (
      <div className="tab-panel space-y-6">
        <div
          data-testid="edit-result-status"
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
              {ok ? "EDIT VERIFIED — Re-scanned from scratch" : statusLabel(st)}
            </span>
            <span className="font-mono-d text-[11px] text-[var(--ink-2)]">{cleanOutcome.outputName}</span>
          </div>
          <p className="mt-2.5 text-[14px] leading-relaxed text-[var(--ink)]">
            {ok
              ? "Your edited copy was built without modifying the original file, then re-parsed from scratch to verify every requested field."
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
          {downloadError && (
            <p role="alert" className="mt-3 text-[13px] font-medium text-[var(--bad)]">
              {downloadError}
            </p>
          )}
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
      <input
        ref={inputRef}
        type="file"
        data-testid="editor-file-input"
        accept={schema.accept}
        className="sr-only"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) onPickFile(picked);
          e.target.value = "";
        }}
      />

      {!file || !report || !isSupportedFile ? (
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
          <h2 className="font-serif-d mt-4 text-[1.7rem] font-bold">
            Drop a {schema.formatLabel} file to edit metadata
          </h2>
          <p className="mx-auto mt-2 max-w-[46ch] text-[13.5px] leading-relaxed text-[var(--ink-2)]">
            {report && !isSupportedFile
              ? `Currently loaded file is ${fileTypeLabel(report.file_type)}. Choose a ${schema.formatLabel} file for ${schema.title}.`
              : `Writes your explicit metadata fields into a new verified copy (name.edited.${schema.extHint}) without modifying the original.`}
          </p>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="btn-fill mt-6 inline-flex items-center gap-2 bg-[var(--ink)] px-6 py-3 text-[13px] font-bold text-[var(--paper)]"
          >
            Choose {schema.formatLabel}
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
              <Label>{schema.title}</Label>
              <p className="mt-1 font-mono-d text-[12.5px] font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
                {report.file_name} · {fileTypeLabel(report.file_type)} · {formatBytes(report.size)}
              </p>
            </div>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-3.5 py-1.5 text-[12px] font-semibold text-[var(--ink)] hover:bg-[var(--paper-2)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Change file
            </button>
          </div>

          {hasErrors ? (
            <div role="alert" className="mt-5 rounded-2xl border border-[var(--bad)] bg-[var(--tint-bad)] p-4 text-[13.5px]">
              {report.errors.join(" ")}
            </div>
          ) : (
            <>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                {schema.fields.map((field) => (
                  <div key={field.key} className={field.wide ? "sm:col-span-2" : ""}>
                    <label
                      htmlFor={`meta-edit-${kind}-${field.key}`}
                      className="flex items-baseline justify-between gap-2 font-mono-d text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-2)]"
                    >
                      <span>{field.label}</span>
                      <span className="text-[9.5px] font-normal normal-case tracking-normal text-[var(--ink-3)]">
                        {field.hint}
                      </span>
                    </label>
                    <input
                      id={`meta-edit-${kind}-${field.key}`}
                      data-testid={`edit-field-${field.key}`}
                      type="text"
                      value={values[field.key] ?? ""}
                      placeholder={field.placeholder}
                      onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      className="mt-1.5 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--paper)] px-3.5 py-2.5 text-[13.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)]"
                    />
                  </div>
                ))}
              </div>

              <div className="mt-6 border-t border-[var(--line)] pt-5">
                <div className="flex items-center justify-between gap-2">
                  <Label>Custom properties (optional)</Label>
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

              <div className="mt-5 space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4">
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    data-testid="edit-strip-other-checkbox"
                    checked={stripOtherTags}
                    onChange={(e) => setStripOtherTags(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--vermilion)]"
                  />
                  <span className="text-[13px] leading-relaxed text-[var(--ink)]">
                    <strong>Strip all other unedited metadata</strong> (recommended — {schema.stripNote}) Uncheck to
                    add or clear only the individual fields you change above.
                  </span>
                </label>
                {kind === "audio" && (
                  <label className="flex cursor-pointer items-start gap-3 border-t border-[var(--line)] pt-3">
                    <input
                      type="checkbox"
                      data-testid="edit-strip-cover-checkbox"
                      checked={stripCoverArt}
                      onChange={(e) => setStripCoverArt(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--vermilion)]"
                    />
                    <span className="text-[13px] leading-relaxed text-[var(--ink)]">
                      <strong>Remove embedded cover artwork</strong> (APIC / PICTURE / covr)
                    </span>
                  </label>
                )}
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                <p className="text-[12px] text-[var(--ink-3)]">
                  Outputs a brand-new verified copy (<code>name.edited.{schema.extHint}</code>). Original is never modified.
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
