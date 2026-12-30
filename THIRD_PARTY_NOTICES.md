# Third-Party Notices

MetScar bundles or builds upon open-source software and typefaces. All runtime and bundled assets are self-hosted with zero third-party network requests.

## Self-Hosted Typefaces (`web/public/fonts/`)

The following Latin WOFF2 subsets are self-hosted from Fontsource under the **SIL Open Font License 1.1 (OFL-1.1)**:

- **Archivo** (`archivo-latin-400.woff2`, `archivo-latin-600.woff2`, `archivo-latin-700.woff2`)
  - Copyright © The Archivo Project Authors (Omnibus-Type)
  - License: SIL Open Font License 1.1
- **Fraunces** (`fraunces-latin-400-italic.woff2`)
  - Copyright © 2020 The Fraunces Project Authors (Undercase Type)
  - License: SIL Open Font License 1.1
- **IBM Plex Mono** (`ibm-plex-mono-latin-400.woff2`, `ibm-plex-mono-latin-600.woff2`)
  - Copyright © 2017 IBM Corp.
  - License: SIL Open Font License 1.1

## Frontend Runtime Dependencies (`web/package.json`)

- **React** & **React DOM** (`19.3.1`) — MIT License — Copyright © Meta Platforms, Inc. and affiliates.
- **Lucide React** (`1.96.0`) — ISC License — Copyright © Lucide Contributors (portions based on Feather Icons, MIT License).

## Core Rust Engine Dependencies (`Cargo.lock`)

All bundled Rust crates are licensed under permissive OSI-approved licenses enforced by `deny.toml` (`Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `MIT`, `Unicode-3.0`, `Zlib`), including:

- `lopdf` — MIT
- `lofty` — MIT OR Apache-2.0
- `zip` — MIT
- `quick-xml` — MIT
- `kamadak-exif` — BSD-2-Clause
- `regex` — MIT OR Apache-2.0
- `serde` / `serde_json` — MIT OR Apache-2.0
- `sha2` — MIT OR Apache-2.0
- `flate2` / `crc32fast` — MIT OR Apache-2.0
- `wasm-bindgen` / `console_error_panic_hook` — MIT OR Apache-2.0 / MPL-2.0-free permissive dual license

## Development-Only Verifier (`verify/`, Not Shipped)

The Python verifier suite runs only during local development and CI and is never bundled into the web app, WebAssembly module, or CLI release binaries:

- `pytest`, `Pillow` (MIT-CMU), `pikepdf` (MPL-2.0), `python-docx` (MIT), `lxml` (BSD-3-Clause), `mutagen` (GPL-2.0-or-later, dev-only test verifier), and system `ExifTool` (Artistic / GPL, external test binary).
