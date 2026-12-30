import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Cpu,
  Eraser,
  FileAudio,
  FileImage,
  FileSearch,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Globe2,
  KeyRound,
  Layers,
  Sparkles,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import { CodeBlock, GlideTabs, Label } from "../components/EditorialUI";
import {
  TOOL_SUITES,
  type Page,
  type ToolCategory,
  type ToolOptionId,
} from "../lib/editorial";

export function FormatStrip() {
  const formats = ["JPEG", "PNG", "PDF", "DOCX", "TXT", "MP4", "MOV", "WEBM", "MP3", "M4A", "WAV", "FLAC", "OGG", "HTML"];
  return (
    <section aria-label="Formats and metadata structures MetScar supports" className="border-y border-[var(--line)] py-7">
      <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-3">
        {formats.map((f, i) => (
          <span key={f} className="flex items-center">
            <span className="px-4 text-[clamp(1.2rem,2.5vw,1.75rem)] font-extrabold tracking-[-0.03em] text-[var(--ink)]/25 transition-colors hover:text-[var(--ink)]/65 sm:px-6">
              {f}
            </span>
            {i < formats.length - 1 && (
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--vermilion)]/50" aria-hidden="true" />
            )}
          </span>
        ))}
      </div>
    </section>
  );
}

export function ProjectOverviewGrid({ navigate }: { navigate: NavFn }) {
  const modules: {
    num: string;
    page: Page;
    icon: typeof FileSearch;
    title: string;
    tagline: string;
    items: string[];
    cta: string;
  }[] = [
    {
      num: "01",
      page: "inspect",
      icon: FileSearch,
      title: "Inspect",
      tagline: "Read-only Full File X-Ray & deep structure scrutiny",
      items: [
        "Magic-byte format detection & extension mismatch warnings",
        "SHA-256 digest, 64-byte hex header & colour palette extraction",
        "EXIF, GPS, XMP, IPTC, ICC, C2PA & AI-generator image metadata",
        "PDF objects, hidden OCG layers, invisible 3 Tr text & trailing bytes",
        "DOCX docProps, comments, tracked changes, rsids & embedded media",
      ],
      cta: "Open 01 Inspect",
    },
    {
      num: "02",
      page: "cleaner",
      icon: Eraser,
      title: "Cleaner",
      tagline: "One-click 'Clear all things' remover with re-scan proof",
      items: [
        "Cleanable vs. remaining risks listed clearly before cleaning",
        "Lossless JPEG & PNG stripping keeping ICC profiles & orientation",
        "Full PDF rewrite refusing encrypted or digitally signed files",
        "DOCX docProps emptying, media cleaning & 1980-01-01 ZIP timestamps",
        "Selective text PII cleaner preserving Kannada U+200C / U+200D joiners",
      ],
      cta: "Open 02 Cleaner",
    },
    {
      num: "03",
      page: "scraper",
      icon: Globe2,
      title: "Scraper",
      tagline: "Local HTML markup, social preview & structured-data audit",
      items: [
        "Parses pasted page HTML locally via browser DOMParser",
        "Live Google Search, X / Twitter & LinkedIn link preview plates",
        "Complete Open Graph (og:*) and Twitter Card tag inventory",
        "JSON-LD structured data @type extraction & heading outline",
        "15-point metadata completeness score with instant JSON export",
      ],
      cta: "Open 03 Scraper",
    },
    {
      num: "04",
      page: "tools",
      icon: Layers,
      title: "Tools",
      tagline: "Single unified multi-option desk — 6 suites & 21 options",
      items: [
        "Image: Viewer, Remover, Editor, EXIF Remover & AI Metadata Remover",
        "PDF: Viewer, Remover, 8-check Deep Sanitize PDF & Metadata Editor",
        "Docs: DOCX Viewer, Remover & Core/App/Custom Property Editor",
        "Video & Audio: MP4/MOV/WebM/MKV & MP3/M4A/WAV/FLAC/OGG suites",
        "Text & AI: AI & Humanizer Audit, Pattern Changer & Text PII Cleaner",
      ],
      cta: "Open 04 Tools",
    },
  ];

  return (
    <section className="py-20 sm:py-24" aria-label="Core MetScar Workspaces">
      <div className="reveal flex flex-wrap items-end justify-between gap-6">
        <div>
          <Label>01 – 04 · Complete Workspace Overview</Label>
          <h2 className="font-serif-d mt-3 max-w-[20ch] text-[clamp(2.1rem,5vw,3.5rem)] font-bold leading-[1.03]">
            Everything inside <em className="italic">MetScar</em>
          </h2>
        </div>
        <p className="max-w-[42ch] text-[14px] leading-relaxed text-[var(--ink-2)]">
          Inspect any file, strip all removable traces, audit page markup, or switch across all six format suites — all
          locally in your browser.
        </p>
      </div>

      <div className="mt-10 grid gap-5 md:grid-cols-2">
        {modules.map((m, i) => (
          <article
            key={m.page}
            data-fountain-item
            className="lift reveal flex flex-col rounded-[24px] border border-[var(--line)] bg-[var(--surface)] p-7 shadow-[var(--shadow-soft)]"
            style={{ "--d": `${(i % 2) * 70}ms` } as React.CSSProperties}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] pb-4">
              <span className="inline-flex items-center gap-2 font-mono-d text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--accent-ink)]">
                <m.icon className="h-4 w-4" aria-hidden="true" />
                {m.num} · {m.title}
              </span>
              <button
                type="button"
                onClick={(e) => navigate(m.page, e.currentTarget)}
                className="inline-flex items-center gap-1 font-mono-d text-[10.5px] font-bold uppercase tracking-wider text-[var(--ink)] hover:text-[var(--vermilion)]"
              >
                {m.cta} <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <h3 className="font-serif-d mt-5 text-[26px] font-bold leading-tight">{m.title}</h3>
            <p className="mt-1.5 text-[13.5px] font-medium text-[var(--ink-2)]">{m.tagline}</p>
            <ul className="mt-5 flex-1 space-y-2.5">
              {m.items.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-[var(--ink-2)]">
                  <Check className="mt-1 h-3.5 w-3.5 shrink-0 text-[var(--good)]" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
}

type Specimen = { cat: string; title: string; detail: string; page: Page; visual: React.ReactNode };

const SPECIMENS: Specimen[] = [
  {
    cat: "X-Ray",
    title: "Risk-ranked verdict",
    detail: "GPS, author names, device serials and hidden layers sorted High to Low with plain explanations.",
    page: "inspect",
    visual: (
      <div className="p-5">
        <p className="font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--ink-3)]">Verdict</p>
        <p className="mt-2 text-[28px] font-bold leading-none tracking-[-0.03em]">PDF document</p>
        <p className="mt-3 font-mono-d text-[11px] text-[var(--ink-2)]">25 50 44 46 2D 31 2E 37</p>
        <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[var(--tint-good)] px-3 py-1 text-[11px] font-bold text-[var(--good)]">
          <Check className="h-3 w-3" aria-hidden="true" /> PASS — Verified re-scan
        </span>
      </div>
    ),
  },
  {
    cat: "X-Ray",
    title: "Internal structure map",
    detail: "Every JPEG segment, PNG chunk, PDF object and DOCX ZIP entry with offsets and action tags.",
    page: "inspect",
    visual: (
      <pre className="fine-grid h-full bg-[var(--dark)] p-5 text-[10.5px] leading-[1.85] text-[#EDE9DC]">{`0x0000  IHDR    13 B     [KEPT]
0x0021  tEXt    22 B  [REMOVED]
0x0043  iCCP  3.1 KB     [KEPT]
0x18F0  TAIL    24 B  [REMOVED]`}</pre>
    ),
  },
  {
    cat: "Clean",
    title: "Lossless photo plate",
    detail: "Strips EXIF, XMP, IPTC, thumbnails & C2PA while preserving ICC colour profiles and orientation.",
    page: "cleaner",
    visual: (
      <div className="p-5">
        <div className="grid grid-cols-3 gap-2">
          {["#ECE5D3", "#B34A1F", "#2E5E3A", "#171512", "#D9480F", "#8A8474"].map((c) => (
            <span key={c} className="h-14 rounded-xl border border-[var(--line)]" style={{ background: c }} />
          ))}
        </div>
        <p className="mt-3 font-mono-d text-[10.5px] text-[var(--ink-2)]">ICC kept · Orientation preserved</p>
      </div>
    ),
  },
  {
    cat: "Tools",
    title: "AI & humanizer pattern audit",
    detail: "Flags direct AI phrasing, forced 'humanized' crutches, contrastive cadence, seesaw rhythm and hidden LLM Unicode.",
    page: "tools",
    visual: (
      <div className="space-y-2.5 p-5 font-mono-d text-[11px]">
        {[
          ["Contrastive", "It's not just X — it's Y"],
          ["Crutch", "Honestly, / Here's the thing:"],
          ["Cadence", "Seesaw r = -0.68 · CV 0.24"],
          ["Hidden", "U+202F stripped · U+200D kept"],
        ].map(([k, v]) => (
          <p key={k} className="flex justify-between gap-3 border-b border-[var(--line)] pb-2">
            <span className="font-semibold text-[var(--accent-ink)]">{k}</span>
            <span className="truncate text-[var(--ink-2)]">{v}</span>
          </p>
        ))}
      </div>
    ),
  },
  {
    cat: "Scrape",
    title: "Local markup previews",
    detail: "Paste HTML source to audit OG, Twitter Card & JSON-LD with zero network requests.",
    page: "scraper",
    visual: (
      <div className="p-5">
        <div className="rounded-2xl border border-[var(--line)] bg-white p-4 shadow-[var(--shadow-soft)]">
          <p className="text-[11px] text-[#4d5156]">fieldnotes.example</p>
          <p className="mt-1 text-[16px] leading-snug text-[#1a0dab]">The Quiet Return of the Printed Map</p>
          <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-[#4d5156]">
            Paper maps are selling again. Cartographers and print studios explain why.
          </p>
        </div>
        <p className="mt-3 font-mono-d text-[10.5px] uppercase tracking-wider text-[var(--ink-3)]">
          15-point local DOM audit
        </p>
      </div>
    ),
  },
  {
    cat: "Engine",
    title: "Pure Rust · CLI & Wasm",
    detail: "Same zero-unsafe Rust core powers both the browser worker and native CLI verification.",
    page: "engine",
    visual: (
      <pre className="fine-grid h-full bg-[var(--dark)] p-5 text-[10.5px] leading-[1.9] text-[#EDE9DC]">{`$ metscar clean report.pdf --json
{ "status": "PASS",
  "before": [ /* 4 findings */ ],
  "after": [] }`}</pre>
    ),
  },
];

type NavFn = (p: Page, sourceEl?: HTMLElement | null) => void;

export function Showcase({ navigate }: { navigate: NavFn }) {
  const cats = ["All", "X-Ray", "Clean", "Scrape", "Tools", "Engine"];
  const [cat, setCat] = useState("All");
  const shown = SPECIMENS.filter((s) => cat === "All" || s.cat === cat);

  return (
    <section className="py-24 sm:py-28">
      <div className="reveal flex flex-wrap items-end justify-between gap-6">
        <div>
          <Label>Specimens</Label>
          <h2 className="font-serif-d mt-3 max-w-[16ch] text-[clamp(2.2rem,5vw,3.6rem)] font-bold leading-[1.02]">
            Reports, <em>up close</em>
          </h2>
        </div>
        <GlideTabs
          ariaLabel="Filter specimens"
          options={cats.map((c) => ({ id: c, label: c }))}
          value={cat}
          onChange={setCat}
          btnClassName="px-4 py-2 text-[13px]"
        />
      </div>
      <div key={cat} className="stagger mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((s) => (
          <button
            key={s.title}
            type="button"
            onClick={(e) => navigate(s.page, e.currentTarget)}
            className="lift group overflow-hidden rounded-[24px] border border-[var(--line)] bg-[var(--surface)] text-left shadow-[var(--shadow-soft)]"
          >
            <span className="spec-scale block h-[190px] overflow-hidden bg-[var(--paper)]">{s.visual}</span>
            <span className="block border-t border-[var(--line)] p-5">
              <span className="flex items-center justify-between">
                <span className="font-mono-d text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-ink)]">
                  {s.cat}
                </span>
                <ArrowUpRight className="spec-arrow h-4 w-4 text-[var(--accent-ink)]" aria-hidden="true" />
              </span>
              <span className="mt-2 block text-[19px] font-bold tracking-[-0.02em]">{s.title}</span>
              <span className="mt-1 block text-[13.5px] leading-relaxed text-[var(--ink-2)]">{s.detail}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function Bento({ navigate }: { navigate: NavFn }) {
  const cell =
    "lift reveal overflow-hidden rounded-[24px] border border-[var(--line)] bg-[var(--surface)] p-7 shadow-[var(--shadow-soft)]";
  return (
    <section className="pb-24 sm:pb-28">
      <div className="reveal">
        <Label>Capabilities</Label>
        <h2 className="font-serif-d mt-3 max-w-[20ch] text-[clamp(2.2rem,5vw,3.6rem)] font-bold leading-[1.02]">
          Deep scrutiny, <em>fail-closed proof</em>
        </h2>
      </div>
      <div className="mt-12 grid gap-5 md:grid-cols-3">
        <article className={`${cell} md:col-span-2`} style={{ "--d": "0ms" } as React.CSSProperties}>
          <h3 className="text-[20px] font-bold tracking-[-0.02em]">Hidden layers &amp; mismatch catches</h3>
          <p className="mt-2 max-w-[50ch] text-[14px] leading-relaxed text-[var(--ink-2)]">
            Catches renamed extensions, trailing bytes after EOI / IEND / %%EOF, invisible PDF text (3 Tr), hidden OCG
            layers, Word hidden runs and embedded image metadata.
          </p>
          <div className="spec-scale mt-6 flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--tint-accent)] px-5 py-4">
            <TriangleAlert className="h-4 w-4 shrink-0 text-[var(--vermilion)]" aria-hidden="true" />
            <p className="font-mono-d text-[12px]">
              holiday-photo.jpg → <strong>PNG image</strong> · content disagrees with extension
            </p>
          </div>
        </article>
        <article className={cell} style={{ "--d": "70ms" } as React.CSSProperties}>
          <h3 className="text-[20px] font-bold tracking-[-0.02em]">Before &amp; After SHA-256</h3>
          <p className="mt-2 text-[14px] leading-relaxed text-[var(--ink-2)]">
            Computed locally in Rust for both the input bytes and the newly cleaned copy.
          </p>
          <p className="spec-scale mt-6 break-all rounded-2xl bg-[var(--paper)] px-4 py-3.5 font-mono-d text-[11px] leading-relaxed text-[var(--ink-2)]">
            3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b
          </p>
        </article>
        <article className={cell} style={{ "--d": "0ms" } as React.CSSProperties}>
          <h3 className="text-[20px] font-bold tracking-[-0.02em]">ZIP &amp; PDF guardrails</h3>
          <p className="mt-2 text-[14px] leading-relaxed text-[var(--ink-2)]">
            Blocks zip bombs, path traversal, duplicate entries, encrypted PDFs and digitally signed PDFs cleanly.
          </p>
        </article>
        <article className={cell} style={{ "--d": "70ms" } as React.CSSProperties}>
          <h3 className="text-[20px] font-bold tracking-[-0.02em]">Re-scanned before download</h3>
          <p className="mt-2 text-[14px] leading-relaxed text-[var(--ink-2)]">
            Every cleaned copy is parsed again from scratch. Any surviving removable risk or error blocks download.
          </p>
          <div className="spec-scale mt-5 flex gap-[3px]" aria-hidden="true">
            {Array.from({ length: 16 }).map((_, i) => (
              <span
                key={i}
                className={`h-3 flex-1 rounded-[3px] ${
                  i < 13 ? "bg-[var(--ink)]" : i < 15 ? "bg-[var(--vermilion)]" : "bg-[var(--paper-2)]"
                }`}
              />
            ))}
          </div>
        </article>
        <article className={cell} style={{ "--d": "140ms" } as React.CSSProperties}>
          <h3 className="text-[20px] font-bold tracking-[-0.02em]">Zero-unsafe Rust core</h3>
          <p className="mt-2 text-[14px] leading-relaxed text-[var(--ink-2)]">
            Forbids unsafe code and panics on file bytes. Runs inside an isolated Web Worker.
          </p>
          <button
            type="button"
            onClick={(e) => navigate("engine", e.currentTarget)}
            className="btn-fill btn-ink mt-6 inline-flex items-center gap-1.5 border border-[var(--ink)] px-5 py-2.5 text-[13px] font-bold"
          >
            Inspect the Engine <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </article>
      </div>
    </section>
  );
}

export function Workflow() {
  const ref = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let rafId: number | null = null;
    const update = () => {
      rafId = null;
      const el = ref.current;
      const bar = barRef.current;
      if (!el || !bar) return;
      const r = el.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, (window.innerHeight * 0.72 - r.top) / Math.max(1, r.height)));
      bar.style.transform = `scaleY(${p.toFixed(4)})`;
    };
    const onScroll = () => {
      if (rafId === null) rafId = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, []);

  const steps = [
    [
      "01",
      "Drop a file — stays in this tab",
      "Your browser passes an in-memory byte copy to a dedicated WebAssembly Worker. Nothing is uploaded, stored, or logged.",
    ],
    [
      "02",
      "X-Ray bytes, structure & hidden risks",
      "Magic bytes identify the true format. Every segment, PNG chunk, PDF object and DOCX ZIP entry is mapped and risk-ranked.",
    ],
    [
      "03",
      "Clean a new copy & re-scan proof",
      "MetScar writes a fresh copy, parses the output from scratch, and offers name.clean.ext only when verification passes.",
    ],
  ];

  return (
    <section className="grid gap-12 border-t border-[var(--line)] py-24 sm:py-28 lg:grid-cols-12">
      <div className="lg:col-span-5">
        <div className="lg:sticky" style={{ top: "calc(var(--safe-area-inset-top) + 120px)" }}>
          <Label>Workflow</Label>
          <h2 className="font-serif-d mt-3 max-w-[14ch] text-[clamp(2.2rem,5vw,3.6rem)] font-bold leading-[1.02]">
            Three steps, <em>zero uploads</em>
          </h2>
          <p className="mt-5 max-w-[42ch] text-[15px] leading-[1.75] text-[var(--ink-2)]">
            Every byte stays on your machine. Originals are never touched, and download is blocked whenever verification
            detects an error or surviving removable risk.
          </p>
        </div>
      </div>
      <div ref={ref} className="relative lg:col-span-7 lg:pl-14">
        <span
          aria-hidden="true"
          className="absolute left-0 top-2 hidden h-[calc(100%-16px)] w-px bg-[var(--line)] lg:block"
        />
        <span
          ref={barRef}
          aria-hidden="true"
          className="absolute left-0 top-2 hidden h-[calc(100%-16px)] w-px origin-top bg-[var(--vermilion)] transition-transform duration-150 lg:block"
          style={{ transform: "scaleY(0)" }}
        />
        {steps.map(([num, title, body], i) => (
          <article
            key={num}
            className="reveal border-b border-[var(--line)] py-10 first:pt-2 last:border-b-0"
            style={{ "--d": `${i * 70}ms` } as React.CSSProperties}
          >
            <span className="font-mono-d text-[12px] font-semibold text-[var(--accent-ink)]">{num}</span>
            <h3 className="font-serif-d mt-3 text-[clamp(1.7rem,3.4vw,2.4rem)] font-bold leading-tight">{title}</h3>
            <p className="mt-3 max-w-[56ch] text-[15px] leading-[1.8] text-[var(--ink-2)]">{body}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

const CLI_TEASER_SNIPPET = `metscar-cli inspect ./contract.pdf
metscar-cli clean ./contract.pdf --out ./clean-copies
# Writes ./clean-copies/contract.clean.pdf (never overwrites)`;

export function EngineTeaser({ navigate }: { navigate: NavFn }) {
  return (
    <section className="fine-grid reveal overflow-hidden rounded-[32px] bg-[var(--dark)] px-6 py-14 text-[var(--cream)] sm:px-12 sm:py-20">
      <div className="flex flex-wrap items-end justify-between gap-6 border-b border-[var(--cream)]/15 pb-8">
        <div>
          <span className="inline-block rounded-full border border-[var(--vermilion)] px-3 py-1 font-mono-d text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--vermilion)]">
            05 API · 06 Engine &amp; CLI Architecture
          </span>
          <h2 className="font-serif-d mt-5 text-[clamp(2.2rem,5vw,3.6rem)] font-bold leading-[1.02]">
            What powers <em className="text-[var(--vermilion)]">MetScar</em>
          </h2>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={(e) => navigate("api", e.currentTarget)}
            className="btn-fill inline-flex items-center gap-2 bg-[var(--cream)] px-6 py-3.5 text-[13px] font-bold text-[var(--dark)]"
          >
            Open 05 API <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={(e) => navigate("engine", e.currentTarget)}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--cream)]/35 px-6 py-3.5 text-[13px] font-bold text-[var(--cream)] transition-colors hover:border-[var(--vermilion)] hover:text-[var(--vermilion)]"
          >
            Read Engine &amp; CLI <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Clear summary of the exact type of API, Engine, and CLI used */}
      <div className="mt-8 grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-[var(--cream)]/14 bg-black/25 p-6">
          <p className="inline-flex items-center gap-2 font-mono-d text-[10.5px] font-bold uppercase tracking-[0.16em] text-[var(--vermilion)]">
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" /> 05 · API Type
          </p>
          <h3 className="font-serif-d mt-3 text-[22px] font-bold leading-snug">In-Process Wasm &amp; Worker RPC</h3>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--cream)]/72">
            No remote HTTP server and no API keys. Calls cross an isolated Web Worker via transferable byte buffers and
            strictly typed <code className="font-mono-d text-[12px]">ts-rs</code> JSON contracts — documented
            exclusively on <strong>05 API</strong>.
          </p>
        </div>
        <div className="rounded-2xl border border-[var(--cream)]/14 bg-black/25 p-6">
          <p className="inline-flex items-center gap-2 font-mono-d text-[10.5px] font-bold uppercase tracking-[0.16em] text-[var(--vermilion)]">
            <Cpu className="h-3.5 w-3.5" aria-hidden="true" /> 06 · Engine Type
          </p>
          <h3 className="font-serif-d mt-3 text-[22px] font-bold leading-snug">Pure Rust (Zero-Unsafe Core)</h3>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--cream)]/72">
            Built in <code className="font-mono-d text-[12px]">crates/metscar-core</code> with{" "}
            <code className="font-mono-d text-[12px]">forbid(unsafe_code)</code>, zero filesystem or network I/O, and
            fail-closed second-pass verification before every download.
          </p>
        </div>
        <div className="rounded-2xl border border-[var(--cream)]/14 bg-black/25 p-6">
          <p className="inline-flex items-center gap-2 font-mono-d text-[10.5px] font-bold uppercase tracking-[0.16em] text-[var(--vermilion)]">
            <Terminal className="h-3.5 w-3.5" aria-hidden="true" /> 06 · CLI Type
          </p>
          <h3 className="font-serif-d mt-3 text-[22px] font-bold leading-snug">Native Terminal Binary</h3>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--cream)]/72">
            <code className="font-mono-d text-[12px]">metscar-cli</code> wraps the exact same Rust core for local
            batch scripts (<code className="font-mono-d text-[12px]">inspect</code>,{" "}
            <code className="font-mono-d text-[12px]">clean</code>,{" "}
            <code className="font-mono-d text-[12px]">edit</code>) and independent ExifTool / pikepdf / mutagen audits.
          </p>
        </div>
      </div>

      <div className="mt-6 overflow-hidden rounded-[20px] border border-[var(--cream)]/12 bg-black/25">
        <div className="flex items-center gap-2 border-b border-[var(--cream)]/10 px-4 py-3">
          <span className="flex gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--cream)]/20" />
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--cream)]/20" />
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--vermilion)]" />
          </span>
          <span className="ml-3 font-mono-d text-[10.5px] uppercase tracking-[0.16em] text-[var(--cream)]/60">
            metscar-cli — terminal preview
          </span>
        </div>
        <CodeBlock code={CLI_TEASER_SNIPPET} label="metscar-cli" />
      </div>
    </section>
  );
}

