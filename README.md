# MetScar

Inspect, clean, sanitize, and edit metadata across **12 file formats** (**JPEG, PNG, PDF, DOCX, MP3, M4A, WAV, FLAC, OGG/Opus, MP4/MOV/M4V, WebM/MKV, and plain text**), plus audit local HTML markup and AI-written/humanized prose — 100% offline inside your browser.

- **All file processing runs inside your browser** via a pure Rust engine compiled to WebAssembly inside a Web Worker. Files are never uploaded.
- **Originals are never modified.** Cleaned downloads are written to `name.clean.ext` (or `name.sanitized.pdf`); opt-in metadata edits write to `name.edited.ext`.
- **Cleaners never add metadata.** Metadata is only removed during cleaning (preserving existing image orientation, ICC colour profiles, raw audio frames, and video media streams). Opt-in metadata editing is kept strictly separate in the `edit()` API and Metadata Editor views.
- **Every cleaned or edited copy is parsed again from scratch** before download is offered.
- **No cookies, `localStorage`, analytics, external fonts, CDNs, or third-party scripts.**

---

## Architecture

```
Browser (React 19 + TypeScript + Tailwind v4 in web/)
  └─ Web Worker (web/src/worker/engine.worker.ts)
       └─ metscar-wasm (crates/metscar-wasm, wasm-bindgen)
            └─ metscar-core (crates/metscar-core, pure Rust, #![forbid(unsafe_code)])

Native test wrapper (dev only)
  └─ metscar-cli (crates/metscar-cli) -> metscar-core
       └─ verify/ (Python pytest + ExifTool + pikepdf + Pillow + python-docx + mutagen)
```

| Folder | Purpose |
|---|---|
| `crates/metscar-core` | Pure Rust content detection, 12-format parsers/cleaners/editors, AI & humanizer auditor/rewriter, risk rules, and re-scan verification. Zero filesystem or network access. |
| `crates/metscar-wasm` | `wasm-bindgen` bridge invoked inside the Web Worker. |
| `crates/metscar-cli` | Native CLI wrapper (`inspect` / `clean` / `edit` / `--version` / `-V` / `--help`) used by the independent Python verification suite. |
| `web/` | Vite + React + TypeScript front end (`01 Inspect`, `02 Cleaner`, `03 Scraper`, `04 Tools` 6-suite/21-option workspace, `05 API`, `06 Engine & CLI`, `07 Guides & Docs`), Vitest tests, Playwright offline E2E tests, and `public/_headers` CSP. |
| `verify/` | Development-only Python `pytest` suite that plants synthetic values (`TEST_AUTHOR`, GPS `10 N 20 E`, `SN-TEST-0001`) and independently verifies cleaned & edited outputs. |

---

## What MetScar Inspects, Removes, and Edits

