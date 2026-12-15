# Database Normalization & Cleanup Plan (`docs/NORMALIZATION_PLAN.md`)

**Date:** 2026-12-15  
**Strategy:** Strict **Expand → Backfill → Switch → Contract** pattern.  
**Non-Negotiable Guarantee:** Zero functional regressions across Admin (MSWD), Teacher, Parent/Student, Edge Functions, Word/PDF/CSV reports, email notifications, registration codes, uploads/submissions, notifications, and `audit.logs`. Nothing destructive is executed or placed in `supabase/migrations/`; all `DROP`/`DELETE` statements live solely under `supabase/pending/` in Stage 3.

---

## 1. Target 3NF Schema

### 1.1 Design Principles & Renames Policy
- **Reuse existing table names wherever they already fit** (`barangays`, `child_development_centers`, `profiles`, `teachers`, `parents`, `students`, `student_parents`, `classes`, `enrollments`, `curricula`, `curriculum_guide_assignments`, `topics`, `topic_skills`, `assignments`, `materials`, `categories`, `submissions`, `submission_files`, `submission_teacher_feedback`, `topic_skill_ratings`, `badge_definitions`, `student_badges`, `announcements`, `eccd_assessments`, `consents`, `notifications`, `notifications_archive`, `admin_invites`, `cdc_monitoring_reports`, `user_notification_settings`, `email_outbox`, `registration_code_attempts`, `generated_reports`, `audit.logs`). No breaking table renames are proposed; legacy tables (`learners`, `curriculum_guide`, `curriculum_assignments`, `submission_feedback`) remain untouched behind compatibility views until verified empty/migrated and moved to `supabase/pending/`.
- **1NF/2NF/3NF Normalization Additions:**
  1. **`public.eccd_domain_scores`** *(new normalized child table)*: moves semi-structured `domain_scores` JSONB & legacy flat status fields (`cognitive`, `physical`, `social`, `language`, `gross_motor`, `fine_motor`, etc.) into `(id uuid PK, assessment_id uuid FK->eccd_assessments, domain_code text, status_label text, raw_score numeric, scaled_score integer, remarks text, UNIQUE(assessment_id, domain_code))`, exposed identically via compatibility views/RPCs.
  2. **`public.categories`** brought into versioned migrations cleanly (material & bilingual flashcard categories).
  3. **Canonical `public.materials` columns** (bringing cloud + `003` together): add `file_url`, `mime_type`, `file_size_bytes`, `description`, `approval_status` (replacing/aliasing legacy `status`), `material_type` (replacing `type`), `age_bracket` (replacing `age_range`), `deleted_at`, `updated_at`, `metadata jsonb DEFAULT '{}'::jsonb` (to hold clean non-overloaded material attributes instead of stuffing `\n\n__metadata:{...}` into `content_text`), removing `[TEACHER_PROFILE_SYNC]`, `[MSWD_ASSIGNMENT]`, `[ECCD_ASSESSMENT]`, `[TEACHER_ANNOUNCEMENT]`, and `[MEDIA_CHUNK]` into their proper normalized tables & Storage!
  4. **Eliminate transitive text duplicates (via Switch + Contract):** read CDC/barangay names exclusively through `cdc_id -> child_development_centers -> barangays` joins; read teacher name/email exclusively via `profiles` join; keep `cdc_monitoring_reports` & `email_outbox` point-in-time historical snapshots documented explicitly as audit snapshots (or read live joins in UI); drop redundant `topic_skill_ratings.topic_id` mismatch risk via composite FK `(skill_id, topic_id) -> topic_skills(id, topic_id)`; enforce `student_badges` milestone FK via nullable `badge_code` or check vs `badge_definitions` + `topic_id`.
  5. **Standardized `timestamptz` & `updated_at` trigger:** convert cloud `timestamp without time zone` columns (`profiles.created_at`, `categories.created_at`, `materials.created_at`, `announcements.created_at`, `submissions.created_at`) to `timestamptz`; attach shared `public.set_updated_at()` trigger to all mutable tables.

### 1.2 Target Schema ERD (Mermaid)

```mermaid
erDiagram
    barangays ||--o{ child_development_centers : locates
    barangays ||--o{ students : home_barangay

    profiles ||--o| teachers : teacher_profile
    profiles ||--o| parents : parent_profile
    profiles ||--o{ notifications : receives
    profiles ||--o{ notifications_archive : archived_for
    profiles ||--o| user_notification_settings : configures
    profiles ||--o{ email_outbox : queued_for
    profiles ||--o{ admin_invites : issues_or_uses
    profiles ||--o{ generated_reports : exports

    child_development_centers ||--o{ teachers : staffs
    child_development_centers ||--o{ classes : hosts
    child_development_centers ||--o{ students : enrolls_at
    child_development_centers ||--o{ cdc_monitoring_reports : monitored_by

    teachers ||--o{ classes : teaches
    teachers ||--o{ materials : uploads
    teachers ||--o{ assignments : assigns
    teachers ||--o{ eccd_assessments : assesses
    teachers ||--o{ registration_code_attempts : rate_limited_for

    students ||--o{ student_parents : linked_via
    parents ||--o{ student_parents : guardians
    students ||--o{ enrollments : enrolled_in
    classes ||--o{ enrollments : contains

    curricula ||--o{ topics : organizes
    curricula ||--o{ curriculum_guide_assignments : assigned_via
    topics ||--o{ topic_skills : measures
    topics ||--o{ assignments : instantiates
    topics ||--o{ materials : supports
    categories ||--o{ materials : classifies

    assignments ||--o{ submissions : receives
    students ||--o{ submissions : submits
    submissions ||--o{ submission_files : attaches
    submissions ||--o{ submission_teacher_feedback : receives_feedback
    submissions ||--o{ topic_skill_ratings : rated_by
    topic_skills ||--o{ topic_skill_ratings : evaluated_for
    badge_definitions ||--o{ student_badges : defines_milestone
    students ||--o{ student_badges : earns

    announcements }o--o| child_development_centers : targets_cdc
    announcements }o--o| classes : targets_class
    announcements }o--o| students : targets_student

    students ||--o{ eccd_assessments : evaluated_in
    eccd_assessments ||--o{ eccd_domain_scores : scores_domain
    students ||--o{ consents : consent_subject
    parents ||--o{ consents : grants_consent
```

