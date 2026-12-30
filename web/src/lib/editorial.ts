// Pure client-side helpers, reference datasets, local HTML markup parser,
// and offline sample generators (zero network calls, zero browser storage).
import type { AiAuditReport } from "../generated/AiAuditReport";
import type { AiCleanOutcome } from "../generated/AiCleanOutcome";
import type { Report } from "../generated/Report";

export type Page =
  | "home"
  | "inspect"
  | "cleaner"
  | "scraper"
  | "tools"
  | "api"
  | "engine"
  | "docs";

export type DocsTab = "guides" | "how" | "reference";

export type ToolCategory = "image" | "pdf" | "docs" | "video" | "audio" | "text";

export type ToolOptionId =
  | "image-viewer"
  | "image-remover"
  | "image-editor"
  | "image-exif"
  | "image-ai"
  | "pdf-viewer"
  | "pdf-remover"
  | "pdf-sanitize"
  | "pdf-editor"
  | "docs-viewer"
  | "docs-remover"
  | "docs-editor"
  | "video-viewer"
  | "video-remover"
  | "video-editor"
  | "audio-viewer"
  | "audio-remover"
  | "audio-editor"
  | "text-ai-audit"
  | "text-ai-changer"
  | "text-pii-cleaner";

export type ToolOptionDef = {
  id: ToolOptionId;
  label: string;
  desc: string;
  live: boolean;
  phaseNote?: string;
};

export type ToolSuiteDef = {
  id: ToolCategory;
  num: string;
  label: string;
  formats: string;
  accepts: string;
  summary: string;
  options: ToolOptionDef[];
};

