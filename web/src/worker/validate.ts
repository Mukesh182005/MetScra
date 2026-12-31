import type { WorkerRequest } from "./protocol";

export type WorkerValidationResult =
  | { ok: true; request: WorkerRequest }
  | { ok: false; id: number | null; error: string };

/**
 * DedicatedWorker origin guard:
 * Per the HTML Living Standard, DedicatedWorkerGlobalScope MessageEvent.origin
 * is the empty string "". Allow empty origin (dedicated worker) or an exact
 * non-null same-origin match; reject any foreign or opaque ("null") origin.
 */
export function isAllowedWorkerOrigin(eventOrigin: string, workerOrigin: string): boolean {
  if (eventOrigin === "") return true;
  if (eventOrigin === "null" || !workerOrigin || workerOrigin === "null") return false;
  return eventOrigin === workerOrigin;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Strictly validates an incoming worker message's shape, request id,
 * discriminated `kind`, and payload types before any WASM call.
 */
export function parseWorkerRequest(data: unknown): WorkerValidationResult {
  if (!isRecord(data)) {
    return { ok: false, id: null, error: "Malformed worker message." };
  }

  const rawId = data.id;
  if (typeof rawId !== "number" || !Number.isSafeInteger(rawId) || rawId < 0) {
    return { ok: false, id: null, error: "Malformed worker request id." };
  }

  const kind = data.kind;
  if (typeof kind !== "string") {
    return { ok: false, id: rawId, error: "Missing worker request kind." };
  }

  switch (kind) {
    case "ping":
      return { ok: true, request: { id: rawId, kind: "ping" } };

    case "inspect":
    case "clean": {
      if (
        typeof data.fileName !== "string" ||
        !(data.bytes instanceof ArrayBuffer) ||
        typeof data.optionsJson !== "string"
      ) {
        return { ok: false, id: rawId, error: `Malformed ${kind} request payload.` };
      }
      return {
        ok: true,
        request: {
          id: rawId,
          kind,
          fileName: data.fileName,
          bytes: data.bytes,
          optionsJson: data.optionsJson,
        },
      };
    }

    case "edit": {
      if (
        typeof data.fileName !== "string" ||
        !(data.bytes instanceof ArrayBuffer) ||
        typeof data.patchJson !== "string"
      ) {
        return { ok: false, id: rawId, error: "Malformed edit request payload." };
      }
      return {
        ok: true,
        request: {
          id: rawId,
          kind: "edit",
          fileName: data.fileName,
          bytes: data.bytes,
          patchJson: data.patchJson,
        },
      };
    }

    case "audit_ai": {
      if (typeof data.text !== "string") {
        return { ok: false, id: rawId, error: "Malformed audit_ai request payload." };
      }
      return {
        ok: true,
        request: {
          id: rawId,
          kind: "audit_ai",
          text: data.text,
        },
      };
    }

    case "clean_ai": {
      if (typeof data.text !== "string" || typeof data.optionsJson !== "string") {
        return { ok: false, id: rawId, error: "Malformed clean_ai request payload." };
      }
      return {
        ok: true,
        request: {
          id: rawId,
          kind: "clean_ai",
          text: data.text,
          optionsJson: data.optionsJson,
        },
      };
    }

    default:
      return { ok: false, id: rawId, error: "Unknown worker request type." };
  }
}
