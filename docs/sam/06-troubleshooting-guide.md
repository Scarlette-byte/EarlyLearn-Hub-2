# Section 6: Troubleshooting Guide

Every incident below is traced directly to resolved or diagnosed cases in `docs/`, `supabase/migrations/`, `supabase/diagnostics/`, and application code (`src/`). Check **Status** and **Where to Look** first before modifying production data or redeploying.

---

## 6.1 Quick Reference Matrix (`14` Documented Incidents)

| # | User-Visible Problem | Root Cause | Recommended Solution | Status |
|---|---|---|---|---|
| **1** | Blank white screen + `"Failed to load module script ... MIME type of text/html"` | Vercel rewrite caught `/assets/*.js` after a redeploy hashed chunk filenames, returning `index.html` instead of `404`. | Exclude `/assets/` and file extensions in `vercel.json` rewrite, set `no-cache` on `index.html`, wrap routes in `lazyWithRetry` + `ErrorBoundary`. | **`[IMPLEMENTED]`** |
| **2** | `"infinite recursion detected in policy for relation classes"` (`42P17`) | Circular RLS policies (`classes ↔ enrollments`, `students ↔ student_parents`, `curricula → curriculum_guide_assignments → classes`). | Apply `020_rls_recursion_fix.sql` (`SECURITY DEFINER` cycle-free helpers with `SET search_path = ''`). | **`[IMPLEMENTED]`** |
| **3** | `relation "public.cdcs" does not exist` after table rename | Frontend updated to `child_development_centers` before `027`/`029` ran, or old DB functions still query `cdcs`. | Apply `027`, `028`, `029`, run `rename_leftovers.sql`, then `NOTIFY pgrst, 'reload schema';`. | **`[IMPLEMENTED]`** |
| **4** | `"This code isn't active"` / `"Invalid registration code"` on parent sign-up | Teacher missing `registration_code`, `status <> 'approved'`, disabled code (`registration_code_active = false`), missing `classes` row, or Unicode dashes. | Run `registration_codes.sql`; apply `022`/`045`; confirm teacher approved + active class + active code. | **`[IMPLEMENTED]`** |
| **5** | PostgREST `400` / `404` on `child_development_centers`, `eccd_assessments`, `assignments`, or `submissions` | Stale PostgREST schema cache, missing columns (`deleted_at`, `updated_at`, `003`/`044` columns on pre-existing tables), or `materials(file_url)` vs `content_url`. | Run `rename_check.sql` / `submissions_display.sql`; apply `028`, `044`, `048`; update query embeds; run `NOTIFY pgrst, 'reload schema';`. | **`[IMPLEMENTED]`** |
| **6** | Repeated `409 Conflict` on `/rest/v1/profiles?id=eq.<uuid>` | Client load helper attempted `profiles.delete()` on legacy IDs blocked by `ON DELETE RESTRICT` FKs (`teachers`, `eccd_assessments`). | Remove automatic `profiles.delete()` on load; inspect FKs with `profiles_conflicts.sql` and use `delete-teacher`. | **`[IMPLEMENTED]`** |
| **7** | `"Account role claim is not configured"` / `"still being set up"` on login | `auth.users.raw_app_meta_data.role` missing/stale, or pending parent/teacher token not refreshed after approval. | Ensure `024` trigger `trg_sync_non_admin_role_claim` exists; inspect `incomplete_signups.sql`; have user sign out/in (`refreshSession`). | **`[IMPLEMENTED]`** |
| **8** | Hundreds of `401` errors + `ERR_INSUFFICIENT_RESOURCES` request storm | Self-referential `useEffect`/`useCallback` state loop in `TeacherDashboard` + expired JWT continuing REST polling without auth gate. | Use refs for mutable profile state (`FIX_WHITE_SCREEN_STORM.md`), `dedupeInFlight` + circuit breaker (`requestGuard.js`), and `ProtectedRoute` auth listener. | **`[IMPLEMENTED]`** |
| **9** | `"Report Service Needed"` or disabled `Download (.docx)` button | `VITE_REPORT_SERVICE_URL` unset in Vercel, Python container stopped, `/health` blocked by CORS `APP_ORIGIN`, or CSP missing container URL. | Start/deploy `services/reports` (`uvicorn` / Docker), set `APP_ORIGIN` + Vercel `VITE_REPORT_SERVICE_URL`, allow origin in `vercel.json` CSP, redeploy. | **`[DOCUMENTED, NOT TESTED]`** |
| **10** | Email alerts not delivered (`brevo_auth_invalid`, `401`, `405 Method not allowed`) | `BREVO_API_KEY` invalid/SMTP key, `EMAIL_FROM` unverified, webhook set to `GET` or secret in `?x-webhook-secret=` query param, or recipient email unverified. | Set Brevo REST `xkeysib-...` key + verified sender; `POST` webhook with `x-webhook-secret` in **HTTP Headers**; verify recipient email in Profile/Alerts. | **`[IMPLEMENTED]`** |
| **11** | Google Sign-In `redirect_uri_mismatch` or consent blocked | Google Cloud Authorized Redirect URI does not match `https://<SUPABASE_PROJECT_REF>.supabase.co/auth/v1/callback`, or consent screen still in Testing mode. | Match exact Supabase callback URI, add production URL in Auth Redirect URLs, **Publish App** in Google Cloud Console. | **`[DOCUMENTED, NOT TESTED]`** |
| **12** | Parent uploads missing from `"My Submitted Works"` or Teacher `"Check Submissions"` | Legacy upload paths sent `student_id = auth.uid()` and swallowed HTTP `400`; broken `student_submissions_teacher_read` storage policy (`classes.name` shadow). | Use `submit_child_activity` RPC (`selectedChild.id`), refresh `fetchChildSubmissionsHistory`, apply `048_fix_submissions_schema_rls_and_storage.sql`. | **`[IMPLEMENTED]`** |
| **13** | KPI shows `"Unavailable"`, `0`, or mismatched totals (`125` CDCs vs `63`; unlinked learners) | Swallowed DB errors, unlinked legacy `students` rows, duplicate abbreviated vs. full-name CDCs, or stale hardcoded fallbacks. | Wire live DB queries + skeleton/`Unavailable` states, run `counts.sql` / `hardcoded_data_check.sql`, apply `047`, run CDC merge review. | **`[IMPLEMENTED]`** |
| **14** | `F5` refresh jumps back to first tab, or `"Failed deleting auth user: Database error deleting user"` | Flat route/state tabs lost on refresh; `delete-teacher` missed `materials.created_by`, `topic_skill_ratings`, `submission_teacher_feedback`, `storage.objects.owner`. | Use nested URL routes (`routes.js`) + `ProtectedRoute` loader; deploy updated `delete-teacher` (`npx supabase functions deploy delete-teacher`). | **`[IMPLEMENTED]`** |