### 1.3 Target 3NF Table Dictionary

| Table | Purpose | Primary Key | Foreign Keys | Key Unique / Check Constraints | Key Indexes | RLS Summary |
|---|---|---|---|---|---|---|
| `barangays` | Municipality barangay lookup | `id uuid` | — | `UNIQUE (name)` | PK, UNIQUE(`name`) | Select: `authenticated`; All: Admin |
| `child_development_centers` | CDC / Learning Center master | `id uuid` | `barangay_id -> barangays(id)` | `UNIQUE (barangay_id, name)`, `center_type IN ('CDC','Learning Center','LC')`, `status IN ('active','inactive','pending')` | PK, `barangay_id`, partial active `deleted_at IS NULL` | Select: `authenticated`; All: Admin; Public RPC `list_public_cdcs` |
| `profiles` | 1:1 extension of `auth.users` | `id uuid` | `id -> auth.users(id) ON DELETE CASCADE` | `UNIQUE (email)`, `role IN ('admin','teacher','student')` | PK, `role`, lower(`email`) | Self/Admin/linked teacher select; Admin all; Trigger-guarded self update |
| `teachers` | Teacher status, CDC & reg code | `id uuid` | `id -> profiles(id)`, `cdc_id -> child_development_centers(id)`, `approved_by -> profiles(id)` | `UNIQUE (registration_code)`, `status IN ('pending','approved','rejected','suspended','archived')` | PK, `cdc_id`, `approved_by`, normalized `registration_code` unique partial | Admin all; Self or same-CDC approved teacher select |
| `parents` | Parent-specific metadata | `id uuid` | `id -> profiles(id) ON DELETE CASCADE` | `preferred_contact IN ('phone','email','sms')` | PK | Self or Admin all |
| `students` | Child/learner canonical entity | `id uuid` | `barangay_id -> barangays(id)`, `cdc_id -> child_development_centers(id)`, `approved_by -> profiles(id)` | `UNIQUE (lrn)`, `sex IN ('M','F')`, `approval_status IN ('pending','approved','rejected')`, `birthdate` bounds validated | PK, `cdc_id`, `barangay_id`, `approval_status`, `approved_by` | Admin all; scoped CDC/class teacher select/update; confirmed parent select |
| `student_parents` | M:N student-guardian link | `(student_id, parent_id)` | `student_id -> students(id)`, `parent_id -> parents(id)` | `relationship` check/trim | PK, `parent_id` | Admin all; self parent select; scoped teacher select |
| `classes` | Teacher-owned class per SY | `id uuid` | `cdc_id -> child_development_centers(id)`, `teacher_id -> teachers(id)` | `UNIQUE (cdc_id, name, school_year)`, `level IN ('Pre-K1','Pre-K2','Kindergarten')` | PK, `cdc_id`, `teacher_id` | Admin all; teacher same-CDC all; parent enrolled select |
| `enrollments` | Student-class enrollment | `id uuid` | `student_id -> students(id)`, `class_id -> classes(id)`, `withdrawn_by -> profiles(id)` | `UNIQUE (student_id, class_id)`, `status IN ('active','transferred','completed','dropped')` | PK, `student_id`, `class_id`, `withdrawn_by` | Admin all; class teacher all; parent own select |
| `categories` | Learning material & flashcard cats | `id uuid` | — | `icon ~ '^[a-z0-9_-]+$'` | PK | Select: `authenticated`; All: Admin |
| `curricula` | Official MSWD curriculum guides | `id uuid` | `created_by -> profiles(id)` | `level IN ('Pre-K1','Pre-K2','Kindergarten')` | PK, `created_by` | Admin all; assigned approved teacher select (`deleted_at IS NULL`) |
| `curriculum_guide_assignments` | Assigns guide to teacher/CDC/class | `id uuid` | `curriculum_id`, `teacher_id`, `cdc_id`, `class_id`, `assigned_by` | `num_nonnulls(teacher_id, cdc_id, class_id) = 1`, partial unique per target | PK, `curriculum_id`, `assigned_by`, partial unique per target | Admin all; teacher own/CDC/class select |
| `topics` | Curriculum weekly/quarter topics | `id uuid` | `curriculum_id -> curricula(id)` | `quarter BETWEEN 1 AND 4` | PK, `(curriculum_id, quarter, sort_order)` *(drop redundant single-col index later)* | Admin all; assigned teacher / active parent select |
| `topic_skills` | Observable ECCD skills per topic | `id uuid` | `topic_id -> topics(id)` | `UNIQUE (id, topic_id)` *(for composite FK)* | PK, `(topic_id, sort_order)` | Admin all; assigned teacher / active parent select |
| `assignments` | Class-level topic assignments | `id uuid` | `topic_id`, `class_id`, `teacher_id`, `material_id` | `quarter BETWEEN 1 AND 4` | PK, `class_id`, `teacher_id`, `topic_id`, `material_id`, active partial | Admin all; owning approved teacher all; active confirmed parent select |
| `materials` | Pure learning materials (no `[PREFIX]` hacks) | `id uuid` | `category_id`, `topic_id`, `class_id`, `teacher_id`, `created_by` | `material_type IN ('video','image','text','activity','document')`, `age_bracket IN ('3-4','5-6')`, `approval_status IN ('pending','approved','rejected')` | PK, `class_id`, `teacher_id`, `topic_id`, `category_id`, `created_by` | Admin all; owning/class teacher all; published/approved class parent select |
| `submissions` | Child assignment submissions & attempts | `id uuid` | `assignment_id`, `student_id -> students(id)`, `submitted_by`, `reviewed_by`, `checked_by`, `superseded_by` | Validated `status` CHECK, `rating BETWEEN 1 AND 5`, partial unique active `(assignment_id, student_id) WHERE is_current` | PK, `assignment_id`, `student_id`, `submitted_by`, `checked_by`, `reviewed_by`, `superseded_by` | Admin all; owning teacher select/update; confirmed parent select/insert/update editable |
| `submission_files` | Uploaded media per submission | `id uuid` | `submission_id -> submissions(id)` | `file_url <> ''` | PK, `submission_id` | Admin all; owning teacher select; confirmed parent select/insert |
| `submission_teacher_feedback` | Teacher feedback history on submissions | `id uuid` | `submission_id`, `student_id`, `assignment_id`, `teacher_id` | `kind IN ('checked','redo_requested')`, `UNIQUE (idempotency_key)` | PK, `(student_id, sent_at)`, `(submission_id, sent_at)`, `assignment_id`, `teacher_id` | Admin all; owning teacher select; confirmed parent select |
| `topic_skill_ratings` | Per-submission skill mastery ratings | `id uuid` | `submission_id`, `student_id`, `(skill_id, topic_id) -> topic_skills(id, topic_id)`, `rated_by` | `level IN ('not_yet','emerging','developing','mastered')`, `score` generated, partial unique `(submission_id, skill_id) WHERE is_latest_for_submission` | PK, `(student_id, skill_id, rated_at)`, `submission_id`, `topic_id`, `rated_by` | Admin all; owning teacher select; confirmed parent select |
| `badge_definitions` | Achievement milestone catalog | `code text` | — | `sort_order >= 0` | PK | Select: `authenticated` |
| `student_badges` | Awarded student badges | `id uuid` | `student_id`, `topic_id`, `submission_id` (+ optional `badge_def_code -> badge_definitions(code)`) | `UNIQUE (student_id, badge_code)` | PK, `(student_id, earned_at)`, `topic_id`, `submission_id` | Admin all; student teacher / confirmed parent select |
| `announcements` | Targeted class/student/CDC/all notices | `id uuid` | `cdc_id`, `class_id`, `author_id`, `target_student_id` | `target_type IN ('class','student','cdc','all')` | PK, `cdc_id`, `class_id`, `author_id`, `target_student_id` | Admin all; approved teacher own/class all; scoped confirmed parent select |
| `eccd_assessments` | Per-student assessment header (`BOSY`/`MOSY`/`EOSY`) | `id uuid` | `student_id`, `class_id`, `assessor_id` | `assessment_period IN ('BOSY','MOSY','EOSY')`, partial unique null-safe `(student_id, coalesce(class_id, uuid_nil), assessment_period)` | PK, `student_id`, `assessor_id`, `class_id` | Admin all; student teacher all; parent own select |
| `eccd_domain_scores` | *(New 3NF)* Normalized per-domain scores | `id uuid` | `assessment_id -> eccd_assessments(id) ON DELETE CASCADE` | `UNIQUE (assessment_id, domain_code)` | PK, `assessment_id` | Inherited via `assessment_id` matching `eccd_assessments` RLS |
| `consents` | Parent consent ledger | `id uuid` | `student_id`, `parent_id -> parents(id)` | `UNIQUE (student_id, parent_id, consent_type)`, `consent_type IN ('enrollment','media','eccd','data_privacy')` | PK, `student_id`, `parent_id` | Admin all; student teacher select; self parent all |
| `notifications` | In-app notifications (`user_id`) | `id uuid` | `user_id -> profiles(id)` | `title <> ''` | PK, `(user_id, read_at, created_at DESC)` | Own select/update |
| `notifications_archive` | 90-day archived notifications | `id uuid` | `user_id -> profiles(id) ON DELETE CASCADE` | Same structure as `notifications` | PK, `(user_id, read_at, created_at DESC)` | Own select |
| `admin_invites` | Single-use hashed admin invites | `id uuid` | `issued_by -> profiles(id)`, `used_by -> profiles(id)` | `UNIQUE (code_hash)` | PK, `issued_by`, `used_by` | Admin all (`is_admin()`) |
| `cdc_monitoring_reports` | MSWD CDC inspection reports | `id uuid` | `cdc_id -> child_development_centers(id)`, `created_by -> profiles(id)` | `monitoring_date IS NOT NULL` | PK, `(cdc_id, monitoring_date DESC)`, `created_by` | Admin all; same-CDC teacher select (`deleted_at IS NULL`) |
| `user_notification_settings` | User email notification prefs & Brevo state | `user_id uuid` | `user_id -> profiles(id)` | `uns_no_synthetic_email_chk`, `delivery_status` CHECK | PK | Own select/insert/update; Admin select |
| `email_outbox` | Transactional notification email queue | `id uuid` | `user_id -> profiles(id)`, `class_id -> classes(id)` | `UNIQUE (idempotency_key)`, `category` & `status` CHECKs | PK, `(status, priority, next_retry_at)`, `created_at`, `user_id`, `class_id` | Admin select; writes via `SECURITY DEFINER` / `service_role` |
| `registration_code_attempts` | Anti-bruteforce verification log | `id uuid` | `teacher_id -> teachers(id)` | `outcome <> ''` | PK, `(client_key, created_at DESC)`, `teacher_id` | Admin select (`is_admin()`) |
| `generated_reports` | Report export history | `id uuid` | `cdc_id`, `class_id`, `generated_by -> profiles(id)` | `format IN ('pdf','csv','docx')`, `status IN ('completed','failed')` | PK, `(generated_by, created_at DESC)`, `cdc_id`, `class_id` | Admin all; own select/insert |
| `audit.logs` | Immutable DB + app audit trail | `id uuid` | `actor_uid` (soft ref so deleted users stay logged) | Revoked UPDATE/DELETE | PK, `created_at`, `actor_uid`, `(table_name, op)`, `(event_type, created_at)` | Admin select (`audit_logs_admin_select`) |

