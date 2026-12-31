<div align="center">

<a href="https://metscar.mukeshmukki.tech/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/hero-light.svg" />
    <img alt="MetScar — Inspect, clean, edit, and verify file metadata without uploading your files" src="docs/assets/readme/hero-light.svg" width="100%" />
  </picture>
</a>

<br /><br />

<a href="https://metscar.mukeshmukki.tech/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/cta-live-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/cta-live-light.svg" />
    <img alt="Launch MetScar Live Web App — https://metscar.mukeshmukki.tech/" src="docs/assets/readme/cta-live-light.svg" width="600" />
  </picture>
</a>

<br />

<p>
  <strong>MetScar</strong> inspects, cleans, edits, and verifies metadata across <strong>12 file formats</strong>, audits local HTML markup, and analyzes AI-written or AI-humanized prose — running locally through a pure Rust core compiled to WebAssembly and a native CLI. Files never leave your device, originals are never modified, and every output is re-parsed from scratch before download is offered.
</p>

<p>
  <a href="https://metscar.mukeshmukki.tech/"><strong>Live App</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Mukesh182005/MetScra/releases/tag/v0.1.0"><strong>Download v0.1.0</strong></a>
  &nbsp;·&nbsp;
  <a href="#02--highlights"><strong>Explore Features</strong></a>
  &nbsp;·&nbsp;
  <a href="#11--cli-quick-start"><strong>CLI Quick Start</strong></a>
  &nbsp;·&nbsp;
  <a href="#08--architecture"><strong>Architecture</strong></a>
  &nbsp;·&nbsp;
  <a href="#09--privacy-security--honest-limits"><strong>Security</strong></a>
  &nbsp;·&nbsp;
  <a href="#13--build-from-source"><strong>Build &amp; Docs</strong></a>
</p>

</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/divider-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/divider-light.svg" />
    <img alt="" src="docs/assets/readme/divider-light.svg" width="100%" />
  </picture>
</p>

