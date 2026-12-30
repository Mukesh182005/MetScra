import { useState } from "react";
import { KeyRound } from "lucide-react";
import { CodeBlock, GlideTabs, Label } from "../components/EditorialUI";

type ApiMethodDoc = {
  id: string;
  badge: string;
  badgeTone: "good" | "accent" | "ink";
  signature: string;
  title: string;
  summary: string;
  params: [string, string, string, string][];
  responseJson: string;
  examples: { wasm: string; worker: string; rust: string };
};

const API_METHODS: ApiMethodDoc[] = [
  {
    id: "inspect",
    badge: "INSPECT",
    badgeTone: "good",
    signature: "inspect_with_options(bytes: Uint8Array, fileName: string, optionsJson: string) -> ReportJSON",
    title: "Inspect & X-Ray File API",
    summary:
      "Detects file format strictly from content magic bytes, extracts risk-ranked findings, computes SHA-256 and 16-byte magic hex, and maps internal structure nodes without mutating input bytes.",
    params: [
      ["bytes", "Uint8Array / &[u8]", "required", "Raw file bytes in memory (up to 50 MB)."],
      ["fileName", "string / &str", "required", "Original filename used only for extension mismatch warnings."],
      ["optionsJson", "CleanOptions JSON", "optional", "Optional JSON; pass remove_joiners: true to flag U+200C/U+200D in text."],
    ],
    responseJson: `{
  "file_name": "photo.png",
  "file_type": "png",
  "size": 184203,
  "before": [
    {
      "id": "f-0",
      "category": "Identity",
      "field": "Author",
      "value": "TEST_AUTHOR",
      "risk": "high",
      "removable": true,
      "location": "PNG tEXt chunk",
      "explanation": "Can directly identify the author or owner."
    }
  ],
  "after": [],
  "details_before": { "sha256": "3a7bd3e2…", "magic_hex": "89 50 4E 47 0D 0A 1A 0A …", "summary": [], "contents": [], "structure": [] },
  "details_after": null,
  "status": null,
  "warnings": [],
  "errors": []
}`,
    examples: {
      wasm: `import init, { inspect_with_options } from "./wasm/metscar_wasm.js";

await init();
const reportJson = inspect_with_options(
  bytes,
  "photo.png",
  JSON.stringify({ approved_ids: [], remove_joiners: false })
);
const report = JSON.parse(reportJson);`,
      worker: `import { EngineClient } from "./worker/client";

const client = new EngineClient();
const report = await client.inspect(file, {
  remove_joiners: false,
});`,
      rust: `use metscar_core::{inspect_with_options, CleanOptions};

let report = inspect_with_options(&bytes, "photo.png", &CleanOptions::default());`,
    },
  },
  {
    id: "clean",
    badge: "CLEAN",
    badgeTone: "accent",
    signature: "clean(bytes: Uint8Array, fileName: string, optionsJson: string) -> CleanResult",
    title: "Clean & Sanitize File API",
    summary:
      "Writes a brand-new cleaned copy, re-parses the output bytes from scratch to verify zero unexpected metadata was added, and hands back output bytes strictly when status is PASS or PASS_WITH_WARNINGS.",
    params: [
      ["bytes", "Uint8Array / &[u8]", "required", "Raw input file bytes (never mutated)."],
      ["fileName", "string / &str", "required", "Used to build output_name (name.clean.<ext> or name.sanitized.pdf)."],
      ["options.mode", "CleanMode", "optional", "\"all_metadata\" (default) | \"exif_only\" | \"ai_metadata_only\" | \"pdf_sanitize\"."],
      ["options.approved_ids", "string[]", "text only", "Finding IDs explicitly approved by the user for selective text cleaning."],
      ["options.remove_joiners", "boolean", "optional", "Default false (preserves Kannada/Indic U+200C and U+200D joiners)."],
      ["options.pdf_sanitize", "PdfSanitizeOptions", "optional", "Granular 8-flag object used when mode is \"pdf_sanitize\"."],
    ],
    responseJson: `{
  "report_json": "{ \\"status\\": \\"PASS\\", \\"before\\": [...], \\"after\\": [] }",
  "output": "Uint8Array | undefined (present ONLY on PASS or PASS_WITH_WARNINGS)",
  "output_name": "photo.clean.png"
}`,
    examples: {
      wasm: `import { clean } from "./wasm/metscar_wasm.js";

const res = clean(bytes, "photo.png", JSON.stringify({
  approved_ids: [],
  remove_joiners: false,
  mode: "all_metadata",
}));
try {
  const report = JSON.parse(res.report_json);
  const cleanedBytes = res.output; // Uint8Array only on PASS / PASS_WITH_WARNINGS
} finally {
  res.free();
}`,
      worker: `import { EngineClient } from "./worker/client";

const client = new EngineClient();
const { report, outputBytes, outputName } = await client.clean(file, {
  mode: "all_metadata",
  approved_ids: [],
  remove_joiners: false,
});`,
      rust: `use metscar_core::{clean, CleanOptions, Status};

let outcome = clean(&bytes, "photo.png", &CleanOptions::default());
if outcome.report.status.is_some_and(Status::allows_download) {
    let cleaned = outcome.output;
}`,
    },
  },
  {
    id: "edit",
    badge: "EDIT",
    badgeTone: "ink",
    signature: "edit(bytes: Uint8Array, fileName: string, patchJson: string) -> CleanResult",
    title: "Explicit Metadata Edit API",
    summary:
      "Separate opt-in API for writing explicit user-chosen metadata fields into a verified new copy (name.edited.<ext>) without modifying originals or weakening the Cleaner zero-addition invariant.",
    params: [
      ["bytes", "Uint8Array / &[u8]", "required", "Raw input file bytes (never mutated)."],
      ["fileName", "string / &str", "required", "Used to build output_name (name.edited.<ext>)."],
      ["patch.strip_other_tags", "boolean", "optional", "If true, removes unedited removable tags before writing fields."],
      ["patch.strip_cover_art", "boolean", "optional", "If true, removes embedded artwork (APIC / covr / PICTURE)."],
      ["patch.fields", "Record<string, string>", "optional", "Canonical keys (title, author, artist, album, copyright, comment, etc.). Empty string clears a field."],
      ["patch.custom_fields", "Record<string, string>", "optional", "Custom key/value pairs (DOCX custom.xml, PNG tEXt, Vorbis/ID3 tags)."],
    ],
    responseJson: `{
  "report_json": "{ \\"status\\": \\"PASS\\" | \\"ERROR\\", \\"before\\": [...], \\"after\\": [...] }",
  "output": "Uint8Array | undefined",
  "output_name": "photo.edited.png"
}`,
    examples: {
      wasm: `import { edit } from "./wasm/metscar_wasm.js";

const res = edit(bytes, "photo.png", JSON.stringify({
  strip_other_tags: true,
  strip_cover_art: false,
  fields: { title: "North Ridge", author: "Field Desk" },
  custom_fields: {},
}));
try {
  const report = JSON.parse(res.report_json);
} finally {
  res.free();
}`,
      worker: `import { EngineClient } from "./worker/client";

const client = new EngineClient();
const { report, outputBytes, outputName } = await client.edit(file, {
  strip_other_tags: true,
  fields: { title: "North Ridge", copyright: "2026" },
});`,
      rust: `use metscar_core::{edit, MetadataEditPatch};

let mut patch = MetadataEditPatch::default();
patch.fields.insert("title".into(), "North Ridge".into());
let outcome = edit(&bytes, "photo.png", &patch);`,
    },
  },
  {
    id: "ai-audit",
    badge: "AI AUDIT",
    badgeTone: "good",
    signature: "audit_ai_text(text: string) -> AiAuditReportJSON",
    title: "Offline AI & Humanizer Audit API",
    summary:
      "Analyzes prose locally for direct AI vocabulary, chatbot artifacts, AI-humanizer crutches, contrastive cadence, burstiness CV, seesaw rhythm, paragraph symmetry, synonym cycling, and hidden LLM Unicode.",
    params: [
      ["text", "string / &str", "required", "UTF-8 prose to audit locally (up to 2 MB)."],
    ],
    responseJson: `{
  "ai_score": 85,
  "humanizer_score": 81,
  "flagged_word_pct": 92,
  "flagged_sentence_pct": 71,
  "level": "high",
  "verdict": "Strong AI-humanized writing signals detected… (heuristic analysis, not proof).",
  "metrics": {
    "word_count": 93,
    "sentence_count": 7,
    "burstiness_cv": 0.46,
    "rhythm_oscillation": -0.68,
    "em_dashes_per_100_words": 3.2,
    "hidden_unicode_count": 1,
    "auto_cleanable_count": 8
  },
  "category_counts": { "Contrastive Cadence": 3, "Humanizer Crutch": 5 },
  "sentences": [{ "index": 0, "text": "Honestly, …", "flagged": true, "suggested_rewrite": "Most people …" }],
  "findings": [],
  "warnings": [],
  "errors": []
}`,
    examples: {
      wasm: `import { audit_ai_text } from "./wasm/metscar_wasm.js";

const report = JSON.parse(audit_ai_text(prose));
console.log(report.ai_score, report.humanizer_score, report.level);`,
      worker: `import { EngineClient } from "./worker/client";

const client = new EngineClient();
const report = await client.auditAiText(prose);`,
      rust: `use metscar_core::ai_audit::audit_text;

let report = audit_text(prose);`,
    },
  },
  {
    id: "ai-clean",
    badge: "AI CLEAN",
    badgeTone: "accent",
    signature: "clean_ai_text(text: string, optionsJson: string) -> AiCleanOutcomeJSON",
    title: "Offline AI Pattern Cleaner API",
    summary:
      "Applies selectable deterministic cleanups (hidden LLM Unicode, chatbot wrappers, humanizer crutches, AI clichés, formatting tells) while preserving U+200C/U+200D joiners, then executes a mandatory second-pass re-audit.",
    params: [
      ["text", "string / &str", "required", "UTF-8 prose to clean locally."],
      ["options.remove_unicode", "boolean", "default true", "Replaces U+202F/U+00A0 and drops U+200B/mid-text BOM (keeps U+200C/U+200D)."],
      ["options.remove_chatbot_artifacts", "boolean", "default true", "Removes chatbot preambles/outros (Sure! Here's…, I hope this helps)."],
      ["options.strip_humanizer_crutches", "boolean", "default true", "Strips forced casual hooks (Honestly,, Here's the thing:, Sound familiar?)."],
      ["options.rewrite_contrastive", "boolean", "default true", "Rewrites contrastive 'not just X, it's Y' and 'less about X and more about Y' pivots into direct plain prose."],
      ["options.replace_ai_phrases", "boolean", "default true", "Replaces 95+ AI clichés and filler phrases preserving letter case."],
      ["options.ease_formatting", "boolean", "default true", "Softens excess em-dashes, bold-lead bullets, and emoji headers."],
    ],
    responseJson: `{
  "cleaned_text": "Most people get deep work completely wrong…",
  "before": { "ai_score": 85, "humanizer_score": 81, "flagged_word_pct": 92, "level": "high" },
  "after": { "ai_score": 32, "humanizer_score": 28, "flagged_word_pct": 18, "level": "moderate" },
  "changes": [
    { "category": "Contrastive Cadence", "before": "\\"not just X — it's Y\\" pivot", "after": "Direct statement", "count": 3 }
  ],
  "diff": [
    { "kind": "removed", "text": "Honestly, " },
    { "kind": "keep", "text": "most people get deep work…" }
  ]
}`,
    examples: {
      wasm: `import { clean_ai_text } from "./wasm/metscar_wasm.js";

const outcome = JSON.parse(clean_ai_text(prose, JSON.stringify({
  remove_unicode: true,
  remove_chatbot_artifacts: true,
  strip_humanizer_crutches: true,
  replace_ai_phrases: true,
  ease_formatting: true,
})));`,
      worker: `import { EngineClient } from "./worker/client";

const client = new EngineClient();
const outcome = await client.cleanAiText(prose, {
  remove_unicode: true,
  strip_humanizer_crutches: true,
});`,
      rust: `use metscar_core::ai_audit::{clean_text, AiCleanOptions};

let outcome = clean_text(prose, &AiCleanOptions::default());`,
    },
  },
];