---

## 2. Numbered Migration Plan (Expand → Backfill → Switch → Contract)

### Phase A — EXPAND (`supabase/migrations/049`–`053`, Additive Only)
- **Step 1 (`049_baseline_missing_repo_objects.sql`):**
  - *Changes:* Apply `048` first if unapplied on cloud (Section 9B showed live `student_submissions_teacher_read` still pre-`048`), then bring live cloud objects missing from migrations under version control: idempotent `CREATE TABLE IF NOT EXISTS public.categories` (+ RLS matching `005` + grant `authenticated`), capture canonical `public.lookup_teacher_login_email(p_identifier text)` (`SECURITY DEFINER`, `SET search_path = ''`, explicit grant `anon, authenticated`), audit cloud-only `assign_app_role` / `get_teachers_for_barangay_public` / `trg_notify_announcement_posted` (moving unused ones to `pending/`), and align cloud `materials` (`ADD COLUMN IF NOT EXISTS file_url text, mime_type text, file_size_bytes bigint, description text, metadata jsonb NOT NULL DEFAULT '{}'::jsonb, updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz`).
  - *Break risk:* Low (strictly additive `IF NOT EXISTS`).
  - *Verification:* Query `information_schema.columns` for `categories`, `materials`, `pg_proc` for `lookup_teacher_login_email`.
  - *Rollback:* `supabase/rollbacks/049_rollback.sql` (comments/non-destructive disable only; no data dropped).
