# Section 2: System Installation and Configuration

This section covers local development setup and production deployment across all four EarlyLearn Hub runtime layers: (1) React/Vite SPA on Vercel, (2) Supabase database, auth, storage, Realtime, and Edge Functions, (3) Python FastAPI Report Service, and (4) Brevo/Resend email + Google OAuth integrations.

> **Environment Recommendation `[PROPOSED]`:** Maintain separate **Local Dev (`localhost`)**, **Staging (`<STAGING_PROJECT_REF>`)**, and **Production (`<SUPABASE_PROJECT_REF>`)** Supabase projects so migrations (`001–048`) and Edge Function updates can be tested safely before modifying live municipal data.

---

## 2.1 Environment Variables & Secrets Inventory

Never commit `.env`, `.env.local`, or Supabase secret values to Git. Never place `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `BREVO_API_KEY`, or webhook secrets in `VITE_*` frontend variables (Vite bundles all `VITE_*` variables into public browser JavaScript).

| Variable Name | Scope | Purpose | Where Set | Public / Secret |
|---|---|---|---|---|
| `VITE_SUPABASE_URL` | Frontend | Base URL `https://<SUPABASE_PROJECT_REF>.supabase.co` for `supabaseClient.js` | `.env` / Vercel Env Vars | **Public** |
| `VITE_SUPABASE_ANON_KEY` | Frontend | Supabase anonymous public key (`apikey` header for PostgREST/Auth) | `.env` / Vercel Env Vars | **Public** |
| `VITE_REPORT_SERVICE_URL` | Frontend | Optional HTTPS base URL of Python FastAPI Report Service (e.g. `http://localhost:8001` or container host URL) | `.env` / Vercel Env Vars | **Public** |
| `SUPABASE_URL` | CLI / Scripts / Report Svc / Edge | Project URL for admin scripts (`bootstrap-first-admin.mjs`), Edge Functions, and `services/reports` | Shell / Container / Supabase Auto | **Server Config** |
| `SUPABASE_ANON_KEY` | Python Report Service | Used by `security.py` to forward caller JWTs to PostgREST (`fetch_supabase_rows`, `log_event`) & `/auth/v1/user` | `services/reports/.env` / Host Env | **Public Key (Server)** |
| `SUPABASE_SERVICE_ROLE_KEY` | CLI / Scripts / Edge | Full RLS-bypassing admin key (`create-parent`, `admin-invite`, `delete-teacher`, `bootstrap-first-admin.mjs`) | Supabase Auto (Edge) / CLI Shell | **CRITICAL SECRET** |
| `SUPABASE_JWT_SECRET` | Python Report Service | HS256 JWT signing secret for offline token verification (`security.py`); falls back to `/auth/v1/user` if omitted | `services/reports/.env` / Host Env | **CRITICAL SECRET** |
| `APP_ORIGIN` | Edge Functions & Report Service | Production frontend origin (`https://<VERCEL_DOMAIN>`); comma-separated origins in `services/reports` CORS | Supabase Secrets & Report Host | **Config** |
| `RATE_LIMIT_PER_MIN` | Python Report Service | Per-IP rate limit ceiling (`60` default in `.env.example`) | `services/reports/.env` / Host Env | **Config** |
| `EMAIL_NOTIFICATIONS_ENABLED` | Edge Functions | Global kill switch (`true` to send; `false` suppresses delivery cleanly) | Supabase Edge Function Secrets | **Config** |
| `EMAIL_PROVIDER` | Edge Functions | Active email provider (`brevo` or `resend`; defaults to `resend` if unset in `_shared/emailProvider.ts`) | Supabase Edge Function Secrets | **Config** |
| `BREVO_API_KEY` | Edge Functions | Brevo REST v3 API key (`xkeysib-...`, **not** SMTP password) for transactional email & contact sync | Supabase Edge Function Secrets | **CRITICAL SECRET** |
| `RESEND_API_KEY` | Edge Functions | Resend API key (`re_...`) if `EMAIL_PROVIDER=resend` | Supabase Edge Function Secrets | **CRITICAL SECRET** |
| `EMAIL_FROM` / `BREVO_SENDER_EMAIL` | Edge Functions | Verified sender address (e.g. `EarlyLearn Hub <<SENDER_EMAIL>>`); **must be verified in Brevo Senders** | Supabase Edge Function Secrets | **Config** |
| `EMAIL_REPLY_TO` | Edge Functions | Optional municipal reply-to inbox (e.g. `mswdo@manolofortich.gov.ph`) | Supabase Edge Function Secrets | **Config** |
| `EMAIL_SIGNING_SECRET` | Edge Functions | 32+ char secret for HMAC-signing one-click unsubscribe URLs | Supabase Edge Function Secrets | **CRITICAL SECRET** |
| `EMAIL_WEBHOOK_SECRET` | Edge Functions & DB Webhook | Shared secret matched against `x-webhook-secret` header on `send-notification-emails` | Supabase Edge Function Secrets | **CRITICAL SECRET** |
| `BREVO_WEBHOOK_SECRET` | Edge Functions | Shared secret verifying inbound Brevo bounce/spam/unsubscribe webhooks (`brevo-webhook`) | Supabase Edge Function Secrets | **CRITICAL SECRET** |
| `EMAIL_DAILY_CAP` | Edge Functions | Daily send cap (`250` default leaves 50-email buffer under Brevo Free `300/day`) | Supabase Edge Function Secrets | **Config** |
| `BREVO_LIST_ID` / `BREVO_TEMPLATE_*` | Edge Functions (Optional) | Optional Brevo Contact List ID and 4 template IDs (`CLASS_UPDATE`, `ANNOUNCEMENT`, `SUBMISSION_APPROVAL`, `VERIFY_EMAIL`) | Supabase Edge Function Secrets | **Config** |
| `ADMIN_EMAIL` / `ADMIN_NAME` / `ADMIN_PASSWORD` | Bootstrap Script (One-Time) | Used only when invoking `node scripts/bootstrap-first-admin.mjs` | Interactive / One-Time Shell | **CRITICAL SECRET** |

