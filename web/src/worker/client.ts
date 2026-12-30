// Main-thread client for the engine worker: timeout protection and automatic
// worker respawn after any crash or timeout.
import type { AiAuditReport } from "../generated/AiAuditReport";
import type { AiCleanOptions } from "../generated/AiCleanOptions";
import type { AiCleanOutcome } from "../generated/AiCleanOutcome";
import type { CleanOptions } from "../generated/CleanOptions";
import type { MetadataEditPatch } from "../generated/MetadataEditPatch";
import type { PdfSanitizeOptions } from "../generated/PdfSanitizeOptions";
import type { Report } from "../generated/Report";
import { MAX_FILE_BYTES, allowsDownload, errorReport, parseReport } from "../lib/status";
import type { WorkerRequest, WorkerResponse } from "./protocol";

const TIMEOUT_MS = 30_000;
const MAX_AI_TEXT_BYTES = 2 * 1024 * 1024;

export const DEFAULT_PDF_SANITIZE_OPTIONS: PdfSanitizeOptions = {
  strip_metadata: true,
  strip_javascript: true,
  strip_attachments: true,
  strip_annotations: true,
  clear_form_values: true,
  strip_thumbnails: true,
  clean_embedded_images: true,
  strip_trailing_bytes: true,
};

export const DEFAULT_AI_CLEAN_OPTIONS: AiCleanOptions = {
  remove_unicode: true,
  remove_chatbot_artifacts: true,
  replace_ai_phrases: true,
  ease_formatting: true,
  strip_humanizer_crutches: true,
  rewrite_contrastive: true,
};

function errorAiAuditReport(message: string): AiAuditReport {
  return {
    ai_score: 0,
    humanizer_score: 0,
    flagged_word_pct: 0,
    flagged_sentence_pct: 0,
    level: "low",
    verdict: message,
    metrics: {
      word_count: 0,
      sentence_count: 0,
      paragraph_count: 0,
      avg_sentence_words: 0,
      burstiness_cv: 0,
      rhythm_oscillation: 0,
      em_dashes_per_100_words: 0,
      hidden_unicode_count: 0,
      direct_ai_hit_count: 0,
      humanizer_hit_count: 0,
      formatting_hit_count: 0,
      auto_cleanable_count: 0,
    },
    category_counts: {},
    sentences: [],
    findings: [],
    warnings: [],
    errors: [message],
  };
}

function parseAiReport(json: string): AiAuditReport {
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === "object" && "findings" in parsed && "metrics" in parsed) {
      return parsed as AiAuditReport;
    }
    return errorAiAuditReport("The AI audit engine returned an unexpected response.");
  } catch {
    return errorAiAuditReport("The AI audit engine returned invalid JSON.");
  }
}

function parseAiCleanOutcome(json: string, originalText: string): AiCleanOutcome {
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === "object" && "cleaned_text" in parsed && "before" in parsed && "after" in parsed) {
      return parsed as AiCleanOutcome;
    }
  } catch {
    // Fall through to fail-closed error outcome.
  }
  const err = errorAiAuditReport("The AI cleaner returned an unexpected response.");
  return {
    cleaned_text: originalText,
    before: err,
    after: err,
    changes: [],
    diff: [],
  };
}

export type CleanRun = {
  report: Report;
  outputBytes: Uint8Array | null;
  outputName: string;
};

export type WarmupResult =
  | { ok: true; version: string }
  | { ok: false; error: string };