const WORKER_PROTOCOL_CODE = `// web/src/worker/protocol.ts — Dedicated Web Worker RPC Message API
export type WorkerRequest =
  | { id: number; kind: "ping" }
  | { id: number; kind: "inspect"; fileName: string; bytes: ArrayBuffer; optionsJson: string }
  | { id: number; kind: "clean";   fileName: string; bytes: ArrayBuffer; optionsJson: string }
  | { id: number; kind: "edit";    fileName: string; bytes: ArrayBuffer; patchJson: string }
  | { id: number; kind: "audit_ai"; text: string }
  | { id: number; kind: "clean_ai"; text: string; optionsJson: string };

export type WorkerResponse =
  | { id: number; ok: true; kind: "ping";     engineVersion: string }
  | { id: number; ok: true; kind: "inspect";  reportJson: string; engineVersion: string }
  | { id: number; ok: true; kind: "clean";    reportJson: string; outputBytes: ArrayBuffer | null; outputName: string; engineVersion: string }
  | { id: number; ok: true; kind: "edit";     reportJson: string; outputBytes: ArrayBuffer | null; outputName: string; engineVersion: string }
  | { id: number; ok: true; kind: "audit_ai"; reportJson: string; engineVersion: string }
  | { id: number; ok: true; kind: "clean_ai"; outcomeJson: string; engineVersion: string }
  | { id: number; ok: false; error: string };`;

