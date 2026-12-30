import { describe, expect, it } from "vitest";
import { SIGNATURES } from "./signaturesData";
import { buildSignatureIndex, filterSignatures, splitHighlightSegments } from "./signatureSearch";

describe("signatureSearch", () => {
  const index = buildSignatureIndex(SIGNATURES);

  it("indexes all 18 signature records cleanly", () => {
    expect(SIGNATURES.length).toBe(18);
    expect(index.length).toBe(18);
    expect(index[0]?.sig.type).toBe("PNG image");
    expect(index[0]?.searchText).toContain("89 50 4e 47");
  });

  it("matches exact baseline parity for empty, broad, narrow, magic, and no-result queries", () => {
    const empty = filterSignatures(index, "", "All");
    expect(empty.length).toBe(18);
    expect(empty.slice(0, 5).map((s) => s.type)).toEqual([
      "PNG image",
      "JPEG image",
      "PDF document",
      "DOCX document",
      "Plain text",
    ]);

    const broad = filterSignatures(index, "a", "All");
    expect(broad.length).toBe(17);
    expect(broad.slice(0, 5).map((s) => s.type)).toEqual([
      "PNG image",
      "JPEG image",
      "PDF document",
      "DOCX document",
      "Plain text",
    ]);

    const narrow = filterSignatures(index, "audio", "All");
    expect(narrow.length).toBe(5);
    expect(narrow.slice(0, 5).map((s) => s.type)).toEqual([
      "MP3 audio",
      "M4A audio",
      "WAV audio",
      "FLAC audio",
      "OGG / Opus audio",
    ]);

    const magic = filterSignatures(index, "89 50", "All");
    expect(magic.length).toBe(1);
    expect(magic.map((s) => s.type)).toEqual(["PNG image"]);

    const noResult = filterSignatures(index, "zzznomatch", "All");
    expect(noResult.length).toBe(0);
    expect(noResult).toEqual([]);
  });

  it("trims whitespace, ignores case, and composes with category filter", () => {
    const byUpper = filterSignatures(index, "  AUDIO  ", "All");
    expect(byUpper.length).toBe(5);

    const byCat = filterSignatures(index, "", "Document");
    expect(byCat.map((s) => s.type)).toEqual(["PDF document", "DOCX document"]);

    const combined = filterSignatures(index, "pdf", "Document");
    expect(combined.map((s) => s.type)).toEqual(["PDF document"]);

    const wrongCat = filterSignatures(index, "pdf", "Audio");
    expect(wrongCat).toEqual([]);
  });

  it("highlights matched text safely without RegExp injection or HTML parsing", () => {
    expect(splitHighlightSegments("PNG image", "")).toEqual([{ text: "PNG image", match: false }]);
    expect(splitHighlightSegments("MP3 audio", "audio")).toEqual([
      { text: "MP3 ", match: false },
      { text: "audio", match: true },
    ]);
    // Special regex metacharacters are matched literally
    expect(splitHighlightSegments("file.png (.png)", ".png")).toEqual([
      { text: "file", match: false },
      { text: ".png", match: true },
      { text: " (", match: false },
      { text: ".png", match: true },
      { text: ")", match: false },
    ]);
    // Non-matching query returns single unmodified segment
    expect(splitHighlightSegments("<script>alert(1)</script>", "png")).toEqual([
      { text: "<script>alert(1)</script>", match: false },
    ]);
  });
});