> **Table 6.1:** Troubleshooting Quick-Reference Matrix Mapped to Verified Codebase Incidents.

---

## 6.2 Step-by-Step Diagnostic & Remediation Procedures

### Problem 1: Blank White Screen & MIME `text/html` Chunk Error (`[IMPLEMENTED]`)
* **Symptom:** User clicks a route after a deployment and sees a white screen (`Failed to load module script... MIME type of text/html` on `StudentDashboard-*.js`) or `"The app was updated. Please reload."`.
* **Where to Look:** Browser DevTools → Console & Network (check status/Content-Type of `/assets/*.js`); inspect `vercel.json`.
* **Fix & Prevention:** Confirm `vercel.json` excludes `assets/` and file extensions (`"/((?!assets/|.*\\..*).*)"`), sets `no-cache, no-store, must-revalidate` on `/index.html`, and all dashboard lazy imports use `lazyWithRetry()` + `<ErrorBoundary>` (`src/App.jsx`, `src/main.jsx`). Tell affected users to click **Reload** or press `Ctrl+Shift+R`.

### Problem 2: `42P17` Infinite Recursion in RLS Policies (`[IMPLEMENTED]`)
* **Symptom:** Creating/reading `curricula`, `classes`, `enrollments`, `students`, or `materials` fails with HTTP `500` and `"infinite recursion detected in policy for relation classes"`.
* **Where to Look:** Supabase Dashboard → **Logs → Postgres Logs** (search `42P17` or `recursion`).
* **Diagnostic & Fix:** Apply `supabase/migrations/020_rls_recursion_fix.sql` (and `037`, `045`, `048`) in SQL Editor. Ensure any new RLS policy routes cross-table lookups through `SECURITY DEFINER` helpers (`is_teacher_of_class`, `confirmed_class_ids_for_parent`, etc.).

