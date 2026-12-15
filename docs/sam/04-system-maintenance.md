# Section 4: System Maintenance

## 4.1 Regular Preventive Maintenance Procedures

### Daily / Operational Checks
1. **Review Pending Teacher Applications (`/admin/users/teachers`):** MSWD Administrator inspects newly self-registered teachers, checks `teacher-proofs` documents, confirms CDC assignment, and approves or rejects.
2. **Monitor Email Outbox & Cap (`/admin/email-log`):** Check `Today vs Cap` (`0/250` default under Brevo Free `300/day`), verify no `brevo_auth_invalid` / `brevo_bad_request` failures, and review `Unsubscribed` / `Bounced / Blocked` counters updated by `brevo-webhook`.
3. **Check Edge Function & Postgres Logs:** In Supabase Dashboard → **Logs → Edge Functions** (`send-notification-emails`, `delete-teacher`, `admin-invite`) and **Postgres Logs**, inspect for HTTP `401`, `42P17`, or `500` errors.

> **Figure 14: Admin Email Notification Log Placeholder** — Capture on route `/admin/email-log` logged in as `admin`, showing `Today vs Cap`, `Queued` / `Sent` / `Failed` counters, and masked recipient entries (`u***@example.com`).

### Weekly Checks
1. **Run Read-Only Health Diagnostics:** Execute `supabase/diagnostics/counts.sql`, `registration_codes.sql`, and `incomplete_signups.sql` in Supabase SQL Editor to verify:
   * All approved active teachers show `would_pass_verify = true`.
   * Zero incomplete sign-ups (`missing_profile`, `missing_student_parents`, or missing active enrollment).
   * Header KPI `Registered Children` matches `counts.sql` totals.
2. **Audit Review (`/admin/audit-logs` & `audit.logs`):** Inspect administrative account actions (`admin_invite_*`, `account_archived`, `account_deleted`, `password_reset`, `report_setting_updated`, `login_failed`, `email_daily_cap_reached`) via the **Audit Logs** sidebar view (`keyset pagination`, CSV export, redacted diffs), and run `supabase/diagnostics/audit_coverage.sql` after schema changes.
3. **Storage Bucket Quota Check (`[PROPOSED]`):** Review total storage usage across `teacher-materials`, `student-submissions`, and `teacher-proofs` in **Supabase Dashboard → Storage** against plan quota.

### Monthly / Quarterly / Annual Checks
1. **Notification Table Retention (`026_notifications_triggers_and_retention.sql`):** Move notifications older than 90 days into `public.notifications_archive` to keep `NotificationBell` unread queries fast (`idx_notifications_user_read_created`):
   ```sql
   SELECT public.archive_old_notifications(90);
   ```
2. **Clean Up Abandoned Test/Sample Accounts:** Run `scripts/cleanup-sample-accounts.mjs` in dry-run mode first; only execute with explicit `--execute --ids=...` after verifying no real user is matched.
3. **Dependency Security Audit (`docs/SECURITY_AUDIT.md`):** Run `npm audit` and `npm outdated` locally; plan tested upgrades for `vitest`/`tinypool` (dev), `vite`, and `react-router-dom` (`v6` → `v7` in a dedicated branch).
4. **Quarterly Secret Rotation (`[PROPOSED]`):** Rotate `BREVO_API_KEY` (generate new key in Brevo → update Supabase secret → run `self_check` → revoke old key per `docs/EMAIL_NOTIFICATIONS.md`), `EMAIL_WEBHOOK_SECRET`, `BREVO_WEBHOOK_SECRET`, and `EMAIL_SIGNING_SECRET`.
5. **Annual School-Year Rollover (`[PROPOSED]`):** At school year transition (e.g., `2026-2027` → `2027-2028`), export finalized annual reports, create new `classes` rows for the incoming `school_year`, update completed enrollments (`status = 'completed'`), and archive old curriculum guides (`softDeleteCurriculumInDb`) rather than hard-deleting historical assessment records following the municipal calendar.

---

## 4.2 Recommended Maintenance Schedule `[IMPLEMENTED]` / `[PROPOSED]`