- **Step 2 (`050_schema_hygiene_timestamps_fks_indexes.sql`):**
  - *Changes:* Convert cloud `timestamp without time zone` `created_at` columns (`profiles`, `categories`, `materials`, `announcements`, `submissions`) cleanly to `timestamptz` (`AT TIME ZONE 'UTC'`); create shared `public.set_updated_at()` trigger and attach `BEFORE UPDATE` triggers to all mutable tables with `updated_at`; add `UNIQUE (id, topic_id)` on `topic_skills`; add `NOT VALID` constraints (`eccd_assessments` null-safe unique index after backfill check, `topic_skill_ratings` partial unique index `(submission_id, skill_id) WHERE is_latest_for_submission`, `submission_feedback.author_role` normalization, `notifications_archive.user_id` FK `NOT VALID`); add all 22 missing FK indexes (`CREATE INDEX IF NOT EXISTS ...`).
  - *Break risk:* Low; `NOT VALID` avoids locking or failing on dirty historical rows.
  - *Verification:* Check `Schema Inventory` sections 2, 4, 10B (`0` unindexed FKs remaining).
  - *Rollback:* `supabase/rollbacks/050_rollback.sql` drops newly added triggers/indexes safely.
- **Step 3 (`051_normalize_eccd_domain_scores_and_views.sql`):**
  - *Changes:* Create `public.eccd_domain_scores` + RLS + audit trigger; fix `v_admin_dashboard_summary` & `v_teacher_dashboard_summary` to exclude only explicit hack prefixes (`[TEACHER_PROFILE_SYNC]%`, `[MSWD_ASSIGNMENT]%`, `[ECCD_ASSESSMENT]%`, `[TEACHER_ANNOUNCEMENT]%`, `[MEDIA_CHUNK]%`, `[*_CREDENTIAL_SYNC]%`) instead of `title NOT LIKE '[%'` (which currently hides 4 legitimate `[PRE-K...]` material rows per `14B`); fix `v_student_dashboard_summary` (support `materials.is_published = true AND coalesce(to_jsonb(materials)->>'status','approved') = 'approved'` without failing if `status` absent, using the same explicit prefix exclusion); fix `v_cdc_enrollment_counts` (use `b.name AS barangay` via `barangays b` join + `WHERE c.deleted_at IS NULL`); create compatibility view `public.v_eccd_assessments_compat` returning both normalized `004` JSONB + flat domain fields (`cognitive_status`, `physical_status`, `social_status`, `language_status`, `overall_status`, child/teacher/CDC names) for smooth code transition.
  - *Break risk:* Low (`CREATE OR REPLACE VIEW` preserves output column names/types).
  - *Verification:* `SELECT * FROM v_student_dashboard_summary LIMIT 5; SELECT * FROM v_cdc_enrollment_counts;`
  - *Rollback:* `supabase/rollbacks/051_rollback.sql` restores prior views.
- **Step 4 (`052_fix_broken_functions_triggers_and_rls.sql`):**
  - *Changes:* Drop lingering pre-005 permissive RLS policies found in Section 9B on `teachers`, `learners`, `profiles`, `materials`, `announcements`, `child_development_centers` (replaced cleanly by scoped `005`/`037`/`046` policies — keep equivalent admin/teacher/parent capabilities); fix `teacher_materials_auth_read` `(storage.foldername(c.name))[1]` shadowing bug (`007:88`); fix `018:253` `update_learner_and_guardian` (`audit.logs` `record_id` -> `metadata`); fix `026:497` `trg_notify_report_generated` (`NEW.title`); remove duplicate notification triggers (`trg_notify_student_approval`, `trg_notify_material_published`); tighten `submission_feedback_insert` RLS (`012:141`); run `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon` on non-anon `SECURITY DEFINER` RPCs (`044`/`045` RPCs + `create_notification`, `archive_old_notifications`, `get_active_class_parent_ids`); configure `teacher-proofs` bucket `file_size_limit` (10 MiB) and allowed MIME types (PDF, JPG, PNG, WebP).
  - *Break risk:* Medium if client relies on overly permissive `create_notification` anon call — verified zero `anon` callers exist (`Admin`/Edge functions only use `authenticated`/`service_role`).
  - *Verification:* Run `supabase/tests/01_rls_and_security.sql` & `02_progress_badges_and_age.sql`.
  - *Rollback:* `supabase/rollbacks/052_rollback.sql`.

