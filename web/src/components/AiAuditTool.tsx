import { useMemo, useState } from "react";
import {
  ArrowDownToLine,
  Check,
  ClipboardCopy,
  PenLine,
  RotateCcw,
  Sparkles,
  TriangleAlert,
  Wand2,
  X,
} from "lucide-react";
import type { AiAuditReport } from "../generated/AiAuditReport";
import type { AiCleanOptions } from "../generated/AiCleanOptions";
import type { AiCleanOutcome } from "../generated/AiCleanOutcome";
import type { AiFinding } from "../generated/AiFinding";
import type { AiSignalLevel } from "../generated/AiSignalLevel";
import { copyText } from "../lib/editorial";
import { GlideTabs, Label, ProgressButton, SkeletonPanel } from "./EditorialUI";

export type AiAuditToolProps = {
  mode?: "audit" | "changer";
  text: string;
  setText: (s: string) => void;
  report: AiAuditReport | undefined;
  cleanOutcome: AiCleanOutcome | null | undefined;
  options: AiCleanOptions;
  setOptions: (opts: AiCleanOptions) => void;
  busy: string;
  onAudit: (text: string) => Promise<void>;
  onClean: (text: string, opts: AiCleanOptions) => Promise<void>;
  onLoadHumanizedSample: () => Promise<void>;
  onLoadRawSample: () => Promise<void>;
  onClear: () => void;
  onNotify: (msg: string) => void;
};

function levelMeta(level: AiSignalLevel): { badge: string; cls: string; barAccent: string } {
  if (level === "high") {
    return {
      badge: "HIGH AI SIGNALS",
      cls: "border-[var(--bad)] bg-[var(--tint-bad)] text-[var(--bad)]",
      barAccent: "bg-[var(--bad)]",
    };
  }
  if (level === "moderate") {
    return {
      badge: "MODERATE SIGNALS",
      cls: "border-[var(--warn)] bg-[var(--tint-warn)] text-[var(--warn)]",
      barAccent: "bg-[var(--warn)]",
    };
  }
  return {
    badge: "LOW SIGNALS",
    cls: "border-[var(--good)] bg-[var(--tint-good)] text-[var(--good)]",
    barAccent: "bg-[var(--good)]",
  };
}

function riskBadge(risk: AiFinding["risk"]): { label: string; cls: string } {
  if (risk === "high") {
    return { label: "HIGH", cls: "border-[var(--bad)] bg-[var(--tint-bad)] text-[var(--bad)]" };
  }
  if (risk === "medium") {
    return { label: "MEDIUM", cls: "border-[var(--warn)] bg-[var(--tint-warn)] text-[var(--warn)]" };
  }
  return { label: "LOW", cls: "border-[var(--line-strong)] bg-[var(--paper-2)] text-[var(--ink-2)]" };
}

function detectorLabel(det: string): string {
  if (det === "humanizer") return "AI-Humanizer";
  if (det === "direct") return "Direct AI";
  if (det === "unicode") return "Hidden Unicode";
  return "Formatting";
}

function SegmentedMeter({
  label,
  score,
  caption,
  testId,
}: {
  label: string;
  score: number;
  caption: string;
  testId?: string;
}) {
  const filled = Math.round(score / 5);
  const tone =
    score >= 55 ? "text-[var(--bad)]" : score >= 24 ? "text-[var(--warn)]" : "text-[var(--good)]";
  const levelWord = score >= 55 ? "High" : score >= 24 ? "Moderate" : "Low";

  return (
    <div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4">
      <div className="flex items-baseline justify-between gap-2">
        <Label>{label}</Label>
        <span data-testid={testId} className={`font-mono-d text-[12px] font-bold uppercase tracking-wider ${tone}`}>
          {score} / 100 · {levelWord}
        </span>
      </div>
      <div className="mt-3 flex gap-[3px]" role="img" aria-label={`${label}: ${score} out of 100 (${levelWord})`}>
        {Array.from({ length: 20 }).map((_, i) => (
          <span
            key={i}
            className={`h-[11px] flex-1 rounded-[2px] ${
              i < filled
                ? score >= 55 && i >= 12
                  ? "bg-[var(--vermilion)]"
                  : "bg-[var(--ink)]"
                : "bg-[var(--paper-2)]"
            }`}
          />
        ))}
      </div>
      <p className="mt-2.5 text-[12px] leading-relaxed text-[var(--ink-2)]">{caption}</p>
    </div>
  );
}

