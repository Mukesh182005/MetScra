# Changelog

All notable changes to MetScar are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and MetScar adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] — Initial Offline Release Candidate

### Added
- **Pure-Rust offline core (`crates/metscar-core`)**:
  - Content-based magic-byte detection across **12 formats** (`JPEG`, `PNG`, `PDF`, `DOCX`, `MP3`, `M4A`, `WAV`, `FLAC`, `OGG/Opus`, `MP4/MOV/M4V`, `WebM/MKV`, and plain text) with extension-mismatch warnings and an 8 KiB fast binary pre-check.
  - Full File X-Ray inspection, risk grading (`high`, `medium`, `low`), and mandatory fail-closed re-scan verification (`PASS`, `PASS_WITH_WARNINGS`, `FAIL`, `ERROR`) before any output is offered.
  - Lossless metadata cleaners and explicit opt-in metadata editors across images (keeping ICC profiles & orientation), PDF (metadata clean + 8-toggle deep sanitizer refusing encrypted/signed PDFs + `/Info` editor), DOCX (core/app/custom props, thumbnail removal, embedded media cleaning, `1980-01-01` ZIP timestamps, ZIP bomb & path traversal guards), audio (bit-identical audio frames), video (MP4/MOV `stco`/`co64` offset preservation + WebM/MKV in-place EBML `Void`), and selective plain-text cleaner (preserving `U+200C`/`U+200D` joiners by default).
  - Offline AI & AI-humanizer pattern auditor and deterministic rewriter with cached static regexes, word/sentence percentages, and word-level diffs.
  - Strict parser resource limits (50 MiB file cap, 2 MiB AI text cap, 32,768 px / 100 MP image caps, 50,000 PDF objects / 2,000 pages, 8,192 audio/video chunks) and `#![forbid(unsafe_code)]`.
- **Browser WebAssembly bridge (`crates/metscar-wasm`) & React/TypeScript UI (`web/`)**:
  - Isolated Web Worker runtime with 30-second timeout, automatic crash respawn, and ownership-moving `take_output()` ArrayBuffer transfers.
  - Route-split offline SPA (`Home`, `01 Inspect`, `02 Cleaner`, `03 Scraper`, `04 Tools`, `05 API`, `06 Engine & CLI`, `07 Guides & Docs`) with lazy WASM initialization, Fountain Placement page transitions, directional Day/Night wavy ripple toggle, indexed Signatures search, and self-hosted SIL OFL 1.1 WOFF2 typography (`Archivo`, `Fraunces`, `IBM Plex Mono`).
  - Local `DOMParser` HTML markup scraper (`03 Scraper`, 2 MiB cap, zero network fetches) with SSRF URL context validation and text-only XSS-safe rendering.
  - Strict Cloudflare Pages `_headers` CSP (`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; font-src 'self'`), zero cookies, zero `localStorage`, and zero external requests.
- **Native CLI (`crates/metscar-cli`) & independent Python verifier (`verify/`)**:
  - `inspect`, `clean`, `edit`, `--version`/`-V`, and `--help` commands with `create_new` overwrite protection, basename-redacted error paths, and independent verification via Pillow, ExifTool, pikepdf, python-docx, and mutagen.
- **Supply-chain security & reproducible release workflows**:
  - Pinned toolchains (`rust-toolchain.toml`, `.nvmrc`, `.python-version`, `verify/requirements.lock.txt`), `deny.toml`, SHA-pinned GitHub Actions (`ci.yml`, `security.yml`, `codeql.yml`, `release.yml`), CycloneDX SBOM generation (`syft`), deterministic `SHA256SUMS.txt`, GitHub build provenance attestations, and `trim-paths = "all"` release path stripping.
