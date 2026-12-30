import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Check, Search, X } from "lucide-react";
import { CodeBlock, Cross, Faq, GlideTabs, Label, PageHero, SectionHead } from "../components/EditorialUI";
import { FAQ_ITEMS, GUIDES, SIGNATURES, type Guide, type Page, type Sig } from "../lib/editorial";

/* ==================== 06 ENGINE & CLI (Runtime Architecture & CLI ONLY — zero API specs here) ==================== */
type CliCommandDoc = {
  id: string;
  tag: string;
  sig: string;
  title: string;
  desc: string;
  flags: [string, string, string, string][];
  example: string;
};

const CLI_COMMANDS: CliCommandDoc[] = [
  {
    id: "inspect",
    tag: "INSPECT",
    sig: "metscar-cli inspect <FILE> [--remove-joiners] [--json]",
    title: "Inspect & X-Ray a file from the terminal",
    desc: "Detects file type strictly from content magic bytes, lists all metadata and hidden-layer risks sorted High → Low, computes SHA-256, and exits without touching the input file.",
    flags: [
      ["FILE", "path", "required", "Input JPEG, PNG, PDF, DOCX, audio (MP3/M4A/WAV/FLAC/OGG), video (MP4/MOV/WebM/MKV), or plain-text file (up to 50 MB)."],
      ["--remove-joiners", "flag", "optional", "For plain text: also flag U+200C / U+200D joiners. Default off."],
      ["--json", "flag", "optional", "Print structured machine-readable output to stdout."],
    ],
    example: `metscar-cli --version
metscar-cli inspect holiday.png
metscar-cli inspect holiday.png --json`,
  },
  {
    id: "clean",
    tag: "CLEAN",
    sig: "metscar-cli clean <FILE> [--out DIR] [--mode all|exif|ai|pdf-sanitize] [--approve-all | --approve IDs] [--json]",
    title: "Clean a copy & verify from the terminal",
    desc: "Writes a brand-new output file (name.clean.<ext> or name.sanitized.pdf) using create_new so existing files are never overwritten, re-scans the written bytes, and returns exit code 0 (PASS), 1 (FAIL), or 2 (ERROR).",
    flags: [
      ["--out DIR", "directory", "optional", "Destination directory for the new cleaned copy (never overwrites existing files)."],
      ["--mode", "enum", "optional", "all (default) | exif | ai | pdf-sanitize."],
      ["--approve IDs", "csv", "text only", "Comma-separated finding IDs approved for selective plain-text removal."],
      ["--approve-all", "flag", "text only", "Approve all removable findings in the file."],
    ],
    example: `metscar-cli clean holiday.png --out ./cleaned
metscar-cli clean notes.txt --approve "f-0,f-1" --out ./cleaned`,
  },
  {
    id: "edit",
    tag: "EDIT",
    sig: "metscar-cli edit <FILE> --patch <JSON> [--out DIR] [--json]",
    title: "Explicit metadata edit from the terminal",
    desc: "Writes explicit user-chosen metadata into a brand-new name.edited.<ext> copy (using create_new) and verifies round-trip integrity without modifying the original file.",
    flags: [
      ["--patch JSON", "json string", "required", "Explicit fields to set or clear into name.edited.<ext>."],
      ["--out DIR", "directory", "optional", "Destination directory (refuses to overwrite existing files)."],
    ],
    example: `metscar-cli edit photo.png --patch '{"fields":{"title":"North Ridge"}}' --out ./edited`,
  },
];

