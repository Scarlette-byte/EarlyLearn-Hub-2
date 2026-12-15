# EarlyLearn Hub — Database Normalization & Web Cleanup Report

**Date:** 2026-12-15  
**Pattern:** Strict **Expand -> Backfill -> Switch -> Pending Contract**  
**Scope:** Workspace files written locally only; **zero** live SQL executed, **zero** Edge Functions deployed, and **zero** git commands run.

---

## 1. Summary of Implemented Changes

### 1.1 Additive & Backfill Database Migrations (`supabase/migrations/` + `supabase/rollbacks/`)
| Migration | Rollback Script | Purpose |
|---|---|---|
| `049_baseline_missing_repo_objects.sql` | `supabase/rollbacks/049_rollback.sql` | Version-controls cloud-only `public.categories` + RLS, guards `lookup_teacher_login_email` for clean rebuilds, and adds canonical `materials` columns (`file_url`, `mime_type`, `file_size_bytes`, `description`, `metadata`, `deleted_at`, `updated_at`). |
| `050_schema_hygiene_timestamps_fks_indexes.sql` | `supabase/rollbacks/050_rollback.sql` | Converts `timestamp without time zone` `created_at` columns (`profiles`, `categories`, `materials`, `announcements`, `submissions`) to `timestamptz`, attaches `set_updated_at()` triggers, adds `UNIQUE (id, topic_id)` on `topic_skills` + composite FK `topic_skill_ratings_skill_topic_fkey`, adds `notifications_archive_user_id_fkey`, adds partial unique constraints & all unindexed FK indexes from `schema_inventory.sql` Section `10B`. |
| `051_normalize_eccd_domain_scores_and_views.sql` | `supabase/rollbacks/051_rollback.sql` | Creates 3NF `public.eccd_domain_scores`, `public.mswd_topic_assignments`, and `public.mswd_topic_assignment_items`; creates `is_legacy_material_hack_title(text)`, `v_eccd_assessments_compat`, normalized `v_cdc_enrollment_counts` / `v_*_dashboard_summary` views joining `barangays` & `profiles`; adds `eccd_assessments`, `eccd_domain_scores`, and `mswd_topic_assignments` to `supabase_realtime`. |
| `052_fix_broken_functions_triggers_and_rls.sql` | `supabase/rollbacks/052_rollback.sql` | Drops stale permissive pre-005 policies; adds `teachers_self_insert`, `teachers_self_update` + `guard_teacher_sensitive_columns()` trigger, `profiles_self_insert`, and `materials_parent_global_select`; fixes `c.name` variable shadowing in `teacher_materials_auth_read` & `student_submissions_teacher_read`; sets `teacher-proofs` size/MIME limits; repairs `update_learner_and_guardian`, `trg_notify_report_generated`, `trg_notify_material_created`, drops duplicate triggers, hardens `submission_feedback_insert`, and revokes `PUBLIC`/`anon` execute from internal/admin RPCs (`create_notification`, `archive_old_notifications`, `get_active_class_parent_ids`, `044`/`045` teacher/admin RPCs). |
| `053_backfill_materials_metadata_and_announcements.sql` | `supabase/rollbacks/053_rollback.sql` | Idempotently backfills `materials.file_url`/`description`/`metadata`, migrates `[MSWD_ASSIGNMENT]` rows into `mswd_topic_assignments` + `mswd_topic_assignment_items`, and migrates any `[TEACHER_ANNOUNCEMENT]` rows into `public.announcements` without deleting source rows. |
| `054_backfill_eccd_and_legacy_learners.sql` | `supabase/rollbacks/054_rollback.sql` | Idempotently expands `eccd_assessments.domain_scores` JSONB into `eccd_domain_scores`, reconciles missing non-null fields from `public.learners` into `public.students` without overwriting normalized values, and validates constraints only when 0 violating rows exist (leaving `submissions_student_id_fkey` `NOT VALID` while the 2 historical pre-student rows exist). |

