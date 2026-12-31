/// <reference lib="webworker" />
// Runs the Rust engine off the main thread. Bytes in, JSON report (and cleaned copy) out.
import init, {
  audit_ai_text,
  clean,
  clean_ai_text,
  edit,
  inspect_with_options,
  version,
} from "../wasm/metscar_wasm.js";
import { MAX_FILE_BYTES } from "../lib/status";
import type { WorkerResponse } from "./protocol";
import { toTransferableArrayBuffer } from "./transfer";
import { isAllowedWorkerOrigin, parseWorkerRequest } from "./validate";

const ready = init();
const MAX_AI_TEXT_BYTES = 2 * 1024 * 1024;

self.onmessage = async (ev: MessageEvent<unknown>) => {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  // DedicatedWorker MessageEvent.origin is "" per the HTML spec; reject any non-empty foreign origin.
  if (ev.origin !== "" && ev.origin !== self.location.origin) {
    return;
  }
  if (!isAllowedWorkerOrigin(ev.origin, self.location.origin)) {
    return;
  }

  const parsed = parseWorkerRequest(ev.data);
  if (!parsed.ok) {
    if (parsed.id !== null) {
      scope.postMessage({ id: parsed.id, ok: false, error: parsed.error } satisfies WorkerResponse);
    }
    return;
  }

  const msg = parsed.request;
  try {
    await ready;
    const engineVersion = version();
    if (msg.kind === "ping") {
      scope.postMessage({ id: msg.id, ok: true, kind: "ping", engineVersion } satisfies WorkerResponse);
      return;
    }

    if (msg.kind === "inspect") {
      if (msg.bytes.byteLength > MAX_FILE_BYTES) {
        scope.postMessage({
          id: msg.id,
          ok: false,
          error: "The file is larger than 50 MB. MetScar accepts files up to 50 MB.",
        } satisfies WorkerResponse);
        return;
      }
      const reportJson = inspect_with_options(new Uint8Array(msg.bytes), msg.fileName, msg.optionsJson);
      const reply: WorkerResponse = {
        id: msg.id,
        ok: true,
        kind: "inspect",
        reportJson,
        engineVersion,
      };
      scope.postMessage(reply);
      return;
    }

    if (msg.kind === "clean") {
      if (msg.bytes.byteLength > MAX_FILE_BYTES) {
        scope.postMessage({
          id: msg.id,
          ok: false,
          error: "The file is larger than 50 MB. MetScar accepts files up to 50 MB.",
        } satisfies WorkerResponse);
        return;
      }
      const res = clean(new Uint8Array(msg.bytes), msg.fileName, msg.optionsJson);
      let reportJson = "";
      let outputName = "";
      let outBuffer: ArrayBuffer | null = null;
      try {
        reportJson = res.report_json;
        outputName = res.output_name;
        const out = res.take_output();
        if (out) {
          // Transfer the standalone ArrayBuffer produced by wasm-bindgen directly
          // when it owns the full buffer; otherwise safely slice-copy before free().
          outBuffer = toTransferableArrayBuffer(out);
        }
      } finally {
        res.free();
      }
      const reply: WorkerResponse = {
        id: msg.id,
        ok: true,
        kind: "clean",
        reportJson,
        outputBytes: outBuffer,
        outputName,
        engineVersion,
      };
      if (outBuffer) {
        scope.postMessage(reply, [outBuffer]);
      } else {
        scope.postMessage(reply);
      }
      return;
    }

    if (msg.kind === "edit") {
      if (msg.bytes.byteLength > MAX_FILE_BYTES) {
        scope.postMessage({
          id: msg.id,
          ok: false,
          error: "The file is larger than 50 MB. MetScar accepts files up to 50 MB.",
        } satisfies WorkerResponse);
        return;
      }
      const res = edit(new Uint8Array(msg.bytes), msg.fileName, msg.patchJson);
      let reportJson = "";
      let outputName = "";
      let outBuffer: ArrayBuffer | null = null;
      try {
        reportJson = res.report_json;
        outputName = res.output_name;
        const out = res.take_output();
        if (out) {
          outBuffer = toTransferableArrayBuffer(out);
        }
      } finally {
        res.free();
      }
      const reply: WorkerResponse = {
        id: msg.id,
        ok: true,
        kind: "edit",
        reportJson,
        outputBytes: outBuffer,
        outputName,
        engineVersion,
      };
      if (outBuffer) {
        scope.postMessage(reply, [outBuffer]);
      } else {
        scope.postMessage(reply);
      }
      return;
    }

    if (msg.kind === "audit_ai") {
      if (new TextEncoder().encode(msg.text).byteLength > MAX_AI_TEXT_BYTES) {
        scope.postMessage({
          id: msg.id,
          ok: false,
          error: "Pasted text exceeds the 2 MB AI audit safety limit.",
        } satisfies WorkerResponse);
        return;
      }
      const reportJson = audit_ai_text(msg.text);
      scope.postMessage({
        id: msg.id,
        ok: true,
        kind: "audit_ai",
        reportJson,
        engineVersion,
      } satisfies WorkerResponse);
      return;
    }

    if (msg.kind === "clean_ai") {
      if (new TextEncoder().encode(msg.text).byteLength > MAX_AI_TEXT_BYTES) {
        scope.postMessage({
          id: msg.id,
          ok: false,
          error: "Pasted text exceeds the 2 MB AI clean safety limit.",
        } satisfies WorkerResponse);
        return;
      }
      const outcomeJson = clean_ai_text(msg.text, msg.optionsJson);
      scope.postMessage({
        id: msg.id,
        ok: true,
        kind: "clean_ai",
        outcomeJson,
        engineVersion,
      } satisfies WorkerResponse);
    }
  } catch (e) {
    // A Rust panic surfaces here as a JS WebAssembly RuntimeError ("unreachable").
    scope.postMessage({
      id: msg.id,
      ok: false,
      error: `Engine crashed: ${String(e)}`,
    } satisfies WorkerResponse);
  }
};