export const TOOL_SUITES: ToolSuiteDef[] = [
  {
    id: "image",
    num: "T.01",
    label: "Image",
    formats: "JPEG · PNG",
    accepts: ".jpg,.jpeg,.png,image/jpeg,image/png",
    summary: "Inspect EXIF, GPS, XMP, IPTC, ICC & AI prompts, strip metadata losslessly, or edit fields explicitly.",
    options: [
      { id: "image-viewer", label: "Metadata Viewer", desc: "Full X-Ray of EXIF, GPS, XMP, IPTC, ICC, PNG chunks, C2PA, AI tags & hex header.", live: true },
      { id: "image-remover", label: "Metadata Remover", desc: "Strip all metadata, thumbnails, MPF & trailing bytes while keeping ICC & orientation.", live: true },
      { id: "image-editor", label: "Metadata Editor", desc: "Explicitly edit or clear Title, Author, Copyright, Description, Keywords & Comment into name.edited.ext.", live: true },
      { id: "image-exif", label: "EXIF Remover", desc: "Targeted EXIF/GPS/serial/thumbnail stripper keeping ICC, orientation & non-EXIF chunks.", live: true },
      { id: "image-ai", label: "AI Metadata Remover", desc: "Strip Stable Diffusion parameters, ComfyUI workflows, Midjourney/DALL-E tags, DigitalSourceType & C2PA.", live: true },
    ],
  },
  {
    id: "pdf",
    num: "T.02",
    label: "PDF",
    formats: "PDF",
    accepts: ".pdf,application/pdf",
    summary: "Inspect /Info, XMP, hidden layers & invisible 3 Tr text, strip metadata, deep-sanitize hazards, or edit /Info.",
    options: [
      { id: "pdf-viewer", label: "Metadata Viewer", desc: "Full PDF X-Ray: /Info, XMP, fonts, URIs, annotations, attachments, forms, JS, OCG layers & trailing bytes.", live: true },
      { id: "pdf-remover", label: "Metadata Remover", desc: "Strip /Info, XMP, unused objects & trailing bytes into a freshly rewritten PDF (refuses encrypted/signed).", live: true },
      { id: "pdf-sanitize", label: "Sanitize PDF", desc: "Deep 8-check sanitizer stripping JS, Attachments, Annotations, Form values, Thumbnails & embedded image EXIF.", live: true },
      { id: "pdf-editor", label: "Metadata Editor", desc: "Explicitly edit Title, Author, Subject, Keywords, Creator, Producer & dates into name.edited.pdf.", live: true },
    ],
  },
  {
    id: "docs",
    num: "T.03",
    label: "Docs",
    formats: "DOCX",
    accepts: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    summary: "Scrutinize Word docProps, comments, tracked changes, rsids & embedded media, clean them, or edit properties.",
    options: [
      { id: "docs-viewer", label: "Metadata Viewer", desc: "Full DOCX X-Ray: core/app/custom.xml, comments, tracked changes, rsids, hidden text, macros & ZIP entries.", live: true },
      { id: "docs-remover", label: "Metadata Remover", desc: "Empty docProps, remove thumbnail, clean embedded JPEG/PNG images & normalize ZIP timestamps to 1980-01-01.", live: true },
      { id: "docs-editor", label: "Metadata Editor", desc: "Explicitly edit Title, Author, Company, Manager, Subject, Keywords & custom properties into name.edited.docx.", live: true },
    ],
  },
  {
    id: "video",
    num: "T.04",
    label: "Video",
    formats: "MP4 · MOV · M4V · WebM · MKV",
    accepts: ".mp4,.mov,.m4v,.webm,.mkv,video/*",
    summary: "Lossless container-level ISO-BMFF & EBML metadata inspection, removal (with stco/co64 offset repair) & editing.",
    options: [
      { id: "video-viewer", label: "Metadata Viewer", desc: "Walk MP4/MOV atoms (GPS ©xyz, XMP uuid, mvhd timestamps, ilst) & WebM/MKV EBML Info/Tags.", live: true },
      { id: "video-remover", label: "Metadata Remover", desc: "Losslessly strip udta/meta/uuid/GPS & zero timestamps with stco/co64 repair — zero video re-encoding.", live: true },
      { id: "video-editor", label: "Metadata Editor", desc: "Explicitly edit Title, Artist, Album, Year, Comment, Copyright & Encoder into name.edited.mp4/.webm.", live: true },
    ],
  },
  {
    id: "audio",
    num: "T.05",
    label: "Audio",
    formats: "MP3 · M4A · WAV · FLAC · OGG",
    accepts: ".mp3,.m4a,.wav,.flac,.ogg,.opus,audio/*",
    summary: "Lossless tag inspection, stripping & editing across ID3v1/v2, APE, RIFF INFO/bext, Vorbis Comments & M4A ilst.",
    options: [
      { id: "audio-viewer", label: "Metadata Viewer", desc: "Inspect ID3v1/v2/APE, WAV INFO/bext/iXML, FLAC Vorbis/Picture, OGG/Opus tags & M4A ilst atoms.", live: true },
      { id: "audio-remover", label: "Metadata Remover", desc: "Losslessly strip all audio tags & cover art across MP3, M4A, WAV, FLAC & OGG (audio frames untouched).", live: true },
      { id: "audio-editor", label: "Metadata Editor", desc: "Edit Title, Artist, Album, Track, Year, Genre, Composer, Comment & cover art into name.edited.<ext>.", live: true },
    ],
  },
  {
    id: "text",
    num: "T.06",
    label: "Text & AI",
    formats: "Prose · TXT",
    accepts: ".txt,text/plain",
    summary: "Audit direct AI & AI-humanized prose patterns offline in Rust Wasm, naturalize tells, and strip text PII safely.",
    options: [
      { id: "text-ai-audit", label: "AI & Humanizer Audit", desc: "Detect direct AI phrasing, forced humanizer crutches, contrastive cadence, seesaw rhythm & hidden LLM Unicode.", live: true },
      { id: "text-ai-changer", label: "AI Pattern Changer", desc: "Deterministic 95+ phrase plain-English cleaner, contrastive cadence rewriter, sentence map & word-level diff.", live: true },
      { id: "text-pii-cleaner", label: "Text PII & Char Cleaner", desc: "Detect emails, Indian/global phone numbers & invisible/bidi chars with line/col; preserves U+200C/U+200D.", live: true },
    ],
  },
];

export function defaultOptionForCategory(cat: ToolCategory): ToolOptionId {
  return TOOL_SUITES.find((s) => s.id === cat)?.options[0]?.id ?? "image-viewer";
}

export const PAGES: { id: Page; num: string; name: string; sub: string }[] = [
  { id: "home", num: "00", name: "Home", sub: "The instrument" },
  { id: "inspect", num: "01", name: "Inspect", sub: "Full file X-Ray" },
  { id: "cleaner", num: "02", name: "Cleaner", sub: "Clear & verify" },
  { id: "scraper", num: "03", name: "Scraper", sub: "Local HTML markup" },
  { id: "tools", num: "04", name: "Tools", sub: "6 suites · 21 options" },
  { id: "api", num: "05", name: "API", sub: "All project APIs" },
  { id: "engine", num: "06", name: "Engine & CLI", sub: "Runtime & CLI" },
  { id: "docs", num: "07", name: "Guides & Docs", sub: "Guides, limits & index" },
];

export type FileExtras = {
  declaredMime: string;
  extension: string;
  modified: string;
  hexDump: string;
  width?: number;
  height?: number;
  aspect?: string;
  palette?: string[];
};