### 1.2 Edge Functions, Report Service & Maintenance Scripts
- **`supabase/functions/notification-email-preferences/index.ts`:** Fixed `.cdcs` -> `.child_development_centers?.name` and `role === 'student' || role === 'parent'`.
- **`supabase/functions/delete-teacher/index.ts`:** Fixed `submission_files.file_url`, reads `materials.file_url || content_url`, cleans `student-submissions` on permanent delete and deletes teacher `mswd_topic_assignments`.
- **`supabase/functions/teacher-register/index.ts`:** Writes teacher privacy/registration consent metadata into `audit.logs` instead of inserting invalid teacher rows into child `public.consents`.
- **`services/reports/` (`security.py`, `main.py`, `generator.py`, `requirements.txt`, `tests/test_reports.py`):**
  - Aligned `security.py` `log_event` RPC arguments (`p_action`, `p_entity_type`, `p_entity_id`, `p_meta`).
  - Updated `main.py` queries to join normalized `barangays`, `teachers` + `profiles`, `student_parents -> parents -> profiles`, and `child_development_centers`.
  - Fixed `generator.py` 18-column row mapping in `UPON-ENTRY-Nutritional-Status.docx` and multi-field paragraph splitting (Forms 1–4) in `COMMUNITY-MAPPING-2.0.docx`.
  - Removed unused `docxtpl` dependency from `requirements.txt` and aligned `tests/test_reports.py`.
- **`scripts/cleanup-sample-accounts.mjs`:** Updated to use `child_development_centers`, split `students` name columns (`first_name`, `middle_name`, `last_name`), and `consents.parent_id`.

### 1.3 Frontend Switch & Safe Web Cleanup
- **`src/lib/curriculumService.js`:** Added `fetchMswdTopicAssignments`, `createMswdTopicAssignments`, `updateMswdTopicAssignmentStatus`, `deleteMswdTopicAssignment` (with pre-backfill fallback read support); removed unused `createTopicInDb` / `createAssignmentInDb`.
- **`src/lib/curriculumData.js`:** Stopped writing `[TEACHER_PROFILE_SYNC]` rows into `materials` and `official_teacher_name`; reads teacher/center/barangay via normalized joins while keeping legacy `[PREFIX]` read exclusion filters intact during transition.
- **`src/lib/learnersService.js`:** Switched ECCD reads/writes to normalized `eccd_assessments` + `eccd_domain_scores` and `v_eccd_assessments_compat`, keeping guarded legacy `learners` fallback paths until `pending_04` is executed.
- **`src/hooks/useRealtimeSync.js`:** Aligned `TABLE_TO_KEYS` subscriptions to tables published in `supabase_realtime` plus `eccd_assessments`, `eccd_domain_scores`, and `mswd_topic_assignments`.
- **`src/components/admin/CurriculumGuides.jsx` & `src/components/admin/ProgramMonitoring.jsx`:** Switched MSWD topic assignment workflows to `curriculumService.js` and `materials` reads/writes to `file_url`, `metadata`, and `description`.
- **`src/pages/TeacherDashboard.jsx`:** Fixed `.child_development_centers?.name`, changed `'withdrawn'` enrollment update to `'dropped'`, fixed `'4-5'` `age_range` to `'5-6'`, switched materials to canonical columns (`is_published`, `file_url`, `metadata`, `description`), integrated `mswd_topic_assignments`, and removed dead submission handlers / legacy `[TEACHER_ANNOUNCEMENT]` `materials` query.
- **`src/pages/StudentDashboard.jsx` & `src/pages/AdminDashboard.jsx`:** Removed dead `[TEACHER_ANNOUNCEMENT]` query & dead dashboard handlers/state, selected `file_url`/`mime_type`/`description`/`metadata` in `loadDbMaterials`, and switched `AdminDashboard` enrollee add/delete actions from `learners` to `students`.
- **Safe Web Cleanup (`docs/CLEANUP_APPLIED.md`):** Removed 11 unused files and pruned dead exports/styles/dependencies (`loadingTimings.js`, `mediaStorage.js`, `progressFlowService.js`, `queryClient.js`, `ui/index.js`, `DashboardLayout.jsx`, `index.css`, `requirements.txt`), retaining `create-admin` (`tests/api/earlylearn.postman_collection.json:937` asserts 410 Gone) and `public/templates/reports/*.docx` (`templateExport.js` fallback).

---

## 2. Destructive Contract Scripts (`supabase/pending/` — Not Executed Automatically)

All destructive statements were isolated outside `supabase/migrations/` in `supabase/pending/` so Supabase CLI never executes them automatically:
1. `supabase/pending/pending_01_archive_legacy_material_prefix_rows.sql` — Archives `[MSWD_ASSIGNMENT]`, `[MEDIA_CHUNK]`, etc. into `audit.archived_legacy_material_hacks` and deletes them from `public.materials` only after pre-checks verify `0` unmigrated `[MSWD_ASSIGNMENT]` and `0` `sbchunk://` URLs.
2. `supabase/pending/pending_02_drop_redundant_indexes.sql` — Drops the 5 prefix-redundant indexes + `idx_email_outbox_due` after confirming covering indexes are valid (`indisvalid = true`).
3. `supabase/pending/pending_03_drop_legacy_hybrid_columns.sql` — Drops pre-001 hybrid/backup columns (`legacy_contact_backup`, `announcements.message/created_by`, `child_development_centers.barangay/official_teacher_name/official_enrollment_count`, `profiles.barangay/cdc_name/contact_number`, `teachers.barangay/teacher_code`, `submissions.material_id/answer_text/created_at`, `materials.content_url/curriculum_guide_id`, `cdc_monitoring_reports.barangay/teacher_name`) after Step 1 pre-checks return `0`.
4. `supabase/pending/pending_04_drop_legacy_tables_and_unused_rpcs.sql` — Archives `curriculum_guide` and `learners` to `audit.archive_*` and drops `curriculum_assignments`, `submission_feedback`, `curriculum_guide`, `learners`, plus confirmed-unused cloud-only functions after post-Switch soak monitoring shows `0` new scans.

