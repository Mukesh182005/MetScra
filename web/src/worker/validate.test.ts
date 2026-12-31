import { describe, expect, it } from "vitest";
import { isAllowedWorkerOrigin, parseWorkerRequest } from "./validate";

describe("isAllowedWorkerOrigin", () => {
  it("accepts empty origin for DedicatedWorker messages", () => {
    expect(isAllowedWorkerOrigin("", "https://metscar.example")).toBe(true);
    expect(isAllowedWorkerOrigin("", "http://127.0.0.1:4173")).toBe(true);
  });

  it("accepts exact same-origin messages", () => {
    expect(isAllowedWorkerOrigin("https://metscar.example", "https://metscar.example")).toBe(true);
    expect(isAllowedWorkerOrigin("http://127.0.0.1:4173", "http://127.0.0.1:4173")).toBe(true);
  });

  it("rejects foreign and opaque origins", () => {
    expect(isAllowedWorkerOrigin("https://evil.example", "https://metscar.example")).toBe(false);
    expect(isAllowedWorkerOrigin("http://metscar.example", "https://metscar.example")).toBe(false);
    expect(isAllowedWorkerOrigin("null", "null")).toBe(false);
    expect(isAllowedWorkerOrigin("https://evil.example", "")).toBe(false);
  });
});

describe("parseWorkerRequest", () => {
  it("accepts valid discriminated worker requests", () => {
    const ping = parseWorkerRequest({ id: 1, kind: "ping" });
    expect(ping).toEqual({ ok: true, request: { id: 1, kind: "ping" } });

    const buf = new ArrayBuffer(8);
    const inspect = parseWorkerRequest({
      id: 2,
      kind: "inspect",
      fileName: "sample.png",
      bytes: buf,
      optionsJson: "{}",
    });
    expect(inspect.ok).toBe(true);

    const edit = parseWorkerRequest({
      id: 3,
      kind: "edit",
      fileName: "sample.png",
      bytes: buf,
      patchJson: "{}",
    });
    expect(edit.ok).toBe(true);

    const ai = parseWorkerRequest({
      id: 4,
      kind: "clean_ai",
      text: "Hello world",
      optionsJson: "{}",
    });
    expect(ai.ok).toBe(true);
  });

  it("rejects malformed messages and invalid ids safely", () => {
    expect(parseWorkerRequest(null)).toMatchObject({ ok: false, id: null });
    expect(parseWorkerRequest("ping")).toMatchObject({ ok: false, id: null });
    expect(parseWorkerRequest([])).toMatchObject({ ok: false, id: null });
    expect(parseWorkerRequest({ id: -1, kind: "ping" })).toMatchObject({ ok: false, id: null });
    expect(parseWorkerRequest({ id: 1.5, kind: "ping" })).toMatchObject({ ok: false, id: null });
    expect(parseWorkerRequest({ id: "1", kind: "ping" })).toMatchObject({ ok: false, id: null });

    // Missing or wrong-typed fields on known kinds
    expect(parseWorkerRequest({ id: 10, kind: "inspect", fileName: "a.png", bytes: "not-a-buffer", optionsJson: "{}" })).toMatchObject({
      ok: false,
      id: 10,
    });
    expect(parseWorkerRequest({ id: 11, kind: "edit", fileName: "a.png", bytes: new ArrayBuffer(4) })).toMatchObject({
      ok: false,
      id: 11,
    });
    expect(parseWorkerRequest({ id: 12, kind: "audit_ai", text: 123 })).toMatchObject({
      ok: false,
      id: 12,
    });
  });

  it("rejects unknown message types cleanly", () => {
    const res = parseWorkerRequest({ id: 99, kind: "exec_shell", cmd: "whoami" });
    expect(res).toEqual({ ok: false, id: 99, error: "Unknown worker request type." });
  });
});