export class EngineClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private warmupInFlight: Promise<WarmupResult> | null = null;
  engineVersion = "";

  private spawn(): Worker {
    if (typeof WebAssembly !== "object" || typeof WebAssembly.instantiate !== "function") {
      throw new Error(
        "WebAssembly is unavailable in this browser. MetScar requires a modern browser with WebAssembly enabled.",
      );
    }
    if (typeof Worker === "undefined") {
      throw new Error("Web Workers are unavailable in this browser. MetScar runs its local engine inside a Web Worker.");
    }
    if (!this.worker) {
      this.worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    }
    return this.worker;
  }

  restart(): void {
    this.worker?.terminate();
    this.worker = null;
    this.warmupInFlight = null;
  }

  /**
   * Deduplicated lazy worker + WASM warmup. Safe to call on hover, focus, or
   * route mount; clears cached promise on failure so explicit retry works.
   */
  async warmupWithStatus(): Promise<WarmupResult> {
    if (this.engineVersion && this.worker) {
      return { ok: true, version: this.engineVersion };
    }
    if (this.warmupInFlight) {
      return this.warmupInFlight;
    }
    const id = this.nextId++;
    const run = this.send({ id, kind: "ping" }, [], "", 0).then<WarmupResult>((res) => {
      if (res.ok && res.engineVersion) {
        return { ok: true, version: res.engineVersion };
      }
      this.warmupInFlight = null;
      return {
        ok: false,
        error: res.ok
          ? "The local WebAssembly engine did not report a version."
          : res.error || "Could not start the local WebAssembly engine.",
      };
    });
    this.warmupInFlight = run;
    return run;
  }

  async warmup(): Promise<string> {
    const res = await this.warmupWithStatus();
    return res.ok ? res.version : "";
  }

  async inspect(file: File, options?: Partial<CleanOptions>): Promise<Report> {
    if (file.size > MAX_FILE_BYTES) {
      return errorReport(
        file.name,
        file.size,
        "The file is larger than 50 MB. MetScar accepts files up to 50 MB.",
      );
    }
    const bytes = await file.arrayBuffer();
    const size = bytes.byteLength;
    const id = this.nextId++;
    const fullOptions: CleanOptions = {
      approved_ids: options?.approved_ids ?? [],
      remove_joiners: options?.remove_joiners ?? false,
      mode: options?.mode ?? "all_metadata",
      pdf_sanitize: {
        ...DEFAULT_PDF_SANITIZE_OPTIONS,
        ...options?.pdf_sanitize,
      },
    };
    const req: WorkerRequest = {
      id,
      kind: "inspect",
      fileName: file.name,
      bytes,
      optionsJson: JSON.stringify(fullOptions),
    };
    const res = await this.send(req, [bytes], file.name, size);
    if (!res.ok || res.kind !== "inspect") {
      return errorReport(file.name, size, res.ok ? "Unexpected worker reply." : res.error);
    }
    return parseReport(res.reportJson, file.name, size);
  }

  async clean(file: File, options?: Partial<CleanOptions>): Promise<CleanRun> {
    if (file.size > MAX_FILE_BYTES) {
      return {
        report: errorReport(
          file.name,
          file.size,
          "The file is larger than 50 MB. MetScar accepts files up to 50 MB.",
        ),
        outputBytes: null,
        outputName: "",
      };
    }
    const bytes = await file.arrayBuffer();
    const size = bytes.byteLength;
    const id = this.nextId++;
    const fullOptions: CleanOptions = {
      approved_ids: options?.approved_ids ?? [],
      remove_joiners: options?.remove_joiners ?? false,
      mode: options?.mode ?? "all_metadata",
      pdf_sanitize: {
        ...DEFAULT_PDF_SANITIZE_OPTIONS,
        ...options?.pdf_sanitize,
      },
    };
    const req: WorkerRequest = {
      id,
      kind: "clean",
      fileName: file.name,
      bytes,
      optionsJson: JSON.stringify(fullOptions),
    };
    const res = await this.send(req, [bytes], file.name, size);
    if (!res.ok || res.kind !== "clean") {
      return {
        report: errorReport(file.name, size, res.ok ? "Unexpected worker reply." : res.error),
        outputBytes: null,
        outputName: "",
      };
    }
    const report = parseReport(res.reportJson, file.name, size);
    const permitted = allowsDownload(report.status);
    return {
      report,
      outputBytes: permitted && res.outputBytes ? new Uint8Array(res.outputBytes) : null,
      outputName: permitted ? res.outputName : "",
    };
  }

  async edit(file: File, patch: Partial<MetadataEditPatch>): Promise<CleanRun> {
    if (file.size > MAX_FILE_BYTES) {
      return {
        report: errorReport(
          file.name,
          file.size,
          "The file is larger than 50 MB. MetScar accepts files up to 50 MB.",
        ),
        outputBytes: null,
        outputName: "",
      };
    }
    const bytes = await file.arrayBuffer();
    const size = bytes.byteLength;
    const id = this.nextId++;
    const fullPatch: MetadataEditPatch = {
      strip_other_tags: patch.strip_other_tags ?? false,
      strip_cover_art: patch.strip_cover_art ?? false,
      fields: patch.fields ?? {},
      custom_fields: patch.custom_fields ?? {},
    };
    const req: WorkerRequest = {
      id,
      kind: "edit",
      fileName: file.name,
      bytes,
      patchJson: JSON.stringify(fullPatch),
    };
    const res = await this.send(req, [bytes], file.name, size);
    if (!res.ok || res.kind !== "edit") {
      return {
        report: errorReport(file.name, size, res.ok ? "Unexpected worker reply." : res.error),
        outputBytes: null,
        outputName: "",
      };
    }
    const report = parseReport(res.reportJson, file.name, size);
    const permitted = allowsDownload(report.status);
    return {
      report,
      outputBytes: permitted && res.outputBytes ? new Uint8Array(res.outputBytes) : null,
      outputName: permitted ? res.outputName : "",
    };
  }

  async auditAiText(text: string): Promise<AiAuditReport> {
    if (new TextEncoder().encode(text).byteLength > MAX_AI_TEXT_BYTES) {
      return errorAiAuditReport("Pasted text exceeds the 2 MB AI audit safety limit.");
    }
    const id = this.nextId++;
    const req: WorkerRequest = { id, kind: "audit_ai", text };
    const res = await this.send(req, [], "pasted-text.txt", text.length);
    if (!res.ok || res.kind !== "audit_ai") {
      return errorAiAuditReport(res.ok ? "Unexpected worker reply." : res.error);
    }
    return parseAiReport(res.reportJson);
  }

  async cleanAiText(text: string, options?: Partial<AiCleanOptions>): Promise<AiCleanOutcome> {
    if (new TextEncoder().encode(text).byteLength > MAX_AI_TEXT_BYTES) {
      const err = errorAiAuditReport("Pasted text exceeds the 2 MB AI clean safety limit.");
      return { cleaned_text: text, before: err, after: err, changes: [], diff: [] };
    }
    const id = this.nextId++;
    const fullOptions: AiCleanOptions = {
      ...DEFAULT_AI_CLEAN_OPTIONS,
      ...options,
    };
    const req: WorkerRequest = {
      id,
      kind: "clean_ai",
      text,
      optionsJson: JSON.stringify(fullOptions),
    };
    const res = await this.send(req, [], "pasted-text.txt", text.length);
    if (!res.ok || res.kind !== "clean_ai") {
      const err = errorAiAuditReport(res.ok ? "Unexpected worker reply." : res.error);
      return {
        cleaned_text: text,
        before: err,
        after: err,
        changes: [],
        diff: [],
      };
    }
    return parseAiCleanOutcome(res.outcomeJson, text);
  }

  private send(
    req: WorkerRequest,
    transfer: Transferable[],
    _fileName: string,
    _size: number,
  ): Promise<WorkerResponse> {
    let worker: Worker;
    try {
      worker = this.spawn();
    } catch (e) {
      return Promise.resolve({
        id: req.id,
        ok: false,
        error: `Could not start the local WebAssembly worker: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
    return new Promise<WorkerResponse>((resolve) => {
      const finish = (reply: WorkerResponse, crashed: boolean) => {
        clearTimeout(timer);
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        if (crashed) this.restart();
        resolve(reply);
      };
      const timer = setTimeout(
        () =>
          finish(
            { id: req.id, ok: false, error: "The engine took longer than 30 seconds and was restarted." },
            true,
          ),
        TIMEOUT_MS,
      );
      const onMessage = (ev: MessageEvent<WorkerResponse>) => {
        const m = ev.data;
        if (m.id !== req.id) return;
        if (m.ok) {
          this.engineVersion = m.engineVersion;
          finish(m, false);
        } else {
          finish(m, true);
        }
      };
      const onError = () =>
        finish({ id: req.id, ok: false, error: "The background worker stopped unexpectedly and was restarted." }, true);

      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      worker.postMessage(req, transfer);
    });
  }
}
