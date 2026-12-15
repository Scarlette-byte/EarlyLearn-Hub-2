# Admin Reports & Audit Logs Technical Audit (`docs/ADMIN_REPORTS_AUDIT.md`)

**Date:** 2026-12-15  
**Scope:** PART 1 (Admin > Reports tab: DB-driven `"Noted by"` signatory setting + `"Overview (counts only)"` aggregate mode) and PART 2 (Normalization-proof `audit.*` system upgrade, missing event logging, retention proposal, & Admin `/admin/audit-logs` UI).  
**Safety Guarantee:** No git commands run, no live SQL executed, no Edge Functions or builds deployed, no test accounts/scripts created.

---

## PART 1: Admin > Reports Tab Audit

### 1.1 Existing Reporting Architecture Inventory
| Layer | File / Object | Current Behavior & Gaps |
|---|---|---|
| **Registry & CSV Export** | `src/lib/reportRegistry.js` | Defines 6 report specs (`class_enrollment`, `activity`, `teachers_list`, `student_progress`, `student_development`, `eccd_form_1_1`). `eccd_form_1_1` is CDC-grouped; the other 5 are strictly row-level detailed. No `mode` (`overview` vs `detailed`) exists. `exportReportToCsv(filename, columns, rows)` exports CSV cleanly. `logReportExport()` calls `log_event('report_export', ...)` and inserts into `generated_reports`. *(Bug spotted in `EnrolleePopulation.jsx:357`: swapped args `(columns, rows, filename)` to `exportReportToCsv`.)* |
| **Client PDF & `.docx` Caller** | `src/lib/templateExport.js` | `OFFICIAL_TEMPLATES` calls `services/reports` (`cdc_monitoring`, `nutritional_status`, `community_mapping`) when `VITE_REPORT_SERVICE_URL` is set, else fetches static `public/templates/reports/*.docx`. `exportFormattedReportPdf()` renders MSWDO PDF fallback via `jsPDF` + `autoTable`, with hardcoded right signatory `Noted by:` → line → `MSWDO` (L262–265). |
| **Admin Reports UI** | `src/components/admin/ReportsGeneration.jsx` | Mounts for both Admin (`AdminDashboard.jsx:793`) and Teacher (`TeacherDashboard.jsx:5420`). Renders filters (`School Year`, `Barangay`, `CDC`, `Class`, `Date From`, `Date To`), live `<Table>` preview, `Export CSV`, `Generate Report (PDF)`, and `generated_reports` history. Missing `Overview (counts only)` vs `Detailed` toggle, missing Report Signatories setting UI, and `REPORT_TEMPLATE_MAP` omits `eccd_form_1_1`. |
| **CDC Monitoring `.docx` Export** | `src/components/admin/DaycareCenterMonitoring.jsx` | Downloads `.docx` per CDC monitoring report via `POST /reports/cdc-monitoring` and logs `report_exported`. DB table `cdc_monitoring_reports` (`017`) already has unused `prepared_by`/`noted_by` columns. |
| **Teacher Printable Sheets** | `src/components/teacher/TeacherReportSheet.jsx`, `src/components/teacher/TeacherChildDevelopment.jsx` | Inline HTML + `@media print` previews + CSV + `.docx` dropdown. Hardcodes `Noted by:` → `MSWDO` (plus `Municipal Social Welfare and Development Office` subtitle at `TeacherReportSheet.jsx:484–488`). *(Bug spotted at `TeacherReportSheet.jsx:206`: references undefined `effectiveCenterName` instead of `effectiveCdc`.)* |
| **Python Report Service** | `services/reports/{main.py,generator.py,security.py}` | Queries `students`, `teachers`, `child_development_centers` directly via PostgREST using caller JWT. No `overview` aggregate endpoint/mode and does not read any DB signatory setting. |
| **Shared DB Views / RPCs** | `v_admin_dashboard_summary`, `v_cdc_enrollment_counts` (`051`) | Count distinct non-rejected, non-blank-name `students` excluding `teachers` and `profiles(role IN ('teacher','admin'))`. Used by `MswdOverview`; not yet used by Reports Overview mode. |
| **App Settings Table** | *(none)* | No global `app_settings` / `report_settings` table exists in `supabase/migrations/001`–`054` (only per-user `user_notification_settings`). |

