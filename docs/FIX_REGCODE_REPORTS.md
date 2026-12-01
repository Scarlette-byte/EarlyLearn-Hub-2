# QA Fixes: Parent Registration Codes & Official Report Service

---

## PART A: Parent Sign-Up "Invalid registration code"

### 1. System Map & Root Causes Found
The system is code-based (`ELH-<CDC>-<suffix>` stored in `public.teachers.registration_code`, created on teacher approval in `teacher-approval` or regenerated on `TeacherDashboard`). Verification runs through `public.verify_teacher_registration_code` (`SECURITY DEFINER`, `EXECUTE` granted to `anon, authenticated`), joining `teachers -> profiles -> cdcs -> barangays -> classes`.

**Root causes identified across candidates (a)–(j):**
- **(a) Missing code row:** Teachers approved/imported before `016_teacher_approval_and_status.sql` had `teachers.registration_code IS NULL` (client UI showed a computed fallback `buildDefaultTeacherCode` that didn't exist in DB).
- **(b) Regenerated codes not persisted to `registration_code`:** `saveTeacherRegistrationCode` in `src/lib/learnersService.js` only wrote `contact_number` (`||CODE:...`) and Auth `user_metadata`, leaving `teachers.registration_code` stale or `NULL`.
- **(c) Status vs `is_active` + broken column reference:** `012_qa_feedback_fixes.sql` queried `t.full_name` (when `full_name` lives on `public.profiles`) and checked `t.is_active` instead of `t.status = 'approved' AND t.is_active = true`.
- **(d) Missing CDC or active class:** Teachers without an assigned `cdc_id` or active `classes` row were silently returned or failed enrollment linking.
- **(f) Unicode dash normalization:** `012` stripped `\s+` but did not normalize Unicode dashes (`–`, `—`, `−`) pasted from messaging apps.
- **(e, g, i, j) Not applicable / checked:** No expiry/used-up limit on teacher codes; `anon` grant existed in `012`; no blocking frontend regex; CDC slug is only cosmetic because lookup matches the full code.

### 2. Fixes Implemented
- **Read-only diagnostic SQL:** [supabase/diagnostics/registration_codes.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/registration_codes.sql) (`SELECT` only) flags every teacher's failure cause (`fail_a_missing_code_row`, `fail_b_packed_code_mismatch`, `fail_c_not_approved_status`, `fail_c_inactive_flag`, `fail_d_missing_cdc_or_class`) with masked code suffixes (`***-XXXX`).
- **Migration [022_registration_codes_and_rate_limit.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/022_registration_codes_and_rate_limit.sql):**
  - Backfills missing `registration_code` for all `approved` teachers (`ELH-<CDC>-<6_CHAR>`).
  - Adds `normalize_registration_code` (trims, uppercases, normalizes Unicode dashes to `-`, strips spaces).
  - Rewrites `verify_teacher_registration_code(p_code, p_client_key)` (`SECURITY DEFINER`, `SET search_path = ''`, `EXECUTE` for `anon, authenticated`): joins `profiles`, enforces `status = 'approved' AND is_active = true` and active class, rate-limits to 15 attempts / 10 min per client key, logs real outcomes (`ok`, `not_found`, `teacher_pending`, `teacher_suspended`, `no_class`, `rate_limited`) in `public.registration_code_attempts` (admin-only SELECT), and returns only teacher first name, CDC, barangay, and friendly errors.
- **Frontend ([learnersService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/learnersService.js), [TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx)):**
  - `saveTeacherRegistrationCode` now updates `teachers.registration_code` directly.
  - Teacher Dashboard checks `status`, `is_active`, `cdc_id`, active `classes`, and verifies the displayed `teacherRegCode` matches `teachers.registration_code` (warning loudly if a mismatch occurs and showing why an inactive/pending/unassigned code isn't active yet).

---

## PART B: "Report Service Needed" Pop-up in CDC Monitoring

### 1. Diagnosis
- `.env.example` sets `VITE_REPORT_SERVICE_URL=http://localhost:8001`, which is not set in Vercel unless configured as a build variable pointing to a hosted HTTPS instance of `services/reports`.
- `services/reports/main.py` already has `GET /health` (`{"status": "ok"}`), but `APP_ORIGIN` only parsed a single string instead of comma-separated origins, and `security.py` allowed unsigned JWT decoding if `SUPABASE_JWT_SECRET` was omitted.
- `DaycareCenterMonitoring.jsx` exposed developer text (`"Start the Python report service (services/reports) and set VITE_REPORT_SERVICE_URL..."`) directly to users.

### 2. Fixes Implemented
- **Service ([services/reports/main.py](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/services/reports/main.py), [security.py](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/services/reports/security.py), [README.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/services/reports/README.md)):**
  - Comma-separated `APP_ORIGIN` CORS support + `OPTIONS`.
  - Fallback verification via Supabase `/auth/v1/user` when `SUPABASE_JWT_SECRET` is unset (no unsigned token bypass).
  - Added `services/reports/README.md` with Windows PowerShell local run, `.env`, Docker, and Render/Railway/Fly.io hosting instructions.
- **Frontend UX ([templateExport.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/templateExport.js), [DaycareCenterMonitoring.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/DaycareCenterMonitoring.jsx)):**
  - Added `checkReportServiceHealth()` (`GET /health`) on mount; disables `Download (.docx)` with `"Report downloads are temporarily unavailable. Please try again later or contact the MSWDO."` when unreachable, wraps downloads in `feedback.withLoader(...)`, uses `feedback.error(..., { showAdminDetails: true })`, and logs exports via `log_event`.

### 3. Browser-Side Fallback Evaluation (`docxtemplater` / `pizzip`)
- **Feasibility:** Possible (~110–140 KB gzipped) using RLS-scoped queries from the browser.
- **Fidelity Risk:** Medium-high risk of broken layout if `.docx` templates contain split XML runs, dynamic repeating table rows, or require PDF export.
- **Recommendation:** **Keep the Python FastAPI service (`services/reports`)** as the primary generator (preserves exact `python-docx` formatting and `log_event` audit trail); browser `docxtemplater` was not implemented and is left as an optional future decision if container hosting is unavailable.

---

## How I Can Check It Myself

1. **Part A — Diagnostic & Migration:**
   - Paste [supabase/diagnostics/registration_codes.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/registration_codes.sql) into Supabase SQL Editor to inspect current teacher codes and failure flags.
   - Apply [022_registration_codes_and_rate_limit.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/022_registration_codes_and_rate_limit.sql), then re-run `registration_codes.sql` to confirm all approved teachers with classes have `would_pass_verify = true`.
   - On `/signup`, test an approved teacher's code (even with spaces or an en-dash `–`), a pending/suspended teacher's code (shows `"This code isn't active..."`), and 16 rapid bad attempts (shows rate-limit message). Log in as a pending/unassigned teacher to verify the warning banner on Teacher Dashboard.
2. **Part B — Report Service:**
   - With `VITE_REPORT_SERVICE_URL` unset or the service stopped: open **Admin → Daycare Centers → Monitoring**, confirm **Download (.docx)** is disabled with the plain MSWDO message (no Python/env jargon) and clicking shows the shared error modal with admin-only **Details**.
   - Start `services/reports` locally (`uvicorn main:app --host 0.0.0.0 --port 8001 --reload`) or host it on Render/Railway/Fly.io, set `VITE_REPORT_SERVICE_URL` and `APP_ORIGIN`, and confirm **Download (.docx)** enables and downloads the filled `.docx` + logs `report_exported`.

### What Could Not Be Checked in Sandbox
- Live SQL execution against Postgres, live Python FastAPI startup/requests, and full `npm run build` (blocked by Vite config timestamp `EPERM` in Windows sandbox).
