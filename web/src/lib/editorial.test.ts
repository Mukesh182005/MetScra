import { describe, expect, it } from "vitest";
import {
  SIGNATURES,
  TOOL_SUITES,
  defaultOptionForCategory,
  gcd,
  hexDump,
  type ToolCategory,
} from "./editorial";

describe("editorial pure helpers & catalog invariants", () => {
  it("computes gcd and 16-byte uppercase hex dumps cleanly", () => {
    expect(gcd(1920, 1080)).toBe(120);
    expect(gcd(1200, 800)).toBe(400);
    const dump = hexDump(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(dump).toContain("00000000  89 50 4E 47 0D 0A 1A 0A");
    expect(dump).toContain("·PNG····");
  });

  it("keeps all 6 tool suites and 21 options live with unique IDs", () => {
    expect(TOOL_SUITES).toHaveLength(6);
    const allOptions = TOOL_SUITES.flatMap((s) => s.options);
    expect(allOptions).toHaveLength(21);
    expect(new Set(allOptions.map((o) => o.id)).size).toBe(21);
    expect(allOptions.every((o) => o.live)).toBe(true);

    const cats: ToolCategory[] = ["image", "pdf", "docs", "video", "audio", "text"];
    for (const c of cats) {
      const def = defaultOptionForCategory(c);
      expect(allOptions.some((o) => o.id === def)).toBe(true);
    }
  });

  it("indexes all 12 supported MetScar formats in SIGNATURES", () => {
    const supported = SIGNATURES.filter((s) => s.supported);
    expect(supported).toHaveLength(12);
    const exts = new Set(supported.map((s) => s.ext));
    for (const ext of [".png", ".jpg", ".pdf", ".docx", ".txt", ".mp3", ".m4a", ".wav", ".flac", ".ogg", ".mp4", ".webm"]) {
      expect(exts.has(ext)).toBe(true);
    }
  });
});