### 1.2 Word Templates (`templates/reports/` & `public/templates/reports/`) Signatory Audit
SHA-256 verification confirmed all 3 files in `public/templates/reports/` are byte-for-byte identical copies of `templates/reports/`:

1. **`CHILD-DEVELOPMENT-CENTER-MONITORING-REPORT.docx`** (`word/document.xml` `P[11]`–`P[12]`):
   - Has explicit **`Noted by: `** followed by `______________________________\nMSWDO`.
   - **`MSWDO` is the existing position/title line directly below the signature underline.** Preserved as-is without inventing a title; dynamic `report_noted_by_name` (`Catherine Palomar` by default) is placed right on/above the underline above `MSWDO`.
2. **`UPON-ENTRY-Nutritional-Status.docx`** (`word/footer2.xml`):
   - Footer uses 4 horizontal columns (`Prepared by: _LARA MARIE D. BACOL_` / `Child Development Teacher (CDT)`, `Confirmed by: TINA Y. ESTUESTA` / `Barangay Nutrition Scholar (BNS)`, `Reviewed by: __CATHERINE U. PALOMAR_____` / `SFP Focal Person`, `Approved by: __MARIA CECILIA C. SAJONIA` / `C/MSWDO`).
   - Hardcoded `__CATHERINE U. PALOMAR_____` under `Reviewed by:` / `SFP Focal Person` is dynamically replaced via XML run update with `report_noted_by_name` so edits to the DB setting propagate here too without redesigning the template footer; all existing title labels (`Child Development Teacher (CDT)`, `Barangay Nutrition Scholar (BNS)`, `SFP Focal Person`, `C/MSWDO`) are preserved intact.
3. **`COMMUNITY-MAPPING-2.0.docx`**:
   - Household/child survey questionnaire (Forms 1–4); contains **no** `Noted by` / signature block anywhere. Layout left completely untouched.

### 1.3 Items Listed for Your Decision (`PART 1`)
1. **`CHILD-DEVELOPMENT-CENTER-MONITORING-REPORT.docx` title under `"Noted by"`:** The template already prints `MSWDO` under the `______________________________` line. We kept `MSWDO` as-is and placed `report_noted_by_name` on the signature line above it. Confirm whether `MSWDO` should stay or be changed to a specific title (e.g., `SFP Focal Person` / `MSWDO Officer`).
2. **`UPON-ENTRY-Nutritional-Status.docx` signatory & header placeholders:** The template currently has four columns in its footer (`Prepared by: LARA MARIE D. BACOL / CDT`, `Confirmed by: TINA Y. ESTUESTA / BNS`, `Reviewed by: CATHERINE U. PALOMAR / SFP Focal Person`, `Approved by: MARIA CECILIA C. SAJONIA / C/MSWDO`) and a sample `San Miguel` header. We dynamically populate `Reviewed by:` from `report_noted_by_name` while preserving all four labels; confirm if `Approved by` (`C/MSWDO`) or `Prepared by` (`CDT`) should also become configurable `app_settings` keys later.
3. **`TeacherReportSheet.jsx` subtitle under `"Noted by"`:** Currently renders `Municipal Social Welfare and Development Office` below the line (`MSWDO` in `templateExport.js` & `TeacherChildDevelopment.jsx`). Confirm if `Municipal Social Welfare and Development Office` / `MSWDO` wording should remain distinct or match identically.
4. **`COMMUNITY-MAPPING-2.0.docx`:** Has no signature block. Left unchanged per `"Keep the template layout exactly as is"`.

---

## PART 2: Audit Logs System Audit (`audit.*`, Triggers, `log_event` & Coverage)