> **Table 2.1:** Complete Environment Variable & Secret Catalog (extracted from `.env.example`, `services/reports/.env.example`, `supabase/functions/`, `scripts/`).

---

## 2.2 Local Development Setup `[IMPLEMENTED]`

### Step 1: Clone Repository & Install Dependencies
1. Ensure **Git**, **Node.js** (v20 LTS or newer), **npm**, **Python 3.12**, and **Docker Desktop** (if running local Supabase or the Report container) are installed.
2. Clone the repository and install JavaScript dependencies:
   ```powershell
   git clone <REPO_URL> EarlyLearn-Hub-2
   cd EarlyLearn-Hub-2
   npm install
   ```
3. Verify baseline tests and static token checks run locally:
   ```powershell
   npm test
   npm run check:palette
   node scripts/check-contrast-tokens.mjs
   ```

### Step 2: Configure Local Frontend Environment
1. Copy the root template without committing `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Edit `.env` with your **development/staging** project values:
   ```env
   VITE_SUPABASE_URL=https://<DEV_SUPABASE_PROJECT_REF>.supabase.co
   VITE_SUPABASE_ANON_KEY=<DEV_SUPABASE_ANON_KEY>
   VITE_REPORT_SERVICE_URL=http://localhost:8001
   ```
3. Start the Vite development server (`vite.config.js` runs SPA mode on port `5173`):
   ```powershell
   npm run dev
   ```

### Step 3: Optional Local Supabase Stack via CLI `[DOCUMENTED, NOT TESTED]`
`supabase/config.toml` pre-configures local PostgreSQL 17 (`54322`), API Gateway (`54321`), Studio (`54323`), Local SMTP Inbucket (`54324`), Pooler (`54329`), and Deno v2 Edge Runtime (`8083`):

1. Ensure Docker Desktop is running.
2. Start local Supabase and inspect local credentials (`EMAIL_NOTIFICATIONS_ENABLED=false` in `supabase/.env` prevents real email sends locally):
   ```powershell
   npx supabase start
   npx supabase status
   ```
3. Serve Edge Functions locally if testing functions:
   ```powershell
   npx supabase functions serve --env-file supabase/.env
   ```

---

## 2.3 Supabase Cloud Project & Database Migrations (`001–048`) `[IMPLEMENTED]` / `[DOCUMENTED, NOT TESTED]`

### Step 1: Create Supabase Project
1. Sign in to [Supabase Dashboard](https://supabase.com/dashboard) → **New Project**.
2. Set project name (`EarlyLearn-Hub-Prod`), region (`ap-southeast-1` Singapore recommended for lowest latency from Bukidnon), and a strong Postgres database password stored in the MSWDO IT password manager.
3. Wait for provisioning, then copy `<SUPABASE_PROJECT_REF>`, Project URL, `anon` key, `service_role` JWT, and JWT Secret from **Project Settings → API Keys**.

### Step 2: Apply SQL Migrations in Strict Numeric Order
Per `docs/APPLY_ORDER.md`, **always apply migrations in strict numeric order `001` through `048`** via **Supabase Dashboard → SQL Editor** (or `npx supabase link --project-ref <SUPABASE_PROJECT_REF>` then `npx supabase db push`). Reference **Appendix B** for the full 48-file inventory. Key milestones in the sequence include:

1. **Core Schema, RLS & Seed (`001–011`):** Tables (`001–004`), RLS policies (`005`), **22 Manolo Fortich barangays + initial CDCs (`006`)**, private storage buckets (`007`), notification triggers (`008`), `audit.logs` (`009`), views (`010`), and category icons (`011`).
2. **Governance, Approval, Security & RLS Fix (`012–020`):** Admin invites (`012`), single `admin` consolidation & self-demotion trigger (`014`), legacy plaintext credential scrub (`015`), teacher self-registration & `teacher-proofs` bucket (`016`), archive/withdrawal metadata (`017`), curriculum guide assignments & `update_learner_and_guardian` RPC (`018`), email outbox/Brevo setup (`019`, `021`), and **cycle-free `SECURITY DEFINER` RLS helpers (`020_rls_recursion_fix.sql`)**.
3. **Normalization, Signup, Sync, Notifications & CDC Rename (`022–028`):** Normalized registration codes & rate limiting (`022`), ECCD age-bracket SQL helper & legacy learner backfill (`023`), `sync_non_admin_role_claim()` role claim trigger (`024`), `generated_reports` & **14-table `supabase_realtime` publication (`025`)**, 90-day notification retention & triggers (`026`), **rename `cdcs` → `child_development_centers` (`027`)**, and schema alignment + `eccd_assessments.updated_at` (`028`).
4. **Signup Repairs, OAuth, Email Triggers & Curriculum Progress (`029–048`):** Rename leftovers & parent-child name repairs (`029–030`), unified onboarding RPCs (`031`), Google OAuth `complete_google_signup` & fixes (`032–042`), non-blocking email trigger restoration (`043`), **Curriculum-to-Progress flow (`044`)**, invite & class-scoped roster tightening (`045`), targeted announcements & birthdate bounds (`046`), unlinked legacy student cleanup (`047`), and **`submissions` pre-003 schema & storage policy alignment (`048`)**.

### Step 3: Post-Migration Checks & Schema Cache Reload
After applying migrations (especially `027`, `028`, `044`–`048`):

1. Run `supabase/diagnostics/rename_leftovers.sql` and `supabase/diagnostics/rename_check.sql` in Supabase SQL Editor and confirm **0 leftover `cdcs` references** in functions, views, triggers, or policies.
2. Run duplicate CDC cleanup review if seeded twice (`supabase/diagnostics/cleanup_duplicate_cdcs_preview.sql` / `merge_and_soft_delete_duplicate_cdcs.sql` — never auto-run without review).
3. Reload PostgREST schema cache (`docs/APPLY_ORDER.md`):
   ```sql
   NOTIFY pgrst, 'reload schema';
   ```

---

## 2.4 Authentication, Role Claims, Storage & Realtime Configuration `[IMPLEMENTED]` / `[DOCUMENTED, NOT TESTED]`

1. **Auth Settings (Supabase Dashboard → Authentication → Providers & URL Configuration):**
   * Enable **Email** provider and **Allow new users to sign up**. Set **Minimum password length = 8** to match `src/lib/passwordPolicy.js` (`PASSWORD_MIN_LENGTH = 8`; local `config.toml` defaults to `6`).
   * Set **Site URL** to `https://<VERCEL_DOMAIN>` and add **Redirect URLs**: `https://<VERCEL_DOMAIN>/auth/callback`, `https://<VERCEL_DOMAIN>/login`, and `http://localhost:5173/auth/callback` (if local dev uses the project).
   * Enable **Captcha** (Cloudflare Turnstile / hCaptcha) `[PROPOSED]` — disabled in local `config.toml`; recommended for production authentication forms.
