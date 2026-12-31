# MetScar

[![CI](https://github.com/Mukesh182005/MetScra/actions/workflows/ci.yml/badge.svg)](https://github.com/Mukesh182005/MetScra/actions/workflows/ci.yml)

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

### Pinned Tool Versions

MetScar pins its development and CI toolchains for reproducible builds:

| Tool | Pinned Version | Source of Truth |
|---|---|---|
| **Rust** (`minimal` + `rustfmt`, `clippy`, `wasm32-unknown-unknown`) | `1.101.0` | `rust-toolchain.toml` |
| **Node.js** | `22.12.0` (`>=22.12.0`) | `.nvmrc`, `web/package.json` |
| **npm** | `11.6.0` (`>=11.0.0`) | `web/package.json` (`packageManager`) |
| **Python** (dev verifier only) | `3.13.17` | `.python-version`, `verify/requirements.lock.txt` |
| **`wasm-pack`** | `0.15.2` | `.github/workflows/ci.yml` |
| **`wasm-bindgen-cli`** | `0.2.131` (matches `Cargo.lock`) | `.github/workflows/ci.yml` |
| **`wasm-opt` / Binaryen** | `version_130` (SHA-256 verified in CI) | `.github/workflows/ci.yml` |
| **Playwright** | `1.66.1` | `web/package-lock.json` |
| **ExifTool** (dev verifier only) | `>= 12` (local `13.71`, CI Ubuntu `libimage-exiftool-perl`) | System package (version logged in CI & pytest failures; see note below) |

> **ExifTool version-drift note:** Ubuntu security pockets supersede older `.deb` versions of `libimage-exiftool-perl`, so hard-pinning a single apt package revision breaks CI across runner image updates. CI logs both `dpkg-query` and `exiftool -ver`, and `verify/tests/conftest.py` prints the ExifTool version in every test header and failure report. Python verifier packages remain exact-pinned in `verify/requirements.lock.txt`.

### Security, Supply-Chain & Release Workflows

| File | Purpose |
|---|---|
| `deny.toml` | Rust dependency policy (`cargo-deny 0.22.3`): crates.io-only sources, minimal 6-license SPDX allowlist, wildcard bans, advisory & yanked checks. |
| `.github/workflows/security.yml` | Pinned `cargo-deny`, `cargo-audit`, `npm audit` + `npm audit signatures`, `pip-audit`, redacted `gitleaks` secret scan, PR `dependency-review-action`, and CycloneDX SBOM generation (`syft 1.58.0`, uploaded as a 30-day artifact). |
| `.github/workflows/codeql.yml` | CodeQL `security-extended` static analysis for `javascript-typescript`, `actions`, and `rust`. |
| `.github/workflows/release.yml` | Tag (`v*`) and manual (`workflow_dispatch`) build of Linux/Windows CLI archives, `web/dist` archive, standalone `.wasm`, CycloneDX SBOM, `SHA256SUMS.txt`, and GitHub artifact build provenance (`actions/attest-build-provenance`). Does **not** auto-deploy or auto-publish a GitHub Release. |

### Build & Run Locally

```bash
# 1. Generate shared TypeScript types (ts-export feature) & run Rust unit + fuzz tests
cargo test --workspace --all-features --locked

# 2. Install web dependencies from lockfile and build WebAssembly into web/src/wasm/
cd web
npm ci
npm run wasm

# 3. Start the local dev server (binds to 127.0.0.1)
npm run dev

# Or build the static production bundle into web/dist/
npm run build
npm run preview
```

### Run All Verification Suites (Mirrors CI)

```bash
# Rust formatting, clippy, tests, rustdoc, and release build
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
cargo test --workspace --all-features --locked
RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps --locked
cargo build --workspace --release --locked

# WebAssembly build, web lint, typecheck, Vitest unit/WASM tests, Vite build, and Playwright E2E + CSP check
cd web
npm ci
npm run wasm
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e

# Independent Python verification (Pillow, ExifTool, pikepdf, python-docx, mutagen)
cd ../verify
python -m venv .venv
# Windows: .venv\Scripts\activate   |   macOS/Linux: source .venv/bin/activate
pip install -r requirements.lock.txt
pytest -v
```

### Updating the Pinned Rust Toolchain Safely

1. Update `channel` in `rust-toolchain.toml` and `RUST_VERSION` in `.github/workflows/ci.yml` together.
2. Run the full Rust and WASM verification suite locally:
   `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets --all-features --locked -- -D warnings`, `cargo test --workspace --all-features --locked`, `RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps --locked`, `cargo build --workspace --release --locked`, and `cd web && npm run wasm && npm test`.
3. Open a pull request so every CI check (including both Ubuntu and Windows Rust jobs, WASM/Playwright E2E, and the Python verifier) validates the new toolchain before merging to `main`.

### Static Hosting, Deployment Readiness & Security Headers

`web/dist/` is a self-contained static site (HTML, JS, CSS, `.wasm`, self-hosted OFL-1.1 Latin WOFF2 fonts, icons, `robots.txt`, `site.webmanifest`, and `_headers`).

#### Cloudflare Pages Configuration (Local-Verified; Deploy in Suite 9B)

- **Build command**: `cd web && npm ci && npm run wasm && npm run build` (requires Rust `1.101.0` + `wasm32-unknown-unknown`, `wasm-pack 0.15.2`, `wasm-bindgen-cli 0.2.131`, and Binaryen `version_130` — or publish the verified `metscar-web-dist-v<ver>.tar.gz` CI release artifact directly).
- **Build output directory**: `web/dist`
- **Environment variables**: **None required** (100% static client-side bundle; no API keys, backend URLs, or secrets).
- **SPA fallback**: MetScar uses hash routing (`#/inspect`, `#/cleaner`, `#/scraper`, `#/tools`, `#/api`, `#/engine`, `#/guides`) on `/` so Cloudflare Pages serves `index.html` cleanly with zero custom redirect rules.
- **HSTS readiness**: `Strict-Transport-Security` is intentionally **omitted** from `web/public/_headers` until a final HTTPS-only production domain is confirmed (Suite 9B). Never enable `includeSubDomains` / `preload` before confirming all subdomains are permanently HTTPS-ready.
- **Canonical / OG URLs**: `og:image` and `twitter:image` currently reference relative `/og-card.png`; set absolute `og:url` / `<link rel="canonical">` once the production domain is chosen in Suite 9B.
- **Rollback & cache purge**: Because `/` and `/index.html` send `Cache-Control: no-cache, must-revalidate` while `/assets/*` and `/fonts/*` are content-hashed/immutable (`max-age=31536000, immutable`), rolling back to a prior Cloudflare Pages deployment immediately serves the prior `index.html` and hashed asset graph without stale JS/WASM mismatches. Purge `/` and `/index.html` if a custom upstream proxy caches HTML.
- **Post-deploy smoke test checklist**:
  1. Verify HTTP response headers on `/` (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-cache, must-revalidate`).
  2. Open DevTools Network tab on Home: confirm `0` external requests, `0` WASM/worker requests on initial Home load, and `/fonts/*.woff2` served from `'self'`.
  3. Navigate to `01 Inspect`, load the sample PNG, click Clean, verify `PASS`, and download `north-ridge-plate.clean.png`.
  4. Toggle Day/Night ripple and verify `0` console errors and `0` CSP violations.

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

### Browser Support & Input Limits

- **Supported browsers**: Modern Chromium (Chrome/Edge), Firefox, and Safari/WebKit with WebAssembly and ES Module Web Workers enabled. Unsupported browsers receive a clear, non-hanging error state.
- **Hard binary input limits**: Files up to **50 MiB** (`52,428,800` bytes); AI prose audit/clean up to **2 MiB** (`2,097,152` bytes); local HTML markup scraper up to **2 MiB** (`2,097,152` bytes).
- **Licensing & notices**: Released under the [MIT License](LICENSE); third-party library and SIL OFL 1.1 typeface notices are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), and release history is tracked in [CHANGELOG.md](CHANGELOG.md).

---

## Honest Limits

1. **`PASS` does not mean a file is anonymous.** It means *"No known risky fields found by MetScar"*. Verification uses the same parsers as inspection; if a format hides data in a proprietary structure MetScar does not know how to parse, MetScar cannot see or report it.
2. **Visible & audible content is never changed.** Faces, landmarks, reflections, number plates, ID cards, visible text, pixel-level watermarks (such as SynthID), acoustic watermarks, camera sensor noise (PRNU), and writing style remain untouched.
3. **PDF redaction is out of scope.** Drawing a black box over PDF text does not delete the underlying text; use a dedicated redaction tool that removes underlying text operators.
4. **C2PA provenance trade-off.** Removing C2PA Content Credentials strips signer/tool metadata and breaks cryptographic provenance.
5. **AI Audit is heuristic, never proof.** The offline AI & Humanizer Audit flags writing clichés, cadence tells, and hidden Unicode — it cannot cryptographically prove whether a human or an AI wrote a passage.
6. **Already-shared copies are unaffected.** Cleaning a local copy cannot remove copies already uploaded to websites, messaging apps, or cloud backups.
7. **Non-standard/corrupt files.** Some malformed or exotic files cannot be parsed cleanly; MetScar stops with `ERROR` rather than guessing.