---

## 3. Post-Migration Verification SQL & Access-Matrix Checks

Run these read-only SQL checks immediately after applying migrations `049`–`054` and `NOTIFY pgrst, 'reload schema';`:

```sql
-- 3.1 Table row-count & parity checks (expect backfill matches = 0 discrepancies)
SELECT
  (SELECT count(*) FROM public.materials WHERE title LIKE '[MSWD_ASSIGNMENT]%') AS legacy_mswd_rows,
  (SELECT count(*) FROM public.mswd_topic_assignments WHERE legacy_material_id IS NOT NULL) AS migrated_mswd_rows,
  (SELECT count(*) FROM public.eccd_assessments) AS eccd_header_rows,
  (SELECT count(DISTINCT assessment_id) FROM public.eccd_domain_scores) AS eccd_scored_headers;

-- 3.2 Confirm v_eccd_assessments_compat reproduces domain_scores JSONB cleanly
SELECT count(*) AS eccd_compat_mismatches
FROM public.eccd_assessments ea
JOIN public.v_eccd_assessments_compat vc ON vc.id = ea.id
WHERE coalesce(ea.domain_scores, '{}'::jsonb) <> '{}'::jsonb
  AND vc.domain_scores IS NULL;
-- Expected: 0

-- 3.3 Confirm zero broken topic_skill_ratings composite keys or archive orphans
SELECT count(*) AS bad_skill_ratings
FROM public.topic_skill_ratings r
LEFT JOIN public.topic_skills ts ON ts.id = r.skill_id AND ts.topic_id = r.topic_id
WHERE ts.id IS NULL;
-- Expected: 0

-- 3.4 Verify SECURITY DEFINER hardening & PUBLIC/anon grant restrictions
SELECT
  p.proname,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'create_notification',
    'archive_old_notifications',
    'get_active_class_parent_ids',
    'list_public_cdcs',
    'lookup_teacher_login_email'
  )
ORDER BY p.proname;
-- Expected: anon_can_exec = false for create_notification / archive_old_notifications / get_active_class_parent_ids;
--           anon_can_exec = true ONLY for intentional public auth/onboarding helpers (list_public_cdcs, lookup_teacher_login_email).
```

### Access Matrix Equivalence Summary (`052` vs Pre-049)
- **`anon`:** Preserves `list_public_cdcs` and `lookup_teacher_login_email`; closes unintended `PUBLIC` execute leaks on internal notification/recipient helper RPCs (`create_notification`, `archive_old_notifications`, `get_active_class_parent_ids`).
- **Parent (`role = 'student'`):** Preserves select access on own linked children, enrollments, `v_eccd_assessments_compat` / `eccd_domain_scores`, published/assigned materials (now explicitly scoped + clean), submissions/feedback, notifications, and badges.
- **Approved Teacher:** Preserves all CDC/class/student/material/submission/ECCD operations, plus normalized `mswd_topic_assignments` status updates via `051`/`052` while enforcing `guard_teacher_sensitive_columns()` on self profile updates.
- **MSWD Admin (`role = 'admin'`):** Full read/write across all entities, monitoring reports, `mswd_topic_assignments`, curriculum guides, user moderation, email log, and `audit.logs`.

---

## 4. Verification Status Ledger (What Passed vs. Live-Only Checks Remaining)