2. **JWT Role Claim Synchronization (`app_metadata.role`):**
   * Note from codebase inspection: **No custom GoTrue Access Token Hook (`[auth.hook.custom_access_token]`) is defined in `supabase/migrations/`** (it remains commented out in `config.toml`). Instead, EarlyLearn Hub writes server-trusted `raw_app_meta_data` directly at write-time via:
     * Database trigger **`trg_sync_non_admin_role_claim`** (`024`) on `public.profiles` for `'student'` and `'teacher'`;
     * SQL RPC **`complete_google_signup`** (`032`, `042`, `045`);
     * Edge Functions **`teacher-approval`**, **`admin-invite`**, **`admin-account-action`**, **`create-parent`**, **`complete-password-change`**, and **`admin-reset-password`**.
3. **Private Storage Buckets (`007`, `016`, `018`, `044`, `048`):**
   * Verify **Authentication/Storage → Buckets** contains three **`public = false`** buckets with strict path-scoped RLS (`storage.foldername(name)`):
     1. **`teacher-materials`** (`25 MB` max, images/PDF/Word/PPT/audio/video) — teacher materials & curriculum guides.
     2. **`student-submissions`** (`25 MB` max) — parent uploads under `{parent_uid}/assignment_{id}/...`, accessed strictly via short-lived signed URLs (`mediaStorage.js`).
     3. **`teacher-proofs`** (`10 MB` max, `016`) — educator appointment proof PDFs/images readable by owner and active admins only.