const API_FILES_INVENTORY: [string, string, string][] = [
  ["crates/metscar-wasm/src/lib.rs", "Wasm Bindings API", "Exports version, inspect, inspect_with_options, clean, edit, audit_ai_text, clean_ai_text"],
  ["crates/metscar-core/src/lib.rs", "Rust Core API", "Public Rust functions: inspect, inspect_with_options, clean, edit, output_file_name"],
  ["crates/metscar-core/src/model.rs", "Core Schema API", "Serde + ts-rs models: Report, Finding, FileDetails, CleanOptions, CleanMode, PdfSanitizeOptions, MetadataEditPatch"],
  ["crates/metscar-core/src/ai_audit.rs", "AI Audit & Clean API", "Public Rust functions: audit_text, clean_text + AiAuditReport, AiCleanOptions, AiCleanOutcome"],
  ["web/src/worker/protocol.ts", "Worker Message API", "Typed WorkerRequest & WorkerResponse RPC discriminated unions"],
  ["web/src/worker/engine.worker.ts", "Worker Runtime Bridge", "Loads metscar_wasm.js off-thread and dispatches all 6 API kinds"],
  ["web/src/worker/client.ts", "Browser Client API", "EngineClient class with 30s timeout protection and automatic worker crash respawn"],
  ["web/src/generated/*.ts", "Generated TypeScript Types", "23 auto-generated ts-rs contract files synced directly from Rust models"],
];

