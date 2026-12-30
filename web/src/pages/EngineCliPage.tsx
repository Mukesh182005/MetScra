import { ArrowUpRight, Check } from "lucide-react";
import { CodeBlock, Label } from "../components/EditorialUI";
import type { Page } from "../lib/editorial";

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
      [
        "FILE",
        "path",
        "required",
        "Input JPEG, PNG, PDF, DOCX, audio (MP3/M4A/WAV/FLAC/OGG), video (MP4/MOV/WebM/MKV), or plain-text file (up to 50 MB).",
      ],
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
      [
        "--out DIR",
        "directory",
        "optional",
        "Destination directory for the new cleaned copy (never overwrites existing files).",
      ],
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
      <div className="table-frame mt-7 overflow-x-auto border border-[var(--line-strong)] bg-[var(--surface)]">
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
              WebAssembly for your browser and to{" "}
              <code className="font-mono-d text-[13px] text-[var(--cream)]">metscar-cli</code> for command-line
              verification.
            </p>
          </div>
        </div>
      </section>

      <div className="grid gap-12 py-16 lg:grid-cols-12 lg:py-20">
        <aside className="lg:col-span-3">
          <div className="lg:sticky" style={{ top: "calc(var(--safe-area-inset-top) + 110px)" }}>
            <div data-fountain-item>
              <Label>Contents</Label>
              <nav
                aria-label="Engine and CLI contents"
                className="mt-4 flex flex-wrap gap-x-5 gap-y-2 lg:flex-col lg:gap-y-0"
              >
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
            <div
              data-fountain-item
              className="mt-8 hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 lg:block"
            >
              <Label>Programmatic APIs</Label>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-2)]">
                All Wasm, Worker, and Rust programmatic APIs and JSON schemas live exclusively on the dedicated API
                page.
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
                [
                  "crates/metscar-wasm",
                  "WebAssembly build running inside an isolated browser Web Worker with 30s timeout.",
                ],
                [
                  "crates/metscar-cli",
                  "Native CLI binary independently verified by Python (ExifTool, pikepdf, Pillow, python-docx, mutagen).",
                ],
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
            <div
              data-fountain-item
              className="table-frame mt-7 overflow-x-auto border border-[var(--line-strong)] bg-[var(--surface)]"
            >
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
                    [
                      "PASS_WITH_WARNINGS",
                      "Allowed · Exit 0",
                      "All removable risks stripped; review non-removable remaining risks.",
                    ],
                    [
                      "FAIL",
                      "Blocked · Exit 1",
                      "A removable medium/high risk survived re-scan or unexpected metadata appeared.",
                    ],
                    [
                      "ERROR",
                      "Blocked · Exit 2",
                      "Encrypted/signed PDF, corrupt input, >50 MB, timeout, or parser failure.",
                    ],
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
            <h2 data-fountain-item className="font-serif-d text-[clamp(1.9rem,4vw,2.8rem)] font-bold leading-tight">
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

export default EngineCliPage;
