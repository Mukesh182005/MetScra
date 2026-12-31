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

## 2. First Deployment (Manual via Wrangler, `workers.dev`, Free Plan)

**The first deployment will be run manually from your computer using Wrangler** (see Section 3 for why Cloudflare Workers Builds Git auto-deployment is not ready yet).

1. Authenticate Wrangler locally (opens Cloudflare OAuth in your browser):
   ```bash
   cd web
   npx wrangler login
   ```
2. Rebuild WASM, build the Vite production bundle, and deploy to your free `*.workers.dev` address:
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

## 3. Cloudflare Workers Builds (Git Integration — Not Ready Yet)

> **Status: Not ready yet.** Do **not** connect GitHub to Cloudflare Workers Builds yet.
>
> **Why:** `web/src/wasm/` is gitignored and must be compiled from `crates/metscar-wasm` using Rust (`1.101.0`, `wasm32-unknown-unknown`) and `wasm-pack`. The standard Cloudflare Workers Builds runner does not pre-install Rust or `wasm-pack`, so a Git-triggered build will fail unless a custom bootstrap step installs them or builds are triggered from a Rust-capable CI runner.

### Future Reference Settings (Do Not Enable Until Rust/`wasm-pack` Build Support Is Added)

| Dashboard Field | Future Reference Value | Notes / Warning |
|---|---|---|
| **Root directory** | `web` | App `package.json` and `wrangler.jsonc` live in `web/`. |
| **Package manager** | `npm` | Uses `web/package-lock.json`. |
| **Build command** | `npm ci && npm run wasm && npm run build` | **Requires Rust `1.101.0` + `wasm-pack` on the build runner** (not present in default Cloudflare Workers Builds images). |
| **Deploy command** | `npx wrangler deploy` | Publishes production to `workers.dev` (and later custom domain). |
| **Non-production branch (Preview) command** | `npx wrangler versions upload` | Creates an isolated `https://<version>.<subdomain>.workers.dev` preview URL with `X-Robots-Tag: noindex`. |
| **Build output directory** | `./dist` | Configured in `web/wrangler.jsonc`. |
| **Environment variables / secrets** | None (`0` `VITE_*` variables) | No API keys or backend secrets needed. |

---

## 4. Connecting a Custom Domain (Later)

Once your manual `workers.dev` deployment is verified:

1. In **Cloudflare Dashboard → Workers & Pages → `metscar` → Settings → Domains & Routes**, add your custom domain.
2. Confirm HTTPS works across the apex domain and any subdomains before enabling HSTS.
3. Update `web/index.html` with the absolute `<link rel="canonical">`, `og:url`, `og:image`, and `twitter:image` URLs for your custom domain.
4. Optionally add `Strict-Transport-Security: max-age=31536000` to `web/public/_headers` (do not enable `includeSubDomains` or `preload` until every subdomain is permanently HTTPS-only).
5. Consider setting `"workers_dev": false` in `web/wrangler.jsonc` or keeping `X-Robots-Tag: noindex` on `workers.dev` so only the custom domain is indexed.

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

Test the live `workers.dev` URL in **Chrome, Firefox, Safari, and mobile**:

- [ ] Homepage loads with zero console errors and zero CSP violations.
- [ ] DevTools Network tab on Home shows `0` external requests and `0` `.wasm` / worker requests before interacting with a file or engine route.
- [ ] Refreshing an inner route (e.g. `/inspect` or `/#/inspect`) serves the app cleanly instead of a 404.
- [ ] DevTools Console confirms `window.crossOriginIsolated === true`.
- [ ] Response headers on `/` include `Content-Security-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Cache-Control: public, max-age=0, must-revalidate`.
- [ ] Response headers on `/assets/*.wasm` return `Content-Type: application/wasm` and `Cache-Control: public, max-age=31536000, immutable`.
- [ ] Check a preview URL (`https://<version>.<subdomain>.workers.dev/`) for `X-Robots-Tag: noindex`.
- [ ] Upload a synthetic test PNG/JPEG in `01 Inspect`, verify findings appear, clean in `02 Cleaner`, confirm `PASS`, and download `*.clean.*`.
- [ ] Confirm in DevTools Network tab that no user file bytes are uploaded over the network during inspect, clean, or edit.
- [ ] Toggle Day/Night wavy ripple and verify zero flicker and zero console errors.