function CliCommandSection({ cmd }: { cmd: CliCommandDoc }) {
  return (
    <section id={`eng-${cmd.id}`} className="scroll-mt-36 border-t-2 border-[var(--ink)] pt-10">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={`rounded-md px-2.5 py-1 font-mono-d text-[11px] font-bold tracking-wider text-white ${
            cmd.tag === "INSPECT"
              ? "bg-[var(--good)]"
              : cmd.tag === "CLEAN"
                ? "bg-[var(--vermilion)]"
                : "bg-[var(--dark)]"
          }`}
        >
          {cmd.tag}
        </span>
        <code className="font-mono-d text-[14px] font-semibold [overflow-wrap:anywhere]">{cmd.sig}</code>
      </div>
      <h3 className="font-serif-d mt-4 text-[clamp(1.7rem,3.5vw,2.4rem)] font-bold leading-tight">{cmd.title}</h3>
      <p className="mt-3 max-w-[68ch] text-[14.5px] leading-[1.8] text-[var(--ink-2)]">{cmd.desc}</p>
      <div className="mt-7 overflow-x-auto border border-[var(--line-strong)] bg-[var(--surface)]">
        <table className="w-full min-w-[560px] border-collapse text-left">
          <thead>
            <tr className="bg-[var(--dark)] font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--cream)]">
              <th className="px-4 py-3 font-semibold">Flag / Arg</th>
              <th className="px-4 py-3 font-semibold">Type</th>
              <th className="px-4 py-3 font-semibold">Scope</th>
              <th className="px-4 py-3 font-semibold">Description</th>
            </tr>
          </thead>
          <tbody>
            {cmd.flags.map(([name, type, req, desc]) => (
              <tr key={name} className="border-b border-[var(--line)] last:border-b-0">
                <td className="px-4 py-3 font-mono-d text-[12.5px] font-semibold">{name}</td>
                <td className="px-4 py-3 font-mono-d text-[12px] text-[var(--ink-2)]">{type}</td>
                <td className="px-4 py-3 font-mono-d text-[11px] uppercase tracking-wide text-[var(--accent-ink)]">
                  {req}
                </td>
                <td className="px-4 py-3 text-[13px] leading-relaxed text-[var(--ink-2)]">{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-6">
        <CodeBlock code={cmd.example} label={`CLI — ${cmd.tag}`} />
      </div>
    </section>
  );
}

type NavFn = (p: Page, sourceEl?: HTMLElement | null) => void;

export function EngineCliPage({ navigate, version }: { navigate: NavFn; version: string }) {
  const toc: [string, string][] = [
    ["eng-arch", "Workspace runtime"],
    ["eng-statuses", "Fail-closed statuses"],
    ["eng-inspect", "CLI: inspect"],
    ["eng-clean", "CLI: clean"],
    ["eng-edit", "CLI: edit"],
    ["eng-security", "Security invariants"],
  ];
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div>
      <section className="fine-grid mt-8 overflow-hidden rounded-[32px] bg-[var(--dark)] px-6 pb-16 pt-12 text-[var(--cream)] sm:px-12 sm:pt-20">
        <div
          data-fountain-item
          className="flex flex-wrap justify-between gap-3 font-mono-d text-[10.5px] uppercase tracking-[0.2em] text-[var(--cream)]/50"
        >
          <span>06 — Pure Rust Runtime &amp; Native CLI</span>
          <span className="hidden sm:block">Zero server · Zero uploads</span>
          <span>Engine {version ? `v${version}` : "local"}</span>
        </div>
        <div className="mt-10 grid items-end gap-10 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <span
              data-fountain-item
              className="inline-block rounded-full border border-[var(--vermilion)] px-3 py-1 font-mono-d text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--vermilion)]"
            >
              Engine &amp; CLI Reference
            </span>
            <h1 className="font-serif-d mt-6 text-[clamp(2.8rem,7.6vw,5.8rem)] font-light leading-[0.95] tracking-[-0.02em]">
              <span data-fountain-item className="block">
                The <em className="italic text-[var(--vermilion)]">Engine</em>,
              </span>
              <span data-fountain-item className="block">
                &amp; native CLI.
              </span>
            </h1>
          </div>
          <div className="lg:col-span-5">
            <p data-fountain-item className="max-w-[44ch] text-[15.5px] leading-[1.75] text-[var(--cream)]/75">
              Every inspection, clean, and audit runs locally inside{" "}
              <code className="font-mono-d text-[13px] text-[var(--cream)]">crates/metscar-core</code>, compiled to
              WebAssembly for your browser and to <code className="font-mono-d text-[13px] text-[var(--cream)]">metscar-cli</code>{" "}
              for command-line verification.
            </p>
          </div>
        </div>
      </section>

      <div className="grid gap-12 py-16 lg:grid-cols-12 lg:py-20">
        <aside className="lg:col-span-3">
          <div className="lg:sticky" style={{ top: "calc(var(--safe-area-inset-top) + 110px)" }}>
            <div data-fountain-item>
              <Label>Contents</Label>
              <nav aria-label="Engine and CLI contents" className="mt-4 flex flex-wrap gap-x-5 gap-y-2 lg:flex-col lg:gap-y-0">
                {toc.map(([id, name], i) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => jump(id)}
                    className="group flex items-baseline gap-2.5 py-1.5 text-left text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                  >
                    <span className="font-mono-d text-[10px] text-[var(--accent-ink)]">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span className="group-hover:underline group-hover:underline-offset-4">{name}</span>
                  </button>
                ))}
              </nav>
            </div>
            <div data-fountain-item className="mt-8 hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 lg:block">
              <Label>Programmatic APIs</Label>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-2)]">
                All Wasm, Worker, and Rust programmatic APIs and JSON schemas live exclusively on the dedicated API page.
              </p>
              <button
                type="button"
                onClick={(e) => navigate("api", e.currentTarget)}
                className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-bold text-[var(--accent-ink)] underline underline-offset-4"
              >
                Open 05 API <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </aside>

        <div className="min-w-0 space-y-20 lg:col-span-9">
          <section id="eng-arch" className="scroll-mt-36">
            <h2 data-fountain-item className="font-serif-d text-[clamp(1.9rem,4vw,2.8rem)] font-bold leading-tight">
              Workspace runtime
            </h2>
            <div className="mt-7 grid gap-px overflow-hidden rounded-[20px] border border-[var(--line-strong)] bg-[var(--line-strong)] sm:grid-cols-3">
              {[
                ["crates/metscar-core", "Pure Rust · Bytes in, bytes & report out. Zero filesystem or network I/O."],
                ["crates/metscar-wasm", "WebAssembly build running inside an isolated browser Web Worker with 30s timeout."],
                ["crates/metscar-cli", "Native CLI binary independently verified by Python (ExifTool, pikepdf, Pillow, python-docx, mutagen)."],
              ].map(([crate, desc]) => (
                <div key={crate} data-fountain-item className="bg-[var(--surface)] p-6">
                  <code className="font-mono-d text-[12px] font-bold text-[var(--accent-ink)]">{crate}</code>
                  <p className="mt-2.5 text-[13.5px] leading-relaxed text-[var(--ink-2)]">{desc}</p>
                </div>
              ))}
            </div>
          </section>

          <section id="eng-statuses" className="scroll-mt-36 border-t-2 border-[var(--ink)] pt-10">
            <h2 data-fountain-item className="font-serif-d text-[clamp(1.9rem,4vw,2.8rem)] font-bold leading-tight">
              Fail-closed verification statuses
            </h2>
            <div data-fountain-item className="mt-7 overflow-x-auto border border-[var(--line-strong)] bg-[var(--surface)]">
              <table className="w-full min-w-[540px] border-collapse text-left">
                <thead>
                  <tr className="bg-[var(--dark)] font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--cream)]">
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Download / Exit</th>
                    <th className="px-4 py-3 font-semibold">Meaning</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ["PASS", "Allowed · Exit 0", "Re-scan found 0 known risky fields and 0 newly added metadata."],
                    ["PASS_WITH_WARNINGS", "Allowed · Exit 0", "All removable risks stripped; review non-removable remaining risks."],
                    ["FAIL", "Blocked · Exit 1", "A removable medium/high risk survived re-scan or unexpected metadata appeared."],
                    ["ERROR", "Blocked · Exit 2", "Encrypted/signed PDF, corrupt input, >50 MB, timeout, or parser failure."],
                  ].map(([status, dl, meaning]) => (
                    <tr key={status} className="row-invert border-b border-[var(--line)] last:border-b-0">
                      <td className="px-4 py-3.5 font-mono-d text-[12.5px] font-bold">{status}</td>
                      <td className="px-4 py-3.5 font-mono-d text-[11.5px] uppercase tracking-wide text-[var(--accent-ink)]">
                        {dl}
                      </td>
                      <td className="px-4 py-3.5 text-[13.5px] leading-relaxed text-[var(--ink-2)]">{meaning}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {CLI_COMMANDS.map((cmd) => (
            <CliCommandSection key={cmd.id} cmd={cmd} />
          ))}

          <section id="eng-security" className="scroll-mt-36 border-t-2 border-[var(--ink)] pt-10">
            <h2 className="font-serif-d text-[clamp(1.9rem,4vw,2.8rem)] font-bold leading-tight">
              Security invariants
            </h2>
            <ul className="mt-6 space-y-3.5">
              {[
                "#![forbid(unsafe_code)] and clippy denies unwrap_used, expect_used, panic, and unchecked indexing.",
                "Strict Content-Security-Policy (default-src 'self'; script-src 'self' 'wasm-unsafe-eval') with zero external fonts or CDNs.",
                "All file-derived text renders strictly as React text nodes (never HTML) and nothing is written to cookies or browser storage.",
                "Worker automatically respawns after any crash or 30-second timeout; any fault produces ERROR, never PASS.",
              ].map((item) => (
                <li key={item} className="flex gap-3 text-[14.5px] leading-relaxed text-[var(--ink-2)]">
                  <Check className="mt-1 h-4 w-4 shrink-0 text-[var(--good)]" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

/* ==================== 06.3 SIGNATURE REFERENCE PANEL ==================== */
export function ReferencePage({ embedded = false }: { embedded?: boolean } = {}) {
  const cats = ["All", "Image", "Document", "Archive", "Audio", "Video", "Text/Data"];
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const [selected, setSelected] = useState<Sig | null>(null);
  const [focused, setFocused] = useState(false);
  const [detailOrigin, setDetailOrigin] = useState("50% 0%");
  const searchRef = useRef<HTMLInputElement>(null);

  const rows = SIGNATURES.filter(
    (s) =>
      (cat === "All" || s.cat === cat) &&
      (!q.trim() || `${s.type} ${s.ext} ${s.mime} ${s.magic}`.toLowerCase().includes(q.trim().toLowerCase())),
  );

  return (
    <div>
      {!embedded && (
        <PageHero
          num="06"
          kicker="Reference"
          title={
            <>
              The signature <em className="italic">index</em>
            </>
          }
          lede="Opening byte-patterns printed as a field index. Formats marked Cleanable are parsed, X-Rayed and cleaned by our Rust WebAssembly engine."
        />
      )}
      <section className="pb-24">
        <div data-fountain-item className="flex flex-wrap items-center gap-4">
          <div
            className={`search-expand relative z-20 w-full ${focused || q ? "sm:w-[460px]" : "sm:w-[340px]"}`}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setFocused(false);
            }}
          >
            <Search
              aria-hidden="true"
              className={`pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 transition-all duration-300 ${
                focused ? "translate-x-0.5 scale-110 text-[var(--vermilion)]" : "text-[var(--ink-3)]"
              }`}
            />
            <input
              ref={searchRef}
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Search signatures"
              onFocus={() => setFocused(true)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQ("");
                  searchRef.current?.blur();
                }
              }}
              placeholder="Search type, extension, MIME, bytes…"
              className={`w-full rounded-full border bg-[var(--surface)] py-3.5 pl-12 pr-12 text-[14.5px] shadow-[var(--shadow-soft)] placeholder:text-[var(--ink-3)] ${
                focused ? "border-[var(--ink)]" : "border-[var(--line)]"
              }`}
            />
            {q && (
              <button
                type="button"
                aria-label="Clear search"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setQ("");
                  searchRef.current?.focus();
                }}
                className="origin-in absolute right-3 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--paper-2)] text-[var(--ink-2)] hover:text-[var(--ink)] active:scale-90"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            {focused && (
              <div className="dropdown-in absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-2 shadow-[var(--shadow-lift)]">
                <p className="px-3 pb-1.5 pt-2 font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--ink-3)]">
                  {rows.length} of {SIGNATURES.length} types{cat !== "All" ? ` · ${cat}` : ""}
                </p>
                {rows.slice(0, 5).map((s) => (
                  <button
                    key={s.type}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setSelected(s);
                      setDetailOrigin("50% 0%");
                      searchRef.current?.blur();
                    }}
                    className="flex w-full items-baseline justify-between gap-4 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[var(--paper-2)]"
                  >
                    <span className="text-[14px] font-semibold">{s.type}</span>
                    <span className="shrink-0 font-mono-d text-[11px] text-[var(--ink-3)]">
                      {s.ext} · {s.magic}
                    </span>
                  </button>
                ))}
                {rows.length === 0 && (
                  <p className="px-3 py-3 text-[13px] text-[var(--ink-3)]">No signature matches that search.</p>
                )}
              </div>
            )}
          </div>
          <GlideTabs
            ariaLabel="Filter by category"
            options={cats.map((c) => ({ id: c, label: c }))}
            value={cat}
            onChange={setCat}
            btnClassName="px-3.5 py-2 text-[12.5px]"
          />
          <span className="ml-auto font-mono-d text-[11px] uppercase tracking-wider text-[var(--ink-3)]">
            {rows.length} of {SIGNATURES.length} types
          </span>
        </div>

        {selected && (
          <div
            className="origin-in relative mt-8 rounded-[22px] border border-[var(--line-strong)] bg-[var(--dark)] px-6 py-6 text-[var(--cream)] sm:px-8"
            style={{ transformOrigin: detailOrigin }}
          >
            <Cross className="left-2 top-2" />
            <Cross className="right-2 top-2" />
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
              <h2 className="font-serif-d text-[clamp(1.8rem,4vw,2.6rem)] font-light leading-none">{selected.type}</h2>
              <span className="font-mono-d text-[12px] text-[var(--vermilion)]">{selected.magic}</span>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close detail"
                className="ml-auto inline-flex items-center gap-1.5 font-mono-d text-[11px] uppercase tracking-wider text-[var(--cream)]/70 hover:text-[var(--cream)]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" /> Close
              </button>
            </div>
            <p className="mt-4 max-w-[72ch] text-[14.5px] leading-[1.8] text-[var(--cream)]/80">{selected.note}</p>
            <p className="mt-4 font-mono-d text-[11.5px] uppercase tracking-wider text-[var(--cream)]/50">
              {selected.ext} · {selected.mime} · {selected.supported ? "MetScar Inspect + Clean" : "Reference only"}
            </p>
          </div>
        )}

        <div data-fountain-item className="mt-8 overflow-x-auto border border-[var(--line-strong)] bg-[var(--surface)]">
          <table className="w-full min-w-[700px] border-collapse text-left">
            <thead>
              <tr className="bg-[var(--dark)] font-mono-d text-[10px] uppercase tracking-[0.2em] text-[var(--cream)]">
                <th className="px-4 py-3.5 font-semibold">Nº</th>
                <th className="px-4 py-3.5 font-semibold">File type</th>
                <th className="px-4 py-3.5 font-semibold">Engine</th>
                <th className="px-4 py-3.5 font-semibold">Extension</th>
                <th className="px-4 py-3.5 font-semibold">Magic bytes</th>
                <th className="px-4 py-3.5 font-semibold">Category</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s, i) => (
                <tr
                  key={s.type}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setDetailOrigin(`${((e.clientX - r.left) / Math.max(1, r.width)) * 100}% 0%`);
                    setSelected(selected?.type === s.type ? null : s);
                  }}
                  className={`row-invert row-in cursor-pointer border-b border-[var(--line)] last:border-b-0 ${
                    selected?.type === s.type ? "bg-[var(--paper-2)]" : ""
                  }`}
                >
                  <td className="px-4 py-3.5 font-mono-d text-[11px] text-[var(--accent-ink)]">
                    {String(i + 1).padStart(2, "0")}
                  </td>
                  <td className="font-serif-d px-4 py-3.5 text-[18px] font-bold">{s.type}</td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`inline-block rounded-full border px-2.5 py-0.5 font-mono-d text-[10px] font-bold uppercase tracking-wider ${
                        s.supported
                          ? "border-[var(--good)] bg-[var(--tint-good)] text-[var(--good)]"
                          : "border-[var(--line-strong)] bg-[var(--paper-2)] text-[var(--ink-3)]"
                      }`}
                    >
                      {s.supported ? "Inspect + Clean" : "Reference"}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 font-mono-d text-[12.5px]">{s.ext}</td>
                  <td className="px-4 py-3.5 font-mono-d text-[12px] tracking-wide">{s.magic}</td>
                  <td className="px-4 py-3.5 font-mono-d text-[11px] uppercase tracking-wider">{s.cat}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[14px] text-[var(--ink-3)]">
                    No signature matches that search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/* ==================== 06.1 FIELD GUIDES PANEL ==================== */