> **Live app & release:** Use MetScar directly at **[metscar.mukeshmukki.tech](https://metscar.mukeshmukki.tech/)** (hosted on Cloudflare Workers Static Assets; files never leave your browser), or download [`v0.1.0`](https://github.com/Mukesh182005/MetScra/releases/tag/v0.1.0) (commit `f9e08ee`) for the native Windows/Linux CLI and self-hostable `metscar-web-dist-v0.1.0.tar.gz` bundle. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for deployment details.

---

## 01 — Why MetScar

Everyday files carry more than what appears on screen: camera serial numbers, GPS coordinates, author names, revision histories, embedded thumbnails, trailing bytes, hidden PDF layers, and AI generator prompts.

Most web cleaners ask you to upload those files to a remote server and trust that the server deleted both the metadata and the upload. MetScar takes the opposite approach:

- **Local execution only** — The same pure Rust engine (`metscar-core`) runs inside an isolated browser Web Worker via WebAssembly or as a native CLI binary. No backend server, no database, no login, and no file uploads.
- **Originals stay untouched** — Cleaning writes a new copy (`name.clean.<ext>` or `name.sanitized.pdf`); opt-in editing writes `name.edited.<ext>`. In the CLI, output files are created with `create_new` so existing files are never overwritten.
- **Zero-addition cleaning invariant** — Cleaners only remove metadata (preserving image orientation, ICC colour profiles, raw audio frames, and video media streams). Explicit metadata editing lives strictly in a separate opt-in `edit()` path.
- **Fail-closed verification** — Every cleaned or edited output is parsed again from scratch. Output is offered **only** on `PASS` or `PASS_WITH_WARNINGS`. Any parser error, panic, timeout, or surviving removable risk blocks output (`FAIL` or `ERROR`).
- **Honest reporting** — `PASS` never claims a file is "anonymous" or "safe". It reports: *"No known risky fields found by MetScar"*.

---

## 02 — Highlights

| Capability | What It Does |
|---|---|
| **File X-Ray Inspection** | Detects real file types from magic bytes, computes SHA-256 and 16-byte headers, maps internal container trees, and grades every finding as `high`, `medium`, or `low` risk. |
| **Lossless Metadata Cleaning** | Strips metadata without re-encoding pixels, audio frames, or video streams while preserving image orientation and ICC colour profiles. |
| **Explicit Opt-In Metadata Editing** | Writes user-chosen fields (or clears specific fields) into a verified `name.edited.<ext>` copy, strictly isolated from the zero-addition cleaner. |
| **Offline HTML Markup Scraper** | Parses pasted or local HTML via the browser's `DOMParser` (2 MiB cap, zero network fetches) to audit SEO, Open Graph, Twitter Cards, JSON-LD, headings, and completeness. |
| **AI-Pattern Audit & Rewriter** | Scores prose offline in Rust/WASM for direct AI vocabulary, AI-humanizer crutches, contrastive cadence, burstiness/rhythm tells, and hidden LLM Unicode with deterministic rewrites and word-level diffs. |
| **Independent Verification** | Every output is re-scanned by `metscar-core` before release, and the repository includes an independent Python verifier (`ExifTool`, `pikepdf`, `Pillow`, `python-docx`, `mutagen`) for synthetic planted-value testing. |

---

## 03 — Website Experience

MetScar's offline web application (`web/`) is a route-split React 19 + TypeScript + Tailwind CSS v4 SPA using hash routing (`#/inspect`, `#/cleaner`, `#/scraper`, `#/tools`, `#/api`, `#/engine`, `#/guides`) with zero external requests and zero browser storage.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/suites-map-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/suites-map-light.svg" />
    <img alt="MetScar 8-route navigation bar and 6-suite 21-option Tools workspace blueprint" src="docs/assets/readme/suites-map-light.svg" width="100%" />
  </picture>
</p>

| Route | Purpose | Primary Actions & Outputs | Safety & Privacy Behavior |
|---|---|---|---|
| **00 Home** (`#/`) | Instrument overview, dropzone entry, format strip, and workspace directory. | Drop a file (up to 50 MiB), jump into any tool suite, or inspect engine guarantees. | Lazy WASM loading: zero `.wasm` or Web Worker fetches until you interact with a file or route that needs the engine. |
| **01 Inspect** (`#/inspect`) | Full File X-Ray without modifying bytes. | Load a local file or built-in synthetic specimen; review risk-ranked findings, SHA-256, magic hex, container structure tree, and JSON export. | Read-only in memory; detects format from content bytes and warns on extension mismatch. |
| **02 Cleaner** (`#/cleaner`) | Strip metadata and verify the cleaned copy. | Review findings, run full clean (or tick specific items for plain text), inspect before/after diff, and download `name.clean.<ext>`. | Re-parses output from scratch; blocks download on `FAIL` or `ERROR`; keeps originals untouched. |
| **03 Scraper** (`#/scraper`) | Local HTML metadata & social-card auditor. | Paste HTML or load the built-in sample; inspect title, description, canonical, robots, viewport, OG/Twitter tags, JSON-LD, headings, and 0–100 completeness score. | Uses local `DOMParser` only (2 MiB cap, zero outbound `fetch()`); renders values as inert text; validates URL context against SSRF/private IP ranges. |
| **04 Tools** (`#/tools`) | Unified **6-suite / 21-option** workspace sharing the in-memory file across options. | Switch between **Image** (5), **PDF** (4, including 8-toggle Sanitize PDF), **Docs** (3), **Video** (3), **Audio** (3), and **Text & AI** (3) tools. | Loaded file stays strictly in React memory; switching suites/options never persists data to `localStorage` or cookies. |
| **05 API** (`#/api`) | Complete internal API reference for WASM, Web Worker client, and Rust core. | Browse signatures, parameter tables, JSON schemas, and copy-ready WASM / Worker / Rust snippets for `inspect`, `clean`, `edit`, `audit_ai_text`, and `clean_ai_text`. | Static offline documentation; no live remote endpoints or API keys required. |
| **06 Engine & CLI** (`#/engine`) | Runtime telemetry, WebAssembly worker status, and CLI command reference. | Inspect live WASM engine version, retry worker startup if needed, and copy exact `metscar-cli` commands and exit codes. | Displays worker isolation details (30s timeout, automatic crash respawn, zero external calls). |
| **07 Guides & Docs** (`#/docs`) | Field Guides, How It Works, and searchable Magic-Byte Signature Index. | Read format hygiene guides, honest limits, and filter the indexed signature table by category or magic hex. | Pre-indexed search (`useDeferredValue`, zero per-keystroke RegExp allocation); no external links required to read docs. |

---

## 04 — Interaction & Motion Design

Motion in MetScar is engineered to communicate **origin, progress, and placement** — never decorative noise. Animations animate compositor-friendly `transform` and `opacity` properties, clean up layers after completion, and honor `prefers-reduced-motion: reduce`.

| Interaction | Implemented Behavior |
|---|---|
| **Fountain Placement Transition** | Clicking a nav link or CTA captures its center via `getBoundingClientRect()`, emits minimal concentric nozzle rings and an organic canvas wave, collapses outgoing blocks toward the source, and arcs incoming `[data-fountain-item]` elements into reading-order placement via the Web Animations API. |
| **Directional Day / Night Wavy Ripple** | The top-right theme switch moves its sun/moon knob along an S-curve hill-and-valley path while a 96-point wavy `clip-path` wave expands outward from top-right to bottom-left (`Night -> Day`) and retreats in reverse from bottom-left back into top-right (`Day -> Night`). |
| **Tap Pill Glide & Toggle Squash** | Shared segmented tabs (`GlideTabs`) glide a single indicator pill between options with subtle stretch/squash motion. |
| **Search Expand** | The Signatures index search input smoothly expands on focus or active query and collapses cleanly on `Escape` or blur. |
| **Skeleton Handoff** | Lazy-loaded route chunks transition through a structured editorial skeleton fallback (`RouteSkeletonFallback`) without blank flashes, paired with `RouteErrorBoundary` retry states. |
| **Origin-Aware Transitions** | Table row expansions and detail panels animate from the pointer's horizontal click origin (`transform-origin`). |
| **Magnetic Button, Velocity Tilt & Liquid Buttons** | Primary interactive controls respond with subtle pointer-tracked magnetic pull, velocity-sensitive tilt, and tactile press feedback. |
| **Button to Progress** | Long-running file and audit actions morph cleanly into progress states while the Web Worker executes off the main thread. |
| **Reduced-Motion Support** | When `prefers-reduced-motion: reduce` is enabled, the S-curve ripple falls back to a 180 ms crossfade and fountain/parallax motion is bypassed cleanly. |

---

## 05 — Core Capabilities

### 05.1 Inspect (File X-Ray)
- **Input:** Raw file bytes (up to 50 MiB) plus filename (used solely for extension-mismatch warnings).
- **Output:** JSON `Report` containing detected `file_type`, `size`, risk-ranked `before[]` findings (`category`, `field`, `value`, `risk`, `removable`, `location`, `explanation`), `details_before` (SHA-256, 16-byte magic hex, summary pairs, content sections, and container structure nodes), `warnings[]`, and `errors[]`.
- **Safety:** Never mutates input bytes; checks magic bytes first with an 8 KiB fast binary pre-check before full text validation.

### 05.2 Clean & Sanitize
- **Input:** Raw file bytes + `CleanOptions` (`mode`: `all_metadata`, `exif_only`, `ai_metadata_only`, or `pdf_sanitize` with 8 granular toggles; `approved_ids` for plain text; `remove_joiners` defaulting to `false`).
- **Output:** Verified cleaned copy (`name.clean.<ext>` or `name.sanitized.pdf`) paired with full before/after `Report` and `Status`.
- **Safety:** Never adds metadata; preserves image orientation, ICC colour profiles, raw audio frames, and video media streams. Refuses encrypted or digitally signed PDFs.

### 05.3 Explicit Metadata Edit
- **Input:** Raw file bytes + `MetadataEditPatch` (`fields`, `custom_fields`, `strip_other_tags`, `strip_cover_art`).
- **Output:** Verified new copy (`name.edited.<ext>`) re-parsed from scratch.
- **Safety:** Strictly separated from `clean()`; empty field strings clear values cleanly; unsupported formats (such as plain text) return `ERROR` rather than silently succeeding.

### 05.4 Local HTML Markup Scraper (`03 Scraper`)
- **Input:** Pasted HTML markup (up to 2 MiB) and optional URL context.
- **Output:** Extracted `<title>`, meta description, canonical, robots, charset, viewport, favicon, `lang`, Open Graph tags, Twitter Card tags, JSON-LD types/counts, heading hierarchy, resource counts, and a 0–100 completeness rubric.
- **Safety:** Runs strictly via local `DOMParser` with zero network requests, inert text-only rendering (XSS-safe), and strict URL validation rejecting non-`http(s)` schemes, credentials, `localhost`/`.local`, and private/loopback/link-local/cloud-metadata IPv4 & IPv6 ranges.

### 05.5 Offline AI & Humanizer Audit + Pattern Changer
- **Input:** UTF-8 prose (up to 2 MiB).
- **Output:** `AiAuditReport` (`ai_score`, `humanizer_score`, `flagged_word_pct`, `flagged_sentence_pct`, `level`, sentence map, metrics including burstiness CV, rhythm oscillation, em-dash density, and hidden LLM Unicode count) plus `AiCleanOutcome` with deterministic plain-English rewrites (95+ phrase rules, contrastive cadence rewriter, humanizer-crutch stripper), change log, word-level diff, and automatic second-pass re-audit.
- **Limitation:** Heuristic signal analysis only — never cryptographic proof of human or AI authorship.

### 05.6 Mandatory Fail-Closed Verification
- Every `clean()` and `edit()` call re-parses the output bytes from scratch and enforces:
  - **`PASS`**: Zero removable medium/high-risk fields, zero warnings, zero unexpected added metadata. Download offered.
  - **`PASS_WITH_WARNINGS`**: Removable risky fields removed, but non-removable risks or warnings remain (e.g., DOCX comments, unstripped PDF attachments, C2PA provenance loss, or unticked text findings). Download offered with warnings displayed.
  - **`FAIL`**: One or more removable medium/high-risk fields survived, or verification checks failed. Download blocked.
  - **`ERROR`**: Unsupported, encrypted, signed, corrupt, oversized (>50 MiB), panic, timeout, or verification failure. Download blocked; an error can never become `PASS`.

---

## 06 — Supported Formats

Detection is performed **strictly from content magic bytes**, never from file extensions. If a renamed file's extension disagrees with its real content (for example, a JPEG renamed to `.png`), MetScar detects the true format and emits an extension-mismatch warning.

| Format Group | Detect | Inspect | Clean | Edit | Verify | Key Details & Limitations |
|---|:---:|:---:|:---:|:---:|:---:|---|
| **JPEG** (`.jpg`, `.jpeg`) | Yes | Yes | Yes | Yes | Yes | Strips EXIF, XMP/Extended XMP, IPTC, COM, thumbnails, APP2 MPF, APP11 C2PA, AI tags, trailing bytes after EOI (`all_metadata`, `exif_only`, `ai_metadata_only`). Lossless pixels; preserves ICC & orientation. |
| **PNG** (`.png`) | Yes | Yes | Yes | Yes | Yes | Strips `tEXt`, `zTXt`, `iTXt`, `eXIf`, `tIME`, C2PA, AI prompt chunks (Stable Diffusion/ComfyUI/Midjourney), unknown ancillary chunks, trailing bytes after `IEND`. Preserves display chunks, APNG, ICC & orientation. |
| **PDF** (`.pdf`) | Yes | Yes | Yes | Yes | Yes | Strips `/Info`, `/ID`, `/PieceInfo`, XMP, unused objects, trailing bytes; `pdf_sanitize` adds 8 toggles (JS, attachments, annotations, forms, thumbnails, embedded JPEG EXIF). **Refuses encrypted and digitally signed PDFs.** |
| **DOCX** (`.docx`) | Yes | Yes | Yes | Yes | Yes | Empties `docProps/core`, `app`, `custom.xml`, removes thumbnails, cleans embedded JPEG/PNG in `word/media/`, resets ZIP timestamps to `1980-01-01`. Reports comments, tracked changes, `w:rsid*`, macros & links as remaining risks. |
| **MP3** (`.mp3`) | Yes | Yes | Yes | Yes | Yes | Losslessly strips ID3v1/v2 & APE tags and cover art; opt-in tag editor. Raw audio frames remain bit-identical. |
| **M4A** (`.m4a`) | Yes | Yes | Yes | Yes | Yes | Losslessly strips `ilst` metadata atoms & cover art; opt-in tag editor. Raw audio streams remain bit-identical. |
| **WAV** (`.wav`) | Yes | Yes | Yes | Yes | Yes | Losslessly strips RIFF `INFO`, `bext`, `iXML`, `_PMX` chunks; opt-in tag editor. Raw PCM samples remain bit-identical. |
| **FLAC** (`.flac`) | Yes | Yes | Yes | Yes | Yes | Losslessly strips Vorbis Comments & `PICTURE` blocks; opt-in tag editor. Audio frames remain bit-identical. |
| **OGG / Opus** (`.ogg`, `.opus`) | Yes | Yes | Yes | Yes | Yes | Losslessly strips Vorbis Comments; opt-in tag editor. Audio packets remain bit-identical. |
| **MP4 / MOV / M4V** | Yes | Yes | Yes | Yes | Yes | Strips `udta`/`meta`/`uuid` (XMP & GPS `©xyz`), zeroes `mvhd`/`tkhd`/`mdhd` timestamps, recalculates `stco`/`co64` offsets exactly; opt-in tag editor. Zero re-encoding (`mdat` untouched). |
| **WebM / MKV** | Yes | Yes | Yes | Yes | Yes | Overwrites EBML `Info`, `Tags`, and `Attachments` in-place with exact-length `Void` (`0xEC`) so `Cluster`/`Cue` offsets never shift; opt-in tag editor. Zero re-encoding. |
| **Plain Text** (`.txt`) | Yes | Yes | Yes | No | Yes | Flags emails, Indian/global phone numbers, and invisible/bidi characters with line/column coordinates. Removes **only** user-approved IDs; preserves encoding, line endings, and `U+200C`/`U+200D` joiners by default. |

---

## 07 — How MetScar Works

Every file flows through the same fail-closed pipeline in both the browser WebAssembly worker and the native CLI:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/workflow-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/workflow-light.svg" />
    <img alt="MetScar fail-closed workflow from file selection and magic-byte detection through cleaning, re-scan, and PASS/FAIL download gate" src="docs/assets/readme/workflow-light.svg" width="100%" />
  </picture>
</p>

1. **Select & bound** — Input bytes are checked against the 50 MiB hard limit (`MAX_FILE_BYTES`) before parsing begins.
2. **Detect by content** — Magic bytes identify one of the 12 format groups; extension mismatches add a warning without trusting the extension.
3. **Inspect & grade** — All discoverable metadata, structure nodes, and hashes are extracted and graded (`high`, `medium`, `low`).
4. **Clean or edit into a new buffer** — The engine builds a brand-new output buffer without mutating the input bytes.
5. **Second-pass re-scan** — The output buffer is parsed again from scratch and checked against the zero-addition invariant (for `clean`).
6. **Fail-closed gate** — Bytes are returned **only** when the final status is `PASS` or `PASS_WITH_WARNINGS`. Any `FAIL` or `ERROR` discards the output buffer (`None` / `undefined`).

---

## 08 — Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/architecture-light.svg" />
    <img alt="MetScar system architecture across browser WebAssembly runtime, pure Rust core, native CLI, and independent Python verifier" src="docs/assets/readme/architecture-light.svg" width="100%" />
  </picture>
</p>

- **`crates/metscar-core`** — Pure Rust (`#![forbid(unsafe_code)]`, `unwrap_used = "deny"`, `expect_used = "deny"`, `panic = "deny"`, `indexing_slicing = "deny"`). Zero filesystem or network access: bytes in, bytes and `Report` out.
- **`crates/metscar-wasm`** — Thin `wasm-bindgen` bridge exposing `inspect`, `inspect_with_options`, `clean`, `edit`, `audit_ai_text`, `clean_ai_text`, and `version`. `CleanResult::take_output(&mut self)` moves the `Vec<u8>` out without an extra Rust clone.
- **`web/src/worker/`** — Isolated Dedicated Web Worker running the WASM module off the main thread with a DedicatedWorker origin guard (`ev.origin !== "" && ev.origin !== self.location.origin`), strict message validation (`parseWorkerRequest`), ownership-aware `ArrayBuffer` transfer (`toTransferableArrayBuffer`), a 30-second timeout, and automatic worker respawn on crash or timeout.
- **`web/`** — Route-split React 19 + TypeScript + Tailwind CSS v4 frontend with self-hosted SIL OFL 1.1 Latin WOFF2 fonts (`Archivo`, `Fraunces`, `IBM Plex Mono`) and strict Cloudflare Pages `_headers`.
- **`crates/metscar-cli`** — Native CLI wrapper over `metscar-core` with `panic::catch_unwind`, `create_new` overwrite protection, and basename-redacted error paths.
- **`verify/`** — Development-only Python `pytest` suite that plants synthetic values (`TEST_AUTHOR`, GPS `10 N 20 E`, `SN-TEST-0001`) and independently checks CLI outputs using `ExifTool`, `pikepdf`, `Pillow`, `python-docx`, and `mutagen`.

---

## 09 — Privacy, Security & Honest Limits

### Verified Security Controls
- **Zero uploads & zero network calls** — Core inspection, cleaning, editing, HTML scraping, and AI auditing run 100% locally. Production CSP enforces `default-src 'self'` and `connect-src 'self'`.
- **Zero browser persistence** — No cookies, no `localStorage`, no `sessionStorage`, no IndexedDB, and no analytics. Closing or refreshing the tab clears all session data from memory.
- **Memory safety & parser limits** — `#![forbid(unsafe_code)]` across all workspace crates; hard limits of **50 MiB** per file, **2 MiB** for AI text and HTML scraper, **32,768 px / 100 MP** image dimensions, **4 MiB** PNG metadata decompression cap, **50,000 PDF objects / 2,000 pages**, **8,192** audio/video chunks, and DOCX ZIP bomb/traversal guards (**>2,000 entries**, **>200 MiB uncompressed**, **>100:1 ratio**, rejecting `..`, absolute paths, backslashes, duplicate names, and encrypted entries).
- **Safe CLI writes** — Output files are created with `OpenOptions::create_new(true)` and cross-platform filename sanitization (`safe_output_path`), preventing overwrites and path escapes.
- **XSS & SSRF defenses** — File-derived and scraped HTML values are never rendered via `innerHTML` or `dangerouslySetInnerHTML`; URL context validation blocks private, loopback, link-local, multicast, and cloud-metadata IP ranges.

### Honest Limits
MetScar does not make absolute security or anonymity claims:

1. **`PASS` does not mean a file is anonymous.** It means *"No known risky fields found by MetScar"*. Verification uses the same parsers as inspection; proprietary or unknown structures outside supported parsers cannot be seen or reported.
2. **Visible and audible content is untouched.** Faces, landmarks, reflections, licence plates, visible text, pixel-level watermarks (such as SynthID), acoustic watermarks, camera sensor noise (PRNU), and writing style remain unchanged.
3. **PDF redaction is out of scope.** Visual black boxes do not remove underlying PDF text operators; use a dedicated redaction tool for sensitive document text.
4. **C2PA provenance trade-off.** Removing C2PA Content Credentials strips signer/tool metadata and breaks cryptographic provenance (reported as a warning).
5. **AI Audit is heuristic, not proof.** It flags statistical and lexical patterns, not cryptographic authorship.
6. **Already-shared copies are unaffected.** Cleaning a local copy does not affect copies already uploaded to external services or cloud backups.

See [SECURITY.md](SECURITY.md) for scope and private vulnerability reporting.

---

## 10 — Download `v0.1.0`

All release artifacts for **`v0.1.0`** are published on the [GitHub Release page](https://github.com/Mukesh182005/MetScra/releases/tag/v0.1.0) with deterministic `SHA256SUMS.txt` and GitHub build provenance attestations.

| Release Asset | Size | Who Should Download It |
|---|---:|---|
| `metscar-cli-v0.1.0-x86_64-pc-windows-msvc.zip` | 2.18 MB | **Windows users** running `metscar-cli.exe` locally from PowerShell or Command Prompt. |
| `metscar-cli-v0.1.0-x86_64-unknown-linux-gnu.tar.gz` | 2.39 MB | **Linux users** running `metscar-cli` locally on x86_64 Linux. |
| `metscar-web-dist-v0.1.0.tar.gz` | 1.96 MB | **Self-hosters & developers** serving the prebuilt static offline web app (`index.html`, assets, fonts, `.wasm`, `_headers`). |
| `metscar-wasm-v0.1.0.wasm` | 4.12 MB | **Auditors & integrators** inspecting the standalone release WebAssembly binary. |
| `metscar-v0.1.0-sbom.cdx.json` | 427 KB | **Security & compliance reviewers** auditing the CycloneDX Software Bill of Materials. |
| `SHA256SUMS.txt` | 512 B | **Everyone** verifying integrity of downloaded release artifacts before execution. |

---

## 11 — CLI Quick Start

### Extract & Check Version

**Windows (PowerShell):**
```powershell
Expand-Archive .\metscar-cli-v0.1.0-x86_64-pc-windows-msvc.zip -DestinationPath .\metscar-cli
.\metscar-cli\metscar-cli.exe --version
# Expected output: metscar-cli 0.1.0
.\metscar-cli\metscar-cli.exe --help
```

**Linux (bash):**
```bash
tar -xzf metscar-cli-v0.1.0-x86_64-unknown-linux-gnu.tar.gz
./metscar-cli --version
# Expected output: metscar-cli 0.1.0
./metscar-cli --help
```

### Exact Commands & Examples

```bash
# Inspect a file (human-readable report; original untouched)
metscar-cli inspect sample-photo.jpg

# Inspect with machine-readable JSON output
metscar-cli inspect sample-photo.jpg --json

# Clean all metadata into a new verified copy (./cleaned/sample-photo.clean.jpg)
metscar-cli clean sample-photo.jpg --out ./cleaned

# Targeted clean modes: all (default), exif, ai, pdf-sanitize
metscar-cli clean sample-photo.png --mode ai --out ./cleaned
metscar-cli clean sample-doc.pdf --mode pdf-sanitize --out ./cleaned --json

# Plain text selective cleaning (removes only approved finding IDs)
metscar-cli clean notes.txt --approve f-0,f-2 --out ./cleaned
metscar-cli clean notes.txt --approve-all --remove-joiners --out ./cleaned

# Explicit opt-in metadata edit (writes ./edited/sample-photo.edited.png)
metscar-cli edit sample-photo.png --patch '{"strip_other_tags":true,"fields":{"title":"North Ridge","copyright":"2026"}}' --out ./edited --json
```

### Exit Codes & Write Safety

| Exit Code | Meaning |
|---|---|
| `0` | `PASS`, `PASS_WITH_WARNINGS`, or successful `inspect` / `--help` / `--version` (`-V`). |
| `1` | `FAIL` — removable risky metadata remained after cleaning, or verification check failed (no output written). |
| `2` | `ERROR` — unsupported, encrypted/signed PDF, corrupt, oversized (>50 MiB), panic, or I/O error (no output written). |
| `64` | Bad CLI usage or invalid flags. |

- **Overwrite protection:** Output files are opened with `create_new(true)`. If the target output file already exists, `metscar-cli` refuses to overwrite it and exits with an error.

---

## 12 — Verify Your Download

### 1. Check SHA-256 Checksums

**Windows (PowerShell):**
```powershell
Get-Content .\SHA256SUMS.txt | ForEach-Object {
  $expected, $file = $_ -split '\s+', 2
  $actual = (Get-FileHash -Algorithm SHA256 $file).Hash.ToLower()
  if ($actual -eq $expected.ToLower()) { "OK   $file" } else { "FAIL $file" }
}
```

**Linux (bash):**
```bash
sha256sum -c SHA256SUMS.txt
```

### 2. Verify GitHub Build Provenance Attestations

Using the [GitHub CLI (`gh`)](https://cli.github.com/):

```bash
gh attestation verify metscar-cli-v0.1.0-x86_64-pc-windows-msvc.zip --repo Mukesh182005/MetScra
gh attestation verify metscar-cli-v0.1.0-x86_64-unknown-linux-gnu.tar.gz --repo Mukesh182005/MetScra
gh attestation verify metscar-web-dist-v0.1.0.tar.gz --repo Mukesh182005/MetScra
gh attestation verify metscar-wasm-v0.1.0.wasm --repo Mukesh182005/MetScra
gh attestation verify metscar-v0.1.0-sbom.cdx.json --repo Mukesh182005/MetScra
```

The attached `metscar-v0.1.0-sbom.cdx.json` is a CycloneDX SBOM generated with `syft 1.58.0` in CI listing the exact workspace and dependency components shipped in the release.

---

## 13 — Build From Source

### Pinned Toolchains

| Tool | Pinned Version | Source of Truth |
|---|---|---|
| **Rust** (`minimal` + `rustfmt`, `clippy`, `wasm32-unknown-unknown`) | `1.101.0` | `rust-toolchain.toml` |
| **Node.js** | `22.12.0` (`>=22.12.0`) | `.nvmrc`, `web/package.json` |
| **npm** | `11.6.0` (`>=11.0.0`) | `web/package.json` |
| **Python** (dev verifier only) | `3.13.17` | `.python-version`, `verify/requirements.lock.txt` |
| **`wasm-pack` / `wasm-bindgen-cli` / Binaryen** | `0.15.2` / `0.2.131` / `version_130` | `.github/workflows/ci.yml` |
| **Playwright** | `1.66.1` | `web/package-lock.json` |
| **ExifTool** (dev verifier only) | `>= 12` | System package (logged in CI & pytest headers) |

### Local Build & Dev Server

```bash
# 1. Generate shared TypeScript bindings (ts-export feature) and run Rust tests
cargo test --workspace --all-features --locked

# 2. Install web dependencies from lockfile and compile WebAssembly into web/src/wasm/
cd web
npm ci
npm run wasm

# 3. Start the local dev server (binds to 127.0.0.1)
npm run dev

# Or build and preview the static production bundle (web/dist/)
npm run build
npm run preview
```

### Full Verification Suite (Mirrors CI)

```bash
# Rust format, clippy, tests, docs, and release build
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
cargo test --workspace --all-features --locked
RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps --locked
cargo build --workspace --release --locked

# WebAssembly, lint, typecheck, Vitest unit/WASM tests, Vite build, and Playwright offline E2E
cd web
npm ci
npm run wasm
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e

# Independent Python verifier (Pillow, ExifTool, pikepdf, python-docx, mutagen)
cd ../verify
python -m venv .venv
# Windows: .venv\Scripts\activate   |   macOS/Linux: source .venv/bin/activate
pip install -r requirements.lock.txt
pytest -v
```

<details>
<summary><strong>Static Hosting &amp; Security Headers Reference (<code>web/public/_headers</code>)</strong></summary>

`web/dist/` is a self-contained static bundle deployed to [https://metscar.mukeshmukki.tech/](https://metscar.mukeshmukki.tech/) requiring **zero environment variables**. Hash routing (`#/inspect`, `#/tools`, etc.) works without custom SPA rewrite rules. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the Cloudflare Workers Builds configuration.

```text
/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), magnetometer=(), gyroscope=(), accelerometer=(), browsing-topics=()
  Cross-Origin-Opener-Policy: same-origin

/
  Cache-Control: no-cache, must-revalidate

/index.html
  Cache-Control: no-cache, must-revalidate

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/fonts/*
  Cache-Control: public, max-age=31536000, immutable
```

</details>

---

## 14 — API & WebAssembly Bridge

> **Scope note:** MetScar's Rust, WASM, and Web Worker APIs are **internal workspace APIs** — there is currently no published `crates.io` or `npm` package.

The browser UI communicates exclusively with [`web/src/worker/client.ts`](web/src/worker/client.ts) (`EngineClient`), which manages a Dedicated Web Worker ([`web/src/worker/engine.worker.ts`](web/src/worker/engine.worker.ts)) calling [`crates/metscar-wasm/src/lib.rs`](crates/metscar-wasm/src/lib.rs).

| Operation | WASM Signature | Worker Method | Result / Output Model |
|---|---|---|---|
| **Inspect** | `inspect_with_options(bytes, fileName, optionsJson) -> string` | `client.inspect(file, options)` | JSON `Report` with `before[]`, `details_before`, `warnings[]`, `errors[]`. |
| **Clean** | `clean(bytes, fileName, optionsJson) -> CleanResult` | `client.clean(file, options)` | `{ report, outputBytes, outputName }`. `outputBytes` is non-null **only** on `PASS` or `PASS_WITH_WARNINGS`. |
| **Edit** | `edit(bytes, fileName, patchJson) -> CleanResult` | `client.edit(file, patch)` | `{ report, outputBytes, outputName }` (`name.edited.<ext>`). Re-scanned before return. |
| **AI Audit** | `audit_ai_text(text) -> string` | `client.auditAiText(text)` | JSON `AiAuditReport` with scores, metrics, sentence map, and findings. |
| **AI Clean** | `clean_ai_text(text, optionsJson) -> string` | `client.cleanAiText(text, options)` | JSON `AiCleanOutcome` with `cleaned_text`, `before`, `after`, `changes[]`, and `diff[]`. |

- **Worker resilience:** Requests enforce a 30-second timeout and automatically respawn the worker after any crash or timeout, turning failures into explicit `ERROR` reports.
- **Full interactive docs:** See [`web/src/pages/ApiPage.tsx`](web/src/pages/ApiPage.tsx) for full parameter tables and JSON schemas.
- **Shared types:** TypeScript definitions in `web/src/generated/` are generated from `crates/metscar-core` via the optional `ts-export` Cargo feature (`cargo test --workspace --all-features --locked`).

---

## 15 — Project Structure

```text
MetScra/
├── crates/
│   ├── metscar-core/       # Pure Rust engine: detection, 12-format inspect/clean/edit, AI audit, verification
│   ├── metscar-wasm/       # wasm-bindgen bridge compiled to WebAssembly for the browser Web Worker
│   └── metscar-cli/        # Native CLI binary (inspect, clean, edit, --version/-V, --help)
├── web/                    # Offline React 19 + TypeScript + Tailwind v4 SPA, Vitest, Playwright E2E, _headers
├── verify/                 # Dev-only Python pytest suite (ExifTool, pikepdf, Pillow, python-docx, mutagen)
├── docs/assets/readme/     # Local light/dark editorial SVG diagrams for this README
├── .github/workflows/      # SHA-pinned CI, Security & Supply Chain, CodeQL, and Release Provenance workflows
├── deny.toml               # cargo-deny policy (crates.io-only, 6-license allowlist, advisory & wildcard checks)
├── rust-toolchain.toml     # Pinned Rust 1.101.0 toolchain (rustfmt, clippy, wasm32-unknown-unknown)
├── CHANGELOG.md            # Release history (Keep a Changelog / SemVer)
├── SECURITY.md             # Security policy & private vulnerability reporting
├── THIRD_PARTY_NOTICES.md  # Open-source dependency & SIL OFL 1.1 typeface attributions
└── LICENSE                 # MIT License
```

---

## 16 — Quality & Supply Chain

`main` is protected by an active GitHub branch ruleset requiring pull requests, up-to-date branches, no force pushes, no deletions, and **12 required status checks** before merge. Release tags (`v*`) are protected against deletion and force-updates.

- **CI (`.github/workflows/ci.yml`):** `Rust Quality & Docs` (`fmt`, `clippy -D warnings`, `rustdoc -D warnings`), `Rust Tests & Release` on both `ubuntu-latest` and `windows-latest`, `WASM, Web & E2E` (including offline CSP verification), and `Python Verifier`.
- **Security & Supply Chain (`.github/workflows/security.yml`):** `Rust Policy & Audit` (`cargo-deny`, `cargo-audit`), `Web & Python Audit` (`npm audit`, `npm audit signatures`, `pip-audit`), `Secret Scan (Gitleaks)`, `PR Dependency Review`, and CycloneDX SBOM generation (`syft`).
- **Static Analysis (`.github/workflows/codeql.yml`):** CodeQL `security-extended` across `javascript-typescript`, `actions`, and `rust`.
- **Release Provenance (`.github/workflows/release.yml`):** Builds Linux/Windows CLI archives, `web/dist` archive, standalone `.wasm`, CycloneDX SBOM, `SHA256SUMS.txt`, and GitHub build provenance attestations (`actions/attest-build-provenance`).

---

## 17 — Current Status & Roadmap

- **Current release & live deployment:** [`v0.1.0`](https://github.com/Mukesh182005/MetScra/releases/tag/v0.1.0) is published and the offline web app is live at [https://metscar.mukeshmukki.tech/](https://metscar.mukeshmukki.tech/) via Cloudflare Workers Static Assets (see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)).
- **Planned:** Future format and tooling expansions will be tracked via [GitHub Issues](https://github.com/Mukesh182005/MetScra/issues) and documented in [CHANGELOG.md](CHANGELOG.md).

---

## 18 — Contributing

Contributions are welcome through pull requests against `main` (direct pushes to `main` are blocked by branch protection):

1. Fork or branch from `main` using a descriptive branch name (for example, `fix/jpeg-xmp-edge-case` or `docs/cli-examples`).
2. Follow repository standards: `cargo fmt`, `cargo clippy --workspace --all-targets --all-features --locked -- -D warnings`, `npm run lint`, and `npm run typecheck`. Workspace lints forbid `unsafe`, `unwrap()`, `expect()`, `panic!()`, and unchecked indexing in Rust crates.
3. For parser, cleaner, or security-sensitive changes, include regression tests using **synthetic generated fixtures only** (never commit personal files or real sensitive documents).
4. Open a pull request and ensure all **12 required status checks** pass before requesting review.
5. Report bugs or propose features in [GitHub Issues](https://github.com/Mukesh182005/MetScra/issues) (never report security vulnerabilities publicly).

---

## 19 — Security Reporting

**Do not open a public GitHub issue for security vulnerabilities.**

Use **GitHub Private Vulnerability Reporting** (`Security` tab -> `Report a vulnerability`) and follow the disclosure guidelines in [SECURITY.md](SECURITY.md). Please provide synthetic proof-of-concept inputs only.

---

## 20 — Licence & Notices

- **Project licence:** MetScar is released under the [MIT License](LICENSE).
- **Third-party & typeface notices:** Self-hosted SIL Open Font License 1.1 (`OFL-1.1`) typefaces (`Archivo`, `Fraunces`, `IBM Plex Mono`), frontend runtime packages, permissive Rust crate licences (enforced by [`deny.toml`](deny.toml)), and development-only verifier tools are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## 21 — FAQ

<details>
<summary><strong>Does MetScar upload my files?</strong></summary>

No. All file inspection, cleaning, editing, HTML scraping, and AI-pattern auditing execute locally in your browser (WebAssembly inside a Dedicated Web Worker) or locally via `metscar-cli`. Production CSP enforces `connect-src 'self'` with zero external requests.

</details>

<details>
<summary><strong>Does cleaning reduce image, audio, or video quality?</strong></summary>

No. JPEG, PNG, MP3, M4A, WAV, FLAC, OGG/Opus, MP4/MOV/M4V, and WebM/MKV cleaning is container-level and lossless: image pixel data, ICC colour profiles, orientation, audio frames/PCM samples, and compressed video streams are preserved without re-encoding.

</details>

<details>
<summary><strong>What does <code>PASS_WITH_WARNINGS</code> mean?</strong></summary>

It means every removable medium- and high-risk metadata field was removed and verified by the second-pass re-scan, but non-removable risks or informational warnings remain — such as DOCX comments or tracked changes, unstripped PDF attachments, C2PA provenance removal, extension mismatch, or plain-text findings you intentionally left unticked. Download is offered with the warnings clearly shown.

</details>

<details>
<summary><strong>Why did MetScar refuse my PDF?</strong></summary>

MetScar intentionally refuses encrypted PDFs and digitally signed PDFs (`/Sig`, `/ByteRange`, `/Perms`) with `ERROR` rather than silently breaking a cryptographic signature or failing to inspect encrypted streams. Corrupt or oversized (>50 MiB) PDFs are also refused.

</details>

<details>
<summary><strong>Can MetScar detect a renamed file?</strong></summary>

Yes. Detection inspects content magic bytes rather than trusting the filename extension. If a file is renamed (such as a JPEG saved as `.png`), MetScar processes it using its real format and attaches an extension-mismatch warning.

</details>

<details>
<summary><strong>Is the hosted website live yet?</strong></summary>

Yes — the offline web app is live at [https://metscar.mukeshmukki.tech/](https://metscar.mukeshmukki.tech/). All file processing still runs 100% locally in your browser with zero uploads. You can also download the native Windows/Linux CLI or self-host `metscar-web-dist-v0.1.0.tar.gz` from the [`v0.1.0` release](https://github.com/Mukesh182005/MetScra/releases/tag/v0.1.0).

</details>

<details>
<summary><strong>Which <code>v0.1.0</code> download should I choose?</strong></summary>

Download `metscar-cli-v0.1.0-x86_64-pc-windows-msvc.zip` for Windows CLI use, `metscar-cli-v0.1.0-x86_64-unknown-linux-gnu.tar.gz` for Linux CLI use, or `metscar-web-dist-v0.1.0.tar.gz` to serve the offline web app locally. Always download `SHA256SUMS.txt` alongside your artifact to verify integrity.

</details>

<details>
<summary><strong>How do I verify a release download?</strong></summary>

Verify the SHA-256 hash against `SHA256SUMS.txt` (`sha256sum -c` on Linux or `Get-FileHash` on Windows) and verify GitHub build provenance with `gh attestation verify <asset> --repo Mukesh182005/MetScra`. See [12 — Verify Your Download](#12--verify-your-download).

</details>

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/divider-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/divider-light.svg" />
    <img alt="" src="docs/assets/readme/divider-light.svg" width="100%" />
  </picture>
</p>

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/logo-mark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/logo-mark-light.svg" />
    <img src="docs/assets/readme/logo-mark-light.svg" alt="MetScar MS fingerprint monogram" width="44" height="44" />
  </picture>
  <br />
  <strong>MetScar</strong>
  <br />
  <sub>Offline-first metadata inspection, lossless cleaning, explicit editing, and fail-closed verification.</sub>
  <br /><br />
  <a href="https://github.com/Mukesh182005/MetScra/releases/tag/v0.1.0">Release v0.1.0</a>
  &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
  &nbsp;·&nbsp;
  <a href="SECURITY.md">Security</a>
  &nbsp;·&nbsp;
  <a href="#18--contributing">Contributing</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Mukesh182005/MetScra/issues">Issues</a>
</div>
