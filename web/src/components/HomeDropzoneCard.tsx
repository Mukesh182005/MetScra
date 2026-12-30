import { useRef } from "react";
import { FileSearch } from "lucide-react";
import { Cross, SkeletonPanel } from "./EditorialUI";

/**
 * Lightweight dropzone rendered inside the Home Instrument Window before a user
 * picks or drops a file. Keeps the 58 KB FileWorkbench report/X-Ray module out
 * of Home's initial bundle while preserving identical markup, classes, and test ids.
 */
export function HomeDropzoneCard({
  dragging,
  setDragging,
  busy,
  fileError,
  onPickFile,
  onIntent,
}: {
  dragging: boolean;
  setDragging: (b: boolean) => void;
  busy: string;
  fileError: string;
  onPickFile: (f: File) => void;
  onIntent?: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);

  return (
    <div>
      <div className="mb-3 flex justify-between font-mono-d text-[10px] uppercase tracking-[0.2em] text-[var(--ink-3)]">
        <span>Fig. 01 — File signature, X-Ray &amp; cleaner</span>
        <span>Rust Wasm Worker / A</span>
      </div>

      <div
        role="button"
        tabIndex={0}
        aria-label="Drop a file here, or press Enter to choose one"
        onPointerEnter={onIntent}
        onFocus={onIntent}
        onClick={() => {
          onIntent?.();
          fileInput.current?.click();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onIntent?.();
            fileInput.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          onIntent?.();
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
        {(dragging || busy) && (
          <span className="scan-line absolute left-0 h-[2px] w-full bg-[var(--vermilion)]" aria-hidden="true" />
        )}
        <Cross className="left-2 top-2" />
        <Cross className="right-2 top-2" />
        <Cross className="bottom-2 left-2" />
        <Cross className="bottom-2 right-2" />
        <FileSearch
          className={`mx-auto h-9 w-9 ${dragging ? "text-[var(--vermilion)]" : "text-[var(--ink-2)]"}`}
          strokeWidth={1.15}
          aria-hidden="true"
        />
        <p className="font-serif-d mt-6 text-[clamp(1.8rem,4.5vw,2.7rem)] font-light leading-tight">
          {dragging ? (
            <>
              Release to <em className="italic text-[var(--vermilion)]">X-Ray</em>
            </>
          ) : (
            <>
              Drop a file to <em className="italic">inspect &amp; clean</em>
            </>
          )}
        </p>
        <p className="mx-auto mt-4 max-w-[52ch] text-[14px] leading-relaxed text-[var(--ink-2)]">
          Reads magic bytes, exposes hidden metadata and internal structure, clears removable risks into a fresh copy,
          and re-scans before download. Or{" "}
          <span className="font-semibold text-[var(--accent-ink)] underline underline-offset-4">
            browse your device
          </span>
          .
        </p>
        <p className="mt-8 font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--ink-3)]">
          JPEG · PNG · PDF · DOCX · Audio (MP3/M4A/WAV/FLAC/OGG) · Video (MP4/MOV/WebM) · TXT · Up to 50 MB · 100%
          offline
        </p>
      </div>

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
      ) : (
        <p className="mt-7 text-[14px] leading-relaxed text-[var(--ink-3)]">
          No file inspected yet. Drop any JPEG, PNG, PDF, DOCX, audio, video, or plain-text file above — or try one of
          the offline specimens below.
        </p>
      )}
    </div>
  );
}
