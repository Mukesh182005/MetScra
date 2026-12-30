// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  SAMPLE_HTML,
  SIGNATURES,
  TOOL_SUITES,
  copyTextAsync,
  defaultOptionForCategory,
  gcd,
  hexDump,
  parseHtml,
  triggerBlobDownload,
  type ToolCategory,
  type WebResult,
} from "./editorial";
import { EngineClient } from "../worker/client";

function checkOf(res: WebResult, label: string) {
  const found = res.checks.find((c) => c.label === label);
  expect(found, `expected check "${label}"`).toBeDefined();
  return found!;
}

function assertPlainSerializableData(value: unknown, path = "root"): void {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return;
  }
  if (typeof Node !== "undefined") {
    expect(value instanceof Node, `${path} must not contain DOM Node instances`).toBe(false);
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertPlainSerializableData(item, `${path}[${idx}]`));
    return;
  }
  expect(typeof value, `${path} must be a plain object`).toBe("object");
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    assertPlainSerializableData(v, `${path}.${k}`);
  }
}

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

describe("parseHtml local markup parser", () => {
  it("handles empty string, whitespace-only input, and plain text without HTML tags", () => {
    for (const raw of ["", "   \n\t\r\n  ", "Just plain text with no HTML markup at all."]) {
      const res = parseHtml(raw, "");
      expect(res.score).toBe(0);
      expect(res.checks).toHaveLength(15);
      expect(res.checks.every((c) => !c.ok)).toBe(true);
      expect(res.title).toBe("");
      expect(res.description).toBe("");
      expect(res.canonical).toBe("");
      expect(res.lang).toBe("");
      expect(res.og).toEqual([]);
      expect(res.twitter).toEqual([]);
      expect(res.jsonLdCount).toBe(0);
      expect(res.jsonLdTypes).toEqual([]);
      expect(res.headings).toEqual([]);
      expect(res.links).toBe(0);
      expect(res.images).toBe(0);
      expect(res.scripts).toBe(0);
      expect(res.stylesheets).toBe(0);
    }
  });

  it("scores minimal HTML missing major completeness items with exact rubric drop", () => {
    const minimal = "<!doctype html><html><head><title>Minimal Page</title></head><body><h1>Hello</h1></body></html>";
    const res = parseHtml(minimal, "https://minimal.example");
    // 2 of 15 checks pass: Title tag + Single H1 => Math.round(2/15 * 100) = 13
    expect(res.score).toBe(13);
    expect(res.checks.filter((c) => c.ok).map((c) => c.label)).toEqual(["Title tag", "Single H1"]);
    expect(res.checks.filter((c) => !c.ok)).toHaveLength(13);
    expect(checkOf(res, "Title tag")).toEqual({ label: "Title tag", ok: true, note: "12 characters" });
    expect(checkOf(res, "Single H1")).toEqual({ label: "Single H1", ok: true, note: "1 H1 element(s)" });
    expect(checkOf(res, "Meta description")).toEqual({ label: "Meta description", ok: false, note: "Missing" });
    expect(checkOf(res, "Canonical URL")).toEqual({ label: "Canonical URL", ok: false, note: "Missing" });
    expect(checkOf(res, "Language attribute")).toEqual({ label: "Language attribute", ok: false, note: "Missing" });
  });

  it("scores complete SAMPLE_HTML fixture at exact 100% with all 15 checks passing", () => {
    const url = "https://fieldnotes.example/journal/printed-map";
    const res = parseHtml(SAMPLE_HTML, url);
    expect(res.score).toBe(100);
    expect(res.url).toBe(url);
    expect(res.checks).toHaveLength(15);
    expect(res.checks.every((c) => c.ok)).toBe(true);
    expect(res.title).toBe("The Quiet Return of the Printed Map — Fieldnotes Journal");
    expect(res.description).toHaveLength(140);
    expect(res.canonical).toBe(url);
    expect(res.robots).toBe("index, follow");
    expect(res.charset).toBe("utf-8");
    expect(res.viewport).toBe("width=device-width, initial-scale=1");
    expect(res.favicon).toBe("/favicon.svg");
    expect(res.lang).toBe("en");
    expect(res.og).toHaveLength(6);
    expect(res.twitter).toHaveLength(5);
    expect(res.jsonLdCount).toBe(2);
    expect(res.jsonLdTypes).toEqual(["Article", "BreadcrumbList"]);
    expect(res.headings).toEqual([
      { level: 1, text: "The Quiet Return of the Printed Map" },
      { level: 2, text: "A tool that never runs out of battery" },
      { level: 2, text: "Inside the print studios" },
      { level: 3, text: "Paper, ink, patience" },
    ]);
    expect(res.images).toBe(1);
    expect(res.stylesheets).toBe(1);
    expect(res.scripts).toBe(2);
  });

  it("applies exact rubric score drops and notes when individual required items are missing or invalid", () => {
    const url = "https://fieldnotes.example/journal/printed-map";
    const dropOne = (mutatedHtml: string, failedLabel: string, expectedNote: string, expectedScore = 93) => {
      const res = parseHtml(mutatedHtml, url);
      expect(res.score, `score when failing ${failedLabel}`).toBe(expectedScore);
      const check = checkOf(res, failedLabel);
      expect(check.ok, `${failedLabel} should fail`).toBe(false);
      expect(check.note).toBe(expectedNote);
    };

    dropOne(SAMPLE_HTML.replace(/<title>[\s\S]*?<\/title>/, ""), "Title tag", "Missing");
    dropOne(
      SAMPLE_HTML.replace(/<meta name="description"[^>]*>/, '<meta name="description" content="Too short">'),
      "Meta description",
      "9 characters — short",
    );
    dropOne(
      SAMPLE_HTML.replace(
        /<meta name="description"[^>]*>/,
        `<meta name="description" content="${"a".repeat(180)}">`,
      ),
      "Meta description",
      "180 characters — likely truncated",
    );
    dropOne(SAMPLE_HTML.replace(/<link rel="canonical"[^>]*>/, ""), "Canonical URL", "Missing");
    dropOne(SAMPLE_HTML.replace('<html lang="en">', "<html>"), "Language attribute", "Missing");
    dropOne(SAMPLE_HTML.replace(/<meta charset="utf-8">/, ""), "Charset", "Missing");
    dropOne(SAMPLE_HTML.replace(/<meta name="viewport"[^>]*>/, ""), "Viewport", "Missing");
    dropOne(SAMPLE_HTML.replace(/<link rel="icon"[^>]*>/, ""), "Favicon", "Missing");
    dropOne(
      SAMPLE_HTML.replace("<h1>The Quiet Return of the Printed Map</h1>", "<h1>First</h1><h1>Second</h1>"),
      "Single H1",
      "2 H1 element(s)",
    );
    dropOne(SAMPLE_HTML.replace(/<meta property="og:title"[^>]*>/, ""), "og:title", "Missing");
    dropOne(SAMPLE_HTML.replace(/<meta property="og:description"[^>]*>/, ""), "og:description", "Missing");
    dropOne(
      SAMPLE_HTML.replace(/<meta property="og:image"[^>]*>/, ""),
      "og:image",
      "Missing — link previews will have no image",
    );
    dropOne(SAMPLE_HTML.replace(/<meta property="og:url"[^>]*>/, ""), "og:type / og:url", "article");
    dropOne(SAMPLE_HTML.replace(/<meta name="twitter:card"[^>]*>/, ""), "Twitter card", "Missing");
    dropOne(
      SAMPLE_HTML.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, ""),
      "JSON-LD structured data",
      "None found",
    );

    // Content-Type http-equiv satisfies the Charset check when meta[charset] is absent
    const httpEquivCharset = parseHtml(
      SAMPLE_HTML.replace('<meta charset="utf-8">', '<meta http-equiv="Content-Type" content="text/html; charset=utf-8">'),
      url,
    );
    expect(checkOf(httpEquivCharset, "Charset").ok).toBe(true);
    expect(httpEquivCharset.score).toBe(100);
  });

  it("handles valid JSON-LD graphs/arrays, invalid JSON-LD, and unexpected JSON-LD shapes", () => {
    const validGraph = parseHtml(
      `<html lang="en"><head>
        <script type="application/ld+json">{"@graph":[{"@type":["NewsArticle","Report"]},{"@type":"Report"},{"@type":"Person"}]}</script>
      </head><body></body></html>`,
      "",
    );
    expect(validGraph.jsonLdCount).toBe(1);
    expect(validGraph.jsonLdTypes).toEqual(["NewsArticle", "Report", "Person"]);
    expect(checkOf(validGraph, "JSON-LD structured data")).toEqual({
      label: "JSON-LD structured data",
      ok: true,
      note: "1 block(s): NewsArticle, Report, Person",
    });

    const invalidLd = parseHtml(
      `<html><head><script type="application/ld+json">{broken json</script></head><body></body></html>`,
      "",
    );
    expect(invalidLd.jsonLdCount).toBe(1);
    expect(invalidLd.jsonLdTypes).toEqual(["(invalid JSON)"]);
    expect(checkOf(invalidLd, "JSON-LD structured data")).toEqual({
      label: "JSON-LD structured data",
      ok: true,
      note: "1 block(s): (invalid JSON)",
    });

    const unexpectedShape = parseHtml(
      `<html><head>
        <script type="application/ld+json">null</script>
        <script type="application/ld+json">42</script>
        <script type="application/ld+json">{"@type":[123,null,"Thing"],"other":true}</script>
        <script type="application/ld+json">{}</script>
      </head><body></body></html>`,
      "",
    );
    expect(unexpectedShape.jsonLdCount).toBe(4);
    expect(unexpectedShape.jsonLdTypes).toEqual(["Thing"]);

    const noTypeOnly = parseHtml(
      `<html><head><script type="application/ld+json">{"headline":"No type field"}</script></head><body></body></html>`,
      "",
    );
    expect(noTypeOnly.jsonLdCount).toBe(1);
    expect(noTypeOnly.jsonLdTypes).toEqual([]);
    expect(checkOf(noTypeOnly, "JSON-LD structured data")).toEqual({
      label: "JSON-LD structured data",
      ok: true,
      note: "1 block(s): no @type",
    });
  });

  it("implements Twitter title and image fallback to Open Graph tags accurately", () => {
    // 1. No twitter:title / twitter:image -> falls back to og:title & og:image
    const fallbackOnly = parseHtml(
      `<html><head>
        <meta property="og:title" content="OG Title">
        <meta property="og:image" content="https://cdn.example/og.png">
      </head><body></body></html>`,
      "",
    );
    expect(checkOf(fallbackOnly, "Twitter title / image")).toEqual({
      label: "Twitter title / image",
      ok: true,
      note: "Falls back to og:image",
    });
    // og:title + og:image + Twitter title / image = 3 / 15 => 20
    expect(fallbackOnly.score).toBe(20);

    // 2. Own twitter:title & twitter:image without OG tags -> Own image set, OG checks stay false
    const twitterOnly = parseHtml(
      `<html><head>
        <meta name="twitter:title" content="TW Title">
        <meta name="twitter:image" content="https://cdn.example/tw.png">
      </head><body></body></html>`,
      "",
    );
    expect(checkOf(twitterOnly, "Twitter title / image")).toEqual({
      label: "Twitter title / image",
      ok: true,
      note: "Own image set",
    });
    expect(checkOf(twitterOnly, "og:title").ok).toBe(false);
    expect(checkOf(twitterOnly, "og:image").ok).toBe(false);
    // 1 / 15 => 7
    expect(twitterOnly.score).toBe(7);

    // 3. Title present via OG but neither twitter:image nor og:image -> fails with "No image available"
    const missingBothImages = parseHtml(
      `<html><head><meta property="og:title" content="Only Title"></head><body></body></html>`,
      "",
    );
    expect(checkOf(missingBothImages, "Twitter title / image")).toEqual({
      label: "Twitter title / image",
      ok: false,
      note: "No image available",
    });
    expect(missingBothImages.score).toBe(7);
  });

  it("handles malformed/unclosed HTML without throwing, caps headings at 40, and keeps scores within 0..100", () => {
    const manyHeadings = Array.from({ length: 50 }, (_, i) => `<h2>  Section   ${i + 1} </h2>`).join("");
    const malformed = `<!doctype><html lang="en"><head><title>Broken <b>Unclosed<meta name="description" content="Valid length description for malformed HTML document testing checks."><link rel="canonical" href="/x"<body><h1>Main${manyHeadings}<div><p>Unclosed paragraph`;
    const res = parseHtml(malformed, "https://broken.example");
    expect(res.headings).toHaveLength(40);
    expect(res.headings[0]?.level).toBe(1);
    expect(res.headings[0]?.text.startsWith("Main")).toBe(true);
    expect(res.headings[1]).toEqual({ level: 2, text: "Section 1" });

    const corpus = [
      parseHtml("", ""),
      parseHtml("<html><body><p>bare</p></body></html>", ""),
      parseHtml(SAMPLE_HTML, "https://fieldnotes.example/journal/printed-map"),
      res,
    ];
    for (const r of corpus) {
      expect(Number.isInteger(r.score)).toBe(true);
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(100);
    }
  });

  it("is deterministic across repeated calls on identical HTML", () => {
    const url = "https://fieldnotes.example/journal/printed-map";
    const a1 = parseHtml(SAMPLE_HTML, url);
    const a2 = parseHtml(SAMPLE_HTML, url);
    expect(a1).toEqual(a2);

    const partial = '<html><head><title>Repeat</title><script type="application/ld+json">{bad</script></head><body><h1>A</h1><h1>B</h1></body></html>';
    expect(parseHtml(partial, "https://repeat.example")).toEqual(parseHtml(partial, "https://repeat.example"));
  });

  it("treats XSS payloads in title, meta, JSON-LD, and body as inert data without execution or live DOM nodes", () => {
    const g = globalThis as unknown as { __parseHtmlXss?: number };
    g.__parseHtmlXss = 0;

    const hostileHtml = `<!doctype html>
      <html lang="en">
      <head>
        <title><script>globalThis.__parseHtmlXss=1</script>Hostile Title</title>
        <meta name="description" content='"><img src=x onerror="globalThis.__parseHtmlXss=2"> description text padding'>
        <meta property="og:title" content="<svg onload='globalThis.__parseHtmlXss=3'>">
        <meta property="og:url" content="javascript:globalThis.__parseHtmlXss=4">
        <meta name="twitter:image" content="javascript:alert(1)">
        <script type="application/ld+json">{"@type":"<img src=x onerror=globalThis.__parseHtmlXss=5>"}</script>
      </head>
      <body>
        <script>globalThis.__parseHtmlXss=6</script>
        <h1 onclick="globalThis.__parseHtmlXss=7"><img src=x onerror="globalThis.__parseHtmlXss=8">Safe Heading Text</h1>
        <a href="javascript:globalThis.__parseHtmlXss=9">Click</a>
      </body>
      </html>`;

    const res = parseHtml(hostileHtml, "javascript:globalThis.__parseHtmlXss=10");

    // 1. Zero scripts or inline event handlers executed during parsing
    expect(g.__parseHtmlXss).toBe(0);
    delete g.__parseHtmlXss;

    // 2. Returned structure contains strictly inert primitive/plain-object data (no DOM nodes)
    assertPlainSerializableData(res);
    expect(JSON.parse(JSON.stringify(res))).toEqual(res);

    // 3. Payloads remain inert text strings (parseHtml parses metadata as data; it does not execute them)
    expect(res.title).toContain("globalThis.__parseHtmlXss=1");
    expect(res.title).toContain("Hostile Title");
    expect(res.description).toContain('<img src=x onerror="globalThis.__parseHtmlXss=2">');
    expect(res.og).toContainEqual(["og:url", "javascript:globalThis.__parseHtmlXss=4"]);
    expect(res.jsonLdTypes).toEqual(["<img src=x onerror=globalThis.__parseHtmlXss=5>"]);
    // Heading extraction reads textContent only, so nested <img> / onclick attributes are not carried as markup
    expect(res.headings).toEqual([{ level: 1, text: "Safe Heading Text" }]);
  });
});