### 2.1 Existing Audit Inventory
- **`audit.logs` (`009_audit_logs.sql:5–30`, indexed in `015:86–87`):**
  - Existing columns: `id uuid PK`, `actor_uid uuid`, `actor_role text`, `table_name text NOT NULL`, `op text NOT NULL`, `old_data jsonb`, `new_data jsonb`, `event_type text`, `metadata jsonb DEFAULT '{}'::jsonb`, `created_at timestamptz NOT NULL DEFAULT now()`.
  - Append-only enforcement (`009:23`): `REVOKE UPDATE, DELETE ON audit.logs FROM PUBLIC, authenticated, anon;` (lacked a `BEFORE UPDATE OR DELETE` defensive blocking trigger against `service_role`/`postgres`).
  - RLS (`009:28–30`): `audit_logs_admin_select` (`USING (public.is_admin_or_superadmin())`).
  - **API exposure gap:** `supabase/config.toml:13` excludes `audit` schema (`schemas = ["public", "graphql_public"]`) and `009` never ran `GRANT USAGE ON SCHEMA audit` / `GRANT SELECT ON audit.logs` to `authenticated` — browser UI needs a `public` `SECURITY DEFINER` query RPC (or schema grant) guarded by `public.is_admin()`.
- **`audit.mask_sensitive(p_row jsonb)` (`009:33–42`):** Only strips 4 keys (`password`, `encrypted_password`, `token`, `secret`) and lacks `SET search_path = ''`. Fails to redact PII (`phone_number`, `contact_number`, `email`, `notification_email`, `birthdate`, `address`, `parent_name`, `parent_contact`, `legacy_contact_backup`, `code_hash`, `verification_token_hash`, `weight_kg`, `height_cm`, `nutritional_status`, `ip_address`).
- **`audit.record_change()` (`009:45–63`):** Logs full `OLD` and `NEW` rows instead of changed-only columns (`changed_fields`), leaves `actor_role = ''` under `service_role`/SQL runs, and misses `record_id`, `entity_label`, `source`, `changed_fields`, `request_context`, `status`.
- **`public.log_event(p_event_type text, p_metadata jsonb)` (`009:81–104`):** `GRANT EXECUTE ... TO authenticated, anon;` allows unauthenticated `anon` callers to spam `audit.logs`. Existing callers across Edge Functions and UI pass `{ p_event_type, p_metadata }`.
- **Previous broken reference fixed:** `018:253` (`update_learner_and_guardian`) previously tried inserting a non-existent `record_id` column into `audit.logs` — repaired in `052:333`.
- **Audit Logs UI:** **None exists** (no route in `src/lib/routes.js`, no tab in `src/pages/AdminDashboard.jsx`, unused `AUDIT_LOGS: 'audit_logs'` in `src/lib/tableNames.js:17`).

### 2.2 Table-by-Table Trigger Coverage (Effective Schema `001`–`054`)

- **Currently Covered (`13` tables):** `profiles`, `teachers`, `students`, `enrollments`, `submissions`, `eccd_assessments`, `child_development_centers` *(trigger still named `trg_audit_cdcs` from pre-`027`)*, `cdc_monitoring_reports`, `topic_skills`, `topic_skill_ratings`, `student_badges`, `eccd_domain_scores` (`051`), `mswd_topic_assignments` (`051`).
- **Missing Row Triggers (`19` domain/config tables covered by `audit.enable_all_tables()`):**
  `app_settings` *(new)*, `barangays`, `parents`, `student_parents`, `classes`, `categories`, `curricula`, `curriculum_guide_assignments`, `topics`, `assignments`, `materials`, `mswd_topic_assignment_items`, `submission_files`, `submission_teacher_feedback`, `badge_definitions`, `announcements`, `consents`, `admin_invites`, `user_notification_settings`, `generated_reports`. *(Legacy pre-001 tables present on cloud like `learners`, `categories` are covered if still in `public`, or covered automatically when `enable_all_tables()` runs.)*