| Format | Removed / Sanitized | Preserved | Reported as Remaining Risk (`PASS_WITH_WARNINGS`) | Refused (`ERROR`) |
|---|---|---|---|---|
| **JPEG** | EXIF, XMP, Extended XMP, IPTC/APP13, COM comments, JFIF/JFXX/EXIF/Photoshop thumbnails, APP2 MPF, APP11 C2PA/JUMBF, AI generator tags, trailing bytes after EOI (`all_metadata`, `exif_only`, `ai_metadata_only`) + lossless IFD0/XMP/COM editor | Pixel scan data (lossless, no recompression), ICC colour profile, JFIF density header, standard Adobe APP14, existing `Orientation` | C2PA provenance loss, extension mismatch | Truncated/corrupt JPEG, malformed EXIF/XMP, >50 MB |
| **PNG** | `tEXt`, `zTXt`, `iTXt`, `eXIf`, `tIME`, C2PA/JUMBF chunks, AI prompt chunks (Stable Diffusion/ComfyUI/Midjourney), unknown ancillary chunks, trailing bytes after `IEND` + lossless chunk editor | Display chunks (`IHDR`, `PLTE`, `IDAT`, `IEND`, `tRNS`, `gAMA`, `cHRM`, `sRGB`, `iCCP`, `sBIT`, `cICP`, `pHYs`, `bKGD`, APNG), existing `Orientation` | C2PA provenance loss, extension mismatch | Bad chunk CRC, truncated PNG, decompression bomb (>4 MB metadata), unknown critical chunk |
| **PDF** | `all_metadata`: `/Info`, `/ID`, `/PieceInfo`, all `/Metadata` (XMP), unused objects, trailing bytes. `pdf_sanitize` (8 toggles): also strips JavaScript/`OpenAction`/`AA`/`Launch`, Attachments, Annotations, AcroForm values/XFA, page thumbnails, and embedded JPEG EXIF. Plus opt-in `/Info` editor. | Pages and visual content | Unstripped attachments, annotations, form values, JavaScript, hidden OCG layers, invisible `3 Tr` text, embedded image metadata | Encrypted PDFs, digitally signed PDFs (`/Sig`, `/ByteRange`, `/Perms`), unreadable/corrupt PDFs |
| **DOCX** | `docProps/core.xml`, `docProps/app.xml`, `docProps/custom.xml` emptied (or written via opt-in Properties Editor), `docProps/thumbnail.*` removed, embedded JPEG/PNG images in `word/media/` cleaned, ZIP timestamps reset to `1980-01-01 00:00:00` | Document body, styles, formatting, valid package relationships, image orientation/ICC | Comments, tracked changes (`w:ins`/`w:del`), `w:rsid*` session IDs, `word/people.xml`, hidden runs, field codes, macros, external links, `customXml/` | Zip bombs (>2,000 entries, >200 MB total, >100:1 ratio), `..` / absolute / backslash paths, duplicate entry names, encrypted entries, malformed XML |
| **Audio** (`MP3`, `M4A`, `WAV`, `FLAC`, `OGG/Opus`) | Losslessly strips ID3v1/v2, APE, M4A `ilst`, Vorbis Comments, FLAC `PICTURE`, and WAV RIFF `INFO`/`bext`/`iXML`/`_PMX` chunks; plus opt-in lossless tag editor (`title`, `artist`, `album`, `year`, `genre`, `composer`, `copyright`, `encoder`, `comment`, cover-art toggle) | Raw audio payload frames / PCM samples remain bit-identical (zero re-encoding) | Extension mismatch | Corrupt headers, unsupported codecs, >50 MB |
| **Video** (`MP4/MOV/M4V`, `WebM/MKV`) | MP4/MOV: strips `udta`/`meta`/`uuid` (XMP & GPS `©xyz`), zeroes `mvhd`/`tkhd`/`mdhd` timestamps, and recalculates `stco`/`co64` chunk offsets exactly. WebM/MKV: overwrites `Info` (`Title`, `MuxingApp`, `WritingApp`, `DateUTC`, `SegmentUID`), `Tags`, and `Attachments` in-place with exact-length EBML `Void` (`0xEC`) so `Cluster`/`Cue` offsets never shift. Plus opt-in lossless tag editor. | Raw compressed video & audio streams (`mdat` / `Cluster`) remain bit-identical (zero re-encoding) | Extension mismatch | Corrupt boxes/EBML, missing `moov`/`Segment`, >50 MB |
| **Plain Text & AI Suite** | Text PII cleaner removes **only** findings you tick (emails, Indian/global phone numbers, invisible/bidi characters). Offline AI Audit & Pattern Changer detects direct AI tells, AI-humanizer crutches, contrastive cadence, burstiness/seesaw rhythm, hidden LLM Unicode, flagged word/sentence %, interactive sentence rewrites, and word-level diffs. | Original text encoding (UTF-8, UTF-8 BOM, UTF-16 LE/BE BOM), line endings, and `U+200C`/`U+200D` joiners by default (Kannada, Indic scripts & emoji) | Any detected text findings intentionally left unticked | Empty files, >50 MB (or >2 MB pasted prose), binary files |