4. **Realtime Publication (`025`, `027`):**
   * Verify `supabase_realtime` includes `teachers`, `students`, `enrollments`, `classes`, `child_development_centers`, `curricula`, `curriculum_guide_assignments`, `assignments`, `materials`, `submissions`, `submission_feedback` (if present), `announcements`, `notifications`, and `generated_reports`.

---

## 2.5 Deploying Edge Functions, Secrets & Database Webhooks `[IMPLEMENTED]` / `[DOCUMENTED, NOT TESTED]`

1. **Log in and link the Supabase CLI:**
   ```powershell
   npx supabase login
   npx supabase link --project-ref <SUPABASE_PROJECT_REF>
   ```
2. **Set Edge Function Secrets** (replace placeholders; never commit values):
   ```powershell
   npx supabase secrets set `
     EMAIL_NOTIFICATIONS_ENABLED=true `
     EMAIL_PROVIDER=brevo `
     BREVO_API_KEY="<BREVO_API_KEY>" `
     EMAIL_FROM="EarlyLearn Hub <<SENDER_EMAIL>>" `
     EMAIL_REPLY_TO="mswdo@manolofortich.gov.ph" `
     EMAIL_DAILY_CAP=250 `
     EMAIL_SIGNING_SECRET="<RANDOM_32_CHAR_SECRET>" `
     EMAIL_WEBHOOK_SECRET="<RANDOM_WEBHOOK_SECRET>" `
     BREVO_WEBHOOK_SECRET="<RANDOM_BREVO_WEBHOOK_SECRET>" `
     APP_ORIGIN="https://<VERCEL_DOMAIN>"
   ```
