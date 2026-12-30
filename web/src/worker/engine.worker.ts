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
import type { WorkerRequest, WorkerResponse } from "./protocol";
import { toTransferableArrayBuffer } from "./transfer";

const ready = init();

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  try {
    await ready;
    const engineVersion = version();
    if (msg.kind === "ping") {
      scope.postMessage({ id: msg.id, ok: true, kind: "ping", engineVersion } satisfies WorkerResponse);
      return;
    }

    if (msg.kind === "inspect") {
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
