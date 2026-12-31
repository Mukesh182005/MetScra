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
  | "docs"
  | "not-found";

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

function copyViaExecCommand(text: string): boolean {
  if (typeof document === "undefined") return false;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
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

export function copyText(text: string): boolean {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => {
      copyViaExecCommand(text);
    });
    return true;
  }
  return copyViaExecCommand(text);
}

/**
 * Clipboard copy helper that awaits navigator.clipboard.writeText() and falls back to
 * execCommand("copy") if the Clipboard API rejects (e.g. non-secure context or denied permission).
 */
export async function copyTextAsync(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return copyViaExecCommand(text);
    }
  }
  return copyViaExecCommand(text);
}

export type BlobDownloadResult = { ok: true } | { ok: false; error: string };

/**
 * Cross-browser blob download helper (Chromium, Firefox, WebKit):
 * mounts the anchor into document.body before clicking so Firefox/Safari reliably initiate the
 * download, revokes the object URL afterwards, and returns a clean error result if blocked.
 */
export function triggerBlobDownload(blob: Blob, fileName: string): BlobDownloadResult {
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return { ok: false, error: "File downloads are not supported in this browser environment." };
  }
  let objUrl = "";
  try {
    objUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objUrl;
    link.download = fileName;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        // Ignore revoke errors after navigation
      }
    }, 2_000);
    return { ok: true };
  } catch {
    if (objUrl) {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        // Ignore revoke errors
      }
    }
    return { ok: false, error: "The browser blocked the file download. Retry or check download permissions." };
  }
}

export function nowLabel(): string {
  return new Date().toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export {
  SAMPLE_AI_HUMANIZED,
  SAMPLE_AI_RAW,
  SAMPLE_TEXT,
  buildFileExtras,
  gcd,
  hexDump,
  makeSamplePlantedPng,
  paletteFromImage,
} from "./fileSamples";
export { SAMPLE_HTML, parseHtml } from "./htmlScraper";
export { SIGNATURES, type Sig } from "./signaturesData";
export { GUIDES, type Guide } from "./guidesData";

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