### Problem 3: `relation "public.cdcs" does not exist` After Rename (`[IMPLEMENTED]`)
* **Symptom:** Queries or RPCs fail with `404` / `42P01: relation "public.cdcs" does not exist`.
* **Diagnostic SQL:** Run `supabase/diagnostics/rename_check.sql` and `supabase/diagnostics/rename_leftovers.sql`.
* **Fix & Prevention:** Follow `docs/APPLY_ORDER.md`: run `027_rename_cdcs_to_child_development_centers.sql`, `028`, `029`, confirm `rename_leftovers.sql` returns `0` rows in sections 1–4, then run `NOTIFY pgrst, 'reload schema';` before deploying app/Edge Functions. Always reference `TABLES` constants (`src/lib/tableNames.js`).

### Problem 4: `"This code isn't active"` Parent Sign-Up / Linking Error (`[IMPLEMENTED]`)
* **Symptom:** Parent enters a teacher's `ELH-...` code and gets `"This code isn't active"` or `"Invalid registration code"`.
* **Diagnostic SQL:** Run `supabase/diagnostics/registration_codes.sql` (`SELECT` only) and check `fail_a_missing_code_row`, `fail_c_not_approved_status`, `fail_c_inactive_flag`, `fail_d_missing_cdc_or_class`, and `registration_code_attempts`.
* **Fix:** Apply `022_registration_codes_and_rate_limit.sql` and `045`; in Admin **Manage Users → Teachers**, ensure the teacher is `approved`, active, and assigned to a CDC; in Teacher **My Learners**, ensure the registration code is **Enabled** (not paused) and an active `classes` row exists.

### Problem 5: PostgREST `400` / `404` Schema & Column Mismatches (`[IMPLEMENTED]`)
* **Symptom:** Admin KPI shows `"Unavailable"`, or Parent Dashboard logs repeating `400` on `/rest/v1/assignments?...materials(file_url...)` or `/rest/v1/eccd_assessments?order=updated_at.desc`.
* **Where to Look:** Browser DevTools → **Network** → click failing `400`/`404` request → inspect **Response** JSON (`PGRST204` or `42703` missing column / `PGRST201` ambiguous FK).
* **Diagnostic & Fix:** Run `supabase/diagnostics/submissions_display.sql` (Query 0) or `rename_check.sql`; apply `028`, `044`, and `048`; ensure frontend embeds match real live schema (`materials(id, title, content_url, content_text, type)` in `progressFlowService.js`); run `NOTIFY pgrst, 'reload schema';`.

### Problem 6: Repeated `409 Conflict` on `/rest/v1/profiles` (`[IMPLEMENTED]`)
* **Symptom:** Admin console logs repeating `409` on `DELETE /rest/v1/profiles?id=eq.<uuid>`.
* **Diagnostic SQL:** Run `supabase/diagnostics/profiles_conflicts.sql` for the failing UUIDs to inspect FK constraints (`teachers`, `eccd_assessments.assessor_id`, etc.).
* **Fix:** Ensure the latest `AdminDashboard.jsx` & `curriculumData.js` (with automatic `profiles.delete()` removed) are deployed; delete accounts exclusively through the `delete-teacher` Edge Function.