export type WebResult = {
  url: string;
  title: string;
  description: string;
  canonical: string;
  robots: string;
  charset: string;
  viewport: string;
  favicon: string;
  lang: string;
  og: [string, string][];
  twitter: [string, string][];
  jsonLdCount: number;
  jsonLdTypes: string[];
  headings: { level: number; text: string }[];
  links: number;
  images: number;
  scripts: number;
  stylesheets: number;
  score: number;
  checks: { label: string; ok: boolean; note: string }[];
};

export type CleanOutcome = {
  report: Report;
  outputBytes: Uint8Array | null;
  outputName: string;
};

export type Scan = {
  localId: string;
  kind: "file" | "web" | "ai";
  title: string;
  subtitle: string;
  at: string;
  file?: File;
  report?: Report;
  extras?: FileExtras;
  cleanOutcome?: CleanOutcome | null;
  web?: WebResult;
  aiText?: string;
  aiReport?: AiAuditReport;
  aiClean?: AiCleanOutcome | null;
  warnings: string[];
};

export function copyText(text: string): boolean {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => {
      // Fallback handled below only on synchronous calls; ignore async rejection.
    });
    return true;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

export function nowLabel(): string {
  return new Date().toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

export function hexDump(bytes: Uint8Array): string {
  const rows: string[] = [];
  for (let off = 0; off < bytes.length; off += 16) {
    const slice = bytes.subarray(off, off + 16);
    const hex = Array.from(slice)
      .map((c) => c.toString(16).padStart(2, "0").toUpperCase())
      .join(" ");
    const asc = Array.from(slice)
      .map((c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : "·"))
      .join("");
    rows.push(`${off.toString(16).padStart(8, "0").toUpperCase()}  ${hex.padEnd(47, " ")}  ${asc}`);
  }
  return rows.join("\n");
}

export async function paletteFromImage(url: string): Promise<{ w: number; h: number; palette: string[] }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const palette: string[] = [];
      try {
        const c = document.createElement("canvas");
        const scale = Math.min(1, 72 / Math.max(1, w, h));
        c.width = Math.max(1, Math.round(w * scale));
        c.height = Math.max(1, Math.round(h * scale));
        const ctx = c.getContext("2d");
        if (!ctx) throw new Error("no ctx");
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        const counts = new Map<string, number>();
        for (let i = 0; i + 3 < data.length; i += 16) {
          const r = data[i] ?? 0;
          const g = data[i + 1] ?? 0;
          const b = data[i + 2] ?? 0;
          const a = data[i + 3] ?? 0;
          if (a < 200) continue;
          const q = (v: number) => Math.round(v / 32) * 32;
          const key = [q(r), q(g), q(b)]
            .map((v) => Math.min(255, v).toString(16).padStart(2, "0"))
            .join("");
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        [...counts.entries()]
          .sort((a, b2) => b2[1] - a[1])
          .slice(0, 6)
          .forEach(([k]) => palette.push("#" + k.toUpperCase()));
      } catch {
        // Best-effort palette extraction only.
      }
      resolve({ w, h, palette });
    };
    img.onerror = () => reject(new Error("image decode failed"));
    img.src = url;
  });
}

export async function buildFileExtras(
  file: File,
  isImage: boolean,
): Promise<{ extras: FileExtras; previewUrl: string | null }> {
  const headBuf = await file.slice(0, 64).arrayBuffer();
  const headBytes = new Uint8Array(headBuf);
  const dot = file.name.lastIndexOf(".");
  const extension = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : "(none)";
  const modified = file.lastModified
    ? new Date(file.lastModified).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "—";

  let width: number | undefined;
  let height: number | undefined;
  let aspect: string | undefined;
  let palette: string[] | undefined;
  let previewUrl: string | null = null;

  if (isImage) {
    const objectUrl = URL.createObjectURL(file);
    previewUrl = objectUrl;
    try {
      const p = await paletteFromImage(objectUrl);
      width = p.w;
      height = p.h;
      palette = p.palette;
      const g = gcd(p.w, p.h) || 1;
      aspect = `${p.w / g} : ${p.h / g} (${(p.w / p.h).toFixed(2)}:1)`;
    } catch {
      // Keep preview null if image cannot be decoded by the browser.
      URL.revokeObjectURL(objectUrl);
      previewUrl = null;
    }
  }

  return {
    previewUrl,
    extras: {
      declaredMime: file.type || "(not declared)",
      extension,
      modified,
      hexDump: hexDump(headBytes),
      width,
      height,
      aspect,
      palette,
    },
  };
}