### Phase B — BACKFILL (`supabase/migrations/053`–`055`, Idempotent & Reversible)
- **Prerequisite Manual Script:** Run `node scripts/migrate_chunked_media_to_storage.mjs` (dry-run first, then apply WITHOUT `--delete-chunks`, verify storage URLs work, then run verification) so `[MEDIA_CHUNK]` rows are uploaded to `teacher-materials` Storage cleanly!
- **Step 5 (`053_backfill_materials_metadata_and_announcements.sql`):**
  - *Changes:* Idempotently populate `materials.file_url = coalesce(file_url, content_url)`, parse `\n\n__metadata:{...}` JSON from `materials.content_text` into `materials.metadata` (leaving `content_text` intact during transition); idempotently copy `[TEACHER_ANNOUNCEMENT]` rows from `materials` into `public.announcements` (keyed by deterministic metadata source ID to prevent duplicates); backfill `[MSWD_ASSIGNMENT]` rows into `curricula` / `curriculum_guide_assignments` if not already linked.
  - *Break risk:* Low (additive inserts/updates only; skips already-migrated rows).
  - *Verification:* Row count parity SQL comparing `[TEACHER_ANNOUNCEMENT]` count vs migrated `announcements` count; checksum comparison.
  - *Rollback:* `supabase/rollbacks/053_rollback.sql` clears only rows tagged `metadata->>'migrated_from_material_id'`.
