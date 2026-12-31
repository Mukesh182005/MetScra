# MetScar — Cloudflare Workers Static Assets Deployment Guide

MetScar is a 100% client-side React + Vite + Rust WebAssembly web application. All file inspection, cleaning, editing, HTML markup scraping, and AI-pattern auditing execute locally inside the visitor's browser. No backend Worker script, database, KV, D1, R2, or environment secrets are required.

---

## 1. Local Build & Verification

Prerequisites:
- Rust `1.101.0` with `wasm32-unknown-unknown` (`rust-toolchain.toml`)
- `wasm-pack 0.15.2` and `wasm-bindgen-cli 0.2.131`
- Node.js `22.12.0` (`.nvmrc`) and npm `11.6.0`

From the repository root:

```bash
cd web
npm ci
npm run wasm      # Compiles crates/metscar-wasm into web/src/wasm/ (required on a clean checkout)
npm run build     # Type-checks and builds production static assets into web/dist/
```

### Local Cloudflare Static Assets Test

Build `web/dist/` and serve it locally through Wrangler with `_headers` and SPA fallback enabled (on a fresh clone, run `npm run wasm` once first if `web/src/wasm/` does not exist yet):

```bash
cd web
npm run cf:dev
```

Rebuild WASM + Vite and validate the Wrangler configuration without deploying:

```bash
cd web
npm run cf:dry-run
```

> **Temporary `ws` override note (`web/package.json`):** `web/package.json` currently pins `ws` to `8.23.4` via `overrides` to patch high-severity vulnerabilities in the transitive `ws` dependency used by Miniflare through Wrangler (`4.172.1`). This affects local development and deployment tooling only — it is never bundled into the production website. Remove this override only after the installed Wrangler/Miniflare version depends on `ws >= 8.23.4` and `npm audit --audit-level=high` passes cleanly without it.

---

## 2. Automatic Deployment via Cloudflare Workers Builds (GitHub)

Cloudflare Workers Builds can deploy MetScar automatically whenever a commit is pushed or merged into `main`. Because `web/src/wasm/` is gitignored and compiled from `crates/metscar-wasm`, the build uses `scripts/cloudflare-build.sh` to install the pinned Rust toolchain (`rust-toolchain.toml` + `wasm32-unknown-unknown`) and checksum-verified `wasm-pack 0.15.2` before running `npm ci`, `npm run wasm`, and `npm run build`.

### Cloudflare Workers Builds Settings

Configure these exact values on the existing **`metscar`** Worker in **Cloudflare Dashboard → Workers & Pages → `metscar` → Settings → Builds**:

| Dashboard Field | Value |
|---|---|
| **Existing Worker** | `metscar` |
| **Repository** | `Mukesh182005/MetScra` |
| **Production branch** | `main` |
| **Root directory** | `web` |
| **Build command** | `bash ../scripts/cloudflare-build.sh` |
| **Deploy command** | `npx --no-install wrangler deploy` |
| **Preview command** | `npx --no-install wrangler preview` |
| **Preview builds** | Disabled initially |
| **Build variable** | `NODE_VERSION=22.12.0` |
| **Build variable** | `SKIP_DEPENDENCY_INSTALL=1` |
| **Build cache** | Off |
| **Build watch include paths** | `web/*, crates/*, Cargo.toml, Cargo.lock, rust-toolchain.toml, rust-toolchain, scripts/cloudflare-build.sh` |
| **Build watch exclude paths** | None |

- **How production deployment works:** Merging a pull request or pushing to `main` triggers Cloudflare Workers Builds to clone the repo into `web`, run `bash ../scripts/cloudflare-build.sh`, and then run `npx --no-install wrangler deploy`.
- **Failure safety:** If `scripts/cloudflare-build.sh` exits non-zero (for example, a Rust/WASM build failure, checksum mismatch, or missing `web/dist/index.html`), the deploy step does not run and **a failed build never replaces the currently live production version**.

---

## 3. Manual Deployment Fallback (via Wrangler)

If you ever need to deploy manually from your computer (or upload a preview version while preview builds are off):

1. Authenticate Wrangler locally (opens Cloudflare OAuth in your browser):
   ```bash
   cd web
   npx wrangler login
   ```