---

## Status Meanings

- **`PASS`**: Re-scan succeeded with zero removable medium/high-risk fields, zero warnings, and zero unexpected metadata. Shown as *"No known risky fields found by MetScar"*. Download offered.
- **`PASS_WITH_WARNINGS`**: Removable risky fields are gone, but non-removable risks or warnings remain (such as DOCX comments, unstripped PDF attachments, C2PA provenance loss, or unticked text findings). Download offered with warnings displayed.
- **`FAIL`**: One or more removable medium/high-risk fields remained after cleaning, or an edit check failed. Download blocked.
- **`ERROR`**: Unsupported, encrypted, signed, corrupt, oversized (>50 MB), panic, timeout, or verification failure. Download blocked. An error can never turn into `PASS`.

---

## Local Setup & Running

### Prerequisites

- **Rust** (stable toolchain + `wasm32-unknown-unknown` target + `clippy`)
- **`wasm-pack`** (`>= 0.13`)
- **Node.js** (`>= 20`) & **npm**
- **Python** (`>= 3.10`) & **ExifTool** (`>= 12`, for the development verification suite only)

### Build & Run Locally

```bash
# 1. Generate shared TypeScript types (ts-export feature) & run Rust unit + fuzz tests
cargo test --workspace --all-features

# 2. Build the WebAssembly package into web/src/wasm/
cd web
npm install
npm run wasm

# 3. Start the local dev server (binds to 127.0.0.1)
npm run dev

# Or build the static production bundle into web/dist/
npm run build
npm run preview
```

### Run All Verification Suites

```bash
# Rust lints (forbids unsafe, unwrap, expect, panic, unchecked indexing) & tests
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace
cargo test --workspace --all-features

# Web unit/Wasm tests + offline Chrome E2E tests (assert zero network requests)
cd web
npm test
npm run test:e2e

# Independent Python verification (Pillow, ExifTool, pikepdf, python-docx, mutagen)
cd ../verify
python -m venv .venv
# Windows: .venv\Scripts\activate   |   macOS/Linux: source .venv/bin/activate
pip install -r requirements.lock.txt
pytest -v
```

### Static Hosting & Security Headers

`web/dist/` is a self-contained static site (HTML, JS, CSS, `.wasm`, and `_headers`) that can be deployed to any static host. Configure your host to send the headers in [web/public/_headers](file:///C:/Users/Asus/OneDrive/Desktop/MetaScraper/web/public/_headers):

```text
Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()
Cross-Origin-Opener-Policy: same-origin
```

---

## Honest Limits

1. **`PASS` does not mean a file is anonymous.** It means *"No known risky fields found by MetScar"*. Verification uses the same parsers as inspection; if a format hides data in a proprietary structure MetScar does not know how to parse, MetScar cannot see or report it.
2. **Visible & audible content is never changed.** Faces, landmarks, reflections, number plates, ID cards, visible text, pixel-level watermarks (such as SynthID), acoustic watermarks, camera sensor noise (PRNU), and writing style remain untouched.
3. **PDF redaction is out of scope.** Drawing a black box over PDF text does not delete the underlying text; use a dedicated redaction tool that removes underlying text operators.
4. **C2PA provenance trade-off.** Removing C2PA Content Credentials strips signer/tool metadata and breaks cryptographic provenance.
5. **AI Audit is heuristic, never proof.** The offline AI & Humanizer Audit flags writing clichés, cadence tells, and hidden Unicode — it cannot cryptographically prove whether a human or an AI wrote a passage.
6. **Already-shared copies are unaffected.** Cleaning a local copy cannot remove copies already uploaded to websites, messaging apps, or cloud backups.
7. **Non-standard/corrupt files.** Some malformed or exotic files cannot be parsed cleanly; MetScar stops with `ERROR` rather than guessing.
