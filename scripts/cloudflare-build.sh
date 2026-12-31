#!/usr/bin/env bash
set -euo pipefail

# Cloudflare Workers Builds script for MetScar.
# Compiles the Rust/WASM engine (crates/metscar-wasm -> web/src/wasm) and builds
# the static React + Vite production bundle into web/dist.
# Does NOT run Wrangler and does NOT deploy.

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"

WASM_PACK_VERSION="0.15.2"
WASM_PACK_X86_64_SHA256="2de6f571dc0dcaa5e141930310b2ac63be16d93712f74897c110399a16203adf"
WASM_PACK_AARCH64_SHA256="67add01f837e0f1596606dd03aa7ff923dbc66abc2504ae2b480c31d6702307a"

CARGO_HOME_DIR="${CARGO_HOME:-${HOME}/.cargo}"
CARGO_BIN_DIR="${CARGO_HOME_DIR}/bin"
export PATH="${CARGO_BIN_DIR}:${PATH}"

TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

OS_NAME="$(uname -s)"
ARCH_NAME="$(uname -m)"

if [[ "${OS_NAME}" != "Linux" ]]; then
  echo "ERROR: scripts/cloudflare-build.sh supports Linux only (detected OS: ${OS_NAME})." >&2
  exit 1
fi

case "${ARCH_NAME}" in
  x86_64|amd64)
    WASM_PACK_TARGET="x86_64-unknown-linux-musl"
    WASM_PACK_SHA256="${WASM_PACK_X86_64_SHA256}"
    ;;
  aarch64|arm64)
    WASM_PACK_TARGET="aarch64-unknown-linux-musl"
    WASM_PACK_SHA256="${WASM_PACK_AARCH64_SHA256}"
    ;;
  *)
    echo "ERROR: Unsupported Linux architecture for wasm-pack ${WASM_PACK_VERSION}: ${ARCH_NAME}" >&2
    exit 1
    ;;
esac

cd "${REPO_ROOT}"

# 1. Install minimal Rust toolchain only if rustc/cargo are not already available.
if ! command -v rustc >/dev/null 2>&1 || ! command -v cargo >/dev/null 2>&1; then
  echo "Installing minimal Rust toolchain via rustup..."
  RUSTUP_INIT_ARGS=(-y --profile minimal --no-modify-path)
  if [[ -f "${REPO_ROOT}/rust-toolchain.toml" || -f "${REPO_ROOT}/rust-toolchain" ]]; then
    # Let rustup read the repository's pinned rust-toolchain.toml / rust-toolchain file.
    RUSTUP_INIT_ARGS+=(--default-toolchain none)
  fi
  curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location \
    https://sh.rustup.rs -o "${TMP_DIR}/rustup-init.sh"
  sh "${TMP_DIR}/rustup-init.sh" "${RUSTUP_INIT_ARGS[@]}"
  export PATH="${CARGO_BIN_DIR}:${PATH}"
fi

# 2. Ensure the repository toolchain (if managed by rustup) and wasm32 target are installed.
if command -v rustup >/dev/null 2>&1; then
  # Trigger automatic installation of the toolchain declared in rust-toolchain.toml, if present.
  rustc --version >/dev/null
  rustup target add wasm32-unknown-unknown
fi

# 3. Install wasm-pack pinned exactly to 0.15.2 with SHA-256 verification.
CURRENT_WASM_PACK=""
if command -v wasm-pack >/dev/null 2>&1; then
  CURRENT_WASM_PACK="$(wasm-pack --version || true)"
fi

if [[ "${CURRENT_WASM_PACK}" != "wasm-pack ${WASM_PACK_VERSION}" ]]; then
  echo "Installing wasm-pack ${WASM_PACK_VERSION} (${WASM_PACK_TARGET})..."
  mkdir -p "${CARGO_BIN_DIR}"
  ARCHIVE_NAME="wasm-pack-v${WASM_PACK_VERSION}-${WASM_PACK_TARGET}.tar.gz"
  ARCHIVE_URL="https://github.com/wasm-bindgen/wasm-pack/releases/download/v${WASM_PACK_VERSION}/${ARCHIVE_NAME}"
  ARCHIVE_PATH="${TMP_DIR}/${ARCHIVE_NAME}"

  curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location \
    "${ARCHIVE_URL}" -o "${ARCHIVE_PATH}"
  echo "${WASM_PACK_SHA256}  ${ARCHIVE_PATH}" | sha256sum -c -

  tar -xzf "${ARCHIVE_PATH}" -C "${TMP_DIR}"
  EXTRACTED_BIN="${TMP_DIR}/wasm-pack-v${WASM_PACK_VERSION}-${WASM_PACK_TARGET}/wasm-pack"
  if [[ ! -f "${EXTRACTED_BIN}" ]]; then
    echo "ERROR: Expected wasm-pack binary not found in archive: ${EXTRACTED_BIN}" >&2
    exit 1
  fi
  install -m 0755 "${EXTRACTED_BIN}" "${CARGO_BIN_DIR}/wasm-pack"
fi

# 4. Print verified tool versions.
echo "=== Build Tool Versions ==="
echo "Node.js:   $(node --version)"
echo "npm:       $(npm --version)"
echo "rustc:     $(rustc --version)"
echo "cargo:     $(cargo --version)"
echo "wasm-pack: $(wasm-pack --version)"

if [[ "$(wasm-pack --version)" != "wasm-pack ${WASM_PACK_VERSION}" ]]; then
  echo "ERROR: Expected wasm-pack ${WASM_PACK_VERSION}, got: $(wasm-pack --version)" >&2
  exit 1
fi

# 5. Install web dependencies, compile WASM, and build static production bundle.
cd "${REPO_ROOT}/web"
npm ci
npm run wasm
npm run build

# 6. Verify production build output exists.
if [[ ! -f "${REPO_ROOT}/web/dist/index.html" ]]; then
  echo "ERROR: Build completed without producing web/dist/index.html" >&2
  exit 1
fi

echo "Build complete: web/dist/index.html verified."