export function GuidesPage({ navigate, embedded = false }: { navigate: NavFn; embedded?: boolean }) {
  const [open, setOpen] = useState<Guide | null>(null);
  const [originX, setOriginX] = useState(0);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [open]);

  if (open) {
    return (
      <article
        key={open.slug}
        className="mx-auto max-w-[760px] pb-24 pt-12 sm:pt-16"
        style={{ transformOrigin: `${originX}px 0px` }}
      >
        <button
          type="button"
          onClick={() => setOpen(null)}
          className="inline-flex items-center gap-2 font-mono-d text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-ink)] hover:underline hover:underline-offset-4"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> All guides
        </button>
        <p className="guide-hero mt-10 font-mono-d text-[11px] uppercase tracking-[0.22em] text-[var(--ink-3)]">
          {open.no} · Field notes · {open.read} read
        </p>
        <h1
          className="font-serif-d guide-hero mt-4 text-[clamp(2.5rem,6.5vw,4.4rem)] font-bold leading-[1.0] tracking-[-0.02em]"
          style={{ animationDelay: "60ms" }}
        >
          {open.title}
        </h1>
        <p
          className="font-serif-d guide-hero mt-6 text-[clamp(1.2rem,2.6vw,1.5rem)] font-light italic leading-[1.5] text-[var(--ink-2)]"
          style={{ animationDelay: "130ms" }}
        >
          {open.dek}
        </p>
        <div className="ruler-x mt-10 h-[7px]" aria-hidden="true" />
        {open.sections.map(([head, body], i) => (
          <section key={head} className="mt-12">
            <div className="flex items-baseline gap-4">
              <span className="font-mono-d text-[11px] font-semibold text-[var(--accent-ink)]">
                {String(i + 1).padStart(2, "0")}
              </span>
              <h2 className="font-serif-d text-[clamp(1.5rem,3.4vw,2rem)] font-bold leading-tight">{head}</h2>
            </div>
            <p className="mt-4 text-[16px] leading-[1.9] text-[var(--ink-2)]">{body}</p>
          </section>
        ))}
        <div className="mt-16 flex flex-wrap gap-3 border-t-2 border-[var(--ink)] pt-8">
          <button
            type="button"
            onClick={(e) => navigate("cleaner", e.currentTarget)}
            className="btn-fill bg-[var(--ink)] px-6 py-3.5 text-[13px] font-bold text-[var(--paper)]"
          >
            Open the Cleaner
          </button>
          <button
            type="button"
            onClick={() => setOpen(null)}
            className="btn-fill btn-ink border border-[var(--ink)] px-6 py-[13px] text-[13px] font-bold"
          >
            Back to guides
          </button>
        </div>
      </article>
    );
  }

  return (
    <div>
      {!embedded && (
        <PageHero
          num="06"
          kicker="Guides"
          title={
            <>
              Field <em className="italic">notes</em>
            </>
          }
          lede="Short, practical notes on magic bytes, camera EXIF, hidden PDF/DOCX layers and local markup inspection."
        />
      )}
      <section className="pb-24">
        <div className="grid gap-5 sm:grid-cols-2">
          {GUIDES.map((g, i) => (
            <button
              key={g.slug}
              type="button"
              data-fountain-item
              onClick={(e) => {
                setOriginX(e.clientX);
                setOpen(g);
              }}
              className="lift reveal group flex flex-col rounded-[24px] border border-[var(--line)] bg-[var(--surface)] p-8 text-left shadow-[var(--shadow-soft)]"
              style={{ "--d": `${(i % 2) * 70}ms` } as React.CSSProperties}
            >
              <span className="flex items-center justify-between">
                <span className="font-mono-d text-[11px] font-semibold text-[var(--accent-ink)]">{g.no}</span>
                <ArrowUpRight className="spec-arrow h-4 w-4 text-[var(--accent-ink)]" aria-hidden="true" />
              </span>
              <span className="font-serif-d mt-6 block text-[clamp(1.6rem,3.4vw,2.2rem)] font-bold leading-[1.08]">
                {g.title}
              </span>
              <span className="mt-3 block flex-1 text-[14.5px] leading-[1.75] text-[var(--ink-2)]">{g.dek}</span>
              <span className="mt-7 font-mono-d text-[11px] uppercase tracking-[0.16em] text-[var(--ink-3)]">
                {g.read} read
              </span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

/* ==================== 06.2 HOW IT WORKS & LIMITS PANEL ==================== */
export function HowItWorksPage({ navigate, embedded = false }: { navigate: NavFn; embedded?: boolean }) {
  const [faq, setFaq] = useState(0);

  return (
    <div>
      {!embedded && (
        <PageHero
          num="06"
          kicker="Architecture & Limits"
          title={
            <>
              How MetScar <em className="italic">works</em>
            </>
          }
          lede="A pure Rust engine compiled to WebAssembly runs inside a dedicated browser Web Worker. Nothing is uploaded, stored, or hidden."
        />
      )}

      <section className={embedded ? "pb-16" : "border-t border-[var(--line-strong)] py-16"}>
        <SectionHead
          no="07.1"
          kicker="Pipeline"
          title={
            <>
              Four steps, <em className="italic">fail-closed</em>
            </>
          }
        />
        <div className="mt-10 grid gap-px overflow-hidden rounded-[24px] border border-[var(--line-strong)] bg-[var(--line-strong)] md:grid-cols-2 lg:grid-cols-4">
          {[
            [
              "01",
              "Detect by bytes",
              "Identifies JPEG, PNG, PDF, DOCX, audio (MP3/M4A/WAV/FLAC/OGG), video (MP4/MOV/WebM/MKV), and text strictly from content magic bytes and warns whenever the filename disagrees.",
            ],
            [
              "02",
              "Full File X-Ray",
              "Maps every segment, chunk, PDF object, ZIP entry, audio tag, and video box — flagging GPS, author names, serials, thumbnails, trailing bytes, 3 Tr invisible text and hidden Word runs.",
            ],
            [
              "03",
              "Clean or edit a copy",
              "Strips metadata losslessly across images, audio, and video (with stco/co64 & EBML Void offset preservation), deep-sanitizes PDFs, cleans DOCX with 1980-01-01 timestamps, or writes opt-in edits to name.edited.ext.",
            ],
            [
              "04",
              "Re-scan & prove",
              "Parses every output from scratch before offering name.clean.ext. Any surviving removable risk or error blocks download.",
            ],
          ].map(([num, title, body]) => (
            <article key={num} data-fountain-item className="reveal group bg-[var(--surface)] p-7 transition-colors hover:bg-[var(--paper-2)]">
              <span className="font-serif-d text-[52px] font-light leading-none text-[var(--ink-3)] transition-colors group-hover:text-[var(--vermilion)]">
                {num}
              </span>
              <h3 className="font-serif-d mt-5 text-[22px] font-bold leading-tight">{title}</h3>
              <p className="mt-3 text-[13.5px] leading-[1.75] text-[var(--ink-2)]">{body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="py-12">
        <div data-fountain-item className="reveal mb-8">
          <Label>07.2 — Scope &amp; transparency</Label>
          <h2 className="font-serif-d mt-3 text-[clamp(2rem,4.6vw,3.2rem)] font-bold leading-[1.04]">
            Honest limits — what MetScar <em className="italic">cannot</em> do
          </h2>
        </div>
        <div className="grid gap-px overflow-hidden rounded-[24px] border border-[var(--line-strong)] bg-[var(--line-strong)] md:grid-cols-2">
          <div data-fountain-item className="bg-[var(--surface)] p-8 sm:p-10">
            <Label>What MetScar does</Label>
            <ul className="mt-6 space-y-4">
              {[
                "Inspects, cleans, and edits 12 formats (JPEG, PNG, PDF, DOCX, MP3, M4A, WAV, FLAC, OGG, MP4/MOV/M4V, WebM/MKV, TXT) completely offline in Rust WebAssembly",
                "Strips removable metadata into a fresh download named name.clean.ext without touching originals",
                "Preserves ICC colour profiles, existing image orientation, and Kannada/Indic U+200C & U+200D text joiners",
                "Refuses encrypted and digitally signed PDFs instead of breaking signatures",
                "Re-scans every cleaned output before enabling download",
                "Audits pasted HTML markup locally with DOMParser (zero fetches)",
                "Audits pasted prose offline in Rust Wasm for direct AI patterns, AI-humanizer cadence, and hidden LLM Unicode",
              ].map((item) => (
                <li key={item} className="flex gap-3 text-[14.5px] leading-relaxed">
                  <Check className="mt-1 h-4 w-4 shrink-0 text-[var(--good)]" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
          <div data-fountain-item className="fine-grid bg-[var(--dark)] p-8 text-[var(--cream)] sm:p-10">
            <Label light>Honest boundaries</Label>
            <ul className="mt-6 space-y-4">
              {[
                "Known fields only — PASS means \"No known risky fields found by MetScar\", not absolute invisibility",
                "Visible faces, IDs, street signs, watermarks, camera sensor noise and writing style remain untouched",
                "Stripping C2PA Content Credentials removes cryptographic provenance proof alongside signer claims",
                "PDF attachments, annotations, form values, JS and embedded image metadata are flagged as remaining risks",
                "Cleaning a local copy cannot un-send copies already shared to messaging apps or cloud drives",
                "Zero uploads, zero cookies, zero browser storage, zero tracking",
                "AI Audit reports heuristic writing & humanizer signals only — never claiming cryptographic proof of authorship",
              ].map((item) => (
                <li key={item} className="flex gap-3 text-[14.5px] leading-relaxed text-[var(--cream)]/85">
                  <X className="mt-1 h-4 w-4 shrink-0 text-[var(--vermilion)]" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="grid gap-10 py-16 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <SectionHead
            no="07.3"
            kicker="Questions"
            title={
              <>
                Limits, stated <em className="italic">plainly</em>
              </>
            }
          />
        </div>
        <div className="lg:col-span-8">
          <Faq items={FAQ_ITEMS} open={faq} setOpen={setFaq} />
        </div>
      </section>

      <section className="pb-24 text-center">
        <p className="font-serif-d mx-auto max-w-[20ch] text-[clamp(2rem,5vw,3.4rem)] font-light leading-[1.1]">
          Read the bytes, <em className="italic text-[var(--accent-ink)]">verify the copy</em>.
        </p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            data-magnetic
            onClick={(e) => navigate("inspect", e.currentTarget)}
            className="btn-fill bg-[var(--ink)] px-7 py-4 text-[13.5px] font-bold text-[var(--paper)]"
          >
            Inspect a file
          </button>
          <button
            type="button"
            onClick={(e) => navigate("cleaner", e.currentTarget)}
            className="btn-fill btn-ink border border-[var(--ink)] px-7 py-[15px] text-[13.5px] font-bold"
          >
            Open Cleaner
          </button>
        </div>
      </section>
    </div>
  );
}