### Problem 7: `"Account role claim is not configured"` on Sign-In (`[IMPLEMENTED]`)
* **Symptom:** Approved parent or teacher gets `"Your account is still being set up or has no role assigned yet"`.
* **Where to Look:** Check `auth.users.raw_app_meta_data` vs. `public.profiles.role` via `supabase/diagnostics/incomplete_signups.sql`.
* **Fix:** Apply `024_fix_signup_roles_and_links.sql` (`trg_sync_non_admin_role_claim`) and `032`/`033`/`042`; instruct the user to log out and sign back in so Supabase issues a fresh JWT with `app_metadata.role`.

### Problem 8: Request Storm (`ERR_INSUFFICIENT_RESOURCES`) & `401` Loops (`[IMPLEMENTED]`)
* **Symptom:** Thousands of repeated REST calls (`materials`, `categories`, `students`, `submissions`) followed by browser `net::ERR_INSUFFICIENT_RESOURCES` and `401`.
* **Where to Look:** DevTools **Network** tab (`Fetch/XHR` count growing continuously) or `[DevLoopGuard]` console warning in dev mode (`requestGuard.js`).
* **Fix & Prevention:** Ensure `ProtectedRoute.jsx` (`onAuthStateChange` logout on invalid refresh), `requestGuard.js` (`dedupeInFlight` + circuit breaker stopping after 3 consecutive failures / never retrying `4xx`), and ref-stabilized callbacks in `TeacherDashboard.jsx` are deployed. Never re-grant `anon` `SELECT` on `materials` or `categories`.

### Problem 9: `"Report Service Needed"` / Disabled `.docx` Download (`[DOCUMENTED, NOT TESTED]`)
* **Symptom:** In **Admin → Daycare Centers**, **Download (.docx)** is disabled or shows `"Report downloads are temporarily unavailable"`.
* **Where to Look:** Browser Network check on `GET <VITE_REPORT_SERVICE_URL>/health`; admin details modal (`VITE_REPORT_SERVICE_URL is not set`).
* **Fix:** Start/host `services/reports` (port `8001`), set `APP_ORIGIN` (comma-separated list of Vercel origins) on the container, set `VITE_REPORT_SERVICE_URL` in Vercel Env Vars, permit that origin in `vercel.json` CSP `connect-src`, and redeploy Vercel.

### Problem 10: Email Notifications Not Sending (`brevo_auth_invalid`, `401`, `405`) (`[IMPLEMENTED]`)
* **Symptom:** `/admin/email-log` stays `Queued` or shows `Failed` (`brevo_auth_invalid` / `brevo_bad_request`), Edge Function logs show orange `401`, or browser shows `405 {"error": "Method not allowed"}`.
* **Where to Look:** `/admin/email-log` (`last_error`), **Supabase Dashboard → Edge Functions → `send-notification-emails` → Logs**, and **Database → Webhooks**.
* **Fix Step-by-Step:**
  1. `brevo_auth_invalid` (`401`/`403` from Brevo): Replace `BREVO_API_KEY` with a valid Brevo REST API v3 key (`xkeysib-...`, not SMTP password) and disable Brevo IP blocking; verify sender email (`EMAIL_FROM`) in **Brevo → Senders** to prevent `brevo_bad_request`.
  2. Orange `401` on webhook invocations: Ensure `EMAIL_WEBHOOK_SECRET` is passed in **HTTP Headers (`x-webhook-secret`)**, **not** `?x-webhook-secret=` in the URL (or pass `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>` JWT).
  3. `405 Method not allowed`: Ensure the Database Webhook uses **`POST`**, not `GET`.
  4. Rows skipped before queueing: Confirm user verified a non-`@earlylearn.ph` email in **Notification Email & Preferences** (`user_notification_settings.email_verified_at IS NOT NULL`) and `EMAIL_NOTIFICATIONS_ENABLED=true`.
  5. Test via `{ "action": "self_check" }` (Section 2.9).

