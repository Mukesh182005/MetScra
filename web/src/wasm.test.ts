import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { audit_ai_text, clean, clean_ai_text, edit, initSync, inspect, version } from "./wasm/metscar_wasm.js";
import type { AiAuditReport } from "./generated/AiAuditReport";
import type { AiCleanOutcome } from "./generated/AiCleanOutcome";
import { allowsDownload, parseReport } from "./lib/status";
import { toTransferableArrayBuffer } from "./worker/transfer";

// Minimal valid 1x1 RGB PNG with a tEXt Author=TEST_AUTHOR chunk.
function makeSamplePngWithAuthor(): Uint8Array {
  function crc32(bytes: Uint8Array): number {
    let c = 0xffffffff;
    for (const b of bytes) {
      c ^= b;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function chunk(type: string, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  }

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = chunk("IHDR", new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
  const text = chunk("tEXt", new TextEncoder().encode("Author\0TEST_AUTHOR"));
  // Valid zlib stream for 4 uncompressed zero bytes (filter 0 + black RGB pixel): 78 9c 63 60 60 60 00 00 00 04 00 01
  const idat = chunk("IDAT", new Uint8Array([0x78, 0x9c, 0x63, 0x60, 0x60, 0x60, 0x00, 0x00, 0x00, 0x04, 0x00, 0x01]));
  const iend = chunk("IEND", new Uint8Array(0));

  const total = sig.length + ihdr.length + text.length + idat.length + iend.length;
  const full = new Uint8Array(total);
  let pos = 0;
  for (const part of [sig, ihdr, text, idat, iend]) {
    full.set(part, pos);
    pos += part.length;
  }
  return full;
}

describe("metscar-wasm end-to-end", () => {
  beforeAll(() => {
    const wasmPath = fileURLToPath(new URL("./wasm/metscar_wasm_bg.wasm", import.meta.url));
    const bytes = readFileSync(wasmPath);
    initSync({ module: bytes });
  });

  it("reports engine version", () => {
    expect(version()).toBe("0.1.0");
  });

  it("detects file types from bytes and warns on extension mismatch", () => {
    const pdfBytes = new TextEncoder().encode("%PDF-1.7\n");
    const report = parseReport(inspect(pdfBytes, "vacation.jpg"), "vacation.jpg", pdfBytes.byteLength);
    expect(report.file_type).toBe("pdf");
    expect(report.warnings.some((w) => w.includes("trusts the content"))).toBe(true);
    // Truncated header-only PDF is rejected with ERROR, never PASS.
    expect(report.status).toBe("ERROR");
  });

  it("cleans a planted PNG in Wasm, verifies PASS, and strips TEST_AUTHOR", () => {
    const png = makeSamplePngWithAuthor();
    const res = clean(png, "sample.png", "");
    try {
      const report = parseReport(res.report_json, "sample.png", png.byteLength);
      expect(report.status).toBe("PASS");
      expect(allowsDownload(report.status)).toBe(true);
      expect(report.before.some((f) => f.field === "Author" && f.value === "TEST_AUTHOR" && f.risk === "high")).toBe(
        true,
      );
      expect(report.after).toEqual([]);
      expect(res.output_name).toBe("sample.clean.png");
      const out = res.take_output();
      expect(out).toBeDefined();
      // Second take_output() call never throws and returns undefined.
      expect(res.take_output()).toBeUndefined();
      // Report metadata remains readable after take_output().
      expect(res.output_name).toBe("sample.clean.png");
      expect(parseReport(res.report_json, "sample.png", png.byteLength).status).toBe("PASS");
      const outText = new TextDecoder("latin1").decode(out);
      expect(outText).not.toContain("TEST_AUTHOR");
    } finally {
      res.free();
    }
  });

  it("withholds output bytes when a PNG is truncated/corrupt", () => {
    const truncatedPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const res = clean(truncatedPng, "broken.png", "");
    try {
      const report = parseReport(res.report_json, "broken.png", truncatedPng.byteLength);
      expect(report.file_type).toBe("png");
      expect(report.status).toBe("ERROR");
      expect(allowsDownload(report.status)).toBe(false);
      expect(res.take_output()).toBeUndefined();
    } finally {
      res.free();
    }
  });

  it("cleans a generated 10 MB WAV file with direct ArrayBuffer transfer and bit-identical PCM", () => {
    const pcmBytes = 10 * 1024 * 1024;
    const ixml = new TextEncoder().encode("<BWFXML><PROJECT>TEST_AUTHOR_10MB</PROJECT></BWFXML>");
    const ixmlPad = ixml.byteLength % 2 === 1 ? 1 : 0;
    const bodyLen = 8 + 16 + 8 + ixml.byteLength + ixmlPad + 8 + pcmBytes;
    const wav = new Uint8Array(12 + bodyLen);
    const dv = new DataView(wav.buffer);
    const enc = new TextEncoder();

    wav.set(enc.encode("RIFF"), 0);
    dv.setUint32(4, 4 + bodyLen, true);
    wav.set(enc.encode("WAVE"), 8);

    let off = 12;
    wav.set(enc.encode("fmt "), off);
    dv.setUint32(off + 4, 16, true);
    dv.setUint16(off + 8, 1, true); // PCM
    dv.setUint16(off + 10, 1, true); // mono
    dv.setUint32(off + 12, 8000, true);
    dv.setUint32(off + 16, 16000, true);
    dv.setUint16(off + 20, 2, true);
    dv.setUint16(off + 22, 16, true);
    off += 24;

    wav.set(enc.encode("iXML"), off);
    dv.setUint32(off + 4, ixml.byteLength, true);
    wav.set(ixml, off + 8);
    off += 8 + ixml.byteLength + ixmlPad;

    wav.set(enc.encode("data"), off);
    dv.setUint32(off + 4, pcmBytes, true);
    // Deterministic sentinel pattern at start, middle, and end of the 10 MB PCM payload.
    const pcmStart = off + 8;
    wav[pcmStart] = 0x5a;
    wav[pcmStart + 1] = 0xa5;
    wav[pcmStart + (pcmBytes >>> 1)] = 0x3c;
    wav[pcmStart + pcmBytes - 1] = 0x7e;

    const res = clean(wav, "large_10mb.wav", "");
    try {
      // Read take_output() BEFORE report_json to verify order independence.
      const out = res.take_output();
      expect(out).toBeDefined();
      expect(res.take_output()).toBeUndefined();
      const report = parseReport(res.report_json, "large_10mb.wav", wav.byteLength);
      expect(report.status).toBe("PASS");
      expect(report.after).toEqual([]);
      expect(res.output_name).toBe("large_10mb.clean.wav");

      const cleaned = out as Uint8Array;
      // Standalone Uint8Array from wasm-bindgen transfers with zero extra worker JS copy.
      expect(cleaned.byteOffset).toBe(0);
      expect(cleaned.byteLength).toBe(cleaned.buffer.byteLength);
      expect(toTransferableArrayBuffer(cleaned)).toBe(cleaned.buffer);
      // 12 (RIFF/WAVE) + 24 (fmt) + 8 (data hdr) + 10 MiB PCM = 10,485,804 bytes
      expect(cleaned.byteLength).toBe(44 + pcmBytes);
      // Verify sentinel PCM bytes stayed bit-identical and planted iXML is gone.
      expect(cleaned[44]).toBe(0x5a);
      expect(cleaned[45]).toBe(0xa5);
      expect(cleaned[44 + (pcmBytes >>> 1)]).toBe(0x3c);
      expect(cleaned[44 + pcmBytes - 1]).toBe(0x7e);
      expect(new TextDecoder("latin1").decode(cleaned.subarray(0, 44))).not.toContain("iXML");
    } finally {
      res.free();
    }
  });

  it("audits and cleans AI-written and AI-humanized prose locally in Wasm while preserving Kannada joiners", () => {
    const humanized =
      "Honestly, most teams get writing wrong — it's not just about speed, it's about clarity. " +
      "Think about it. " +
      "Here's the thing: leaders chase a cutting-edge platform, framework, and ecosystem\u202F— underscoring the importance of robust workflows. " +
      "Sound familiar? " +
      "Look, the real challenge, hurdle, and bottleneck is simpler than people claim. " +
      "That matters. " +
      "At the end of the day, ಕನ್ನಡ\u200dಪಠ್ಯ\u200c stays intact.";

    const report = JSON.parse(audit_ai_text(humanized)) as AiAuditReport;
    expect(report.level).toBe("high");
    expect(report.humanizer_score).toBeGreaterThanOrEqual(50);
    expect(report.metrics.hidden_unicode_count).toBeGreaterThanOrEqual(1);
    expect(report.findings.some((f) => f.category === "Contrastive Cadence")).toBe(true);
    expect(report.findings.some((f) => f.category === "Humanizer Crutch")).toBe(true);

    const outcome = JSON.parse(clean_ai_text(humanized, "")) as AiCleanOutcome;
    expect(outcome.cleaned_text).not.toContain("\u202F");
    expect(outcome.cleaned_text).not.toMatch(/^Honestly,/);
    expect(outcome.cleaned_text).toContain("ಕನ್ನಡ\u200dಪಠ್ಯ\u200c");
    expect(outcome.after.ai_score).toBeLessThan(outcome.before.ai_score);
    expect(outcome.after.humanizer_score).toBeLessThan(outcome.before.humanizer_score);
    expect(outcome.changes.length).toBeGreaterThan(0);
  });

  it("fails closed on unimplemented edit formats without handing out bytes", () => {
    const res = edit(new TextEncoder().encode("hello"), "note.txt", "{}");
    try {
      const report = parseReport(res.report_json, "note.txt", 5);
      expect(report.status).toBe("ERROR");
      expect(allowsDownload(report.status)).toBe(false);
      expect(res.take_output()).toBeUndefined();
    } finally {
      res.free();
    }
  });
});