- **Step 6 (`054_backfill_eccd_and_legacy_learners.sql`):**
  - *Changes:* Backfill any valid `[ECCD_ASSESSMENT]` rows if present (`0` on cloud per `14B`), backfill `eccd_domain_scores` when `eccd_assessments` populated, reconcile any unique attributes from `18` `learners` rows into `students` + `student_parents` + `enrollments` (Section `15` confirms `0` unlinked `student_parents`), backfill missing `curricula`/`topics` from the **51** `curriculum_guide` rows if distinct from seeded `curricula` (see Decision #1), repair the **2** historical `submissions` rows (`student_id` missing in `students`, `assignment_id IS NULL`) ONLY where `repair_legacy_submissions.sql` proves unambiguous 1:1 parent-child mapping, and validate `submissions_status_check` & `students_birthdate_bounds_chk` (both have `0` violating rows in `13`!). Keep `submissions_student_id_fkey` `NOT VALID` until those 2 historical `submissions` rows are resolved.
  - *Break risk:* Medium if live cloud contains unrepairable `submissions` rows (per `048`, 2 historical `assignment_id IS NULL` rows existed; `submissions_student_id_fkey` validation runs ONLY if pre-check returns 0!).
  - *Verification:* Section 13 integrity queries in `schema_inventory.sql` must return `0` bad rows for validated constraints.
  - *Rollback:* `supabase/rollbacks/054_rollback.sql`.

### Phase C — SWITCH (Code, Edge Functions, Report Service & Safe Cleanup)
- **Step 7 — Backend Edge Functions & Report Service (`supabase/functions/`, `services/reports/`, `scripts/`):**
  - Fix `notification-email-preferences/index.ts` (`.child_development_centers?.name`, `prof?.role === 'student'`).
  - Fix `delete-teacher/index.ts` (`submission_files.file_url`, `materials` `coalesce(file_url, content_url)` + clean `student-submissions` on teacher delete).
  - Fix `teacher-register/index.ts` (remove broken `consents` insert or map `consents` only when `student_id`/`parent_id` exists; log registration consent cleanly in `audit.logs`).
  - Deduplicate `_shared` Edge Function helpers (`corsHeaders`, `jsonResponse`, `generateTempPassword`, `isRealEmail`).
  - Remove dead `supabase/functions/create-admin` (or keep 410 stub until retired — see Decisions).
  - Fix `services/reports/security.py` (`log_event(p_event_type, p_metadata)` + remove `'superadmin'`), `main.py` (join `barangays`, `teachers` via `classes`/`child_development_centers`, `parents`/`profiles` via `student_parents`), `generator.py` + `.docx` mapping (fix 18-column shift on Nutritional Status + 4-form multi-field paragraphs on Community Mapping), prune unused `docxtpl` in `requirements.txt`.
  - Fix `scripts/cleanup-sample-accounts.mjs` (`child_development_centers`, `students(first_name, middle_name, last_name)`, `consents(parent_id)`) & `scripts/seed-e2e.mjs` (align env names or add `.env.test.example`).
- **Step 8 — Frontend Queries & Services (`src/`):**
  - Introduce thin shared entity helpers / fix broken queries while keeping returned UI object shapes 100% identical:
    - `NotificationBell.jsx`: switch `recipient_id` -> `user_id`, drop non-existent `metadata` select.
    - `NotificationEmailSettings.jsx` & `AdminEmailLog.jsx`: align columns to `user_notification_settings` (`unsubscribed_all_at`, `prefs`, `delivery_status`) & `email_outbox` (`recipient_email_masked`, `event_type`, `item_title`).
    - `TeacherDashboard.jsx`: fix `:2603` `teachData.child_development_centers?.name`, fix `:4906` enrollment withdraw `status: 'dropped'` (not `'withdrawn'`), read/write `announcements` directly instead of `[TEACHER_ANNOUNCEMENT]`, read/write `materials.file_url`/`mime_type`/`metadata` cleanly, drop dead `answer_text` writes & unused submission delete handlers.
    - `StudentDashboard.jsx`, `AdminDashboard.jsx`, `ProgramMonitoring.jsx`, `MswdOverview.jsx`, `CurriculumGuides.jsx`: switch `[TEACHER_ANNOUNCEMENT]` -> `announcements`, `[MSWD_ASSIGNMENT]` -> `curriculum_guide_assignments`, `[TEACHER_PROFILE_SYNC]` -> `teachers`/`profiles`, `[ECCD_ASSESSMENT]` -> `eccd_assessments` + `eccd_domain_scores` (`v_eccd_assessments_compat`), and stop writing new `[PREFIX]` rows into `materials`.
    - `useRealtimeSync.js`: subscribe ONLY to the 18 tables actually in `supabase_realtime` (remove `learners`, `profiles`, `student_parents`, `eccd_assessments` or add needed tables via migration — **add `eccd_assessments` to `supabase_realtime`** if ECCD sync expects live updates!).
    - `learnersService.js` & `teacherAuthService.js`: point ECCD reads/writes to `eccd_assessments` + `eccd_domain_scores`, switch `AdminDashboard` roster add/delete fallback from `learners` to normalized `students`+`enrollments`.
- **Step 9 — Safe Web Cleanup:**
  - Remove verified **UNUSED** / **Low-Risk** files & exports listed in Audit Section D (`ManageTeachers.jsx`, `ManageUsers.jsx`, `TeacherSignUp.jsx`, `ChildDevelopmentMonitoring.jsx`, `ChildRecordsManagement.jsx`, `TeacherActivityNotifications.jsx`, `ActionOverflowMenu.jsx`, `HeroBanner.jsx`, `cdcService.js`, `submissionsService.js`, `loader-dots.json`, dead `src/index.css` & `tailwind.config.js` tokens, dead state in active dashboards, `lucide`/`ui/index.js` unused exports after verifying each export grep). Run `npm run build`, `npm run test`, and `npm run check:palette` after each cleanup batch. Record every removal in `docs/CLEANUP_APPLIED.md`.

### Phase D — CONTRACT (`supabase/pending/` ONLY — Reviewed & Run Later by User)
Each file placed in `supabase/pending/` includes: rationale, pre-check SQL that MUST return `0`, the destructive DDL/DML wrapped in a transaction, and a full rollback script:
1. `pending_01_archive_legacy_material_prefix_rows.sql`: Delete `[MEDIA_CHUNK]`, `[TEACHER_PROFILE_SYNC]`, `[MSWD_ASSIGNMENT]`, `[ECCD_ASSESSMENT]`, `[TEACHER_ANNOUNCEMENT]` rows from `materials` ONLY after pre-check verifies all data exists in Storage / `announcements` / `curriculum_guide_assignments` / `eccd_assessments` and frontend no longer writes `[PREFIX]` rows.
2. `pending_02_drop_legacy_hybrid_columns.sql`: Drop `legacy_contact_backup` (`profiles`, `teachers`), `profiles.(barangay, cdc_name, contact_number)`, `teachers.(full_name, email, barangay, contact_number, teacher_code)`, `child_development_centers.(barangay, official_enrollment_count, official_teacher_name)`, `announcements.(message, created_by)` + `sync_announcements_legacy_columns`, `materials.(content_url, category_id_legacy?, curriculum_guide_id)` *(keep `category_id`!)*, `submissions.(material_id, answer_text, created_at)`, `cdc_monitoring_reports.(barangay, teacher_name)`, `student_badges.(title, description, icon_key)` (replaced by `badge_definitions` join view).
3. `pending_03_drop_redundant_indexes.sql`: Drop the **5** prefix-redundant indexes confirmed in Section `10C` (`idx_classes_cdc_id`, `idx_consents_student_id`, `idx_eccd_assessments_student_id`, `idx_enrollments_student_id`, `idx_topics_curriculum_id`), plus `idx_email_outbox_due` once usage metrics confirm `0` unique scans.
4. `pending_04_drop_legacy_tables.sql`: Drop `public.curriculum_assignments` (`0` rows), `public.submission_feedback` (`0` rows), `public.curriculum_guide` (`51` rows — after archiving/backfilling), `public.learners` (`18` rows — after reconciliation & 2+ weeks of zero code reads/writes), plus cloud-only unused functions (`get_my_role`, `get_teachers_for_barangay_public`, `assign_app_role`, `trg_notify_announcement_posted` if verified unused).

---

## 3. RLS, Functions, Security, Realtime & Storage Impact

### 3.1 Function, Trigger, View & RLS Changes Required
- **All Views (`v_*`):** Recompile `v_admin_dashboard_summary`, `v_teacher_dashboard_summary`, `v_student_dashboard_summary`, `v_cdc_enrollment_counts`, `v_child_skill_latest`, `v_child_topic_progress`, and new `v_eccd_assessments_compat` with `WITH (security_invoker = true)` and `GRANT SELECT ... TO authenticated` (never `anon`).
- **`SECURITY DEFINER` Search Path & Privileges:**
  - Ensure EVERY `SECURITY DEFINER` function sets `SET search_path = ''` (or `public, audit` with schema-qualified objects) and runs `REVOKE ALL ON FUNCTION ... FROM PUBLIC; GRANT EXECUTE ... TO <explicit roles>;` (`create_notification`, `archive_old_notifications`, `get_active_class_parent_ids`, `lookup_teacher_login_email`).
- **New `eccd_domain_scores` RLS:** Enable RLS `TO authenticated`:
  - Admin (`is_admin_or_superadmin()`): `ALL`
  - Teacher (`EXISTS (SELECT 1 FROM public.eccd_assessments ea WHERE ea.id = assessment_id AND public.is_teacher_of_student(ea.student_id))`): `ALL`
  - Parent (`EXISTS (SELECT 1 FROM public.eccd_assessments ea WHERE ea.id = assessment_id AND public.is_parent_of_student(ea.student_id))`): `SELECT`
- **Hardening Existing Policies & Triggers:**
  - `submission_feedback_insert` (`012`): require `author_id = auth.uid()` AND (`is_admin()` OR owns submission's assignment OR confirmed parent of submission's student).
  - Deduplicate `students` & `materials` notification triggers so notifications/emails don't double-fire.
  - `supabase_realtime` publication: add `eccd_assessments` & `eccd_domain_scores` (if Teacher ECCD live sync desired); align `useRealtimeSync.js` exactly to published tables.
  - Run `NOTIFY pgrst, 'reload schema';` at the end of every DDL migration.

### 3.2 Access Matrix Comparison (Before vs. After)

| Resource | `anon` (Before → After) | Parent (`role='student'`) | Pending Teacher | Approved Teacher | MSWD Admin (`role='admin'`) |
|---|---|---|---|---|---|
| `list_public_cdcs` | Execute → Execute | Execute → Execute | Execute → Execute | Execute → Execute | Execute → Execute |
| `lookup_teacher_login_email` | Execute (cloud) → Execute (`049`) | Execute → Execute | Execute → Execute | Execute → Execute | Execute → Execute |
| `barangays`, `categories`, `badge_definitions` | Denied → Denied | Select → Select | Select → Select | Select → Select | All → All |
| `students`, `enrollments`, `classes` | Denied → Denied | Own linked children/classes (Select; Parent update restricted to RPC) | Denied / No students until approved | Scoped CDC/Class (`is_teacher_of_student_or_cdc`) → Identical | All → All |
| `materials`, `assignments`, `submissions`, `submission_files` | Denied → Denied | Published/Assigned for confirmed enrolled class; submit/edit own editable attempts | Denied → Denied | Own classes/materials; rate/redo own submissions → Identical | All → All |
| `eccd_assessments`, `eccd_domain_scores` | Denied → Denied | Own linked child (Select) → Identical | Denied → Denied | Own students (All) → Identical | All → All |
| `announcements` | Denied → Denied | Scoped (`student`/`class`/`cdc`/`all`) Select → Identical | Denied → Denied | Own/`class_id` (`target_type IN ('class','student')`) → Identical | All → All |
| `create_notification` / `archive_old_notifications` | **PUBLIC (gap!) → Denied (`REVOKE PUBLIC`)** | **PUBLIC (gap!) → Denied** | Denied → Denied | Denied → Denied | Service Role / DB triggers / Admin |
| `audit.logs`, `admin_invites`, `email_outbox`, `registration_code_attempts` | Denied → Denied | Denied → Denied | Denied → Denied | Denied → Denied | Select / Admin manage (`is_admin()`) |
| `storage.objects` (`teacher-proofs`) | Denied → Denied | Denied → Denied | Insert own folder (`10MB` MIME-checked) | Insert own folder | Select (`is_admin()`) |

**Equivalence Proof:** Legitimate role capabilities for Admin, Teacher, Parent, and Anon auth flows remain 100% unchanged; only unintended `PUBLIC` execute leaks (`create_notification`, `archive_old_notifications`, `get_active_class_parent_ids`) and permissive `submission_feedback_insert` are closed cleanly.

---

## 4. Code, Edge Functions, Report Service & Word Template Impact

### 4.1 Frontend (`src/`)
- `src/components/NotificationBell.jsx`, `src/components/NotificationEmailSettings.jsx`, `src/components/admin/AdminEmailLog.jsx`: Fix broken column names (`user_id`, `unsubscribed_all_at`, `recipient_email_masked`, `event_type`, `item_title`).
- `src/hooks/useRealtimeSync.js`: Remove non-publication tables (`learners`, `profiles`, `student_parents`, + align `eccd_assessments`).
- `src/lib/curriculumData.js`, `src/lib/learnersService.js`, `src/lib/progressFlowService.js`, `src/lib/curriculumService.js`: Route materials/announcements/assignments/ECCD/profile sync through normalized tables & compatibility views while keeping helper return signatures identical for UI components.
- `src/pages/TeacherDashboard.jsx`, `src/pages/StudentDashboard.jsx`, `src/pages/AdminDashboard.jsx`, `src/components/admin/{ProgramMonitoring,CurriculumGuides,MswdOverview,EnrolleePopulation,DaycareCenterMonitoring}.jsx`: Remove `[PREFIX]` writers, fix `teachData.child_development_centers?.name`, fix `'withdrawn'` -> `'dropped'` enrollment update, keep all rendered tables/modals/exports unchanged.
- Prune dead files/exports listed in Section D (`ManageTeachers.jsx`, `ManageUsers.jsx`, `TeacherSignUp.jsx`, `ChildDevelopmentMonitoring.jsx`, `ChildRecordsManagement.jsx`, `TeacherActivityNotifications.jsx`, `ActionOverflowMenu.jsx`, `HeroBanner.jsx`, `cdcService.js`, `submissionsService.js`, `loader-dots.json`).

### 4.2 Edge Functions (`supabase/functions/`) & Scripts (`scripts/`)
- `notification-email-preferences/index.ts`, `delete-teacher/index.ts`, `teacher-register/index.ts`: Fix `.cdcs`, `'parent'`, `file_path`, `content_url`, `consents` bugs; factor shared helpers into `_shared/`.
- `scripts/cleanup-sample-accounts.mjs`, `scripts/seed-e2e.mjs`: Fix renamed table/column refs (`child_development_centers`, `students` first/last, `consents.parent_id`) and env key alignment.

### 4.3 Python Report Service (`services/reports/`) & `.docx` Templates
- **`services/reports/security.py:96`:** Fix `log_event` RPC payload to `{"p_event_type": "report_export_docx", "p_metadata": {"report_key": report_key, ...filters}}`, remove stale `superadmin` checks.
- **`services/reports/main.py`:**
  - `/reports/cdc-monitoring`: Join `barangays(name)` and active `teachers` (or `classes -> teachers -> profiles`) so `barangay` and `teacher_name` populate accurately instead of empty strings; respect `deleted_at IS NULL`.
  - `/reports/nutritional-status`: Query `students` with `barangays(name)` + `child_development_centers(name)`, compute `age_months` and `age_years` from `birthdate` + `measurement_date`, pass all 18 expected fields matching `UPON-ENTRY-Nutritional-Status.docx`.
  - `/reports/community-mapping`: Join `student_parents -> parents -> profiles` and `barangays` so `address`, `parent_name`, `contact_number`, `occupation`, `relationship`, and computed `age` populate identically from normalized tables.
- **`services/reports/generator.py`:**
  - Fix `UPON-ENTRY-Nutritional-Status.docx` 18-column cell mapping (`cols 8..17` aligned to De-wormed, Vit A, Date of Weighing, Weight, Height, Age Months, Age Years, Weight-for-Age, Height-for-Age, Weight-for-Length).
  - Fix `COMMUNITY-MAPPING-2.0.docx` Forms 2–4 multi-field paragraph splitting (populate tab-separated runs per field instead of appending after the second label).
- **`services/reports/requirements.txt`:** Remove unused `docxtpl==0.20.2`.

---

## 5. Risk Register & `"Needs My Decision"` (`UNSURE` Items)

### 5.1 Risk Register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| **Cloud DB differs from `001`–`048` on table/constraint state** | High (confirmed by live DDL) | Migration failure or silent `CREATE IF NOT EXISTS` skip | Run `supabase/diagnostics/schema_inventory.sql` BEFORE finalizing Stage 3 migrations; inspect exact cloud output first. |
| **Chunked video `[MEDIA_CHUNK]` data loss if deleted early** | Medium | Missing uploaded teacher videos | Run `migrate_chunked_media_to_storage.mjs` cleanly first; verify every `sbchunk://` resolves in UI before touching `[MEDIA_CHUNK]` rows. |
| **Dual ECCD paths (`eccd_assessments` JSONB vs `[ECCD_ASSESSMENT]` in `materials` vs `localStorage`)** | High | Teacher/Parent loses historical ECCD evaluations | Backfill `[ECCD_ASSESSMENT]` rows into `eccd_assessments` + `eccd_domain_scores` cleanly; verify counts match before switching reads. |
| **Old `supabase_security_and_rls.sql` permissive policies still active on cloud** | Medium | Unintended table access or policy conflict | Inspect section 9B of `schema_inventory.sql` output; explicitly drop any stale pre-005 policies in Stage 3 after verifying replacement coverage. |
| **Cached clients hitting dropped columns mid-deploy** | Medium | 400 errors during rollout | Use compatibility views & keep legacy columns untouched in `049`–`054`; place all drops in `supabase/pending/` for post-deploy cleanup. |

### 5.2 Needs My Decision (`UNSURE` / Product Choices Before Stage 3)
1. **Live legacy data disposition (now answered by Section `12B`/`13`/`14B`/`15` — confirm action):**
   - `submission_feedback` (`0` rows), `curriculum_assignments` (`0` rows), `consents` (`0` rows), `eccd_assessments` (`0` rows): confirm queuing `DROP TABLE` for `submission_feedback` and `curriculum_assignments` in `supabase/pending/` (`consents` & `eccd_assessments` stay active).
   - `curriculum_guide` (`51` rows): archive/migrate into `curricula`/`topics` or keep read-only before queueing drop in `supabase/pending/`?
   - `learners` (`18` rows; `0` unlinked in `student_parents`): confirm reconciling any missing child fields into `students` before switching UI off `learners` and queueing its drop in `supabase/pending/`.
   - **2** historical `submissions` rows missing in `students` (`assignment_id IS NULL`) & **4** `teachers` whose `barangay_id <> cdc.barangay_id`: keep `submissions_student_id_fkey` `NOT VALID` until you inspect/repair the 2 rows via `repair_legacy_submissions.sql`, and confirm whether a teacher's personal `barangay_id` may intentionally differ from their CDC's `barangay_id`.
   - Cloud-only RPCs (`assign_app_role`, `get_teachers_for_barangay_public`, `trg_notify_announcement_posted`, `lookup_teacher_login_email`): confirm retaining `lookup_teacher_login_email` in `049` and queueing drops for unused cloud-only leftovers (`get_my_role`, `get_teachers_for_barangay_public`, `trg_notify_announcement_posted`, plus check if `assign_app_role` is used by any Edge Function/Supabase hook).
2. **`students.barangay_id` vs `child_development_centers.barangay_id`:** Does `students.barangay_id` intentionally represent the child's **home residence barangay** (distinct from CDC barangay) for Community Mapping 2.0, or was it copied redundantly from the CDC? *(Recommendation: keep `students.barangay_id` if home barangay can differ; confirm before dropping or enforcing sync.)*
3. **`profiles.role = 'student'` naming:** Parents authenticate with `profiles.role = 'student'` throughout RLS, JWT claims, `AdminManageUsers`, and `ProtectedRoute`. Should `'student'` stay as-is (zero auth migration risk) or be considered for rename later? *(Strongly recommend keeping `'student'` as the DB role value in this pass to avoid touching `auth.users` JWT claims.)*
4. **Shadow `localStorage` caches (`earlylearn_curriculum_assignments`, `earlylearn_teacher_modules`, `earlylearn_registered_learners`, `earlylearn_teacher_eccd_assessments`):** Once DB tables are cleanly normalized and fast, should stale multi-device shadow caches be removed (keeping only local UI state like `earlylearn_done_*` / `earlylearn_progress_visited_*`), or kept as offline fallback?
5. **Typography (`tailwind.config.js:8-10`):** `index.html` loads `Baloo 2` and `Fraunces` from Google Fonts, but `tailwind.config.js` aliases `baloo` and `fraunces` to `Nunito`. Keep unified `Nunito`, or restore `Baloo 2` / `Fraunces` (or remove unused Google Font downloads to save bandwidth)?
6. **`public/_redirects` & `supabase/functions/create-admin`:** Confirm Netlify previews are never used before moving `public/_redirects` cleanup, and confirm whether `create-admin` (`410 Gone`) should stay deployed as a protective tombstone or be removed.
7. **Legacy `[MSWD_ASSIGNMENT]` (`12` rows) & `[MEDIA_CHUNK]` (`9` rows = ~15.6 MB):** Confirm running `scripts/migrate_chunked_media_to_storage.mjs` first to move the 9 chunk rows into Storage (`sbchunk://` -> Storage path), backfilling the 12 `[MSWD_ASSIGNMENT]` rows into `curriculum_guide_assignments`, and placing their `DELETE` script in `supabase/pending/`. *(Note: `[ECCD_ASSESSMENT]`, `[TEACHER_PROFILE_SYNC]`, `[TEACHER_ANNOUNCEMENT]`, and `[*_CREDENTIAL_SYNC]` all have **0** live rows.)*
