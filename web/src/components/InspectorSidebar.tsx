import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpRight,
  Braces,
  Check,
  ClipboardCopy,
  FileText,
  Globe2,
  Image as ImageIcon,
  Sparkles,
  TriangleAlert,
  X,
} from "lucide-react";
import { copyTextAsync, type Scan } from "../lib/editorial";
import { fileTypeLabel, formatBytes, mimeForType } from "../lib/status";
import { Label, ProgressButton, Row, SkeletonReport } from "./EditorialUI";

export function InspectorCard({
  current,
  busy,
  copied,
  setCopied,
  exportMsg,
  setExportMsg,
  reportJson,
  downloadJson,
}: {
  current: Scan | null;
  busy: string;
  copied: string;
  setCopied: (s: string) => void;
  exportMsg: string;
  setExportMsg: (s: string) => void;
  reportJson: string;
  downloadJson: () => void;
}) {
  const rep = current?.kind === "file" ? (current.cleanOutcome?.report ?? current.report) : undefined;
  const extras = current?.kind === "file" ? current.extras : undefined;
  const w = current?.kind === "web" ? current.web : undefined;
  const aiRep = current?.kind === "ai" ? (current.aiClean?.after ?? current.aiReport) : undefined;
  const aiBefore = current?.kind === "ai" ? current.aiClean?.before : undefined;
  const targetScore = w?.score ?? 0;
  const reducedMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [animScore, setAnimScore] = useState(0);

  useEffect(() => {
    if (!w || reducedMotion) return;
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / 750);
      setAnimScore(Math.round(targetScore * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [targetScore, w, reducedMotion]);

  const shownScore = !w ? 0 : reducedMotion ? targetScore : animScore;

  const badgeInfo = (() => {
    if (!rep) return { text: "", cls: "" };
    if (rep.status === "PASS") return { text: "PASS", cls: "border-[var(--good)] bg-[var(--tint-good)] text-[var(--good)]" };
    if (rep.status === "PASS_WITH_WARNINGS")
      return { text: "PASS · WARN", cls: "border-[var(--warn)] bg-[var(--tint-warn)] text-[var(--warn)]" };
    if (rep.status === "FAIL" || rep.status === "ERROR" || rep.errors.length > 0)
      return { text: rep.status ?? "ERROR", cls: "border-[var(--bad)] bg-[var(--tint-bad)] text-[var(--bad)]" };
    const mismatch = rep.warnings.some((msg) => msg.toLowerCase().includes("trusts the content"));
    if (mismatch) return { text: "Mismatch", cls: "border-[var(--bad)] bg-[var(--bad)] text-white" };
    return { text: "Inspected", cls: "border-[var(--good)] text-[var(--good)]" };
  })();

  const activeDetails = rep?.details_after ?? rep?.details_before;

  return (
    <div className="relative overflow-hidden rounded-[24px] border border-[var(--line)] bg-[var(--surface)] shadow-[var(--shadow-soft)]">
      <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-3.5">
        <span className="flex items-center gap-2.5 font-mono-d text-[11px] font-semibold uppercase tracking-[0.2em]">
          <span className="flex gap-1.5" aria-hidden="true">
            <span className="h-2 w-2 rounded-full bg-[var(--line-strong)]" />
            <span className="h-2 w-2 rounded-full bg-[var(--line-strong)]" />
            <span className="h-2 w-2 rounded-full bg-[var(--vermilion)]" />
          </span>
          Inspector
        </span>
        <span className="font-mono-d text-[10.5px] uppercase tracking-wider text-[var(--ink-3)]">
          {current
            ? `${current.kind === "file" ? "Rust Wasm" : current.kind === "ai" ? "AI Heuristic" : "Local DOM"} · ${current.at}`
            : "Awaiting specimen"}
        </span>
      </div>

      {busy && <SkeletonReport />}

      {!current && !busy && (
        <div className="px-6 py-14 text-center">
          <Braces className="mx-auto h-7 w-7 text-[var(--ink-3)]" strokeWidth={1.2} aria-hidden="true" />
          <p className="font-serif-d mx-auto mt-5 max-w-[26ch] text-[22px] font-light leading-snug">
            The technical report is <em className="italic">set here</em>.
          </p>
          <p className="mx-auto mt-2 max-w-[34ch] text-[13px] leading-relaxed text-[var(--ink-2)]">
            Drop a file, paste page markup, or run one of the offline specimens.
          </p>
        </div>
      )}

      {rep && !busy && (
        <div className="px-5 py-6">
          <div className="flex items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div className="min-w-0">
              <Label>Detected by content</Label>
              <p className="font-serif-d mt-1.5 text-[30px] font-bold leading-none">{fileTypeLabel(rep.file_type)}</p>
            </div>
            <span
              className={`shrink-0 rounded-md border px-2.5 py-1 font-mono-d text-[10.5px] font-semibold uppercase tracking-wider ${badgeInfo.cls}`}
            >
              {badgeInfo.text}
            </span>
          </div>

          <div className="pt-5">
            <Label>Identity</Label>
            <Row label="File name" value={rep.file_name || "(unnamed)"} copied={copied} setCopied={setCopied} />
            {extras && (
              <Row
                label="Extension"
                value={extras.extension === "(none)" ? "(none)" : `.${extras.extension}`}
                copied={copied}
                setCopied={setCopied}
              />
            )}
            {extras && (
              <Row label="Declared MIME" value={extras.declaredMime} copied={copied} setCopied={setCopied} />
            )}
            <Row label="Detected MIME" value={mimeForType(rep.file_type)} copied={copied} setCopied={setCopied} />
            {activeDetails?.magic_hex && (
              <Row label="Magic bytes (16B)" value={activeDetails.magic_hex} copied={copied} setCopied={setCopied} />
            )}
          </div>

          <div className="pt-5">
            <Label>Integrity &amp; audit</Label>
            <Row
              label="Size"
              value={`${formatBytes(rep.size)} — ${rep.size.toLocaleString()} bytes`}
              copied={copied}
              setCopied={setCopied}
            />
            {extras && <Row label="Last modified" value={extras.modified} copied={copied} setCopied={setCopied} />}
            {activeDetails?.sha256 && (
              <Row
                label={rep.details_after ? "Cleaned SHA-256" : "SHA-256"}
                value={activeDetails.sha256}
                copied={copied}
                setCopied={setCopied}
              />
            )}
            <Row
              label="Findings"
              value={`${rep.before.length} before · ${rep.status ? `${rep.after.length} after` : "not cleaned yet"}`}
              mono={false}
              copied={copied}
              setCopied={setCopied}
            />
            {activeDetails && (
              <Row
                label="Mapped structure parts"
                value={`${activeDetails.structure.length} internal entries`}
                mono={false}
                copied={copied}
                setCopied={setCopied}
              />
            )}
          </div>
        </div>
      )}

      {w && !busy && (
        <div className="px-5 py-6">
          <div className="flex items-end justify-between gap-4">
            <div>
              <Label>Metadata completeness</Label>
              <p className="font-serif-d mt-1.5 text-[64px] font-bold leading-[0.9] tabular-nums">
                {shownScore}
                <span className="text-[22px] font-medium text-[var(--ink-3)]"> / 100</span>
              </p>
            </div>
            <span
              className={`shrink-0 rounded-md border px-2 py-1 font-mono-d text-[10.5px] font-semibold uppercase tracking-wider ${
                w.score >= 85
                  ? "border-[var(--good)] text-[var(--good)]"
                  : w.score >= 55
                    ? "border-[var(--warn)] text-[var(--warn)]"
                    : "border-[var(--bad)] text-[var(--bad)]"
              }`}
            >
              {w.score >= 85 ? "Well described" : w.score >= 55 ? "Gaps present" : "Poorly described"}
            </span>
          </div>
          <div className="mt-5 flex gap-[3px]" role="img" aria-label={`Completeness ${w.score} percent`}>
            {Array.from({ length: 20 }).map((_, i) => (
              <span
                key={i}
                className={`h-[14px] flex-1 rounded-[2px] ${
                  i < Math.round(w.score / 5)
                    ? i >= 17
                      ? "bg-[var(--vermilion)]"
                      : "bg-[var(--ink)]"
                    : "bg-[var(--paper-2)]"
                }`}
              />
            ))}
          </div>
          <div className="mt-1.5 flex justify-between font-mono-d text-[9.5px] uppercase tracking-wider text-[var(--ink-3)]">
            <span>0</span>
            <span>15 checks</span>
            <span>100</span>
          </div>
          <div className="pt-6">
            <Label>Identity</Label>
            <Row label="Title" value={w.title} mono={false} copied={copied} setCopied={setCopied} />
            <Row label="Description" value={w.description} mono={false} copied={copied} setCopied={setCopied} />
            <Row label="Canonical" value={w.canonical} copied={copied} setCopied={setCopied} />
            <Row label="Robots" value={w.robots} copied={copied} setCopied={setCopied} />
            <Row
              label="Charset / language"
              value={[w.charset, w.lang].filter(Boolean).join(" · ")}
              copied={copied}
              setCopied={setCopied}
            />
            <Row label="Viewport" value={w.viewport} copied={copied} setCopied={setCopied} />
            <Row label="Favicon" value={w.favicon} copied={copied} setCopied={setCopied} />
          </div>
          {w.og.length > 0 && (
            <div className="pt-5">
              <Label>Social — Open Graph</Label>
              {w.og.map(([k, v]) => (
                <Row key={k} label={k} value={v} copied={copied} setCopied={setCopied} />
              ))}
            </div>
          )}
          {w.twitter.length > 0 && (
            <div className="pt-5">
              <Label>Social — Twitter Card</Label>
              {w.twitter.map(([k, v]) => (
                <Row key={k} label={k} value={v} copied={copied} setCopied={setCopied} />
              ))}
            </div>
          )}
          <div className="pt-5">
            <Label>Checklist</Label>
            <ul className="mt-1">
              {w.checks.map((c) => (
                <li
                  key={c.label}
                  className="row-invert -mx-2 flex items-start gap-2.5 border-b border-[var(--line)] px-2 py-2 last:border-b-0"
                >
                  {c.ok ? (
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--good)]" aria-hidden="true" />
                  ) : (
                    <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--bad)]" aria-hidden="true" />
                  )}
                  <span className="min-w-0 text-[13px] leading-snug">
                    <span className="font-medium">{c.label}</span>
                    <span className="text-[var(--ink-2)]">
                      {" "}
                      — <span className="[overflow-wrap:anywhere]">{c.note}</span>
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {aiRep && !busy && (
        <div className="px-5 py-6">
          <div className="flex items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div className="min-w-0">
              <Label>AI pattern density</Label>
              <p className="font-serif-d mt-1.5 text-[54px] font-bold leading-[0.9] tabular-nums">
                {aiRep.ai_score}
                <span className="text-[20px] font-medium text-[var(--ink-3)]"> / 100</span>
              </p>
            </div>
            <span
              className={`shrink-0 rounded-md border px-2.5 py-1 font-mono-d text-[10.5px] font-semibold uppercase tracking-wider ${
                aiRep.level === "high"
                  ? "border-[var(--bad)] bg-[var(--tint-bad)] text-[var(--bad)]"
                  : aiRep.level === "moderate"
                    ? "border-[var(--warn)] bg-[var(--tint-warn)] text-[var(--warn)]"
                    : "border-[var(--good)] bg-[var(--tint-good)] text-[var(--good)]"
              }`}
            >
              {aiRep.level} signals
            </span>
          </div>

          <div className="pt-5">
            <Label>Cadence &amp; Humanizer telemetry</Label>
            <Row
              label="Humanizer score"
              value={`${aiRep.humanizer_score} / 100${aiBefore ? ` (was ${aiBefore.humanizer_score})` : ""}`}
              copied={copied}
              setCopied={setCopied}
            />
            <Row
              label="Overall AI score"
              value={`${aiRep.ai_score} / 100${aiBefore ? ` (was ${aiBefore.ai_score})` : ""}`}
              copied={copied}
              setCopied={setCopied}
            />
            <Row
              label="Words / Sentences"
              value={`${aiRep.metrics.word_count} words · ${aiRep.metrics.sentence_count} sentences`}
              mono={false}
              copied={copied}
              setCopied={setCopied}
            />
            <Row
              label="Burstiness (CV)"
              value={aiRep.metrics.burstiness_cv.toFixed(2)}
              copied={copied}
              setCopied={setCopied}
            />
            <Row
              label="Seesaw rhythm (r)"
              value={aiRep.metrics.rhythm_oscillation.toFixed(2)}
              copied={copied}
              setCopied={setCopied}
            />
            <Row
              label="Hidden LLM Unicode"
              value={`${aiRep.metrics.hidden_unicode_count} char(s)`}
              copied={copied}
              setCopied={setCopied}
            />
            <Row
              label="Flagged patterns"
              value={`${aiRep.findings.length} total · ${aiRep.metrics.auto_cleanable_count} auto-cleanable`}
              mono={false}
              copied={copied}
              setCopied={setCopied}
            />
          </div>
        </div>
      )}

      {current && !busy && current.warnings.length > 0 && (
        <div className="border-t border-[var(--line)] px-5 py-5">
          <Label>Warnings</Label>
          <ul className="mt-2.5 space-y-2.5">
            {current.warnings.slice(0, 8).map((msg, i) => (
              <li key={i} className="flex gap-2.5 text-[13px] leading-relaxed">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warn)]" aria-hidden="true" />
                <span className="[overflow-wrap:anywhere]">{msg}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {current && !busy && (
        <div className="flex flex-wrap items-center gap-2.5 border-t-2 border-[var(--ink)] px-5 py-5">
          <ProgressButton
            busyLabel="Copying…"
            doneLabel="Copied"
            onAction={async () => {
              const ok = await copyTextAsync(reportJson);
              setExportMsg(ok ? "JSON copied to clipboard." : "Copy was blocked — use Export JSON instead.");
              return ok;
            }}
            className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-4 py-2.5 text-[13px] font-bold text-[var(--paper)]"
          >
            <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" /> Copy JSON
          </ProgressButton>
          <ProgressButton
            onAction={downloadJson}
            busyLabel="Preparing…"
            doneLabel="Downloaded"
            className="btn-fill btn-ink inline-flex items-center gap-2 border border-[var(--ink)] px-4 py-[9px] text-[13px] font-bold"
          >
            <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden="true" /> Export JSON
          </ProgressButton>
          {exportMsg && (
            <span role="status" className="font-mono-d text-[11px] text-[var(--ink-2)]">
              {exportMsg}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function RecentCard({
  recent,
  currentId,
  onReopen,
  onClearSession,
}: {
  recent: Scan[];
  currentId?: string;
  onReopen: (s: Scan) => void;
  onClearSession?: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-[24px] border border-[var(--line)] bg-[var(--surface)] shadow-[var(--shadow-soft)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-5 py-3.5">
        <span className="font-mono-d text-[11px] font-semibold uppercase tracking-[0.22em]">Session history</span>
        <div className="flex items-center gap-3">
          {recent.length > 0 && onClearSession && (
            <button
              type="button"
              onClick={onClearSession}
              className="rounded-full border border-[var(--line)] px-2.5 py-0.5 font-mono-d text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-2)] transition-colors hover:border-[var(--vermilion)] hover:text-[var(--vermilion)]"
            >
              Clear session
            </button>
          )}
          <span className="font-serif-d text-[22px] font-light leading-none tabular-nums">{recent.length}</span>
        </div>
      </div>
      {recent.length === 0 ? (
        <p className="px-5 py-6 text-[13px] text-[var(--ink-3)]">Nothing scanned in this session yet.</p>
      ) : (
        <ul>
          {recent.slice(0, 8).map((scan, i) => (
            <li key={scan.localId} className="border-b border-[var(--line)] last:border-b-0">
              <button
                type="button"
                onClick={() => onReopen(scan)}
                className={`flex w-full items-baseline gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[var(--paper-2)] ${
                  currentId === scan.localId ? "bg-[var(--paper-2)]" : ""
                }`}
              >
                <span className="font-mono-d text-[10px] text-[var(--accent-ink)]">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold">{scan.title}</span>
                  <span className="mt-0.5 block truncate text-[12.5px] opacity-60">{scan.subtitle}</span>
                </span>
                <span className="shrink-0 font-mono-d text-[10px] uppercase tracking-wider opacity-50">
                  {scan.kind} · {scan.at}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-[var(--line)] px-5 py-3 font-mono-d text-[10.5px] leading-relaxed text-[var(--ink-3)]">
        Kept in tab memory only — cleared on reload. Zero cookies, zero browser storage, zero uploads.
      </p>
    </div>
  );
}

export function SamplesList({
  onSampleImage,
  onMismatched,
  onSampleText,
  onSampleHtml,
  onSampleAiHumanized,
}: {
  onSampleImage: () => Promise<void>;
  onMismatched: () => Promise<void>;
  onSampleText: () => Promise<void>;
  onSampleHtml: () => boolean | Promise<boolean>;
  onSampleAiHumanized?: () => Promise<void>;
}) {
  const items = [
    {
      n: "S.01",
      icon: ImageIcon,
      name: "north-ridge-plate.png (planted metadata)",
      detail: "1200 × 800 PNG generated locally with planted Author, Software, Comment chunks and trailing bytes after IEND.",
      action: onSampleImage,
      cta: "X-Ray & clean",
    },
    {
      n: "S.02",
      icon: TriangleAlert,
      name: "holiday-photo.jpg — that isn't",
      detail: "The same PNG wearing a .jpg extension. Rust magic-byte detection catches the mismatch immediately.",
      action: onMismatched,
      cta: "Catch mismatch",
    },
    {
      n: "S.03",
      icon: FileText,
      name: "field-notes.txt (email, Indian phone & Kannada joiners)",
      detail: "Selective text cleaner specimen: tick only what to remove while U+200C/U+200D joiners stay intact.",
      action: onSampleText,
      cta: "Inspect text",
    },
    {
      n: "S.04",
      icon: Globe2,
      name: "Sample article HTML page",
      detail: "Full Open Graph, Twitter Card and two JSON-LD blocks parsed locally via DOMParser.",
      action: onSampleHtml,
      cta: "Inspect markup",
    },
    ...(onSampleAiHumanized
      ? [
          {
            n: "S.05",
            icon: Sparkles,
            name: "AI-humanized essay specimen",
            detail: "Tests forced casual hooks, contrastive 'not just X, it's Y' cadence, seesaw rhythm and hidden U+202F spaces.",
            action: onSampleAiHumanized,
            cta: "Audit AI text",
          },
        ]
      : []),
  ];
  return (
    <div className="border-t-2 border-[var(--ink)]">
      {items.map((s) => (
        <div
          key={s.name}
          className="group flex flex-wrap items-center gap-4 border-b border-[var(--line)] py-5 transition-colors hover:bg-[var(--surface)] sm:px-3"
        >
          <span className="font-mono-d text-[11px] font-semibold text-[var(--accent-ink)]">{s.n}</span>
          <s.icon className="h-5 w-5 shrink-0 text-[var(--ink-2)]" strokeWidth={1.4} aria-hidden="true" />
          <div className="min-w-[200px] flex-1">
            <h3 className="font-serif-d text-[19px] font-bold leading-tight [overflow-wrap:anywhere]">{s.name}</h3>
            <p className="mt-1 max-w-[54ch] text-[13.5px] leading-relaxed text-[var(--ink-2)]">{s.detail}</p>
          </div>
          <ProgressButton
            onAction={s.action}
            busyLabel="Loading…"
            doneLabel="Loaded"
            className="btn-fill btn-ink inline-flex items-center gap-1.5 border border-[var(--ink)] px-4 py-2.5 text-[13px] font-bold"
          >
            {s.cta} <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </ProgressButton>
        </div>
      ))}
    </div>
  );
}