/* ---------------- Local HTML markup parser (zero network requests) ---------------- */
export function parseHtml(html: string, url: string): WebResult {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const meta = (sel: string) => doc.querySelector(sel)?.getAttribute("content")?.trim() ?? "";
  const collect = (attr: string, prefix: string): [string, string][] =>
    Array.from(doc.querySelectorAll(`meta[${attr}^="${prefix}"]`))
      .map((el) => [el.getAttribute(attr) ?? "", el.getAttribute("content") ?? ""] as [string, string])
      .filter(([, v]) => Boolean(v));
  const og = collect("property", "og:");
  const twitter = collect("name", "twitter:");
  const ogGet = (k: string) => og.find(([n]) => n === k)?.[1] ?? "";
  const twGet = (k: string) => twitter.find(([n]) => n === k)?.[1] ?? "";
  const jsonLdTypes: string[] = [];
  const ldBlocks = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  ldBlocks.forEach((s) => {
    try {
      const data: unknown = JSON.parse(s.textContent ?? "");
      const walk = (v: unknown) => {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") {
          const rec = v as Record<string, unknown>;
          const t = rec["@type"];
          if (typeof t === "string") jsonLdTypes.push(t);
          if (Array.isArray(t)) {
            t.forEach((x) => {
              if (typeof x === "string") jsonLdTypes.push(x);
            });
          }
          const graph = rec["@graph"];
          if (graph) walk(graph);
        }
      };
      walk(data);
    } catch {
      jsonLdTypes.push("(invalid JSON)");
    }
  });
  const headings = Array.from(doc.querySelectorAll("h1,h2,h3"))
    .slice(0, 40)
    .map((h) => ({ level: Number(h.tagName[1] ?? "1"), text: (h.textContent ?? "").trim().replace(/\s+/g, " ") }))
    .filter((h) => Boolean(h.text));
  const title = (doc.querySelector("title")?.textContent ?? "").trim();
  const description = meta('meta[name="description"]');
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "";
  const favicon = doc.querySelector('link[rel~="icon"]')?.getAttribute("href") ?? "";
  const h1Count = doc.querySelectorAll("h1").length;
  const charsetVal = doc.querySelector("meta[charset]")?.getAttribute("charset") ?? "";
  const checks = [
    { label: "Title tag", ok: Boolean(title), note: title ? `${title.length} characters` : "Missing" },
    {
      label: "Meta description",
      ok: description.length >= 50 && description.length <= 170,
      note: description
        ? `${description.length} characters${
            description.length < 50 ? " — short" : description.length > 170 ? " — likely truncated" : ""
          }`
        : "Missing",
    },
    { label: "Canonical URL", ok: Boolean(canonical), note: canonical || "Missing" },
    { label: "Viewport", ok: Boolean(meta('meta[name="viewport"]')), note: meta('meta[name="viewport"]') || "Missing" },
    {
      label: "Charset",
      ok: Boolean(charsetVal || meta('meta[http-equiv="Content-Type"]')),
      note: charsetVal || "Missing",
    },
    { label: "Favicon", ok: Boolean(favicon), note: favicon || "Missing" },
    { label: "og:title", ok: Boolean(ogGet("og:title")), note: ogGet("og:title") || "Missing" },
    { label: "og:description", ok: Boolean(ogGet("og:description")), note: ogGet("og:description") ? "Present" : "Missing" },
    {
      label: "og:image",
      ok: Boolean(ogGet("og:image")),
      note: ogGet("og:image") || "Missing — link previews will have no image",
    },
    {
      label: "og:type / og:url",
      ok: Boolean(ogGet("og:type")) && Boolean(ogGet("og:url")),
      note: [ogGet("og:type"), ogGet("og:url")].filter(Boolean).join(" · ") || "Missing",
    },
    { label: "Twitter card", ok: Boolean(twGet("twitter:card")), note: twGet("twitter:card") || "Missing" },
    {
      label: "Twitter title / image",
      ok: Boolean(twGet("twitter:title") || ogGet("og:title")) && Boolean(twGet("twitter:image") || ogGet("og:image")),
      note: twGet("twitter:image")
        ? "Own image set"
        : ogGet("og:image")
          ? "Falls back to og:image"
          : "No image available",
    },
    {
      label: "JSON-LD structured data",
      ok: ldBlocks.length > 0,
      note: ldBlocks.length ? `${ldBlocks.length} block(s): ${[...new Set(jsonLdTypes)].join(", ") || "no @type"}` : "None found",
    },
    { label: "Single H1", ok: h1Count === 1, note: `${h1Count} H1 element(s)` },
    {
      label: "Language attribute",
      ok: Boolean(doc.documentElement.getAttribute("lang")),
      note: doc.documentElement.getAttribute("lang") ?? "Missing",
    },
  ];
  const score = Math.round((checks.filter((c) => c.ok).length / checks.length) * 100);
  return {
    url,
    title,
    description,
    canonical,
    robots: meta('meta[name="robots"]'),
    charset: charsetVal,
    viewport: meta('meta[name="viewport"]'),
    favicon,
    lang: doc.documentElement.getAttribute("lang") ?? "",
    og,
    twitter,
    jsonLdCount: ldBlocks.length,
    jsonLdTypes: [...new Set(jsonLdTypes)],
    headings,
    links: doc.querySelectorAll("a[href]").length,
    images: doc.querySelectorAll("img").length,
    scripts: doc.querySelectorAll("script").length,
    stylesheets: doc.querySelectorAll('link[rel="stylesheet"]').length,
    score,
    checks,
  };
}