3. **Deploy All Active Edge Functions:**
   Notice `supabase/config.toml` sets `verify_jwt = false` per function because each function enforces its own strict auth (`getUser(token)`, `app_metadata.role`, `x-webhook-secret`, or HMAC token):
   ```powershell
   npx supabase functions deploy `
     admin-account-action `
     admin-invite `
     admin-reset-password `
     brevo-webhook `
     complete-password-change `
     create-admin `
     create-parent `
     delete-teacher `
     notification-email-preferences `
     send-notification-emails `
     teacher-approval `
     teacher-register
   ```
4. **Configure Automatic Email Delivery Webhook (`POST`):**
   In **Supabase Dashboard → Database → Webhooks → Create a new hook**:
   * **Name:** `auto_send_notification_emails`
   * **Table:** `public.email_outbox` | **Events:** `Insert`
   * **Type:** `HTTP Request` | **Method:** **`POST`** *(never `GET`, which returns `405 Method not allowed`)*
   * **URL:** `https://<SUPABASE_PROJECT_REF>.supabase.co/functions/v1/send-notification-emails`
   * **HTTP Headers:** `Content-Type: application/json` and **`x-webhook-secret: <EMAIL_WEBHOOK_SECRET>`** *(must go in HTTP Headers, not `?x-webhook-secret=` URL query string; alternatively `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>`)*.
5. **Scheduled Retries & Notification Archival Cron `[PROPOSED]`:**
   Configure a 5-minute scheduled invocation of `send-notification-emails` (to process exponential backoff retries and next-UTC-day cap rollovers) and a periodic SQL job executing `SELECT public.archive_old_notifications(90);`.

![Figure 4: EarlyLearn Hub Login Screen (/login)](screenshots/figure-04-login.png)

---

## 2.6 Bootstrapping the First MSWD Administrator `[IMPLEMENTED]`

Because public admin sign-up and legacy `create-admin` (`HTTP 410 Gone`) are disabled (`014`), the very first active administrator on a fresh database is created manually once using `scripts/bootstrap-first-admin.mjs`:

1. Ensure migrations `001–048` are already applied.
2. Run from repository root (do not store credentials in shell profile):
   ```powershell
   $env:SUPABASE_URL="https://<SUPABASE_PROJECT_REF>.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY="<SERVICE_ROLE_KEY>"
   $env:ADMIN_EMAIL="<ADMIN_EMAIL>"
   $env:ADMIN_NAME="MSWDO Administrator"
   node scripts/bootstrap-first-admin.mjs
   ```
3. Enter a strong password (`>= 12` chars recommended; min `8`) when prompted. The script verifies zero active admins exist, creates the Auth user (`email_confirm: true`, `app_metadata: { role: 'admin', must_change_password: false }`), upserts `public.profiles`, and exits. Clear terminal environment variables afterward (`Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY`).
4. **Subsequent Admins:** Created exclusively via **Manage Users → Admins → Invite Admin** (`admin-invite` → `/admin-invite?code=...`), never with admin-chosen passwords or Google Sign-In.

> **Figure 5: Parent Sign-Up Form Placeholder** — Capture on route `/signup` while logged out. Verify the Teacher Registration Code input, Show/Hide password eye toggle, enlarged (`24×24px`) Data Privacy checkbox, and Privacy Notice link are visible.

---

## 2.7 Vercel Frontend Deployment & Python Report Service `[IMPLEMENTED]` / `[DOCUMENTED, NOT TESTED]`