2. Rebuild WASM, build the Vite production bundle, and deploy:
   ```bash
   cd web
   npm run cf:deploy
   ```
3. To rebuild WASM + Vite and upload a non-production preview version without replacing production:
   ```bash
   cd web
   npm run cf:preview
   ```

> `cf:dry-run`, `cf:preview`, and `cf:deploy` all run `npm run wasm && npm run build` automatically before invoking Wrangler so stale or missing WASM cannot be uploaded.

---

## 4. Production Domain & Hostnames

- **Canonical live production domain:** `https://metscar.mukeshmukki.tech/` — connected directly to the `metscar` Worker on Cloudflare Workers Static Assets. All canonical, Open Graph, Twitter Card, JSON-LD, `robots.txt`, and `sitemap.xml` URLs point to `https://metscar.mukeshmukki.tech/`.
- **Fallback / test hostname (non-canonical):** `https://metscar.mukeshrao1704.workers.dev/` — kept enabled (`"workers_dev": true` in `web/wrangler.jsonc`) strictly as a fallback/test hostname and marked `X-Robots-Tag: noindex` in `web/public/_headers` (alongside versioned preview URLs `https://:version.:subdomain.workers.dev/*`) so search engines index only `https://metscar.mukeshmukki.tech/`.

---

## 5. Rollback Steps

Cloudflare Workers keeps previous deployed versions:

- **Dashboard:** Go to **Workers & Pages → `metscar` → Deployments → Versions**, select the last known-good version, and click **Rollback**.
- **CLI:**
  ```bash
  cd web
  npx wrangler deployments list
  npx wrangler rollback
  ```

Because `/` and `/index.html` use `Cache-Control: public, max-age=0, must-revalidate` while `/assets/*` uses content-hashed immutable filenames, rollbacks immediately serve the previous HTML and matching JS/CSS/WASM bundle without stale asset mismatches.

---

## 6. Manual Post-Deployment Verification Checklist

Test **`https://metscar.mukeshmukki.tech/`** in **Chrome, Firefox, Safari, and mobile**:

- [ ] `https://metscar.mukeshmukki.tech/` loads with zero console errors and zero CSP violations (including with the JSON-LD `<script type="application/ld+json">` block).
- [ ] View-source / DevTools confirms `<link rel="canonical" href="https://metscar.mukeshmukki.tech/" />`, `og:url`, `og:image`, and `twitter:image` (`https://metscar.mukeshmukki.tech/og-card.png`) are present and absolute.
- [ ] `https://metscar.mukeshmukki.tech/robots.txt` returns `Sitemap: https://metscar.mukeshmukki.tech/sitemap.xml` and `https://metscar.mukeshmukki.tech/sitemap.xml` returns the canonical root URL.
- [ ] `https://metscar.mukeshmukki.tech/this-page-does-not-exist` returns HTTP `404` with the branded static MetScar 404 page (zero CSP errors), and `https://metscar.mukeshmukki.tech/#/this-route-does-not-exist` renders the in-app Not Found view.
- [ ] `https://metscar.mukeshrao1704.workers.dev/` (and any preview URL `https://<version>.<subdomain>.workers.dev/`) returns `X-Robots-Tag: noindex`.
- [ ] DevTools Network tab on Home shows `0` external requests and `0` `.wasm` / worker requests before interacting with a file or engine route.
- [ ] Refreshing an inner route (e.g. `/inspect` or `/#/inspect`) serves the app cleanly instead of a 404.
- [ ] DevTools Console confirms `window.crossOriginIsolated === true`.
- [ ] Response headers on `/` include `Content-Security-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Cache-Control: public, max-age=0, must-revalidate`.
- [ ] Response headers on `/assets/*.wasm` return `Content-Type: application/wasm` and `Cache-Control: public, max-age=31536000, immutable`.
- [ ] Upload a synthetic test PNG/JPEG in `01 Inspect`, verify findings appear, clean in `02 Cleaner`, confirm `PASS`, and download `*.clean.*`.
- [ ] Confirm in DevTools Network tab that no user file bytes are uploaded over the network during inspect, clean, or edit.
- [ ] Toggle Day/Night wavy ripple and verify zero flicker and zero console errors.