describe("browser error and recovery helpers", () => {
  it("copyTextAsync falls back cleanly and returns false when clipboard & execCommand are blocked", async () => {
    const origClip = navigator.clipboard;
    const origExec = document.execCommand;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("Permission denied")) },
    });
    document.execCommand = vi.fn().mockReturnValue(false);
    try {
      const ok = await copyTextAsync("secret-free-report");
      expect(ok).toBe(false);
    } finally {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: origClip });
      document.execCommand = origExec;
    }
  });

  it("triggerBlobDownload returns a clear recoverable error if createObjectURL fails", () => {
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => {
      throw new Error("Blocked by browser policy");
    });
    try {
      const res = triggerBlobDownload(new Blob(["ok"]), "report.json");
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/blocked/i);
      }
    } finally {
      URL.createObjectURL = origCreate;
    }
  });

  it("EngineClient reports a clear unsupported-browser error when WebAssembly is missing", async () => {
    const origWasm = globalThis.WebAssembly;
    // @ts-expect-error simulating legacy browser without WebAssembly
    globalThis.WebAssembly = undefined;
    try {
      const client = new EngineClient();
      const warm = await client.warmupWithStatus();
      expect(warm.ok).toBe(false);
      if (!warm.ok) {
        expect(warm.error).toMatch(/WebAssembly/i);
      }
    } finally {
      globalThis.WebAssembly = origWasm;
    }
  });
});