| Task | Frequency | Owner | Tool / Location | Status |
|---|---|---|---|---|
| Review pending teacher registrations & proofs | Daily | MSWD Admin | `/admin/users/teachers` | **`[IMPLEMENTED]`** |
| Check Email Notification Log (`Today vs Cap`, `Failed`) | Daily | MSWD Admin | `/admin/email-log` | **`[IMPLEMENTED]`** |
| Inspect Supabase Edge Function & Postgres error logs | Daily | IT SysAdmin | Supabase Dashboard → Logs | **`[DOCUMENTED, NOT TESTED]`** |
| Run `counts.sql`, `registration_codes.sql`, `incomplete_signups.sql` | Weekly | IT SysAdmin | Supabase SQL Editor | **`[IMPLEMENTED]`** |
| Review `audit.logs` & `registration_code_attempts` | Weekly | MSWDO / IT | `/admin/audit-logs` & SQL Editor | **`[IMPLEMENTED]`** |
| Check Vercel Analytics, error rate & Storage quota | Weekly | IT SysAdmin | Vercel & Supabase Dashboards | **`[PROPOSED]`** |
| Run `SELECT public.archive_old_notifications(90);` | Monthly | IT SysAdmin | SQL Editor / Scheduled Cron | **`[IMPLEMENTED]`** |
| Run `npm audit`, `npm outdated`, `pip list --outdated` | Monthly | IT / Dev | Local Terminal | **`[IMPLEMENTED]`** |
| Verify `.docx` report service `/health` & container image patches | Monthly | IT SysAdmin | Container Host / `curl` | **`[DOCUMENTED, NOT TESTED]`** |
| Rotate `BREVO_API_KEY`, `EMAIL_WEBHOOK_SECRET`, `EMAIL_SIGNING_SECRET` | Quarterly | IT SysAdmin | Brevo + `npx supabase secrets set` | **`[DOCUMENTED, NOT TESTED]`** |
| Annual school-year rollover & test DR restore drill | Annually | MSWDO + IT | App UI + Staging Supabase | **`[PROPOSED]`** |

> **Table 4.1:** Preventive System Maintenance Schedule.

---

## 4.3 Software Updates, Migrations & Version Management `[IMPLEMENTED]`

1. **Versioning & Branching Conventions:** `package.json` tracks SemVer (`1.0.0`); the repository uses scoped topic branches (e.g., `fix/white-screen-request-storm`) merged into the main production branch deployed by Vercel. Formal branch protection rules and a standalone `CHANGELOG.md` are recommended (`[PROPOSED]`).
2. **Adding New SQL Migrations Safely:**
   * Always append a new monotonically numbered file (`supabase/migrations/049_<descriptive_name>.sql` and matching `supabase/rollbacks/049_rollback_<name>.sql`). Never edit already-applied historical migrations (`001–048`).
   * Make DDL idempotent (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `DROP POLICY IF EXISTS` before `CREATE POLICY`), avoid circular RLS references (`docs/RLS_RECURSION_FIX.md`), and end with `NOTIFY pgrst, 'reload schema';`.
3. **Strict Deployment Order (`docs/APPLY_ORDER.md`, `docs/RENAME_CDCS.md`):**
   1. Back up database (Section 5.2).
   2. Apply new SQL migrations in Supabase SQL Editor (`001..N`).
   3. Run post-migration diagnostic SQL (`rename_leftovers.sql`, `counts.sql`) and `NOTIFY pgrst, 'reload schema';`.
   4. Deploy updated Edge Functions (`npx supabase functions deploy ...`) and Python Report Service container (`docker build ...`).
   5. Build and deploy Frontend (`npm run build` → `git push` / Vercel Deploy). *Deploying frontend code before schema/function changes causes HTTP 400/404 mismatches.*
4. **Updating Word & Email Templates:**
   * Replace or update `.docx` templates in `templates/reports/` and rebuild/redeploy the `services/reports` Docker image (which copies `templates/reports` into `/app/templates/reports`).
   * Update HTML/text templates in `docs/email-templates/`, sync into Brevo Transactional Templates (if using `BREVO_TEMPLATE_*` IDs), and update fallback HTML inside `supabase/functions/_shared/emailProvider.ts`.
