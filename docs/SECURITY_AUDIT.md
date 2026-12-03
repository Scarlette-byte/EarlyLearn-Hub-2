# Security & Safe Browsing Audit — EarlyLearn Hub

**Audit Date:** 2026-12-03  
**Scope:** Static source (`src/`, `public/`, `index.html`), dependency tree (`package.json`, `package-lock.json`, `npm audit`), production build (`dist/`), Vercel routing/headers (`vercel.json`), and public page identity/trust signals.  
**Constraints Respected:** No authentication logic modified, no SQL applied, no deployment executed, no packages added or upgraded.

---

## 1. Executive Summary

No malicious code, hidden iframes, obfuscated scripts, credential harvesters, brand-impersonation pages, or unauthorized external data exfiltration endpoints were found in the codebase.

However, several **legitimate configuration gaps** were identified that commonly trigger automated phishing/deceptive warnings from Chrome Safe Browsing (especially on generic `*.vercel.app` hosting):

1. **Missing security headers in `vercel.json`** (no `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, or `Referrer-Policy`). **Fixed.**
2. **No public `/privacy` route and no visible Data Privacy Notice link or contact email on the login screen and dashboards**, making it difficult for automated crawlers and reviewers to verify the site's operator. **Fixed.**
3. **Runtime WASM fetch to third-party CDNs (`cdn.jsdelivr.net` / `unpkg.com`)** by `@lottiefiles/dotlottie-react` (`@lottiefiles/dotlottie-web@0.83.2`), which would both expose unexpected third-party domains and violate a strict CSP. **Fixed by self-hosting the `.wasm` asset.**
4. **`npm audit` vulnerabilities** (including `react-router` 6.x high/moderate advisories and `tinypool`/`vitest` dev-only critical advisories). **Reported below for planned upgrade.**
5. **Hosting on a generic `*.vercel.app` domain** rather than an official municipal subdomain (e.g., `earlylearn.manolofortich.gov.ph`), plus Google Search Console verification and Safe Browsing appeal. **Manual steps listed in Section 6.**

---

## 2. Source, `public/`, and `index.html` Audit

| Check | Result | Details |
| --- | --- | --- |
| Hidden or off-screen `<iframe>` | **Clean** | All `<iframe>` elements are visible in-modal previews for PDFs and video lessons (`src/components/admin/ProgramMonitoring.jsx`, `src/pages/StudentDashboard.jsx`, `src/pages/TeacherDashboard.jsx`). |
| Obfuscated / minified third-party scripts | **Clean** | None present in `src/`, `public/`, or `index.html`. |
| `eval()` / `new Function()` / `document.write()` | **Clean** | Zero occurrences across `src/`, `public/`, and `index.html`. |
| `atob()` usage | **Clean (3 legitimate uses)** | `src/lib/roles.js` (decodes JWT payload `app_metadata` JSON), `src/pages/StudentDashboard.jsx`, and `src/pages/TeacherDashboard.jsx` (converts legacy `data:` base64 URLs to `Blob` URLs for preview/download). |
| Inline `<script>` from unknown domains | **Clean** | `index.html` loads only `/src/main.jsx` (`type="module"`) and Google Fonts CSS (`https://fonts.googleapis.com`). |
| External redirects | **Clean** | Auth redirects (`GoogleAuthButton.jsx`, `Login.jsx`, `AdminManageUsers.jsx`) use `${window.location.origin}/auth/callback` or `${window.location.origin}/login`. Post-login `?next=` is validated by `isPathAllowedForRole()` in `src/lib/routes.js`, which rejects non-`/` and `//` targets and enforces an explicit allowlist of role routes. |
| Form `action` / external `fetch()` | **Clean** | No HTML `<form action="...">`. `fetch()` only calls same-origin `/templates/reports/...`, bundled local logo images (`src/lib/templateExport.js`), optional `VITE_REPORT_SERVICE_URL` (`http://localhost:8001` in `.env.example`, unset in production build), and Supabase (`https://igdhovaqbntalbrgzebu.supabase.co`). |
| Brand imitation (Google, Facebook, etc.) | **Clean** | `src/components/GoogleAuthButton.jsx` triggers standard `supabase.auth.signInWithOAuth({ provider: 'google' })` redirect; no third-party login form is imitated. |

### Hardening Note (Not Changed in This Audit)
- `resolveViewableMediaUrl()` in `src/lib/mediaStorage.js` returns non-`storage://` URLs as-is. In a future change, validate that external media URLs begin with `https://` or `http://` before passing them to `<iframe>` or `window.open()` so `javascript:` URIs can never be stored or opened even by a compromised teacher account.

---

## 3. Dependency & Lockfile Audit (`npm audit`)

- **Lockfile integrity:** All **268** packages in `package-lock.json` resolve from `https://registry.npmjs.org/` (0 third-party/unknown registries).
- **Recent dependencies in git history:** `@tanstack/react-query` (`7d28df7`) and `@lottiefiles/dotlottie-react` (`4f5822d`, replacing `lottie-react`) are legitimate, widely used packages.
- **`npm audit` summary:** **9 vulnerabilities** (5 moderate, 2 high, 2 critical):

| Package | Severity | Scope | Advisory / Impact | Fix Path |
| --- | --- | --- | --- | --- |
| `tinypool` (`<=2.1.1`) via `vitest` (`<=4.1.10`) | **Critical** | `devDependencies` only (not bundled in `dist/`) | Prototype Pollution to RCE (`GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr`); Vitest API/UI dev server RCE (`GHSA-9crc-q9x8-hgqq`, `GHSA-5xrq-8626-4rwp`). | `npm audit fix` (updates `vitest` / `tinypool`) |
| `react-router` (`6.0.0 - 7.18.2`) via `react-router-dom` (`^6.26.0`) | **High** | Production dependency | Polynomial-time ReDoS (`GHSA-x8j4-g9rr-8j87`); moderate open-redirect advisories via backslash/tab (`GHSA-wrjc-x8rr-h8h6`, `GHSA-7m2v-44vx-v55w`) and SSR `deserializeErrors()` (`GHSA-337j-9hxr-rhxg`). *(Mitigated in this app by `isPathAllowedForRole()` route allowlisting and SPA-only rendering.)* | Upgrade to `react-router-dom@7.x` (breaking major version — test routing thoroughly) |
| `vite` (`<=6.4.3`) | **High** | `devDependencies` only | Windows `launch-editor` `fs.existsSync()` bypass (`GHSA-587h-7wmj-h5pm`) and moderate dev-server path traversal / `esbuild` advisories. | `npm audit fix --force` (upgrades `vite`, breaking change) |
| `@vitest/mocker`, `esbuild`, `vite-node`, `postcss-selector-parser` | **Moderate** | `devDependencies` only | Dev/test tooling advisories. | `npm audit fix` / major `vite` upgrade |

---

## 4. External Domains Found in `dist/`

### Active Runtime Domains
1. **`igdhovaqbntalbrgzebu.supabase.co`** (`https://` and `wss://`) — Configured Supabase backend (Auth, PostgREST, Storage signed URLs, Edge Functions, Realtime).
2. **`fonts.googleapis.com`** & **`fonts.gstatic.com`** — Google Fonts (`Baloo 2`, `Fraunces`, `Nunito`) linked in `index.html`.
3. **`cdn.jsdelivr.net` / `unpkg.com` *(Mitigated)*** — `@lottiefiles/dotlottie-web@0.83.2` contains default fallback URLs for `dotlottie-player.wasm`. **Fixed** by calling `setWasmUrl()` in `src/components/ui/Loader.jsx` with the locally bundled `dist/assets/dotlottie-player-*.wasm` file so no runtime request leaves `'self'`.

### Conditional / User-Provided Domains
- **`www.youtube.com` / `player.vimeo.com`** (`src/lib/mediaStorage.js`) — Used only if a teacher attaches a YouTube or Vimeo link to a learning module. Under the strict `'self'` + Supabase + Google Fonts CSP, third-party `<iframe>` embeds are blocked by default; if video embeds are required in production, add `https://www.youtube.com https://player.vimeo.com` to `frame-src` in `vercel.json`.

### Inert String Literals inside Third-Party Libraries (No Network Requests)
- `cdnjs.cloudflare.com/ajax/libs/pdfobject/2.1.1/pdfobject.min.js` (unused `pdfobjectnewwindow` branch in `jspdf`; app only calls `doc.save()`).
- Documentation, license, SVG/XML namespace, and local fallback strings inside `jspdf`, `html2canvas`, `core-js`, `react`, and `@supabase/supabase-js` (`github.com`, `reactjs.org`, `opensource.org`, `html2canvas.hertzen.com`, `www.fpdf.org`, `www.myersdaily.org`, `www.phpied.com`, `www.cs.cmu.edu`, `www.w3.org`, `jspdf.default.namespaceuri`, `localhost:9999`).

---

## 5. Fixes Applied

1. **`vercel.json` — Security Headers & Rewrite Audit:**
   - Verified no open redirects or external wildcard rewrites exist (`/(.*)` -> `/index.html` only; `public/_redirects` has `/* /index.html 200`).
   - Added standard security headers for `/(.*)`:
     - `Content-Security-Policy`: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.supabase.co; media-src 'self' blob: https://*.supabase.co; connect-src 'self' https://*.supabase.co wss://*.supabase.co; frame-src 'self' blob: https://*.supabase.co; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests`
     - `X-Content-Type-Options: nosniff`
     - `Referrer-Policy: strict-origin-when-cross-origin`
     - `X-Frame-Options: DENY`
     - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
2. **`src/components/ui/Loader.jsx` — Self-Hosted WASM:**
   - Configured `setWasmUrl()` using `@lottiefiles/dotlottie-web/dotlottie-player.wasm?url` so Vite bundles the WASM into `dist/assets/` and the app does not fetch from `cdn.jsdelivr.net` or `unpkg.com`.
3. **Clear App Identification, Privacy Notice & Contact Email:**
   - Added `src/pages/PrivacyNotice.jsx` and public `/privacy` route in `src/App.jsx`.
   - Added `src/components/AppIdentityFooter.jsx` displaying **EarlyLearn Hub • Municipality of Manolo Fortich MSWDO**, a link to **Data Privacy Notice** (`/privacy`), and contact email **`mswdo@manolofortich.gov.ph`** across `AuthBookShell.jsx`, `DashboardLayout.jsx` (which also updates `document.title` per active page), `Login.jsx`, `SignUp.jsx`, `GoogleSetup.jsx`, `TeacherSignUp.jsx`, `AdminInviteAccept.jsx`, and `EmailAction.jsx`.

---

## 6. Manual Steps Required (In Order)

1. **Deploy the Updated Build to Vercel:**
   - Commit and push these changes (or redeploy from your Vercel dashboard) so the new `vercel.json` security headers, `/privacy` route, self-hosted WASM, and visible contact/privacy footer are live.
   - Verify headers on the live URL (`curl -I https://<your-domain>/login` or browser DevTools → Network) and test Sign in with Google, email login, and Supabase Realtime/Storage to confirm no CSP blocks occur.
2. **Configure a Custom Official Domain (Strongly Recommended):**
   - Moving off `*.vercel.app` to an official municipal subdomain (e.g., `earlylearn.manolofortich.gov.ph`) dramatically reduces Safe Browsing false positives, since `vercel.app` is shared with many untrusted third-party sites.
   - In **Vercel → Project Settings → Domains**, add `earlylearn.manolofortich.gov.ph`, obtain the `CNAME` / `A` record, and ask the Municipality of Manolo Fortich IT administrator to add it in DNS.
   - Update **Supabase → Authentication → URL Configuration** (`Site URL` and `Redirect URLs`) and **Google Cloud Console → OAuth 2.0 Client → Authorized JavaScript origins & Authorized redirect URIs** (plus OAuth Consent Screen Privacy Policy URL `https://<your-domain>/privacy`).
3. **Verify Ownership in Google Search Console:**
   - Open [Google Search Console](https://search.google.com/search-console) and add your deployed domain (prefer a **Domain** property via DNS `TXT` record if using a custom domain, or **URL prefix** via HTML meta tag / DNS for `.vercel.app`).
   - Check **Security & Manual Actions → Security issues** to view any specific flagged URLs or reasons reported by Google.
4. **Submit a Safe Browsing Review Request:**
   - Once the updated site is live and verified in Search Console:
     - If flagged in Search Console → **Security issues**, click **Request Review**, explain that this is the official Early Childhood Care & Development portal for the Municipality of Manolo Fortich MSWDO (`mswdo@manolofortich.gov.ph`), and summarize the fixes (CSP/security headers added, public `/privacy` Data Privacy Notice and contact email visible on all pages, third-party CDN WASM fetch removed).
     - Also submit Google's public false-positive form: [Report Incorrect Phishing Warning](https://safebrowsing.google.com/safebrowsing/report_error/).
5. **Plan Dependency Remediation (Separate Maintenance PR):**
   - Run `npm audit fix` in a test branch to resolve the dev-only `tinypool`/`vitest` critical advisories, and schedule a separate tested upgrade of `react-router-dom` (`v6` → `v7`) and `vite` (`v5` → `v8`).