export function ToolsSuiteDirectory({
  onOpenTool,
}: {
  onOpenTool: (cat: ToolCategory, opt?: ToolOptionId, sourceEl?: HTMLElement | null) => void;
}) {
  const icons: Record<ToolCategory, typeof FileImage> = {
    image: FileImage,
    pdf: FileText,
    docs: FileSpreadsheet,
    video: FileVideo,
    audio: FileAudio,
    text: Sparkles,
  };

  return (
    <section className="py-20 sm:py-24" aria-label="Unified Tool Suites">
      <div className="reveal flex flex-wrap items-end justify-between gap-6">
        <div>
          <Label>04 Tools — Single Unified Workspace</Label>
          <h2 className="font-serif-d mt-3 max-w-[20ch] text-[clamp(2.1rem,5vw,3.5rem)] font-bold leading-[1.03]">
            Six suites, <em className="italic">one desk</em>
          </h2>
        </div>
        <button
          type="button"
          onClick={(e) => onOpenTool("image", "image-viewer", e.currentTarget)}
          className="btn-fill btn-ink inline-flex items-center gap-2 border border-[var(--ink)] px-5 py-3 text-[13px] font-bold"
        >
          Open unified Tools <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {TOOL_SUITES.map((suite, i) => {
          const Icon = icons[suite.id];
          return (
            <article
              key={suite.id}
              data-fountain-item
              className="lift reveal flex flex-col rounded-[24px] border border-[var(--line)] bg-[var(--surface)] p-6 shadow-[var(--shadow-soft)]"
              style={{ "--d": `${(i % 3) * 60}ms` } as React.CSSProperties}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-mono-d text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[var(--accent-ink)]">
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {suite.num} · {suite.formats}
                </span>
                <button
                  type="button"
                  onClick={(e) => onOpenTool(suite.id, suite.options[0]?.id, e.currentTarget)}
                  aria-label={`Open ${suite.label} tools`}
                  className="inline-flex items-center gap-1 font-mono-d text-[10px] font-bold uppercase tracking-wider text-[var(--ink-2)] hover:text-[var(--vermilion)]"
                >
                  Open <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <h3 className="font-serif-d mt-4 text-[24px] font-bold leading-tight">{suite.label} Tools</h3>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-2)]">{suite.summary}</p>
              <div className="mt-5 flex flex-wrap gap-1.5 pt-2">
                {suite.options.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={(e) => onOpenTool(suite.id, opt.id, e.currentTarget)}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--paper)] px-2.5 py-1 font-mono-d text-[10px] font-semibold text-[var(--ink)] transition-colors hover:border-[var(--vermilion)] hover:text-[var(--accent-ink)]"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function Manifesto({ navigate }: { navigate: NavFn }) {
  return (
    <section className="fine-grid relative overflow-hidden bg-[var(--dark)] text-[var(--cream)]">
      <div className="mx-auto max-w-[1200px] px-5 py-24 sm:px-8 sm:py-28">
        <div className="reveal flex justify-between font-mono-d text-[10.5px] uppercase tracking-[0.22em] text-[var(--cream)]/50">
          <span>Manifesto</span>
          <span className="hidden sm:block">On bytes &amp; honesty</span>
          <span>§ 01</span>
        </div>
        <p className="reveal font-serif-d mt-10 max-w-[14ch] text-[clamp(2.8rem,8vw,6.8rem)] font-light leading-[0.98] tracking-[-0.015em]">
          Every file
          <br />
          leaves a <em className="italic text-[var(--vermilion)]">trace</em>.
        </p>
        <div className="reveal mt-12 grid gap-10 border-t border-[var(--cream)]/20 pt-10 md:grid-cols-3">
          <p className="text-[15px] leading-[1.8] text-[var(--cream)]/75">
            A filename is only a label. Cameras, office suites and PDF writers embed author names, GPS trails, device
            serials, invisible text and trailing bytes behind the scenes.
          </p>
          <p className="text-[15px] leading-[1.8] text-[var(--cream)]/75">
            MetScar inspects the real bytes offline in WebAssembly, cleans a separate copy, and parses the result
            again from scratch before offering a download.
          </p>
          <div>
            <p className="text-[15px] leading-[1.8] text-[var(--cream)]/75">
              We state our limits plainly. No cloud upload, no false promises — just verifiable local output.
            </p>
            <button
              type="button"
              onClick={(e) => navigate("docs", e.currentTarget)}
              className="mt-5 inline-flex items-center gap-2 rounded-full border border-[var(--cream)]/40 px-5 py-3 text-[13px] font-bold transition-colors hover:border-[var(--vermilion)] hover:text-[var(--vermilion)]"
            >
              Read architecture &amp; limits <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="ruler-x-light mt-14 h-[7px]" aria-hidden="true" />
      </div>
    </section>
  );
}