export function AiAuditTool({
  mode = "audit",
  text,
  setText,
  report,
  cleanOutcome,
  options,
  setOptions,
  busy,
  onAudit,
  onClean,
  onLoadHumanizedSample,
  onLoadRawSample,
  onClear,
  onNotify,
}: AiAuditToolProps) {
  const [filter, setFilter] = useState("all");
  const [selectedSentIdx, setSelectedSentIdx] = useState<number | null>(null);
  const [sentenceDraft, setSentenceDraft] = useState("");

  const activeReport = cleanOutcome ? cleanOutcome.after : report;
  const wordCount = useMemo(() => (text.trim() ? text.trim().split(/\s+/).length : 0), [text]);

  // Keep sentence drawer cleanly synced when report changes
  const [prevReport, setPrevReport] = useState(activeReport);
  if (activeReport !== prevReport) {
    setPrevReport(activeReport);
    setSelectedSentIdx(null);
    setSentenceDraft("");
  }

  const filteredFindings = useMemo(() => {
    if (!activeReport) return [];
    if (filter === "all") return activeReport.findings;
    if (filter === "formatting") {
      return activeReport.findings.filter((f) => f.detector === "formatting" || f.detector === "unicode");
    }
    return activeReport.findings.filter((f) => f.detector === filter);
  }, [activeReport, filter]);

  const counts = useMemo(() => {
    const list = activeReport?.findings ?? [];
    return {
      all: list.length,
      direct: list.filter((f) => f.detector === "direct").length,
      humanizer: list.filter((f) => f.detector === "humanizer").length,
      formatting: list.filter((f) => f.detector === "formatting" || f.detector === "unicode").length,
    };
  }, [activeReport]);

  const categoryEntries = useMemo(() => {
    const map = activeReport?.category_counts ?? {};
    return Object.entries(map)
      .filter((entry): entry is [string, number] => typeof entry[1] === "number" && entry[1] > 0)
      .sort((a, b) => b[1] - a[1]);
  }, [activeReport]);

  const selectedSentence = useMemo(() => {
    if (selectedSentIdx === null || !activeReport?.sentences) return null;
    return activeReport.sentences.find((s) => s.index === selectedSentIdx) ?? null;
  }, [activeReport, selectedSentIdx]);

  const selectSentence = (idx: number) => {
    if (selectedSentIdx === idx) {
      setSelectedSentIdx(null);
      setSentenceDraft("");
      return;
    }
    const found = activeReport?.sentences.find((s) => s.index === idx);
    if (!found) return;
    setSelectedSentIdx(idx);
    setSentenceDraft(found.suggested_rewrite ?? found.text);
  };

  const applySentenceRewrite = () => {
    if (!selectedSentence) return;
    const baseText = cleanOutcome ? cleanOutcome.cleaned_text : text;
    const replacement = sentenceDraft.trim();
    if (!replacement || replacement === selectedSentence.text) return;
    const pos = baseText.indexOf(selectedSentence.text);
    const updated =
      pos >= 0
        ? baseText.slice(0, pos) + replacement + baseText.slice(pos + selectedSentence.text.length)
        : baseText;
    setText(updated);
    setSelectedSentIdx(null);
    setSentenceDraft("");
    onNotify("Applied per-sentence rewrite and re-audited.");
    void onAudit(updated);
  };

  const toggleOption = (key: keyof AiCleanOptions) => {
    setOptions({ ...options, [key]: !options[key] });
  };

  const downloadCleaned = () => {
    if (!cleanOutcome) return;
    const blob = new Blob([cleanOutcome.cleaned_text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "text.clean.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2_000);
    onNotify("Downloaded text.clean.txt");
  };

  const lvl = activeReport ? levelMeta(activeReport.level) : null;

  return (
    <div>
      <div className="mb-3 flex justify-between font-mono-d text-[10px] uppercase tracking-[0.2em] text-[var(--ink-3)]">
        <span>{mode === "changer" ? "Fig. 06 — AI Pattern Changer & Diff" : "Fig. 04 — AI & Humanizer Audit"}</span>
        <span>Pure Rust Wasm / Offline</span>
      </div>

      <label htmlFor="metscar-ai-text" className="block">
        <Label>
          {mode === "changer"
            ? "Paste prose to naturalize AI phrasing, contrastive pivots & hidden Unicode"
            : "Paste prose to audit for AI & AI-humanized patterns"}
        </Label>
      </label>
      <div className="relative">
        {busy && <span className="scan-line z-10" aria-hidden="true" />}
        <textarea
          id="metscar-ai-text"
          data-testid="ai-text-input"
          rows={10}
          spellCheck={false}
          placeholder="Paste an essay, email, article, or AI-humanized draft here. Everything is analyzed locally in Rust WebAssembly — zero characters leave your browser."
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="mt-2 w-full resize-y rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] px-5 py-4 text-[14px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--ink)] focus:outline-none"
        />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {mode === "changer" ? (
          <>
            <button
              type="button"
              data-testid="ai-clean-primary-btn"
              disabled={Boolean(busy) || !text.trim()}
              onClick={() => void onClean(text, options)}
              className="btn-fill inline-flex items-center gap-2 bg-[var(--vermilion)] px-7 py-3.5 text-[13.5px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Wand2 className="h-4 w-4" aria-hidden="true" />
              Clean AI patterns &amp; diff
            </button>
            <button
              type="button"
              data-testid="ai-audit-btn"
              disabled={Boolean(busy) || !text.trim()}
              onClick={() => void onAudit(text)}
              className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-5 py-3.5 text-[13px] font-bold text-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Audit only
            </button>
          </>
        ) : (
          <button
            type="button"
            data-testid="ai-audit-btn"
            disabled={Boolean(busy) || !text.trim()}
            onClick={() => void onAudit(text)}
            className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-7 py-3.5 text-[13.5px] font-bold text-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            Audit text
          </button>
        )}

        <button
          type="button"
          data-testid="ai-sample-humanized-btn"
          disabled={Boolean(busy)}
          onClick={() => void onLoadHumanizedSample()}
          className="btn-fill btn-ink border border-[var(--ink)] px-5 py-[13px] text-[13px] font-bold disabled:opacity-45"
        >
          Load AI-humanized sample
        </button>

        <button
          type="button"
          data-testid="ai-sample-raw-btn"
          disabled={Boolean(busy)}
          onClick={() => void onLoadRawSample()}
          className="btn-fill btn-ink border border-[var(--line-strong)] bg-[var(--surface)] px-5 py-[13px] text-[13px] font-bold disabled:opacity-45"
        >
          Load raw AI sample
        </button>

        {text && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1.5 px-2 py-2 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Clear
          </button>
        )}

        <span className="ml-auto font-mono-d text-[11px] text-[var(--ink-3)]">
          {wordCount > 0 ? `${wordCount.toLocaleString()} words · ${text.length.toLocaleString()} chars` : "0 bytes leave this tab"}
        </span>
      </div>

      {busy ? (
        <SkeletonPanel />
      ) : activeReport ? (
        <div className="mt-12 space-y-10">
          {/* Errors (if any) */}
          {activeReport.errors.length > 0 && (
            <div
              role="alert"
              className="flex gap-3 rounded-2xl border border-[var(--bad)] bg-[var(--tint-bad)] px-5 py-4"
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bad)]" aria-hidden="true" />
              <div className="space-y-1 text-[13.5px]">
                {activeReport.errors.map((err, i) => (
                  <p key={i}>{err}</p>
                ))}
              </div>
            </div>
          )}

          {/* Verdict, Flagged AI Content %, Dual Meters & Category Breakdown */}
          {activeReport.errors.length === 0 && lvl && (
            <section className="rounded-[24px] border border-[var(--line-strong)] bg-[var(--surface)] p-6 shadow-[var(--shadow-soft)]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-4">
                <div>
                  <Label>{cleanOutcome ? "Post-clean re-audit verdict" : "Heuristic audit verdict"}</Label>
                  <p data-testid="ai-verdict" className="mt-2 max-w-[64ch] text-[15px] font-medium leading-relaxed">
                    {activeReport.verdict}
                  </p>
                </div>
                <span
                  data-testid="ai-level-badge"
                  className={`shrink-0 rounded-full border px-3.5 py-1.5 font-mono-d text-[11px] font-bold uppercase tracking-[0.14em] ${lvl.cls}`}
                >
                  {lvl.badge}
                </span>
              </div>

              {/* Flagged AI Content Percentage Coverage */}
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-4 py-3.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <Label>Flagged AI Content (Words)</Label>
                    <span
                      data-testid="ai-flagged-word-pct"
                      className="font-mono-d text-[18px] font-bold tabular-nums text-[var(--accent-ink)]"
                    >
                      {activeReport.flagged_word_pct}%
                    </span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--paper-2)]" aria-hidden="true">
                    <div
                      className="h-full w-full origin-left rounded-full bg-[var(--vermilion)] transition-transform duration-300"
                      style={{ transform: `scaleX(${Math.max(0, Math.min(1, activeReport.flagged_word_pct / 100))})` }}
                    />
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-[var(--ink-2)]">
                    Share of words sitting inside sentences that triggered ≥1 AI or humanizer heuristic.
                  </p>
                </div>

                <div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-4 py-3.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <Label>Flagged Sentences</Label>
                    <span
                      data-testid="ai-flagged-sentence-pct"
                      className="font-mono-d text-[18px] font-bold tabular-nums text-[var(--ink)]"
                    >
                      {activeReport.flagged_sentence_pct}%
                    </span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--paper-2)]" aria-hidden="true">
                    <div
                      className="h-full w-full origin-left rounded-full bg-[var(--ink)] transition-transform duration-300"
                      style={{ transform: `scaleX(${Math.max(0, Math.min(1, activeReport.flagged_sentence_pct / 100))})` }}
                    />
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-[var(--ink-2)]">
                    {activeReport.sentences.filter((s) => s.flagged).length} of {activeReport.sentences.length}{" "}
                    sentence(s) flagged — click any highlighted sentence below to rewrite it.
                  </p>
                </div>
              </div>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <SegmentedMeter
                  label="Overall AI Signals"
                  score={activeReport.ai_score}
                  testId="ai-overall-score"
                  caption="Combines direct AI vocabulary, chatbot artifacts, formatting tells, hidden LLM Unicode and humanizer cadence."
                />
                <SegmentedMeter
                  label="AI-Humanizer Signals"
                  score={activeReport.humanizer_score}
                  testId="ai-humanizer-score"
                  caption="Detects forced casual hooks, contrastive 'not just X, it's Y' pivots, artificial seesaw rhythm and synonym cycling."
                />
              </div>

              {categoryEntries.length > 0 && (
                <div className="mt-5 border-t border-[var(--line)] pt-4">
                  <Label>Category breakdown</Label>
                  <ul data-testid="ai-category-breakdown" className="mt-2.5 flex flex-wrap gap-2">
                    {categoryEntries.map(([cat, cnt]) => (
                      <li
                        key={cat}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-3 py-1 font-mono-d text-[11px]"
                      >
                        <span className="font-semibold text-[var(--ink)]">{cat}</span>
                        <span className="rounded-full bg-[var(--tint-accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-ink)]">
                          {cnt}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {activeReport.warnings.length > 0 && (
                <div className="mt-4 space-y-2">
                  {activeReport.warnings.map((w, i) => (
                    <p
                      key={i}
                      className="flex items-start gap-2 rounded-xl border border-[var(--warn)]/40 bg-[var(--tint-warn)] px-3.5 py-2.5 text-[12.5px] leading-relaxed"
                    >
                      <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warn)]" aria-hidden="true" />
                      <span>{w}</span>
                    </p>
                  ))}
                </div>
              )}

              {/* Quantitative Style Telemetry */}
              <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--line)] sm:grid-cols-3">
                {[
                  ["Words · Sentences", `${activeReport.metrics.word_count} · ${activeReport.metrics.sentence_count}`],
                  ["Avg words / sent", String(activeReport.metrics.avg_sentence_words)],
                  [
                    "Burstiness (CV)",
                    `${activeReport.metrics.burstiness_cv.toFixed(2)}${activeReport.metrics.burstiness_cv > 0 && activeReport.metrics.burstiness_cv < 0.34 ? " (uniform)" : ""}`,
                  ],
                  [
                    "Seesaw rhythm (r)",
                    `${activeReport.metrics.rhythm_oscillation.toFixed(2)}${activeReport.metrics.rhythm_oscillation < -0.45 ? " (seesaw)" : ""}`,
                  ],
                  ["Em-dashes / 100w", activeReport.metrics.em_dashes_per_100_words.toFixed(1)],
                  ["Hidden LLM Unicode", String(activeReport.metrics.hidden_unicode_count)],
                ].map(([k, v]) => (
                  <div key={k} className="bg-[var(--surface)] px-4 py-3.5">
                    <dt className="font-mono-d text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-3)]">
                      {k}
                    </dt>
                    <dd className="mt-1 font-mono-d text-[14px] font-bold tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          {/* Interactive Highlighted Sentence Map & Per-Sentence Rewrite */}
          {activeReport.errors.length === 0 && activeReport.sentences.length > 0 && (
            <section
              data-testid="ai-sentence-map"
              className="rounded-[24px] border border-[var(--line-strong)] bg-[var(--surface)] p-6 shadow-[var(--shadow-soft)]"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--line)] pb-4">
                <div>
                  <Label>Sentence-by-Sentence Highlighted Map</Label>
                  <h2 className="font-serif-d mt-1 text-[22px] font-bold leading-tight">
                    Inspect &amp; rewrite individual sentences
                  </h2>
                </div>
                <span className="font-mono-d text-[10.5px] uppercase tracking-wider text-[var(--ink-3)]">
                  Click any highlighted sentence
                </span>
              </div>

              <div className="mt-4 flex flex-wrap gap-1.5 leading-[1.9]">
                {activeReport.sentences.map((s) => {
                  const isSel = selectedSentIdx === s.index;
                  return (
                    <button
                      key={s.index}
                      type="button"
                      data-testid={`ai-sent-${s.index}`}
                      aria-pressed={isSel}
                      onClick={() => selectSentence(s.index)}
                      className={`inline rounded-lg px-2 py-1 text-left text-[13.5px] transition-colors ${
                        s.flagged
                          ? isSel
                            ? "border border-[var(--vermilion)] bg-[var(--vermilion)] text-white"
                            : "border border-[var(--vermilion)]/45 bg-[var(--tint-accent)] text-[var(--ink)] hover:border-[var(--vermilion)]"
                          : isSel
                            ? "border border-[var(--ink)] bg-[var(--paper-2)] text-[var(--ink)]"
                            : "border border-transparent text-[var(--ink-2)] hover:bg-[var(--paper)]"
                      }`}
                    >
                      {s.text}
                    </button>
                  );
                })}
              </div>

              {selectedSentence && (
                <div
                  data-testid="ai-sentence-drawer"
                  className="mt-5 rounded-2xl border border-[var(--line-strong)] bg-[var(--paper)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono-d text-[10.5px] font-bold uppercase tracking-wider text-[var(--accent-ink)]">
                        <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
                        Sentence #{selectedSentence.index + 1} · {selectedSentence.ai_signals} signal(s)
                      </span>
                      {selectedSentence.categories.map((cat) => (
                        <span
                          key={cat}
                          className="rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2 py-0.5 font-mono-d text-[10px] font-semibold"
                        >
                          {cat}
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      aria-label="Close sentence editor"
                      onClick={() => setSelectedSentIdx(null)}
                      className="rounded-full p-1 text-[var(--ink-3)] hover:text-[var(--ink)]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  {selectedSentence.suggested_rewrite && (
                    <p className="mt-2.5 text-[12px] text-[var(--ink-2)]">
                      Pre-filled with MetScar&apos;s deterministic plain-English suggestion — edit freely before
                      applying:
                    </p>
                  )}

                  <textarea
                    rows={3}
                    aria-label={`Edit sentence ${selectedSentence.index + 1}`}
                    data-testid="ai-sentence-draft-input"
                    value={sentenceDraft}
                    onChange={(e) => setSentenceDraft(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[var(--ink)]"
                  />

                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      data-testid="ai-apply-sentence-btn"
                      disabled={!sentenceDraft.trim() || sentenceDraft.trim() === selectedSentence.text}
                      onClick={applySentenceRewrite}
                      className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-4 py-2 text-[12.5px] font-bold text-[var(--paper)] disabled:opacity-45"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" /> Apply rewrite &amp; re-audit
                    </button>
                    {selectedSentence.suggested_rewrite && sentenceDraft !== selectedSentence.suggested_rewrite && (
                      <button
                        type="button"
                        onClick={() => setSentenceDraft(selectedSentence.suggested_rewrite ?? selectedSentence.text)}
                        className="font-mono-d text-[11px] font-semibold text-[var(--accent-ink)] underline underline-offset-4"
                      >
                        Reset to suggested rewrite
                      </button>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Deterministic AI Pattern Cleaner Panel */}
          {activeReport.errors.length === 0 && (
            <section
              data-testid="ai-cleaner-panel"
              className="rounded-[24px] border border-[var(--line-strong)] bg-[var(--surface)] p-6 shadow-[var(--shadow-soft)]"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--line)] pb-4">
                <div>
                  <Label>Deterministic Offline Pattern Changer</Label>
                  <h2 className="font-serif-d mt-1 text-[24px] font-bold leading-tight">
                    Strip cleanable AI &amp; humanizer tells
                  </h2>
                </div>
                <span className="font-mono-d text-[11px] uppercase tracking-wider text-[var(--accent-ink)]">
                  {report?.metrics.auto_cleanable_count ?? activeReport.metrics.auto_cleanable_count} auto-cleanable hit(s)
                </span>
              </div>

              <div className="mt-4 space-y-2.5">
                {(
                  [
                    [
                      "remove_unicode",
                      "Strip hidden LLM copy-paste Unicode",
                      "Replaces U+202F / U+00A0 spaces and drops U+200B / mid-text BOM / soft-hyphens. Preserves Kannada & Indic U+200C / U+200D joiners.",
                    ],
                    [
                      "remove_chatbot_artifacts",
                      "Remove chatbot preambles & outros",
                      "Strips conversational wrappers like 'Sure! Here's…', 'Let's dive in', 'I hope this helps', and 'In conclusion,'.",
                    ],
                    [
                      "strip_humanizer_crutches",
                      "Strip forced AI-humanizer crutches",
                      "Removes injected faux-casual openers ('Honestly,', 'Here's the thing:', 'Sound familiar?', 'Look,', 'At the end of the day,') and re-capitalizes sentences.",
                    ],
                    [
                      "rewrite_contrastive",
                      "Rewrite contrastive 'not just X, it's Y' pivots",
                      "Converts dramatic AI-humanizer contrasts ('it's not just about X — it's about Y', 'less about X and more about Y') into direct plain prose.",
                    ],
                    [
                      "replace_ai_phrases",
                      "Replace 95+ AI vocabulary & filler phrases",
                      "Swaps overused AI clichés ('leverage' → 'use', 'robust' → 'reliable', 'paradigm shift' → 'major change', 'seamlessly' → 'smoothly') preserving letter case.",
                    ],
                    [
                      "ease_formatting",
                      "Ease LLM formatting tells",
                      "Softens excessive em-dashes, flattens bold-lead bullet points ('- **Label:**'), and strips decorative emoji heading prefixes.",
                    ],
                  ] as [keyof AiCleanOptions, string, string][]
                ).map(([key, title, desc]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] px-4 py-3 transition-colors hover:border-[var(--line-strong)]"
                  >
                    <input
                      type="checkbox"
                      checked={options[key]}
                      onChange={() => toggleOption(key)}
                      className="mt-1 h-4 w-4 accent-[var(--vermilion)]"
                    />
                    <span className="min-w-0">
                      <span className="block text-[13.5px] font-semibold">{title}</span>
                      <span className="mt-0.5 block text-[12.5px] leading-relaxed text-[var(--ink-2)]">{desc}</span>
                    </span>
                  </label>
                ))}
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  data-testid="ai-clean-btn"
                  disabled={Boolean(busy) || !text.trim()}
                  onClick={() => void onClean(text, options)}
                  className="btn-fill inline-flex items-center gap-2 bg-[var(--vermilion)] px-7 py-3.5 text-[13.5px] font-bold text-white disabled:opacity-45"
                >
                  <Wand2 className="h-4 w-4" aria-hidden="true" />
                  Clean AI patterns &amp; re-audit
                </button>
                <p className="text-[12px] leading-relaxed text-[var(--ink-2)]">
                  Document-wide rhythm patterns (Synonym Cycling, Seesaw Rhythm) remain flagged below for manual editing.
                </p>
              </div>
            </section>
          )}

          {/* Cleaned Output, Word-Level Diff & Before/After Second-Pass Re-Audit */}
          {cleanOutcome && (
            <section
              data-testid="ai-clean-result"
              className="rounded-[24px] border-2 border-[var(--ink)] bg-[var(--surface)] p-6 shadow-[var(--shadow-lift)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-4">
                <div>
                  <Label>Cleaned Copy · Re-Audited</Label>
                  <h2 className="font-serif-d mt-1 text-[24px] font-bold leading-tight">
                    Before &amp; After comparison
                  </h2>
                </div>
                <div className="flex flex-wrap gap-2 font-mono-d text-[11px] font-bold">
                  <span className="rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-3 py-1">
                    AI Score: {cleanOutcome.before.ai_score} → {cleanOutcome.after.ai_score}
                  </span>
                  <span className="rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-3 py-1">
                    Humanizer: {cleanOutcome.before.humanizer_score} → {cleanOutcome.after.humanizer_score}
                  </span>
                  <span className="rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-3 py-1">
                    Flagged: {cleanOutcome.before.flagged_word_pct}% → {cleanOutcome.after.flagged_word_pct}%
                  </span>
                </div>
              </div>

              {cleanOutcome.changes.length > 0 ? (
                <div className="mt-4">
                  <Label>Deterministic edits applied ({cleanOutcome.changes.length} group(s))</Label>
                  <ul className="mt-2.5 flex flex-wrap gap-2">
                    {cleanOutcome.changes.map((c, i) => (
                      <li
                        key={`${c.category}-${c.before}-${i}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--paper)] px-3 py-1 font-mono-d text-[11px]"
                      >
                        <Check className="h-3 w-3 text-[var(--good)]" aria-hidden="true" />
                        <span className="font-semibold">{c.before}</span>
                        <span aria-hidden="true" className="text-[var(--ink-3)]">
                          →
                        </span>
                        <span className="text-[var(--accent-ink)]">{c.after}</span>
                        <span className="text-[var(--ink-3)]">×{c.count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="mt-4 text-[13.5px] text-[var(--ink-2)]">
                  No auto-cleanable items matched your selected checkboxes. Remaining items below are structural and require manual editing.
                </p>
              )}

              {/* Word-Level Before/After Diff (strictly React text nodes — zero HTML injection) */}
              {cleanOutcome.diff.length > 0 && (
                <div className="mt-5">
                  <Label>Word-level diff</Label>
                  <div
                    data-testid="ai-word-diff"
                    className="mt-2 whitespace-pre-wrap rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 text-[13.5px] leading-[1.85] [overflow-wrap:anywhere]"
                  >
                    {cleanOutcome.diff.map((seg, idx) => {
                      if (seg.kind === "removed") {
                        return (
                          <del
                            key={idx}
                            className="rounded bg-[var(--tint-bad)] px-0.5 text-[var(--bad)] line-through decoration-[var(--bad)]/70"
                          >
                            {seg.text}
                          </del>
                        );
                      }
                      if (seg.kind === "added") {
                        return (
                          <ins
                            key={idx}
                            className="rounded bg-[var(--tint-good)] px-0.5 font-medium text-[var(--good)] no-underline"
                          >
                            {seg.text}
                          </ins>
                        );
                      }
                      return <span key={idx}>{seg.text}</span>;
                    })}
                  </div>
                </div>
              )}

              <div className="mt-5">
                <Label>Cleaned text output</Label>
                <textarea
                  readOnly
                  rows={8}
                  data-testid="ai-cleaned-text"
                  aria-label="Cleaned text output"
                  value={cleanOutcome.cleaned_text}
                  className="mt-2 w-full resize-y rounded-2xl border border-[var(--line-strong)] bg-[var(--paper)] px-4 py-3.5 text-[14px] leading-relaxed text-[var(--ink)]"
                />
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <ProgressButton
                  busyLabel="Copying…"
                  doneLabel="Copied"
                  onAction={() => {
                    const ok = copyText(cleanOutcome.cleaned_text);
                    onNotify(ok ? "Cleaned text copied to clipboard." : "Copy blocked — use Download instead.");
                    return ok;
                  }}
                  className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-5 py-2.5 text-[13px] font-bold text-[var(--paper)]"
                >
                  <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" /> Copy cleaned text
                </ProgressButton>

                <button
                  type="button"
                  data-testid="ai-download-btn"
                  onClick={downloadCleaned}
                  className="btn-fill btn-ink inline-flex items-center gap-2 border border-[var(--ink)] px-5 py-[9px] text-[13px] font-bold"
                >
                  <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden="true" /> Download text.clean.txt
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setText(cleanOutcome.cleaned_text);
                    void onAudit(cleanOutcome.cleaned_text);
                  }}
                  className="text-[13px] font-bold text-[var(--accent-ink)] underline underline-offset-4 hover:opacity-80"
                >
                  Load cleaned text back into editor
                </button>
              </div>
            </section>
          )}

          {/* Findings List (strictly React text nodes — never rendered as HTML) */}
          {activeReport.errors.length === 0 && (
            <section>
              <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-[var(--ink)] pb-4">
                <div>
                  <Label>{cleanOutcome ? "Remaining signals after cleaning" : "Detected AI & humanizer signals"}</Label>
                  <h2 className="font-serif-d mt-1 text-[26px] font-bold leading-tight">
                    Pattern breakdown ({activeReport.findings.length})
                  </h2>
                </div>
                <GlideTabs
                  ariaLabel="Filter AI findings"
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { id: "all", label: `All (${counts.all})` },
                    { id: "humanizer", label: `Humanizer (${counts.humanizer})` },
                    { id: "direct", label: `Direct AI (${counts.direct})` },
                    { id: "formatting", label: `Format & Unicode (${counts.formatting})` },
                  ]}
                  btnClassName="px-3 py-1.5 text-[11.5px]"
                />
              </div>

              {filteredFindings.length === 0 ? (
                <div className="mt-5 rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-5 py-8 text-center">
                  <p className="text-[14px] font-medium text-[var(--ink)]">
                    No matching pattern signals in this filter.
                  </p>
                  <p className="mt-1 text-[13px] text-[var(--ink-2)]">
                    Remember: MetScar detects heuristic patterns and hidden characters — absence of signals is not proof of authorship.
                  </p>
                </div>
              ) : (
                <ul data-testid="ai-findings-list" className="mt-5 space-y-3.5">
                  {filteredFindings.map((f) => {
                    const rb = riskBadge(f.risk);
                    return (
                      <li
                        key={f.id}
                        className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-soft)]"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-md border px-2 py-0.5 font-mono-d text-[10px] font-bold uppercase tracking-wider ${rb.cls}`}
                          >
                            {rb.label} RISK
                          </span>
                          <span className="rounded-md border border-[var(--line-strong)] bg-[var(--paper)] px-2 py-0.5 font-mono-d text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-2)]">
                            {detectorLabel(f.detector)}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 font-mono-d text-[10px] font-semibold uppercase tracking-wider ${
                              f.auto_cleanable
                                ? "bg-[var(--tint-good)] text-[var(--good)]"
                                : "bg-[var(--paper-2)] text-[var(--ink-3)]"
                            }`}
                          >
                            {f.auto_cleanable ? "Auto-cleanable" : "Manual rewrite"}
                          </span>
                          <span className="ml-auto font-mono-d text-[10.5px] text-[var(--ink-3)]">{f.location}</span>
                        </div>

                        <p className="mt-2.5 text-[15px] font-bold leading-snug">
                          {f.category} — <span className="font-normal text-[var(--ink-2)]">{f.pattern}</span>
                        </p>

                        {f.matched && (
                          <p className="mt-2 rounded-xl border border-[var(--line)] bg-[var(--paper)] px-3.5 py-2 font-mono-d text-[12px] leading-relaxed [overflow-wrap:anywhere]">
                            {f.matched}
                          </p>
                        )}

                        {f.suggestion && (
                          <p className="mt-2 text-[12.5px] font-semibold text-[var(--accent-ink)]">
                            Suggested fix: {f.suggestion}
                          </p>
                        )}

                        <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-2)]">{f.explanation}</p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
        </div>
      ) : null}
    </div>
  );
}