- **Explicit Exclusion List in `audit.table_exclusions` (with reasons):**
  1. `notifications` — high-volume per-recipient fan-out rows + `read_at` toggle churn.
  2. `notifications_archive` — bulk retention archive movement table (`archive_old_notifications`).
  3. `email_outbox` — high-churn retry/worker queue state transitions (delivery/failure/daily-cap events already logged directly to `audit.logs`).
  4. `registration_code_attempts` — high-volume brute-force throttle telemetry table.
  5. `audit.logs` & `audit.*` internal tables (`audit.sensitive_columns`, `audit.table_exclusions`, `audit.logs_archive`) — prevents infinite recursion / self-audit loops.
  6. Legacy empty/superseded drop-candidates (`curriculum_assignments`, `submission_feedback`, `curriculum_guide`, `learners`) — excluded or safe to ignore once dropped in `supabase/pending/pending_04`, with no dangling trigger failure because triggers belong to each dropped table.

### 2.3 Auth & System Event Coverage Gaps Fixed in Stage 3
- **Application-level (`log_event` / `log-auth-attempt` Edge Function) events wired:**
  - `login_success` (`src/pages/Login.jsx`) & `google_oauth_login_success` (`src/pages/AuthCallback.jsx`)
  - `login_failed` / `login_rate_limited` / `login_unconfirmed` / `password_reset_requested` (`src/pages/Login.jsx` → rate-limited `supabase/functions/log-auth-attempt/index.ts`; never accepts or logs passwords, masks identifier + hashes client IP)
  - `logout` (`src/components/DashboardLayout.jsx`, `src/pages/StudentDashboard.jsx`)
  - `report_setting_updated` (`public.set_report_signatory` RPC in `055`, triggered by `ReportsGeneration.jsx`) & `audit_logs_exported_csv` (`src/lib/auditService.js` / `AdminAuditLogs.jsx`)
  - `report_export` with `mode` (`overview` vs `detailed`, `src/lib/reportRegistry.js`, `ReportsGeneration.jsx`, `TeacherReportSheet.jsx`, `EnrolleePopulation.jsx`, `services/reports/main.py`)
  - `notification_email_prefs_updated` & `notification_email_cleared` (`supabase/functions/notification-email-preferences/index.ts`)
  - `file_uploaded` (`src/lib/mediaStorage.js`) & `category_created` / `category_deleted` (`src/pages/AdminDashboard.jsx`)
- **Database trigger-level (`audit.enable_all_tables()` -> `audit.record_change()`) coverage attached cleanly in `056`:**
  - `app_settings`, `materials`, `announcements`, `categories`, `curricula`, `curriculum_guide_assignments`, `topics`, `assignments`, `mswd_topic_assignment_items`, `classes`, `parents`, `student_parents`, `submission_files`, `submission_teacher_feedback`, `consents`, `admin_invites`, `user_notification_settings`, `generated_reports`, `barangays`, `badge_definitions` (in addition to existing triggers on `profiles`, `teachers`, `students`, `enrollments`, `submissions`, `eccd_assessments`, `eccd_domain_scores`, `mswd_topic_assignments`, `child_development_centers`, `cdc_monitoring_reports`, `topic_skills`, `topic_skill_ratings`, `student_badges`).
  - *Retained manual check note:* Any future forced/admin password resets use `complete-password-change` & `admin-reset-password` (already logged); storage removals in `progressFlowService.js` rollback catch use `submissions` triggers + `submit_child_activity` RPC logging.

### 2.4 Normalization Dependencies & Single-Source Mapping
Every readable UI description, table label, and entity-kind mapping reads from a single central dictionary:
- Frontend: `src/lib/auditLabels.js` (driven by `TABLES` in `src/lib/tableNames.js`).
- Database: `audit.record_change()` uses `TG_TABLE_NAME` dynamically, `audit.enable_all_tables()` inspects `information_schema.tables` dynamically across all `public` base tables not in `audit.table_exclusions`, and `supabase/diagnostics/audit_coverage.sql` checks missing triggers and exclusion hygiene cleanly before and after any table rename.
- Database retention (`pending/optional`): `audit.archive_old_audit_logs(p_days integer)` + monthly partitioning note in `supabase/pending/pending_05_audit_retention_and_archive.sql` (not enabled by default).


---