function ApiMethodBlock({ doc }: { doc: ApiMethodDoc }) {
  const [lang, setLang] = useState<"wasm" | "worker" | "rust">("worker");
  const badgeCls =
    doc.badgeTone === "good"
      ? "bg-[var(--good)] text-white"
      : doc.badgeTone === "accent"
        ? "bg-[var(--vermilion)] text-white"
        : "bg-[var(--ink)] text-[var(--paper)]";

  return (
    <section id={`api-${doc.id}`} className="scroll-mt-36 border-t-2 border-[var(--ink)] pt-10">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`rounded-md px-2.5 py-1 font-mono-d text-[11px] font-bold tracking-wider ${badgeCls}`}>
          {doc.badge}
        </span>
        <code className="font-mono-d text-[13.5px] font-semibold [overflow-wrap:anywhere]">{doc.signature}</code>
      </div>
      <h2 className="font-serif-d mt-4 text-[clamp(1.7rem,3.5vw,2.4rem)] font-bold leading-tight">{doc.title}</h2>
      <p className="mt-3 max-w-[68ch] text-[14.5px] leading-[1.8] text-[var(--ink-2)]">{doc.summary}</p>

      <div className="table-frame mt-7 overflow-x-auto border border-[var(--line-strong)] bg-[var(--surface)]">
        <table className="w-full min-w-[560px] border-collapse text-left">
          <thead>
            <tr className="bg-[var(--dark)] font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--cream)]">
              <th className="px-4 py-3 font-semibold">Parameter</th>
              <th className="px-4 py-3 font-semibold">Type</th>
              <th className="px-4 py-3 font-semibold">Requirement</th>
              <th className="px-4 py-3 font-semibold">Description</th>
            </tr>
          </thead>
          <tbody>
            {doc.params.map(([name, type, req, desc]) => (
              <tr key={name} className="border-b border-[var(--line)] last:border-b-0">
                <td className="px-4 py-3 font-mono-d text-[12.5px] font-semibold">{name}</td>
                <td className="px-4 py-3 font-mono-d text-[12px] text-[var(--ink-2)]">{type}</td>
                <td className="px-4 py-3 font-mono-d text-[11px] uppercase tracking-wide text-[var(--accent-ink)]">
                  {req}
                </td>
                <td className="px-4 py-3 text-[13px] leading-relaxed text-[var(--ink-2)]">{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-6">
        <div className="flex overflow-x-auto rounded-t-2xl border border-b-0 border-[var(--dark)] bg-[var(--dark)] px-3 py-2.5">
          <GlideTabs
            dark
            mono
            semantics="tab"
            ariaLabel={`API usage examples for ${doc.id}`}
            options={[
              { id: "worker", label: "Client API" },
              { id: "wasm", label: "Wasm API" },
              { id: "rust", label: "Rust Core" },
            ]}
            value={lang}
            onChange={(id) => setLang(id as "wasm" | "worker" | "rust")}
            btnClassName="px-3.5 py-2 text-[11px]"
          />
        </div>
        <CodeBlock
          code={doc.examples[lang]}
          label={`${doc.badge} — ${lang === "worker" ? "EngineClient (TS)" : lang === "wasm" ? "metscar_wasm" : "metscar-core"}`}
        />
      </div>

      <div className="mt-5">
        <Label>JSON response contract</Label>
        <div className="mt-2">
          <CodeBlock code={doc.responseJson} label="application/json" />
        </div>
      </div>
    </section>
  );
}

export function ApiPage({ version }: { version: string }) {
  const toc: [string, string][] = [
    ["api-keys", "API keys & auth"],
    ["api-files", "Project API files"],
    ["api-inspect", "Inspect API"],
    ["api-clean", "Clean & Sanitize API"],
    ["api-edit", "Metadata Edit API"],
    ["api-ai-audit", "AI Audit API"],
    ["api-ai-clean", "AI Clean API"],
    ["api-worker", "Worker RPC protocol"],
  ];

  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div>
      <section className="fine-grid mt-8 overflow-hidden rounded-[32px] bg-[var(--dark)] px-6 pb-16 pt-12 text-[var(--cream)] sm:px-12 sm:pt-20">
        <div
          data-fountain-item
          className="flex flex-wrap justify-between gap-3 font-mono-d text-[10.5px] uppercase tracking-[0.2em] text-[var(--cream)]/50"
        >
          <span>05 — MetScar API Reference</span>
          <span className="hidden sm:block">Dedicated API Surface Only</span>
          <span>API {version ? `v${version}` : "local"}</span>
        </div>
        <div className="mt-10 grid items-end gap-10 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <span
              data-fountain-item
              className="inline-block rounded-full border border-[var(--vermilion)] px-3 py-1 font-mono-d text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--vermilion)]"
            >
              API Only · Zero External Endpoints
            </span>
            <h1 className="font-serif-d mt-6 text-[clamp(2.8rem,7.6vw,5.8rem)] font-light leading-[0.95] tracking-[-0.02em]">
              <span data-fountain-item className="block">
                Project <em className="italic text-[var(--vermilion)]">APIs</em>,
              </span>
              <span data-fountain-item className="block">
                in one place.
              </span>
            </h1>
          </div>
          <div className="lg:col-span-5">
            <p data-fountain-item className="max-w-[44ch] text-[15.5px] leading-[1.75] text-[var(--cream)]/75">
              Every programmatic API, Wasm binding, Web Worker RPC contract, JSON payload schema, and API-file
              reference in MetScar is kept exclusively on this page — nowhere else.
            </p>
          </div>
        </div>
      </section>

      <div className="grid gap-12 py-16 lg:grid-cols-12 lg:py-20">
        <aside className="min-w-0 lg:col-span-3">
          <div className="lg:sticky" style={{ top: "calc(var(--safe-area-inset-top) + 110px)" }}>
            <div data-fountain-item>
              <Label>API Contents</Label>
              <nav aria-label="API contents" className="mt-4 flex flex-wrap gap-x-5 gap-y-2 lg:flex-col lg:gap-y-0">
                {toc.map(([id, name], i) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => jump(id)}
                    className="group flex items-baseline gap-2.5 py-1.5 text-left text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                  >
                    <span className="font-mono-d text-[10px] text-[var(--accent-ink)]">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span className="group-hover:underline group-hover:underline-offset-4">{name}</span>
                  </button>
                ))}
              </nav>
            </div>
          </div>
        </aside>

        <div className="min-w-0 space-y-20 lg:col-span-9">
          {/* 01. API Keys & Authentication Policy */}
          <section id="api-keys" className="scroll-mt-36">
            <h2 data-fountain-item className="font-serif-d text-[clamp(1.9rem,4vw,2.8rem)] font-bold leading-tight">
              API keys &amp; authentication
            </h2>
            <div
              data-fountain-item
              className="mt-6 rounded-[22px] border border-[var(--line-strong)] bg-[var(--surface)] p-6 shadow-[var(--shadow-soft)]"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-2 rounded-full border border-[var(--good)] bg-[var(--tint-good)] px-3.5 py-1 font-mono-d text-[10.5px] font-bold uppercase tracking-[0.14em] text-[var(--good)]">
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  No API Key Required
                </span>
                <span className="font-mono-d text-[11px] uppercase tracking-wider text-[var(--ink-3)]">
                  Transport: In-Process WebAssembly &amp; Rust Crate
                </span>
              </div>
              <dl className="mt-5 grid gap-4 border-t border-[var(--line)] pt-5 sm:grid-cols-3">
                <div>
                  <dt className="font-mono-d text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--ink-3)]">
                    API Keys / Tokens
                  </dt>
                  <dd className="mt-1.5 text-[14px] font-semibold">None — 0 keys stored or transmitted</dd>
                </div>
                <div>
                  <dt className="font-mono-d text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--ink-3)]">
                    Remote HTTP Base URL
                  </dt>
                  <dd className="mt-1.5 text-[14px] font-semibold">None — 100% local execution</dd>
                </div>
                <div>
                  <dt className="font-mono-d text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--ink-3)]">
                    Rate Limits / Quotas
                  </dt>
                  <dd className="mt-1.5 text-[14px] font-semibold">Unlimited (30s worker safety timeout)</dd>
                </div>
              </dl>
            </div>
          </section>

          {/* 02. Project API Files Inventory */}
          <section id="api-files" className="scroll-mt-36 border-t-2 border-[var(--ink)] pt-10">
            <h2 data-fountain-item className="font-serif-d text-[clamp(1.9rem,4vw,2.8rem)] font-bold leading-tight">
              Project API files
            </h2>
            <p className="mt-3 max-w-[66ch] text-[14.5px] leading-[1.8] text-[var(--ink-2)]">
              Complete index of every file in this repository that defines or exports programmatic APIs and typed
              schemas.
            </p>
            <div data-fountain-item className="table-frame mt-7 overflow-x-auto border border-[var(--line-strong)] bg-[var(--surface)]">
              <table className="w-full min-w-[620px] border-collapse text-left">
                <thead>
                  <tr className="bg-[var(--dark)] font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--cream)]">
                    <th className="px-4 py-3 font-semibold">File Path</th>
                    <th className="px-4 py-3 font-semibold">API Layer</th>
                    <th className="px-4 py-3 font-semibold">Exported Surface</th>
                  </tr>
                </thead>
                <tbody>
                  {API_FILES_INVENTORY.map(([path, layer, exports]) => (
                    <tr key={path} className="row-invert border-b border-[var(--line)] last:border-b-0">
                      <td className="px-4 py-3.5 font-mono-d text-[12px] font-semibold text-[var(--accent-ink)]">
                        {path}
                      </td>
                      <td className="px-4 py-3.5 font-mono-d text-[11.5px] uppercase tracking-wide">{layer}</td>
                      <td className="px-4 py-3.5 text-[13px] leading-relaxed text-[var(--ink-2)]">{exports}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 03–07. All Programmatic API Methods */}
          {API_METHODS.map((doc) => (
            <ApiMethodBlock key={doc.id} doc={doc} />
          ))}

          {/* 08. Web Worker RPC Message Protocol */}
          <section id="api-worker" className="scroll-mt-36 border-t-2 border-[var(--ink)] pt-10">
            <h2 className="font-serif-d text-[clamp(1.9rem,4vw,2.8rem)] font-bold leading-tight">
              Web Worker RPC message API
            </h2>
            <p className="mt-3 max-w-[66ch] text-[14.5px] leading-[1.8] text-[var(--ink-2)]">
              All browser calls cross the main-thread/worker boundary using transferable <code>ArrayBuffer</code>{" "}
              payloads and JSON-serialized Rust structs.
            </p>
            <div className="mt-6">
              <CodeBlock code={WORKER_PROTOCOL_CODE} label="web/src/worker/protocol.ts" />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export default ApiPage;