/* ---------------- Offline generated specimens (with real planted test metadata) ---------------- */
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i] ?? 0;
    c ^= byte;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

/** Generates a 1200x800 editorial PNG with planted test tEXt metadata and trailing bytes for live demo cleaning. */
export async function makeSamplePlantedPng(fileName = "north-ridge-plate.png", declaredMime = "image/png"): Promise<File> {
  const blob: Blob = await new Promise((resolve, reject) => {
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 800;
    const x = c.getContext("2d");
    if (!x) {
      reject(new Error("Canvas unavailable"));
      return;
    }
    x.fillStyle = "#ece5d3";
    x.fillRect(0, 0, 1200, 800);
    x.fillStyle = "#b34a1f";
    x.beginPath();
    x.arc(880, 240, 150, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = "#2e5e3a";
    x.beginPath();
    x.moveTo(0, 800);
    x.lineTo(420, 380);
    x.lineTo(760, 800);
    x.closePath();
    x.fill();
    x.fillStyle = "#171512";
    x.beginPath();
    x.moveTo(420, 800);
    x.lineTo(820, 460);
    x.lineTo(1200, 800);
    x.closePath();
    x.fill();
    x.fillStyle = "#f4f1ea";
    x.font = "600 34px Georgia, serif";
    x.fillText("NORTH RIDGE — PLATE 04", 56, 96);
    x.font = "22px monospace";
    x.fillText("1200 x 800 · generated specimen with planted test tags", 56, 134);
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("Blob creation failed"))), "image/png");
  });

  const raw = new Uint8Array(await blob.arrayBuffer());
  // Insert planted tEXt chunks right after IHDR (byte 33) and append trailing bytes after IEND.
  const ihdrEnd = 8 + 25;
  const enc = new TextEncoder();
  const authorChunk = makePngChunk("tEXt", enc.encode("Author\0TEST_AUTHOR"));
  const softwareChunk = makePngChunk("tEXt", enc.encode("Software\0FieldStudio 2.4"));
  const commentChunk = makePngChunk("tEXt", enc.encode("Comment\0Planted specimen note — strip before sharing"));
  const trailing = enc.encode("TRAILING_SPECIMEN_BYTES");

  const parts = [raw.subarray(0, ihdrEnd), authorChunk, softwareChunk, commentChunk, raw.subarray(ihdrEnd), trailing];
  const totalLen = parts.reduce((sum, p) => sum + p.length, 0);
  const combined = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of parts) {
    combined.set(p, pos);
    pos += p.length;
  }
  return new File([combined], fileName, { type: declaredMime, lastModified: Date.now() });
}

export const SAMPLE_TEXT =
  "FIELD NOTES — NORTH RIDGE SURVEY\r\n" +
  "Contact: field.editor@example.org\r\n" +
  "Mobile: +91 98765 43210\r\n" +
  "Script preservation check: ಕನ್ನಡ\u200dಪಠ್ಯ\u200c\r\n" +
  "Hidden zero-width marker: note\u200bcheck\r\n";

export const SAMPLE_AI_RAW =
  "Sure! Here's a comprehensive overview of modern team workflows:\n\n" +
  "🚀 Key Takeaways\n" +
  "- **Seamless Integration:** In today's rapidly evolving landscape, organizations are embarking on a journey to leverage cutting-edge tools that streamline collaboration\u202F— underscoring the importance of robust systems.\n" +
  "- **Transformative Value:** Moreover, this pivotal framework serves as a testament to holistic productivity — fostering innovation, speed, and clarity across every team.\n\n" +
  "In conclusion, utilizing state-of-the-art processes is paramount due to the fact that it helps teams unlock the full potential of their work.\n" +
  "I hope this helps!";

export const SAMPLE_AI_HUMANIZED =
  "Honestly, most people get deep work completely wrong — it's not just about working harder, it's about protecting your attention. " +
  "Think about it. " +
  "Here's the thing: modern teams drown in alerts while chasing another shiny platform, framework, and ecosystem\u202F— it isn't about longer hours, it's about sharper habits. " +
  "Sound familiar? " +
  "Look, when you step back from the noise, the real challenge, hurdle, and bottleneck becomes obvious right away. " +
  "That matters. " +
  "At the end of the day, meaningful progress is less about speed and more about clarity — and that shift changes everything.";