### Verified Locally After Final Code Edits
| Check | Scope | Observed Result |
|---|---|---|
| Dead reference grep (`Select-String`) | `src/`, `tests/`, `scripts/`, `index.html` | Exit `0`; 0 remaining imports/references to all 11 deleted files or removed tokens/exports |
| Production bundle (`npm run build`) | Full Vite frontend build | Passed (`7689 modules transformed` in `54.10s`) |
| Unit test suite (`npm run test`) | Vitest suite (`vitest run`) | **9 test files passed (32 tests)** in `5.85s` (`tests/deleteAccounts.test.js`, `roles.test.js`, `age.test.js`, `reportRegistry.test.js`, `qaRound2.test.js`, `qaFeedback.test.js`, `pureHelpers.test.js`, `rlsMatrix.test.js`, `passwordReset.test.js`) |
| Palette check (`npm run check:palette`) | `src/` style audit | Exit `0` (`746` hardcoded hex occurrences scanned) |
| Report service unit tests (`pytest`) | `services/reports/tests/test_reports.py` | **4 passed** (`3` warnings) in `9.62s` (`test_cdc_monitoring_preserves_layout_and_handles_filipino_chars`, `test_nutritional_status_handles_empty_and_large_datasets`, `test_community_mapping_fills_fields_without_nulls`, `test_api_rejects_missing_auth_and_parent_role`) |

### Could NOT Be Verified Offline Without Live Cloud Execution
- Executing `supabase/migrations/049` through `054` directly against the live remote Supabase Postgres database (`igdhovaqbntalbrgzebu`).
- Running `scripts/migrate_chunked_media_to_storage.mjs` against the live `[MEDIA_CHUNK]` rows (`9` rows) and Storage bucket.
- Live Deno runtime execution of updated Edge Functions (`notification-email-preferences`, `delete-teacher`, `teacher-register`).
- Live FastAPI `services/reports` + Supabase PostgREST end-to-end download against production `.docx` templates and LibreOffice PDF conversion.
- Live authenticated browser regression flows, Google OAuth `/auth/setup`, Realtime WebSocket events across tabs, email delivery dispatch (`Resend`), and Newman (`npm run test:api`) against a running Supabase instance.

---

## 5. Role-by-Role Regression Click Checklist (Manual Verification After Deploy)

1. **Auth & Onboarding:**
   - Sign in with Teacher username/phone/email (`lookup_teacher_login_email`) and Parent account.
   - Open Privacy Notice (`/privacy`) and Registration modal; verify `teacher-register` uploads proof to `teacher-proofs` and writes consent audit entry (`audit.logs`).
   - Test Google OAuth `/auth/setup` CDC dropdown (`list_public_cdcs`) & registration code verification (`verify_teacher_registration_code`).
2. **MSWD Admin (`/admin/*`):**
   - **Overview:** Confirm KPIs (`v_admin_dashboard_summary`, age brackets, CDC breakdown) match pre-migration counts.
   - **Enrollee Population:** Add, edit (`update_learner_and_guardian`), and delete a test child record without hitting legacy `learners` errors; export CSV report.
   - **Daycare Center Monitoring:** Create/edit/soft-delete CDC, create monitoring report, download `.docx`/`.pdf` Monitoring Report, Nutritional Status (18 cols), and Community Mapping (Forms 1–4) and verify populated Barangay/CDW/Guardian fields without `"None"`/`"null"`.
   - **Curriculum Guides & Program Monitoring:** Create guide/topic/skill, assign `mswd_topic_assignments` to teacher(s), inspect uploaded material preview (`file_url`/signed URL) and approve/reject.
   - **Manage Users & Email Log:** Approve/suspend/reassign teacher, verify `email_outbox` log filters & `NotificationBell` mark-read.
3. **Teacher (`/teacher/*`):**
   - **Overview & My Learners:** Confirm CDC name & Barangay display cleanly (`child_development_centers?.name`), toggle/regenerate registration code, approve/reject pending child link, withdraw learner (`status = 'dropped'`), create parent+child account.
   - **Assigned Topics & Materials:** Open MSWD topic task checklist (`mswd_topic_assignments`), toggle topic item completion, assign topic to class (`assign_topic_to_class`), upload a material (`Pre-K1` `'3-4'` and `Pre-K2` `'5-6'`), toggle publish state.
   - **ECCD & Submissions:** Save a 4-domain ECCD assessment (`eccd_assessments` + `eccd_domain_scores`), print Report Sheet & export CSV/Word sheet; review child submission, preview uploaded attachment, rate skills (`review_submission_and_rate`), request redo (`ask_submission_redo`), post class/child announcement (`public.announcements`).
   - **Profile & Email Settings:** Update phone/contact info; verify `NotificationEmailSettings` saves preferences via `notification-email-preferences`.
4. **Parent / Student (`/parent/*`):**
   - Switch linked child, complete birthdate if missing (`parent_update_child_birthdate`), view teacher materials & bilingual flashcards, upload activity submission & redo resubmission (`submit_child_activity`), check Progress skill ratings & earned badges, read Announcements (`/parent/messages`), and adjust notification settings (`/parent/settings`).