### Problem 11: Google Sign-In `redirect_uri_mismatch` or Login Blocked (`[DOCUMENTED, NOT TESTED]`)
* **Symptom:** Google OAuth screen returns `Error 400: redirect_uri_mismatch` or `"Access blocked: app has not completed Google verification"`.
* **Where to Look:** Google Cloud Console → OAuth 2.0 Client & Consent Screen; Supabase → **Authentication → URL Configuration**.
* **Fix:** Confirm Authorized Redirect URI is `https://<SUPABASE_PROJECT_REF>.supabase.co/auth/v1/callback`, add `https://<VERCEL_DOMAIN>/auth/callback` to Supabase Redirect URLs, and click **Publish App** on Google OAuth Consent Screen.

### Problem 12: Parent Activity Uploads Missing or Unviewable (`[IMPLEMENTED]`)
* **Symptom:** Parent submits an activity, receives toast, yet work does not appear in `"My Submitted Works"` or Teacher `"Check Submissions"` cannot open attached photo/video.
* **Diagnostic SQL:** Run `supabase/diagnostics/submissions_display.sql` (Queries 1–6).
* **Fix:** Apply `048_fix_submissions_schema_rls_and_storage.sql` (adds missing `003`/`044` columns, points `submissions_student_id_fkey` to `students(id)`, fixes `student_submissions_teacher_read` storage policy shadow bug, drops stale broad policies) and deploy updated `StudentDashboard.jsx` / `mediaStorage.js`.

### Problem 13: KPI Shows `"Unavailable"`, `0`, or Inflated CDC / Children Counts (`[IMPLEMENTED]`)
* **Symptom:** `Registered Children` shows `"Unavailable"` or diverges from `Enrollee Population`; `Daycare Centers` shows `125` instead of `63`.
* **Diagnostic SQL:** Run `supabase/diagnostics/counts.sql`, `children_count.sql`, and `hardcoded_data_check.sql`.
* **Fix:** Apply `047_fix_children_count_and_remove_unlinked_students.sql` (or clean up `"No guardian linked"` test records after preview), review `cleanup_duplicate_cdcs_preview.sql` & `merge_and_soft_delete_duplicate_cdcs.sql` to soft-delete abbreviated CDC duplicates, and verify the frontend build includes `HARDCODED_DATA_AUDIT.md` Stage 2 fixes.

### Problem 14: `F5` Returns to First Tab or Permanent User Delete Fails (`[IMPLEMENTED]`)
* **Symptom:** Browser refresh jumps back to Overview; clicking **Delete Permanently** in Manage Users throws `"Failed deleting auth user: Database error deleting user"`.
* **Fix:** Ensure nested URL routing (`src/lib/routes.js`, `ProtectedRoute.jsx`) is deployed on Vercel (`vercel.json` rewrite); deploy the latest `delete-teacher` Edge Function (`npx supabase functions deploy delete-teacher`) which cleans `materials.created_by`, `topic_skill_ratings`, `submission_teacher_feedback`, `curriculum_guide_assignments`, and `storage.objects.owner` before calling `auth.admin.deleteUser()`.

---

## 6.3 General Troubleshooting Decision Tree & Escalation Path `[PROPOSED]`

![Figure 16: General Troubleshooting Decision Tree](diagrams/troubleshooting-flow.png)

| Tier | Escalation Contact | Scope Handled | Required Handoff Package |
|---|---|---|---|
| **Tier 1** | **MSWDO Designated Admin** (`mswdo@manolofortich.gov.ph`) | Account approvals, registration codes, user guidance, password resets, inspecting `/admin/email-log`. | User name/role, route URL, screenshot of UI message (mask sensitive child data). |
| **Tier 2** | **Municipal / Group IT SysAdmin** | Migrations, `supabase/diagnostics/*.sql`, Edge Function deploy & secrets, Vercel rollbacks, Docker Report Service, DNS/Brevo/OAuth config. | DevTools Network status + JSON response, Edge Function / Postgres log timestamps, diagnostic SQL output. |
| **Tier 3** | **Repository Maintainer / Cloud Vendor Support** | Codebase hotfixes (`src/`), Supabase infrastructure/billing outages, Vercel edge outages, Brevo account reputation blocks. | Incident timeline, reproduction steps, git commit SHA, non-secret configuration state (`self_check` JSON). |

> **Table 6.2:** Support Escalation Path and Required Diagnostic Handoff Data.