export const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The Quiet Return of the Printed Map — Fieldnotes Journal</title>
<meta name="description" content="Paper maps are selling again. Cartographers, hikers and a new generation of print studios explain why the folded sheet refuses to disappear.">
<meta name="robots" content="index, follow">
<link rel="canonical" href="https://fieldnotes.example/journal/printed-map">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/journal.css">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Fieldnotes Journal">
<meta property="og:title" content="The Quiet Return of the Printed Map">
<meta property="og:description" content="Paper maps are selling again. Cartographers and print studios explain why the folded sheet refuses to disappear.">
<meta property="og:url" content="https://fieldnotes.example/journal/printed-map">
<meta property="og:image" content="https://fieldnotes.example/images/printed-map-1200x630.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@fieldnotes">
<meta name="twitter:title" content="The Quiet Return of the Printed Map">
<meta name="twitter:description" content="Why the folded sheet refuses to disappear — a report from three print studios.">
<meta name="twitter:image" content="https://fieldnotes.example/images/printed-map-1200x630.jpg">
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Article","headline":"The Quiet Return of the Printed Map","datePublished":"2026-03-14","author":{"@type":"Person","name":"M. Ellery"}}
</script>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Journal"},{"@type":"ListItem","position":2,"name":"Printed Map"}]}
</script>
</head>
<body>
<main>
<h1>The Quiet Return of the Printed Map</h1>
<p>Sales of folded paper maps have risen for the third year running.</p>
<img src="/images/studio.jpg" alt="A print studio table covered in proofs">
<h2>A tool that never runs out of battery</h2>
<p>Hikers cite reliability; teachers cite attention.</p>
<h2>Inside the print studios</h2>
<h3>Paper, ink, patience</h3>
<p>Three studios, three very different presses.</p>
</main>
</body>
</html>`;

export type Sig = {
  type: string;
  ext: string;
  magic: string;
  mime: string;
  cat: string;
  supported: boolean;
  note: string;
};

export const SIGNATURES: Sig[] = [
  { type: "PNG image", ext: ".png", magic: "89 50 4E 47 0D 0A 1A 0A", mime: "image/png", cat: "Image", supported: true, note: "MetScar inspects & cleans tEXt, zTXt, iTXt, eXIf, tIME and trailing bytes after IEND while preserving ICC profiles and orientation." },
  { type: "JPEG image", ext: ".jpg", magic: "FF D8 FF", mime: "image/jpeg", cat: "Image", supported: true, note: "MetScar removes EXIF, XMP, IPTC, COM comments, APP0 thumbnails, APP2 MPF extras, C2PA provenance and trailing data after EOI while keeping ICC colour profiles and rebuilding existing orientation." },
  { type: "PDF document", ext: ".pdf", magic: "25 50 44 46 2D  (\"%PDF-\")", mime: "application/pdf", cat: "Document", supported: true, note: "MetScar strips /Info and all XMP metadata, prunes unused objects, rewrites a fresh PDF, refuses encrypted or signed files, and warns on attachments, annotations, forms, JS, hidden layers and embedded image metadata." },
  { type: "DOCX document", ext: ".docx", magic: "50 4B 03 04  (ZIP + word/document.xml)", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", cat: "Document", supported: true, note: "MetScar empties core/app/custom properties, removes thumbnails, cleans embedded JPEG/PNG images, resets ZIP timestamps to 1980-01-01, guards against zip bombs/traversal, and warns on comments, tracked changes, rsids and external links." },
  { type: "Plain text", ext: ".txt", magic: "UTF-8 / UTF-16 BOM / printable text", mime: "text/plain", cat: "Text/Data", supported: true, note: "MetScar flags emails, phone numbers (including Indian formats), and invisible/bidi characters with line & column numbers — removing only items you tick while preserving U+200C/U+200D joiners, encoding and line endings." },
  { type: "GIF image", ext: ".gif", magic: "47 49 46 38 37/39 61", mime: "image/gif", cat: "Image", supported: false, note: "Reads \"GIF87a\" or \"GIF89a\" in ASCII. Reference entry only — not cleaned by MetScar yet." },
  { type: "WebP image", ext: ".webp", magic: "52 49 46 46 ··· 57 45 42 50", mime: "image/webp", cat: "Image", supported: false, note: "A RIFF container: bytes 0–3 say RIFF, bytes 8–11 say WEBP. Reference entry only." },
  { type: "AVIF image", ext: ".avif", magic: "··· 66 74 79 70 61 76 69 66", mime: "image/avif", cat: "Image", supported: false, note: "An ISO-BMFF file: an ftyp box at offset 4 with brand \"avif\". Reference entry only." },
  { type: "SVG image", ext: ".svg", magic: "3C 73 76 67  (\"<svg\")", mime: "image/svg+xml", cat: "Image", supported: false, note: "Plain XML text with an <svg> root element. Reference entry only." },
  { type: "ZIP archive", ext: ".zip", magic: "50 4B 03 04", mime: "application/zip", cat: "Archive", supported: false, note: "\"PK\" are Phil Katz's initials. Plain ZIP archives without word/document.xml are rejected as non-DOCX." },
  { type: "GZIP archive", ext: ".gz", magic: "1F 8B", mime: "application/gzip", cat: "Archive", supported: false, note: "Two-byte signature followed by compression method (08 = deflate). Reference entry only." },
  { type: "MP3 audio", ext: ".mp3", magic: "49 44 33  (\"ID3\") / FF FB", mime: "audio/mpeg", cat: "Audio", supported: true, note: "MetScar inspects, losslessly strips, and edits ID3v1/v2, APE tags, and APIC cover art while keeping raw MPEG audio frames 100% bit-identical." },
  { type: "M4A audio", ext: ".m4a", magic: "··· 66 74 79 70 4D 34 41 20  (\"ftypM4A \")", mime: "audio/mp4", cat: "Audio", supported: true, note: "MetScar inspects, strips, and edits Apple ilst / udta tags and cover art inside ISO-BMFF audio containers losslessly." },
  { type: "WAV audio", ext: ".wav", magic: "52 49 46 46 ··· 57 41 56 45", mime: "audio/wav", cat: "Audio", supported: true, note: "MetScar inspects, cleans, and edits RIFF INFO, ID3, Broadcast Wave (bext), iXML, and _PMX XMP chunks while keeping raw PCM samples bit-identical." },
  { type: "FLAC audio", ext: ".flac", magic: "66 4C 61 43  (\"fLaC\")", mime: "audio/flac", cat: "Audio", supported: true, note: "MetScar inspects, strips, and edits Vorbis Comments and PICTURE metadata blocks without re-encoding lossless audio frames." },
  { type: "OGG / Opus audio", ext: ".ogg", magic: "4F 67 67 53  (\"OggS\")", mime: "audio/ogg", cat: "Audio", supported: true, note: "MetScar inspects, strips, and edits Ogg Vorbis & Opus comment headers and metadata blocks losslessly." },
  { type: "MP4 / MOV / M4V video", ext: ".mp4", magic: "··· 66 74 79 70  (\"ftyp\")", mime: "video/mp4", cat: "Video", supported: true, note: "MetScar walks ISO-BMFF atoms (GPS ©xyz, XMP uuid, mvhd/tkhd/mdhd timestamps, ilst), strips or edits them losslessly with exact stco/co64 chunk-offset repair — zero video re-encoding." },
  { type: "WebM / MKV video", ext: ".webm", magic: "1A 45 DF A3  (EBML)", mime: "video/webm", cat: "Video", supported: true, note: "MetScar inspects EBML Info/Tags/Attachments, overwrites sensitive metadata in-place with exact-length Void (0xEC) padding (zero Cluster/Cue offset shift), and edits Tags losslessly." },
];

export type Guide = {
  slug: string;
  no: string;
  title: string;
  dek: string;
  read: string;
  sections: [string, string][];
};

export const GUIDES: Guide[] = [
  {
    slug: "magic-bytes",
    no: "G.01",
    title: "Reading magic bytes & hidden tails",
    read: "4 min",
    dek: "The first bytes of a file are its fingerprint — and the bytes after the end marker often hold surprises.",
    sections: [
      [
        "A signature, not a label",
        "Binary formats begin with fixed byte sequences chosen by their specifications — 89 50 4E 47 for PNG, FF D8 FF for JPEG, %PDF- for PDF. MetScar always inspects content bytes rather than trusting the filename extension, and warns whenever the two disagree.",
      ],
      [
        "What hides after the end marker",
        "Many viewers stop reading at JPEG EOI (FF D9), PNG IEND, or PDF %%EOF. Extra bytes appended behind those markers — such as motion-photo video payloads or stashed text — stay invisible in normal viewers until an X-Ray structure scan exposes and strips them.",
      ],
      [
        "Container formats",
        "DOCX files are ZIP archives containing [Content_Types].xml and word/document.xml. Checking both the outer ZIP signature and the inner package entries lets MetScar distinguish real Word documents from plain archives.",
      ],
      [
        "What a signature cannot prove",
        "A valid header only identifies the container. Hidden layers, invisible text runs, embedded thumbnails and custom XML require full structural parsing — which is why MetScar maps every chunk, segment, object and entry.",
      ],
    ],
  },
  {
    slug: "exif-privacy",
    no: "G.02",
    title: "EXIF, XMP and photo privacy",
    read: "5 min",
    dek: "Photographs record camera serials, GPS coordinates, software histories and thumbnails. Here is what MetScar strips and what it preserves.",
    sections: [
      [
        "What cameras embed",
        "Phones and cameras write EXIF, XMP and IPTC blocks inside JPEG and PNG files: GPS coordinates, capture timestamps, device serial numbers, artist names, software identifiers and embedded preview thumbnails that may even show an uncropped version of the shot.",
      ],
      [
        "Lossless cleaning without colour shift",
        "Re-encoding a JPEG degrades quality. Instead, MetScar parses the raw segments, drops metadata segments and APP0/MPF extras, preserves the ICC colour profile so colours stay accurate, and rebuilds only an existing Orientation tag when present.",
      ],
      [
        "C2PA provenance trade-off",
        "Some cameras attach C2PA Content Credentials proving how an image was captured or edited. Removing those blocks cleans signer and editing claims, and MetScar explicitly warns you that cryptographic provenance is lost.",
      ],
      [
        "Verify every output",
        "Before offering a download named name.clean.ext, MetScar parses the freshly written bytes from scratch and blocks download if any removable risky field survived or any new metadata appeared.",
      ],
    ],
  },
  {
    slug: "pdf-docx-hidden",
    no: "G.03",
    title: "Hidden layers in PDF & DOCX files",
    read: "6 min",
    dek: "Author fields are only the surface. Comments, tracked changes, invisible 3 Tr text, OCG layers and embedded images all carry trails.",
    sections: [
      [
        "Full PDF rewrite vs incremental saves",
        "Deleting an Info key in-place often leaves old objects in the file body. MetScar strips /Info and all XMP streams, prunes unreferenced objects, and writes a fresh PDF copy — while refusing encrypted or digitally signed files rather than silently breaking signatures.",
      ],
      [
        "What PDF cleaning flags as remaining risks",
        "Attachments, reviewer annotations, form field values, JavaScript actions, hidden optional-content layers (/OCGs), invisible text rendering mode (3 Tr), tagged table /ActualText and metadata inside embedded images are surfaced clearly so you decide how to handle them.",
      ],
      [
        "DOCX package hygiene",
        "Word files store author names, edit counts and company strings in docProps/*.xml, thumbnails in docProps/thumbnail.*, and EXIF inside word/media/*. MetScar empties docProps, strips thumbnails, cleans embedded JPEG/PNG media and normalises ZIP timestamps to 1980-01-01.",
      ],
      [
        "Always inspect the X-Ray tabs",
        "Use Overview & Contents and File Structure to inspect every embedded font, URI, ZIP entry and PDF object before and after cleaning.",
      ],
    ],
  },
  {
    slug: "open-graph",
    no: "G.04",
    title: "Open Graph & local markup auditing",
    read: "4 min",
    dek: "Inspect how a web page describes itself to search engines and link cards without routing requests through third-party servers.",
    sections: [
      [
        "Why paste the HTML source",
        "Browsers enforce the same-origin policy and block direct cross-origin fetches. Rather than proxying URLs through a remote server, MetScar's local Scraper parses pasted HTML inside this tab with DOMParser — zero network calls.",
      ],
      [
        "The five social tags that matter",
        "og:title, og:description, og:image, og:url and og:type control almost every link preview on messaging apps and social feeds, while twitter:card selects the card layout.",
      ],
      [
        "Fifteen plain checks",
        "The completeness score checks title, description length, canonical URL, viewport, charset, favicon, Open Graph, Twitter Card, JSON-LD blocks, single H1 discipline and lang attribute.",
      ],
    ],
  },
];

export const FAQ_ITEMS: [string, string][] = [
  [
    "Do my files ever leave my browser?",
    "Never. The entire Rust engine compiles to WebAssembly and runs locally inside a browser Web Worker. There is no application server, upload endpoint, database, analytics tracker, cookie, or browser storage.",
  ],
  [
    "Will MetScar overwrite or modify my original file?",
    "No. Browsers only hand the worker a read-only copy of the bytes. Cleaned outputs are offered as a brand-new download named name.clean.ext — and only after the new copy has been re-scanned and passed verification.",
  ],
  [
    "Does a PASS result mean a file cannot identify me?",
    "No. PASS means exactly: \"No known risky fields found by MetScar.\" Visible faces, documents, number plates, watermarks, camera sensor noise, writing style and non-removable PDF/DOCX content remain unchanged.",
  ],
  [
    "Why does the HTML Scraper ask me to paste source instead of fetching a URL?",
    "MetScar makes zero external network requests. Pasting view-source HTML lets DOMParser inspect title, canonical, Open Graph, Twitter Card and JSON-LD tags completely offline in this tab.",
  ],
];
