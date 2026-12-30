# MetScar

Inspect and remove metadata from copies of your own **JPEG, PNG, PDF, DOCX, and plain text** files directly in your browser.

- **All file processing runs inside your browser** via a Rust engine compiled to WebAssembly inside a Web Worker. Files are never uploaded.
- **Originals are never modified.** Downloads are new files named `name.clean.ext`.
- **Nothing fake is added.** Metadata is only removed (existing image orientation and ICC colour profiles are preserved for accurate display).
- **Every cleaned copy is parsed again from scratch** before download is offered.
- **No cookies, `localStorage`, analytics, external fonts, CDNs, or third-party scripts.**

---

## Architecture

```
Browser (React + TypeScript in web/)
  └─ Web Worker (web/src/worker/engine.worker.ts)
       └─ metscar-wasm (crates/metscar-wasm, wasm-bindgen)
            └─ metscar-core (crates/metscar-core, pure Rust, #![forbid(unsafe_code)])

Native test wrapper (dev only)
  └─ metscar-cli (crates/metscar-cli) -> metscar-core
       └─ verify/ (Python pytest + ExifTool + pikepdf + Pillow + python-docx)
```

| Folder | Purpose |
|---|---|
| `crates/metscar-core` | Pure Rust content detection, parsers, risk rules, cleaners, and re-scan verification. No filesystem or network access. |
| `crates/metscar-wasm` | `wasm-bindgen` bridge invoked inside the Web Worker. |
| `crates/metscar-cli` | Native CLI wrapper (`inspect` / `clean`) used by the independent Python verification suite. |
| `web/` | Vite + React + TypeScript front end, Vitest unit/Wasm tests, Playwright offline E2E tests, and `public/_headers` CSP. |
| `verify/` | Development-only Python `pytest` suite that plants synthetic values (`TEST_AUTHOR`, GPS `10 N 20 E`, `SN-TEST-0001`) and independently verifies cleaned outputs. |

---

## What MetScar Removes and Reports

| Format | Removed | Preserved | Reported as Remaining Risk (`PASS_WITH_WARNINGS`) | Refused (`ERROR`) |
|---|---|---|---|---|
| **JPEG** | EXIF, XMP, Extended XMP, IPTC/APP13, COM comments, JFIF/JFXX/EXIF/Photoshop thumbnails, APP2 MPF, APP11 C2PA/JUMBF, unknown APPn, trailing bytes after EOI | Pixel scan data (lossless, no recompression), ICC colour profile, JFIF density header, standard Adobe APP14, existing `Orientation` (rebuilt as 1-tag EXIF) | Warning when C2PA cryptographic provenance is removed, or when filename extension disagrees with file bytes | Truncated/corrupt JPEG, malformed EXIF/XMP, >50 MB |
| **PNG** | `tEXt`, `zTXt`, `iTXt`, `eXIf`, `tIME`, C2PA/JUMBF chunks, unknown ancillary chunks, trailing bytes after `IEND` | Display chunks (`IHDR`, `PLTE`, `IDAT`, `IEND`, `tRNS`, `gAMA`, `cHRM`, `sRGB`, `iCCP`, `sBIT`, `cICP`, `pHYs`, `bKGD`, APNG `acTL`/`fcTL`/`fdAT`), existing `Orientation` (rebuilt as 1-tag `eXIf`) | Warning when C2PA provenance is removed, or extension mismatch | Bad chunk CRC, truncated PNG, decompression bomb (>4 MB metadata), unknown critical chunk |
| **DOCX** | `docProps/core.xml`, `docProps/app.xml`, `docProps/custom.xml` (replaced with empty OOXML roots), `docProps/thumbnail.*` (with `_rels/.rels` and `[Content_Types].xml` updated), metadata inside embedded JPEG/PNG images in `word/media/`. All ZIP timestamps reset to `1980-01-01 00:00:00`. | Document body, styles, formatting, valid package relationships, image orientation/ICC | Comments (`word/comments*.xml`), tracked changes (`w:ins`/`w:del`), `w:rsid*` session IDs, `word/people.xml`, external relationships (`TargetMode="External"`), `customXml/`, non-JPEG/PNG media | Zip bombs (>2,000 entries, >200 MB total, >100:1 ratio), `..` / absolute / backslash paths, duplicate entry names, encrypted entries, malformed XML |
| **PDF** | Trailer `/Info`, `/ID`, and all `/Metadata` (XMP) streams; unused objects pruned and renumbered into a full rewrite | Pages and visual content | Embedded file attachments, annotations/comments, populated AcroForm values, JavaScript / `OpenAction` / `AA`, metadata inside embedded JPEG (`DCTDecode`) image XObjects | Encrypted PDFs, digitally signed PDFs (`/Sig`, `/ByteRange`, `/Perms`), unreadable/corrupt PDFs |
| **Text** | **Only** the findings you explicitly tick (emails, Indian & E.164 phone numbers, invisible/bidi characters) | Original encoding (UTF-8, UTF-8 BOM, UTF-16 LE/BE BOM), original line endings, and `U+200C`/`U+200D` joiners by default (needed by Kannada, other Indic scripts, and emoji) | Any detected findings you intentionally leave unticked | Empty files, >50 MB, non-Unicode/binary files |

---

## Status Meanings

- **`PASS`**: Re-scan succeeded with zero removable medium/high-risk fields, zero warnings, and zero added metadata. Shown as *"No known risky fields found by MetScar"*. Download offered.
- **`PASS_WITH_WARNINGS`**: Removable risky fields are gone, but non-removable risks or warnings remain (such as DOCX comments, PDF attachments, C2PA provenance loss, or unticked text findings). Download offered with warnings displayed.
- **`FAIL`**: One or more removable medium/high-risk fields remained after cleaning. Download blocked.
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
# 1. Generate shared TypeScript types & run Rust unit + fuzz tests
cargo test --workspace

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
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# Web unit/Wasm tests + offline Chrome E2E test (asserts zero network requests)
cd web
npm test
npm run test:e2e

# Independent Python verification (Pillow, ExifTool, pikepdf, python-docx)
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
2. **Visible content is never changed.** Faces, landmarks, reflections, number plates, ID cards, visible text, watermarks, camera sensor noise (PRNU), and writing style remain untouched.
3. **PDF redaction is out of scope.** Drawing a black box over PDF text does not delete the underlying text; use a dedicated redaction tool that removes underlying text operators.
4. **C2PA provenance trade-off.** Removing C2PA Content Credentials strips signer/tool metadata and breaks cryptographic provenance.
5. **Already-shared copies are unaffected.** Cleaning a local copy cannot remove copies already uploaded to websites, messaging apps, or cloud backups.
6. **Non-standard/corrupt files.** Some malformed or exotic PDFs/ZIPs cannot be parsed by `lopdf` or `zip`; MetScar stops with `ERROR` rather than guessing.
