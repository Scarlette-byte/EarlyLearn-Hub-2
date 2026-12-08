# Fix Investigation: Admin KPI "Registered Children" vs. Parents Count

> **Status:** **Stage 2 Complete (Option 2 Approved & Implemented).** Verified by full code review of all callers, `npm run build` (`vite build` exit code 0), and `python -m py_compile services/reports/main.py` (exit code 0). Migration `047` has **not** been applied to the live database yet (per project rules — run manually after taking a backup).
> **Stage 1 Finding Confirmed by Live SQL:** Running [children_count.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/children_count.sql) proved that `public.students` currently contains **0 teachers**, **0 admins**, **0 parent-name-only rows**, and **0 missing-birthdate rows**. The mismatch between **Registered Children (`14`)** and **Parents (`7` profiles, `6` linked)** came from **8 unlinked `students` rows** (no `student_parents` guardian row: 6 backfilled from legacy `public.learners` on `2026-12-02` by Migration `023`, plus 2 from `2026-12-03` and `2026-12-04`), all with `0` submissions and `0` ECCD assessments. You approved **Option 2**.

---

## STAGE 1: End-to-End Investigation

### 1. End-to-End Trace of the KPI

| Step | Location | Exact Logic & Filters |
|---|---|---|
| **UI Card Render** | [AdminDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AdminDashboard.jsx#L672-L682) via [DashboardLayout.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/DashboardLayout.jsx#L301-L339) | Renders `stats[0]` labeled **`Registered Children (Pre-K 3–4.11 y/o)`** with `value: preK3To4Count` and subtext `${approvedLearnersCount} approved • ${pendingLearnersCount} pending` (plus `(${nonRejectedLearners.length} total all ages)` when total differs). |
| **KPI Computation** | [AdminDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AdminDashboard.jsx#L647-L652) | `nonRejectedLearners = learners.filter((l) => l.approval_status !== 'rejected')` (keeps `'approved'` and `'pending'`, and defaults missing `approval_status` to `'approved'` at line 268).<br>`preK3To4Count = nonRejectedLearners.filter((l) => isPreK3To4Bracket(l.age_bracket || computeAgeBracket(l.birthdate, l.level))).length`. |
| **Data Query** | [AdminDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AdminDashboard.jsx#L171-L288) (`loadLearners`) | Queries `supabase.from('students').select('id, lrn, first_name, middle_name, last_name, birthdate, sex, barangay_id, cdc_id, approval_status, created_at, barangays(id, name), child_development_centers(id, name), student_parents(relationship, is_primary_contact, parent:parents(id, address, profile:profiles(id, full_name, contact_number, phone_number))), enrollments(id, status, class_id, class:classes(id, name, level, school_year, teacher_id)))').order('last_name', { ascending: true })`. |
| **Deduplication & Filters** | [AdminDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AdminDashboard.jsx#L205-L234) | Deduplicates strictly by `s.id` (`byStudentId = new Map()`). Skips blank names (`isPlaceholderStudentName`). **No school-year, barangay, or CDC filter** on the header KPI (municipal-wide). Picks `activeEnrollment` (`status === 'active'` else first enrollment). Sets `classLevel = activeEnrollment?.class?.level || 'Pre-K1'`. |
| **Age-Bracket Logic** | [ageBrackets.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/ageBrackets.js#L28-L58) | `computeAgeBracket(s.birthdate, classLevel)` returns `'Pre-K1 (3-3.11 y/o)'` for 36–47 months and `'Pre-K2 (4-4.11 y/o)'` for 48–59 months. **If `birthdate` is `null` or invalid**, it falls back to `fallbackLevel` (`classLevel`, defaulting to `'Pre-K1'`), returning `'Pre-K1 (3-3.11 y/o)'`. `isPreK3To4Bracket` returns `true` for both `'Pre-K1'` and `'Pre-K2'`. |
| **Database Summary View (not used for `stats[0]`)** | [023_age_brackets_and_legacy_learners_backfill.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/023_age_brackets_and_legacy_learners_backfill.sql#L377-L402) | `v_admin_dashboard_summary` is fetched by `fetchAdminDashboardSummary()` ([dashboardService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/dashboardService.js#L6-L22)) and used only for `total_cdcs`, `total_teachers`, `pending_materials`, and `total_assessments` ([AdminDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AdminDashboard.jsx#L685-L716)). However, its `prek_3_to_4_students` column uses `public.compute_eccd_age_bracket(s.birthdate, NULL)` which also defaults `NULL` birthdates to `'Pre-K1 (3-3.11 y/o)'` ([023:41](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/023_age_brackets_and_legacy_learners_backfill.sql#L41)). |

---

### 2. Candidate Cause Evaluation (With `file:line` Evidence)

| Candidate | Applies? | Evidence |
|---|---|---|
| **1. Counts rows of `profiles` or `users` by role instead of `students`** | **No** | `AdminDashboard.jsx:176` queries `public.students`, not `profiles`. `v_admin_dashboard_summary` (`023:381-389`) also queries `public.students`. |
| **2. Counts a union of people tables (`students + teachers + parents`)** | **No** | Neither `AdminDashboard.jsx:176` nor `v_admin_dashboard_summary` unions `students`, `teachers`, and `parents`. |
| **3. View or SQL function joins teachers into the learner set** | **No in `SELECT` views** *(Confirmed 0 teacher rows in live `students`)* | `AdminDashboard.jsx:205-207` dedupes by `s.id`; `v_cdc_enrollment_counts` (`027:58-63`) uses `count(DISTINCT e.student_id)`. |
| **4. Legacy data path still counts old rows (backfill into `public.students`)** | **YES — Confirmed in Live DB (Unlinked Legacy `learners`, NOT teachers)** | Migration `023` section `2a` (`023:73-215`) backfilled legacy `public.learners` rows into `public.students`. Live SQL Query 7 confirmed **6** rows in `public.students` created at `2026-12-02 08:10:40+00` (`2023-08-02` / `2022-08-02` synthetic `40m`/`52m` birthdates) with **no `student_parents` guardian link**, plus **2** unlinked rows from `2026-12-03` and `2026-12-04`. Live Query 2 confirmed **0** teachers/admins/parents in `public.students`. |
| **5. Age-bracket logic includes rows with no birthdate and teachers satisfy the filter** | **Potential code risk; 0 rows in live DB** | `computeAgeBracket` (`ageBrackets.js:28-44`) and `compute_eccd_age_bracket` (`023:6-43`) default `NULL` birthdates to `'Pre-K1 (3-3.11 y/o)'`. Live Query 2 showed `missing_birthdate_rows = 0`. |
| **6. `count(*)` over a join that multiplies or includes non-learner rows** | **No** | `AdminDashboard.jsx:205-207` dedupes by `s.id`; `v_admin_dashboard_summary` uses scalar subqueries on `students`. |
| **7. Missing role/type/guardian filter after schema normalization** | **YES — Guard Missing** | `loadLearners` (`AdminDashboard.jsx:176`), `v_admin_dashboard_summary` (`023:381-389`), and `reportRegistry.js:10-21` do not explicitly exclude any `students` row matching a `teachers`/`admin` ID or check whether a guardian link (`student_parents`) is required. |
| **8. Stale static or cached value** | **No** | `AdminDashboard.jsx:114` initializes `learners` to `[]`. |
| **9. Same helper/state used by more than one card** | **YES — Amplification** | `AdminDashboard.jsx` passes the same `learners` / `nonRejectedLearners` / `preK3To4Count` state to `DashboardLayout` `stats[0]`, `MswdOverview`, `EnrolleePopulation`, `DaycareCenterMonitoring`, and `Reports`. |

---

### 3. Diagnostic SQL & Live Database Results ("Before" Numbers)

Live results from running [supabase/diagnostics/children_count.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/children_count.sql) in **Supabase Dashboard → SQL Editor**:

- **Query 1 (Card vs. True Distinct Children):**
  - `current_card_shown_count`: **14** (`14` approved, `0` pending, `14` all ages non-rejected)
  - `true_distinct_prek_children`: **14** (`14` with valid birthdate)
  - `approved_active_teachers_count`: **9** (`total_teachers_table_count`: **9**)
- **Query 2 (By Detected Source Type in `public.students`):**
  - `source_type = 'child'`: **15** total rows (`14` non-rejected, `1` rejected, `0` missing birthdate)
  - `teacher` / `admin` / `parent` / `other`: **0 rows**
- **Query 3 (`public.profiles` by Role):**
  - `admin`: **4** (`0` in `teachers`, `0` in `parents`)
  - `student` (parent accounts): **7** (`7` in `parents`, **6** with `student_parents` links, **1** with 0 linked children)
  - `teacher`: **13** (`9` in `teachers` table, `0` in `parents`, `0` in `student_parents`)
- **Query 7 (Unlinked `students` with No `student_parents` Row — 8 rows):**
  - **6 rows** created `2026-12-02 08:10:40+00` (`2023-08-02` / `2022-08-02` synthetic `023` backfill birthdates; 4 enrolled, 2 no enrollment; `0` submissions; `0` ECCD assessments).
  - **2 rows** created `2026-12-03 01:29:17+00` (`G*** L***`, Dalirig CDC) and `2026-12-04 05:28:56+00` (`K*** U***`, POBLACION LINGION), 1 enrollment each, `0` submissions, `0` ECCD assessments.
  - **Reconciliation math:** `14` non-rejected students = **`6` guardian-linked children** (matching the `6` linked parents) + **`8` unlinked children**.
  *(Note: Query 4 returned a `42601` syntax error at `LINE 74` when partially executed, which is non-blocking because Query 2 already confirmed `0` teacher/admin/parent/missing-birthdate rows in `public.students`.)*

---

### 4. Blast Radius & "Before" Snapshot

Every place in the codebase that reads learner counts or `students`:

| Surface / File | How It Computes the Count Today ("Before" Snapshot) | Live "Before" Count |
|---|---|---|
| **Admin Header KPI `stats[0]`** ([AdminDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AdminDashboard.jsx#L647-L682)) | `loadLearners()` -> `supabase.from('students')`, deduped by `s.id`, `approval_status !== 'rejected'`, `isPreK3To4Bracket(computeAgeBracket(s.birthdate, classLevel \|\| 'Pre-K1'))`. | **14** (`14` approved, `0` pending) |
| **MSWD Overview — Function 1 Card** ([MswdOverview.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/MswdOverview.jsx#L275-L281)) | Displays `${preKCount ?? learnersCount ?? 0} Registered in DB • Census: 3,041` using props from `AdminDashboard.jsx:707-708`. | **14** |
| **Enrollee Population — Enrolled Learners Tab & Table** ([EnrolleePopulation.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/EnrolleePopulation.jsx#L346-L348)) | Tab badge shows `learners.length`; table renders `filteredLearners` (`learners` prop from `AdminDashboard.jsx:726`). | **15** (includes 1 rejected) |
| **Daycare Center Monitoring** ([DaycareCenterMonitoring.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/DaycareCenterMonitoring.jsx#L104-L114)) | `enrolledCount: enrolledLearners.length` filtering `learners` prop by `cdc_id` / `cdc_name`. | **15** across CDCs |
| **Admin Reports (`class_enrollment`, `student_progress`)** ([ReportsGeneration.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/ReportsGeneration.jsx#L62-L68), [reportRegistry.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/reportRegistry.js#L10-L70)) | `dedupeChildrenOnly(learners)` filters `approval_status !== 'rejected'` and dedupes by `student_id \|\| id`. | **14** |
| **Child Records Management** ([ChildRecordsManagement.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/ChildRecordsManagement.jsx#L42-L81)) | Receives `learners` prop (`totalCount = learners.length`); not mounted in `AdminDashboard.jsx` tabs. | N/A |
| **DB View `v_admin_dashboard_summary`** ([023:378-402](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/023_age_brackets_and_legacy_learners_backfill.sql#L378-L402)) | `total_students`, `approved_students`, `pending_students`, `prek_3_to_4_students` count `public.students` (`approval_status <> 'rejected'`). | **14** |
| **DB View `v_cdc_enrollment_counts`** ([027:52-68](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/027_rename_cdcs_to_child_development_centers.sql#L52-L68)) | Counts `DISTINCT e.student_id` joined via `classes -> enrollments -> students`. Currently unused by `src/`. | Active enrolled subset |
| **Teacher Dashboard KPI & Roster** ([TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx#L3441), [learnersService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/learnersService.js#L800-L945)) | `Total Students` (`myLearners.length`) uses `getTeacherClassRoster()`, querying `students` scoped to the teacher's active class/CDC and `approval_status === 'approved'`. | Per-teacher class count |
| **Teacher Reports & Child Development** ([TeacherReportSheet.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/teacher/TeacherReportSheet.jsx#L40-L65), [TeacherChildDevelopment.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/teacher/TeacherChildDevelopment.jsx#L150-L195)) | Uses `myLearners` from `getTeacherClassRoster()`. | Per-teacher class count |
| **Parent Dashboard** ([StudentDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/StudentDashboard.jsx#L90-L150), [childNameHelper.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/childNameHelper.js)) | Queries `student_parents -> students` for `parent_id = currentUserId` and calls `v_student_dashboard_summary` per `student_id`. | Correct for linked parents |
| **Python Report Service** ([services/reports/main.py](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/services/reports/main.py#L70-L163)) | Fetches `students` via PostgREST (`fetch_supabase_rows("students", auth["token"])`). | All visible `students` |
| **Notifications & Emails** ([026](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/026_notifications_triggers_and_retention.sql), [043](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/043_restore_email_enqueue_in_triggers.sql), [046](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/046_client_fixes_batch.sql)) | Triggers fire on `students`, `enrollments`, `announcements`, `submissions`. | Event-driven only |

---

## STAGE 2: Fix Applied (Option 2)

### 5. Changes Implemented

1. **Shared Child-Only Filter & Deduplication ([learnersService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/learnersService.js#L32-L65)):**
   - Added `isEligibleRegisteredChild(row, excludedUserIds)` and `filterDistinctRegisteredChildren(rows, excludedUserIds)`:
     - Counts distinct child records by `student_id || id`.
     - Excludes any ID present in `excludedUserIds` (`teachers` and `profiles WHERE role IN ('teacher', 'admin')`).
     - Excludes `role` in `['teacher', 'admin', 'superadmin']`, `approval_status === 'rejected'`, and blank/placeholder names.
   - Updated `getTeacherClassRoster` ([learnersService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/learnersService.js#L917-L929)) to also exclude the teacher's ID, `rejected` rows, and blank names.
2. **Admin Dashboard & Shared Callers ([AdminDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AdminDashboard.jsx#L173-L223), [L660-L765](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AdminDashboard.jsx#L660-L765)):**
   - `loadLearners` now fetches `teachers(id)` and `profiles(id)` (`role IN ('teacher', 'admin')`) in parallel with `students` and filters through `isEligibleRegisteredChild(s, excludedAdultIds)` so teachers and admins can never enter `learners`.
   - `nonRejectedLearners = filterDistinctRegisteredChildren(learners)` is now passed consistently to **Header KPI `stats[0]`**, **MSWD Overview**, **Enrollee Population**, **Daycare Center Monitoring**, and **Reports** (previously `EnrolleePopulation`, `DaycareCenterMonitoring`, and `Reports` received raw `learners` including 1 `rejected` row).
   - Preserved existing loading skeleton, `"Unavailable"` error state (on real `students` query failure only), true-zero `0`, card label **`Registered Children (Pre-K 3–4.11 y/o)`**, status rule (`approved` + `pending`), and age bracket logic.
3. **Admin Reports ([reportRegistry.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/reportRegistry.js#L9-L13)):**
   - Updated `dedupeChildrenOnly()` to delegate to `filterDistinctRegisteredChildren(learners)`.
4. **Python Report Service ([services/reports/main.py](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/services/reports/main.py#L59-L88)):**
   - Added `_filter_valid_learners(learners, teachers)` (deduplicates by `id`, excludes `approval_status == 'rejected'` and any `teachers.id`) and applied it in `/reports/cdc-monitoring`, `/reports/nutritional-status`, and `/reports/community-mapping`.
5. **Idempotent Migration & Rollback ([047_fix_children_count_and_remove_unlinked_students.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/047_fix_children_count_and_remove_unlinked_students.sql), [047_rollback_fix_children_count.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/rollbacks/047_rollback_fix_children_count.sql)):**
   - Guarded `DELETE` of ONLY the 8 confirmed unlinked `public.students` rows from Query 7 (`NOT EXISTS student_parents`, `NOT EXISTS submissions`, `NOT EXISTS eccd_assessments`).
   - Recreated `v_admin_dashboard_summary` (also updating `cdcs` -> `child_development_centers`), `v_teacher_dashboard_summary`, and `v_cdc_enrollment_counts` (`security_invoker = true`, identical columns and `GRANT SELECT ... TO authenticated`) excluding any ID present in `public.teachers` or `public.profiles WHERE role IN ('teacher', 'admin')`.
   - **Zero** table, column, or RLS policy changes.

---

### 6. Verification & Before vs. After Snapshot

| Check / Surface | Before | Expected After (Once `047` + Deploy Are Applied) | Verified By |
|---|---|---|---|
| **Admin KPI `Registered Children (Pre-K 3–4.11 y/o)`** | **14** (`6` linked + `8` unlinked) | **6** (`6` approved, `0` pending, matching the `6` linked parents) | Code review + `npm run build` |
| **MSWD Overview (`Barangay Enrollee Population`)** | **14** | **6** | Same `preK3To4Count` prop |
| **Enrollee Population (`Enrolled Learners (n)`)** | **15** (included 1 rejected) | **6** (now receives `nonRejectedLearners`) | Code review |
| **Reports (`Class Enrollment Report` / `Student Progress`)** | **14** | **6** | Shared `filterDistinctRegisteredChildren` |
| **Daycare Center Monitoring (`enrolledCount`)** | **15** across CDCs | **6** across CDCs | Now receives `nonRejectedLearners` |
| **`Approved Teachers / CDWs` & `Daycare Centers`** | **9** teachers / live CDCs | **Unchanged** (**9** teachers / live CDCs) | Untouched |
| **`Manage Users → Parents`** | **7** parent profiles (`6` linked, `1` with 0 children) | **7** (`6` with linked child matching KPI, `1` awaiting child link) | Untouched |
| **Vite Production Build (`npm run build`)** | — | **Passed** (`✓ built in 37.46s`, exit code 0) | Executed after final edit |
| **Python Syntax Check (`python -m py_compile services/reports/main.py`)** | — | **Passed** (exit code 0) | Executed after final edit |

#### What Could Not Be Verified Without the Live Database
- Live execution of Migration `047` against Supabase Postgres (SQL was not applied from the sandbox).
- Post-migration live browser check on `/admin/overview`, `/admin/enrollees/learners`, `/admin/reports`, and `/teacher/overview`.
- Live HTTP execution of the FastAPI Python report service (`services/reports/main.py`) against Supabase.

---

### 7. How I Can Check It Myself

1. **Back up first** in **Supabase Dashboard → Database → Backups** (or export `public.students` and `public.enrollments` CSVs) before running Migration `047`.
2. **Run Before SQL (optional confirmation):** Run Queries 1 and 6 of [supabase/diagnostics/children_count.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/children_count.sql) (`current_card_shown_count = 14`, `students_without_parent_link = 8`).
3. **Apply Migration `047`:** Paste and run [supabase/migrations/047_fix_children_count_and_remove_unlinked_students.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/047_fix_children_count_and_remove_unlinked_students.sql) in **Supabase Dashboard → SQL Editor**.
4. **Run After SQL:** Re-run Queries 1, 2, 5, and 6 of [supabase/diagnostics/children_count.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/children_count.sql):
   - **Expected:** `current_card_shown_count = 6`, `true_distinct_prek_children = 6`, `students_without_parent_link = 0`, `v_admin_dashboard_summary.prek_3_to_4_students = 6`, and `teacher` / `admin` / `parent` / `other` = `0`.
   - *(General rule: if the database has **N** valid non-rejected Pre-K learners and **T** teachers, the card shows **N**, never **N + T**.)*
5. **Verify in Admin Dashboard (after rebuilding & deploying frontend):**
   - Sign in as Admin and open **`/admin/overview`**: confirm **`Registered Children (Pre-K 3–4.11 y/o)`** shows **`6`** (`6 approved • 0 pending`), and the **Barangay Enrollee Population** card shows **`6 Registered in DB`**.
   - Click **Enrollee Population → Enrolled Learners** (`/admin/enrollees/learners`): confirm the tab badge and table show **`6`** learners, each with a linked parent/guardian.
   - Click **Reports → Class Enrollment Report** (`/admin/reports?type=class_enrollment`): confirm **`6`** rows appear and CSV/PDF export counts **`6`**.
   - Click **Manage Users → Parents** (`/admin/users/parents`): confirm **`6`** parents show a linked child name and **`1`** parent has not linked a child yet (`7` total parent profiles).
6. **Verify in Teacher Dashboard:** Sign in as a Teacher and confirm **Total Students** (`myLearners.length`) matches that teacher's active approved learners in `/teacher/learners`.
7. **Rollback Steps (if ever needed):**
   - Run [supabase/rollbacks/047_rollback_fix_children_count.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/rollbacks/047_rollback_fix_children_count.sql) in Supabase SQL Editor to restore the pre-`047` views (`v_admin_dashboard_summary`, `v_teacher_dashboard_summary`, `v_cdc_enrollment_counts`).
   - If you also need the 8 deleted unlinked `students` / `enrollments` rows back, restore them from the pre-`047` database backup taken in step 1.
   - Redeploy the previous frontend bundle / Python report service commit if reverting code.