5. **Vercel & Edge Function Rollback:**
   * **Frontend Rollback:** In **Vercel → Project → Deployments**, open the `...` menu on the last known good deployment and click **Instant Rollback**. Because `vercel.json` serves `index.html` with `no-cache` and `/assets/*` with content hashes, `lazyWithRetry.js` cleanly transitions users without stale-chunk white screens.
   * **Database Rollback:** Run the corresponding script in `supabase/rollbacks/` (e.g. `027_rollback_...sql`, `047_rollback_...sql`) before rolling back frontend/functions.

### Pre- and Post-Deployment Checklist

| Phase | Verification Gate | Pass Criteria |
|---|---|---|
| **Pre-Deploy** | Local test & token suite (`npm test`, `npm run check:palette`, `node scripts/check-contrast-tokens.mjs`) | Zero test failures; WCAG AA contrast intact |
| **Pre-Deploy** | Production build (`npm run build`) & report syntax/tests (`pytest` in `services/reports`) | Exit code `0`; zero unresolved imports |
| **Pre-Deploy** | Backup snapshot confirmed before schema changes | Verified backup timestamp recorded |
| **Post-Deploy** | `NOTIFY pgrst, 'reload schema';` + `supabase/diagnostics/rename_leftovers.sql` | 0 leftover references; schema cache refreshed |
| **Post-Deploy** | Role smoke test (`/admin/overview`, `/teacher/learners`, `/parent/home`, F5 refresh) + DevTools Network | Zero `400`/`401`/`404`/`500` errors; KPIs load live counts; F5 preserves exact tab |
| **Post-Deploy** | `send-notification-emails` `{ "action": "self_check" }` & `/health` on Report Service | `"ready": true`; `{"status":"ok"}` |

> **Table 4.2:** Pre-Deployment and Post-Deployment Verification Gates.

---

## 4.4 Performance & Health Monitoring `[IMPLEMENTED]` / `[PROPOSED]`

| Signal / Metric | Where to Monitor | Tool Status | Warning / Escalation Threshold `[PROPOSED]` |
|---|---|---|---|
| **REST Request Loops** | Browser DevTools Console (`[DevLoopGuard]`) & Network tab (`src/lib/requestGuard.js`) | **`[IMPLEMENTED]`** (dev guard + runtime circuit breaker after 3 failures) | Triggered when same URL is requested `> 20` times in `10s` in dev, or API usage spikes unexpectedly in Supabase Reports. |
| **API Error Rate (`4xx`/`5xx`)** | Supabase Dashboard → **Reports / API Logs** & **Edge Function Invocations** | **`[DOCUMENTED, NOT TESTED]`** | Investigate if `400`/`401`/`500` exceeds `1%` of requests over 15 minutes or any `42P17` recursion error appears. |
| **Slow Postgres Queries & Indexes** | Supabase Dashboard → **Database → Query Performance / Advisors** | **`[PROPOSED]`** | Mean query time `> 200 ms`, sequential scans on large `students`/`submissions`/`notifications` tables, or cache hit rate `< 95%`. |
| **Email Quota & Failure Rate** | `/admin/email-log` (`AdminEmailLog.jsx`) | **`[IMPLEMENTED]`** | Alert if `Today vs Cap` reaches `>= 200/250` (approaching Brevo Free `300/day` limit — consider upgrading to Brevo Starter) or any `brevo_auth_invalid` / `brevo_bad_request` row appears. |
| **Report Service Availability** | `GET <REPORT_SERVICE_URL>/health` (`DaycareCenterMonitoring.jsx` checks on mount) | **`[IMPLEMENTED]`** | Must return `200 {"status":"ok"}` `< 2s`; LibreOffice PDF latency `> 10s` warrants scaling container RAM (`>= 1–2 GB`). |
| **Storage Bucket Growth** | Supabase Dashboard → **Storage** (`25 MB` max upload limit per file enforced in `007` & `mediaStorage.js`) | **`[DOCUMENTED, NOT TESTED]`** | Alert at `80%` of Supabase plan storage quota; verify `scripts/migrate_chunked_media_to_storage.mjs` cleaned legacy chunk rows. |

> **Table 4.3:** System Performance, Availability, and Quota Monitoring Matrix.