## 3. Verification & Handoff Guide

### 3.1 Code Review & Automated Verification Run
- **Zero hardcoded signatory name grep (`Select-String` across `src/` & `services/reports/`):** `0` hardcoded occurrences of `"Catherine Palomar"` or `"Catherine U. Palomar"` remain outside SQL seed (`055_app_settings_and_report_overview.sql`) and raw baseline `.docx` template footers (`generator.py` swaps `"CATHERINE U. PALOMAR"` dynamically at runtime).
- **Zero detailed-data path in Overview mode:** Verified `ReportsGeneration.jsx` and `services/reports/main.py` (`?mode=overview` / `/reports/overview`) call `get_report_overview_counts` RPC only and never fetch per-child `students` rows (`test_overview_mode_never_fetches_student_rows` + `reportRegistry.test.js` assert zero PII keys).
- **Production build (`npm run build`), Vitest (`npm run test`), `npm run check:palette`, and Python `pytest`:** Executed after final edit cleanly (results below in handoff).

### 3.2 What Could NOT Be Verified Offline
- Live execution of migrations `055` & `056` and `SELECT audit.enable_all_tables();` against remote cloud Postgres (`igdhovaqbntalbrgzebu`).
- Live Deno runtime execution of `log-auth-attempt` and updated `notification-email-preferences`.
- Live FastAPI `.docx`/`.pdf` downloads calling live PostgREST `get_report_signatories` & `get_report_overview_counts`.
- Live browser session click-through of Admin Overview report counts vs MswdOverview dashboard, Admin `/admin/audit-logs`, Teacher report restrictions, and non-admin blocking (`teacher`/`student`).

### 3.3 SQL Verification Checks (Run in Supabase SQL Editor)
```sql
-- 1. Check signatory seed & RPC output
SELECT * FROM public.app_settings WHERE key = 'report_noted_by_name';
SELECT public.get_report_signatories();

-- 2. Check overview aggregate RPC returns aggregate counts only (zero child PII)
SELECT public.get_report_overview_counts();

-- 3. Check audit coverage (run supabase/diagnostics/audit_coverage.sql)
-- Expect 0 uncovered tables & 0 triggers on excluded tables.

-- 4. Verify append-only immutability lock refuses UPDATE/DELETE
DO $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM audit.logs LIMIT 1;
  IF v_id IS NOT NULL THEN
    BEGIN
      UPDATE audit.logs SET status = 'failed' WHERE id = v_id;
      RAISE EXCEPTION 'FAIL: UPDATE succeeded on append-only audit.logs';
    EXCEPTION WHEN insufficient_privilege OR SQLSTATE '42501' THEN
      RAISE NOTICE 'PASS: UPDATE blocked on audit.logs';
    END;
    BEGIN
      DELETE FROM audit.logs WHERE id = v_id;
      RAISE EXCEPTION 'FAIL: DELETE succeeded on append-only audit.logs';
    EXCEPTION WHEN insufficient_privilege OR SQLSTATE '42501' THEN
      RAISE NOTICE 'PASS: DELETE blocked on audit.logs';
    END;
  END IF;
END $$;

-- 5. Verify non-admin roles cannot read audit.logs or execute admin audit RPCs
SELECT
  has_function_privilege('anon', 'public.get_audit_logs(integer,timestamptz,uuid,timestamptz,timestamptz,uuid,text,text,text,text,text,text)', 'EXECUTE') AS anon_get_audit,
  has_function_privilege('anon', 'public.log_event(text,jsonb,jsonb)', 'EXECUTE') AS anon_log_event,
  has_table_privilege('anon', 'public.app_settings', 'SELECT') AS anon_app_settings;
-- Expected: all false
```

### 3.4 Rollback Steps
If you ever need to revert:
1. Run `supabase/rollbacks/056_rollback.sql` first, then `supabase/rollbacks/055_rollback.sql` in the Supabase SQL Editor.
2. Run `NOTIFY pgrst, 'reload schema';`.
3. Re-deploy previous Edge Function / Report Service / Vercel revision cleanly.