### Vercel Hosting (`vercel.json`, `public/_redirects`, `vite.config.js`)
1. Connect the Git repository in **Vercel → Add New Project**:
   * **Framework Preset:** `Vite` | **Root Directory:** `.`
   * **Build Command:** `npm run build` | **Output Directory:** `dist`
2. Set **Environment Variables** in Vercel (**Production** & **Preview**):
   * `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and optionally `VITE_REPORT_SERVICE_URL` (HTTPS container URL).
3. Verify `vercel.json` is active in the deployed commit:
   * SPA rewrite `"/((?!assets/|.*\\..*).*)" → "/index.html"` prevents missing `/assets/*.js` chunks from returning `200 text/html`.
   * Security headers enforce `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and strict CSP. **Important:** If deploying `VITE_REPORT_SERVICE_URL` on a non-Supabase origin (e.g., `https://<REPORT_HOST>.onrender.com`), append that origin to `connect-src` in `vercel.json` before deploying so the browser CSP permits `fetch()` calls to `/health` and `/reports/*`.

### Python FastAPI Report Service (`services/reports`)
1. **Local Execution (`services/reports/README.md`):**
   ```powershell
   cd services\reports
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   Copy-Item .env.example .env   # Fill SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET, APP_ORIGIN
   uvicorn main:app --host 0.0.0.0 --port 8001 --reload
   curl http://localhost:8001/health   # Expect {"status":"ok"}
   ```
2. **Docker / Container Hosting (`services/reports/Dockerfile`, `docker-compose.yml`):**
   * Build from repository root so `templates/reports/*.docx` and `services/reports/` are both packaged inside the `python:3.12-slim` + `libreoffice-writer` image:
     ```powershell
     docker build -f services/reports/Dockerfile -t earlylearn-reports .
     docker run --rm -p 8001:8001 --env-file services/reports/.env earlylearn-reports
     ```
   * Deploy the Dockerfile to Render / Railway / Fly.io (build context = repo root, port `8001`), set `APP_ORIGIN=https://<VERCEL_DOMAIN>` (supports comma-separated list for staging + production), copy the HTTPS URL to Vercel `VITE_REPORT_SERVICE_URL`, and redeploy Vercel.

> **Figure 6: Admin CDC Monitoring & Official Report Export Placeholder** — Capture on route `/admin/daycare-centers` logged in as `admin`, showing live CDC rows and the `Download (.docx)` report controls.

---

## 2.8 Email Provider (Brevo) & Google OAuth Setup `[DOCUMENTED, NOT TESTED]`

### Brevo Configuration (`docs/EMAIL_NOTIFICATIONS.md`)
1. Create and verify a Brevo account → enable **Transactional Emails**.
2. **Authenticate Sender or Domain:**
   * Single sender testing: **Senders, Domains & Dedicated IPs → Senders → Add a sender** matching `EMAIL_FROM` and confirm verification email (otherwise Brevo returns HTTP `400` → `brevo_bad_request`).
   * Production domain (`[PROPOSED]` recommended): Add municipal subdomain (e.g., `mail.manolofortich.gov.ph`) in **Domains**, have the municipal IT admin publish the **SPF (`TXT`)**, **DKIM (`TXT`/`CNAME`)**, and **DMARC (`_dmarc` `TXT`)** DNS records, and click **Authenticate**.
3. Generate a **Brevo REST API v3 Key** (`xkeysib-...`, under **SMTP & API → API Keys**) and set `BREVO_API_KEY`. Ensure **Security → Authorized IPs** does not block Supabase Edge Function IPs (otherwise Brevo returns `401/403` → `brevo_auth_invalid`).
4. *(Optional)* Upload `docs/email-templates/` (`.html` + `.txt`) to Brevo Transactional Templates and set `BREVO_TEMPLATE_*` IDs; create a Brevo Contact List with custom attributes `FIRSTNAME`, `ROLE`, `CLASS_OR_CDC` and set `BREVO_LIST_ID`.
5. Configure Brevo webhook (`Transactional → Settings → Webhooks`) pointing `POST` to `https://<SUPABASE_PROJECT_REF>.supabase.co/functions/v1/brevo-webhook?secret=<BREVO_WEBHOOK_SECRET>` for `unsubscribed`, `hard_bounce`, `blocked`, and `spam`.

> **Figure 7: Notification Email & Preferences Placeholder** — Capture on `/teacher/profile` (or Parent `Email Notifications` modal) logged in as `teacher` or `student`, showing a `Verified` status badge (personal email blurred) and the 3 opt-in preference checkboxes.

### Google OAuth Configuration (`docs/GOOGLE_AUTH.md`)
1. **Google Cloud Console → APIs & Services → OAuth consent screen:** Set App name (`EarlyLearn Hub`), privacy link (`https://<VERCEL_DOMAIN>/privacy`), scopes `openid`, `email`, `profile` only, and **Publish App** (Testing mode restricts logins to listed test users).
2. **Credentials → Create OAuth Client ID (Web application):**
   * Authorized JavaScript origins: `http://localhost:5173`, `https://<VERCEL_DOMAIN>`
   * Authorized redirect URI: `https://<SUPABASE_PROJECT_REF>.supabase.co/auth/v1/callback`
3. **Supabase Dashboard → Authentication → Providers → Google:** Enable Google, paste Client ID & Client Secret, and save.

---

## 2.9 Post-Installation Verification Checklist & Smoke Test `[DOCUMENTED, NOT TESTED]`

Run these checks immediately after completing installation or any major release:

1. **Database & API Schema Check (SQL Editor):** Run `supabase/diagnostics/rename_check.sql`, `counts.sql`, and `submissions_display.sql` (Query 0) — confirm `child_development_centers` exists (`deleted_at` column present), **22** barangays exist, `cdcs` does not exist, and `submissions` contains `submitted_at`, `assignment_id`, `is_current`.
2. **Email Provider Self-Check (`send-notification-emails`):**
   ```powershell
   curl -X POST "https://<SUPABASE_PROJECT_REF>.supabase.co/functions/v1/send-notification-emails" `
     -H "Content-Type: application/json" `
     -H "x-webhook-secret: <EMAIL_WEBHOOK_SECRET>" `
     -d '{"action":"self_check"}'
   ```
   Confirm JSON returns `"ready": true`, `"provider": "brevo"`, and `true` flags for `BREVO_API_KEY`, `EMAIL_FROM`, `EMAIL_SIGNING_SECRET`, `EMAIL_WEBHOOK_SECRET`.
3. **Report Service Health Check:** `curl https://<REPORT_SERVICE_HOST>/health` returns `{"status":"ok"}`.
4. **Role Smoke Tests in Browser:**
   * **Logged Out (`/login`, `/signup`):** Open DevTools **Network** — verify zero `401` errors on `/rest/v1/*`, verify `/assets/*.js` loads with `200`, and verify refreshing `/login` does not 404.
   * **Admin (`/admin/overview`, `/admin/users/teachers`):** Sign in with bootstrapped admin; confirm top KPIs (`Registered Children`, `Daycare Centers`, `Approved Teachers`) show live numbers (not `"Unavailable"` or `3,041`); press **F5** on `/admin/users/parents` and verify URL stays on `/admin/users/parents`.
   * **Teacher (`/teacher/learners`, `/teacher/submissions`):** Register or sign in as approved teacher; verify active registration code (`ELH-...`) displays and `Pending Link Requests` vs. `My Learners` load cleanly without request loops.
   * **Parent (`/parent/home`, `/parent/activities`):** Sign in as approved parent; verify multi-child switcher works (if 2+ children), assigned curriculum activities load (`200 OK`), and Notification Bell reflects live unread count.

> **Figure 8: MSWD Admin Overview Dashboard Placeholder** — Capture on route `/admin/overview` logged in as `admin`, showing the three header KPI cards, sidebar navigation, and Municipal Overview grid.
