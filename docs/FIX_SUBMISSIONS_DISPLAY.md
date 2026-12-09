# Fix Submissions Display — Investigation, SQL Fixes & Verification

> **Status:** **Stage 1 & Stage 2 Complete (`npm run build` passed; ready for manual SQL execution in Supabase)**
> **Live DB Evidence Received:** Running [submissions_display.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/submissions_display.sql) returned PostgreSQL `ERROR: 42703: column s.submitted_at does not exist (HINT: Perhaps you meant to reference the column "s.submitted_by")` — proving that `public.submissions` in live Supabase was created **before** [003_learning_and_submissions.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/003_learning_and_submissions.sql#L60-L76), so `CREATE TABLE IF NOT EXISTS` skipped creating `submitted_at`, `notes`, `score`, `feedback`, and `reviewed_at`!

---

## Executive Summary

There is a **schema split at the database level** combined with **three inconsistent frontend upload/read paths**:

0. **LIVE DB SCHEMA MISMATCH (Confirmed by Supabase SQL Error `42703`):**
   - [003_learning_and_submissions.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/003_learning_and_submissions.sql#L60-L76) used `CREATE TABLE IF NOT EXISTS public.submissions (...)` and only ran `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` for `assignment_id` and `student_id` — **NOT** `submitted_at`, `notes`, `score`, `feedback`, or `reviewed_at`.
   - Because `public.submissions` already existed in live Supabase before `003` ran (under the legacy pre-migration schema), **`s.submitted_at` (and likely `notes`, `feedback`, `reviewed_at`) DOES NOT EXIST in live Supabase!**
   - Consequently, even the newer Curriculum Flow fails in live Supabase:
     - `submit_child_activity` ([044_curriculum_to_progress_flow.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/044_curriculum_to_progress_flow.sql#L908-L928)) `INSERT`s `notes` and `submitted_at` -> fails with `42703: column does not exist`!
     - `fetchTeacherAssignmentSubmissions` ([progressFlowService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/progressFlowService.js#L254-L265)) and `fetchParentAssignedActivities` ([progressFlowService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/progressFlowService.js#L325-L331)) select `notes`, `feedback`, and `submitted_at` -> fail with **HTTP 400 (`42703`)** (and `TeacherDashboard.jsx:552-553` silently swallows it in `catch {}`)!
     - `review_submission_and_rate` ([044_curriculum_to_progress_flow.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/044_curriculum_to_progress_flow.sql#L1116-L1124)) updates `feedback` and `reviewed_at` -> fails with `42703`!
   - **Confirmed by live `pg_constraint` & Queries 1–4 output:**
     - **`submissions_student_id_fkey` STILL references `profiles(id)` instead of `students(id)`!** In live `pg_constraint`: `FOREIGN KEY (student_id) REFERENCES profiles(id) ON DELETE CASCADE` (because `003` skipped table creation when `submissions` already existed). That means any `submit_child_activity` insert passing `public.students.id` is rejected with FK violation `23503` whenever the child does not have a matching `profiles(id)`!
     - **`submissions` has 4 FKs to `public.profiles`** (`submissions_student_id_fkey`, `submissions_submitted_by_fkey`, `submissions_reviewed_by_fkey`, `submissions_checked_by_fkey`) AND `submissions_material_id_fkey REFERENCES materials(id)`! In [TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx#L2104), `.select('..., profiles(full_name, barangay, cdc_name), materials(...)')` hits **PostgREST HTTP 300 (`PGRST201`: ambiguous embed across 4 relationships to `profiles`)** and silently returns nothing!
     - **Queries 1–4 state:** Only **2** legacy rows exist in `public.submissions` (`18bb4158-b87b-40cc-a2d8-44e9cbd9c302` from `2026-12-08 23:38:41+00` and `2fdaaad7-688e-4a75-8c2c-ae750039cab3` from `2026-11-24 01:57:41+00`), BOTH with `assignment_id = null`, `legacy_material_id` set, `student_id` = parent/user `profiles.id` (`missing_student_row = true`), `file_count = 0`, `has_text_note = true`; **0** files in `student-submissions` Storage (`Query 3A`); **0** curriculum submissions across all 9 classes (`Query 4`).
   - **Confirmed by live `pg_policies` output (`Query 6`):**
     - **`student_submissions_teacher_read` storage policy is broken (`storage.foldername(c.name)`):** In [044_curriculum_to_progress_flow.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/044_curriculum_to_progress_flow.sql#L396-L403), unqualified `name` inside `JOIN classes c` bound to `classes.name` instead of `storage.objects.name` (confirmed verbatim in live `pg_policies`: `(storage.foldername(c.name))[1]`)! This blocks teachers from generating signed URLs / viewing parent-uploaded files in `student-submissions`.
     - **Legacy permissive policies still active on `public.submissions`:** `"Students and teachers can insert and update submissions"` (`cmd: ALL`, `{authenticated}`), `"Teachers and admins can view all submissions"` (`{public}`), `"Teachers and admins can update submissions"` (`{public}`), `"Submissions readable by authenticated users"`, `"Students can insert their own submissions"`, and `"Students can view their own submissions"` remain active in live Supabase — violating per-class scoping and granting teacher `DELETE` via `ALL`.

1. **Curriculum Assignment Flow (`ParentAssignedActivitiesList.jsx` -> `submit_child_activity` RPC):**
   - Writes valid rows to `public.submissions` (`student_id = selectedChild.id`, `assignment_id`, `submitted_by = auth.uid()`, `status = 'submitted'`, `is_current = true`) and `public.submission_files` (private bucket `student-submissions` at `${user.id}/assignment_${assignmentId}/${timestamp}_${safeName}`).
   - **Why it does not display in Parent `"My Submitted Works"`:** `onSubmitted={loadCurriculumFlowForChild}` (`src/pages/StudentDashboard.jsx:2036, 2745`) only refreshes `assignedActivities` (`Teacher's Uploads` subtab) and `childProgressOverview`. Parent `"My Submitted Works"` (`studentUploads`) **never reads curriculum `submissions` / `submission_files`**; it only reads `localStorage` and the broken legacy `loadStudentSubmissions()`.
   - **Secondary UX/orphan defects in this flow:** Submitting without a file is allowed (`ParentAssignedActivitiesList.jsx:44-64`), submitted assignments still show `'Update Submission'` (`ParentAssignedActivitiesList.jsx:201-202`) instead of locking against edits, and re-submitting uploads an extra Storage object (`progressFlowService.js:368-373`) before the `submit_child_activity` RPC raises an error (`044_curriculum_to_progress_flow.sql:904`).

2. **Legacy Standalone Upload (`+ Upload My Activity` -> `handleStudentUploadSubmit` at `StudentDashboard.jsx:1518-1606`) and Material Activity Detail (`submitAnswer` at `StudentDashboard.jsx:1339-1475`):**
   - **Broken against DB schema & RLS and hides errors (fake success):**
     - Inserts `student_id: currentUserId` (**parent's `auth.uid()`**, NOT `selectedChild.id` -> fails FK `submissions_student_id_fkey` and RLS `submissions_parent_own_insert`).
     - Sends nonexistent columns `answer_text` and `material_id` -> PostgREST returns **HTTP 400** (`PGRST204`), and omits `assignment_id` (`NOT NULL` in `003_learning_and_submissions.sql:62`).
     - Never uploads the attached file to Supabase Storage (embeds `data:` URI or local `idb://` key into JSON).
     - `handleStudentUploadSubmit` ignores the `{ error }` return completely (`1586-1593`); `submitAnswer` catches/ignores it (`1408-1422`). Both still write to `localStorage` (`earlylearn_student_uploads_${currentUserId}` / `earlylearn_done_${currentUserId}`) and show success, so the item appears **only in that same browser** (never in another session/device, never in Teacher `Check Submissions` across devices, and never in Admin metrics).

3. **Legacy Readers Failing Silently with HTTP 400:**
   - `StudentDashboard.jsx:666-835` (`loadStudentSubmissions`) queries `.from('submissions').select('*, materials(id, title)').eq('student_id', currentUserId).order('created_at', { ascending: false })`. Columns `created_at` and `material_id` and FK `materials` do not exist on `public.submissions`, AND it filters by `currentUserId` (parent UUID) instead of `selectedChild.id`. Errors are swallowed (`if (!error && data && data.length > 0)` + `catch {}`).
   - `TeacherDashboard.jsx:2099-2153` (`loadSubmissions`) queries `material_id, answer_text, created_at, profiles(...), materials(...)` on `public.submissions` -> **HTTP 400** swallowed silently.
   - `TeacherDashboard.jsx:2519-2521` (`loadProgress`) queries `id, student_id, material_id, answer_text, status` on `public.submissions` -> **HTTP 400**.
   - `TeacherDashboard.jsx:542-557` (`loadCurriculumProgressData`) silently swallows errors from `fetchTeacherAssignmentSubmissions` / `fetchTeacherClassProgressSummary` in `catch {}`.

---

## 1. Upload Flows Traced Start to Finish

### Flow A — Assigned Curriculum Activity (`ParentAssignedActivitiesList.jsx`)
1. **UI & Handler:**
   - Parent opens `My Activities -> Teacher's Uploads` (`src/pages/StudentDashboard.jsx:2031-2037`, `2740-2746`).
   - `ParentAssignedActivitiesList.jsx:188-206` opens modal -> form `onSubmit={handleSubmit}` (`ParentAssignedActivitiesList.jsx:44-75`).
   - File validation (`validateActivityFile` at `src/lib/mediaStorage.js` via `ParentAssignedActivitiesList.jsx:50-55`) checks size/MIME ONLY if `file` is truthy. If `file === null`, submission proceeds with **no file**.
   - Calls `submitChildActivityWithFile({ assignmentId: activeAssignment.id, studentId, notes: note.trim(), file })` (`src/lib/progressFlowService.js:348-393`), where `studentId = selectedChild?.id`.
2. **Storage Upload (`src/lib/progressFlowService.js:359-378`, `src/lib/mediaStorage.js:116-148`):**
   - Bucket: `'student-submissions'` (private bucket created in `007_storage_buckets_and_rls.sql`).
   - Object path: `${user.id}/assignment_${assignmentId}/${Date.now()}_${safeName}` (`user.id` = authenticated parent `auth.uid()`).
   - Stored reference passed to RPC: `'storage://student-submissions/' + path`.
   - Storage RLS: `student_submissions_owner_all` (`007:96`) allows owners when `(storage.foldername(name))[1] = auth.uid()::text`. Upload succeeds if parent is authenticated.
   - **Gap:** If `supabase.rpc('submit_child_activity', ...)` fails after upload, `submitChildActivityWithFile` does **not** remove the orphaned Storage object.
3. **Database Insert (`submit_child_activity` RPC in `044_curriculum_to_progress_flow.sql:842-964`):**
   - `SECURITY DEFINER` function. Checks:
     - `is_confirmed_parent_of_student(p_student_id)` (`student_parents` link + `students.approval_status = 'approved'`, `044:38-53, 867-869`).
     - Assignment exists and `archived_at IS NULL` (`044:871-878`).
     - Active enrollment exists: `enrollments.student_id = p_student_id AND enrollments.class_id = v_assignment.class_id AND enrollments.status = 'active'` (`044:880-887`).
     - Checks existing `is_current = true` submission: allows insert of new attempt (`attempt_number + 1`, marks old `is_current = false` and sets `superseded_by`) only when `v_existing.status IN ('redo_requested', 'needs_revision', 'returned')` (`044:897-906`); otherwise raises `This activity has already been submitted. You can resubmit if your teacher asks for a redo.`.
   - Inserts into `public.submissions`: `assignment_id = p_assignment_id`, `student_id = p_student_id`, `submitted_by = v_uid`, `notes`, `status = 'submitted'`, `attempt_number`, `is_current = true`, `submitted_at = now()`.
   - Inserts into `public.submission_files` if `p_file_url` is non-empty (`044:936-951`).
   - Trigger `trg_notify_submission` (`044:638-685`) inserts notification (`type = 'submission_received'`, `link = '/teacher/submissions'`) and enqueues email for `assignments.teacher_id`.
   - Returns full `public.submissions` row (`RETURNING * INTO v_new_sub`).
4. **Result & UI Update:**
   - `submitChildActivityWithFile` throws formatted error if `error` is returned (`progressFlowService.js:391`).
   - On success, `ParentAssignedActivitiesList.jsx:68-69` shows toast and calls `onSubmitted?.()` -> `loadCurriculumFlowForChild()` (`StudentDashboard.jsx:201-230`), updating `assignedActivities` (`Teacher's Uploads`) and `childProgressOverview`. **`studentUploads` (`My Submitted Works`) is NOT updated.**

### Flow B — Standalone Parent Upload (`+ Upload My Activity` -> `handleStudentUploadSubmit`)
1. **UI & Handler:** `StudentDashboard.jsx:2704` / upload modal `4101-4280` -> `handleFileChange` (`1478-1516`) -> `handleStudentUploadSubmit` (`1518-1606`).
2. **Storage:** **None.** `handleFileChange` stores a base64 `dataUrl` or IndexedDB key (`idb://...`) locally instead of calling `uploadMediaToStorage`.
3. **Database Insert (`1586-1590`):**
   ```js
   await supabase.from('submissions').insert({
     student_id: currentUserId,
     answer_text: submissionPayload,
     status: 'submitted',
   });
   ```
   - `student_id` is `currentUserId` (parent `auth.uid()`), NOT `selectedChild.id` (`students.id`).
   - `assignment_id` is omitted (`NOT NULL` in `003_learning_and_submissions.sql:62`).
   - `answer_text` column does **not** exist on `public.submissions` -> **HTTP 400** (`PGRST204`).
   - Even if columns matched, `submissions_parent_own_insert` (`044:322-334`) rejects any insert where `!is_confirmed_parent_of_student(student_id)` or `assignment_id` does not match an active enrollment.
4. **Swallowed Errors & Fake Success:** Return `{ data, error }` is completely ignored (`1586`). Local state `studentUploads` and `localStorage` (`earlylearn_student_uploads_${currentUserId}` & `earlylearn_student_uploads`) are updated **before** the DB call (`1554-1564`), modal closes (`1597`), and UI switches to `activityTab = 'student_uploads'` (`1605`).

### Flow C — Activity Detail (`View Lesson` / `Open Activity` -> `submitAnswer`)
1. **UI & Handler:** `StudentDashboard.jsx:2101-2126` opens `material_detail` -> `submitAnswer` (`1339-1475`).
2. **Storage:** **None** (embeds `data:` or `idb://` string in JSON payload `1374-1388`).
3. **Database Write (`1399-1422`):**
   - Calls `.from('submissions').update({ answer_text, status })` or `.insert({ material_id, student_id: currentUserId, answer_text, status: 'submitted' })`.
   - Fails with **HTTP 400** (`material_id`, `answer_text` nonexistent), **`assignment_id` NOT NULL**, **wrong `student_id`** (`currentUserId`), and **RLS** (`submissions_parent_own_update_editable` forbids updating `'submitted'` rows, `044:336-345`; `submissions_parent_own_insert` requires valid `assignment_id` + `selectedChild.id`).
4. **Swallowed Errors & Fake Success:** Neither `.update` nor `.insert` checks `error`, exceptions are only `console.warn`'d (`1420-1422`), while `completedIds`, `submissionsByMaterial`, `studentUploads`, `localStorage`, and `setSubmitted(true)` all pretend the submission succeeded (`1425-1474`).

---

## 2. Every READ of Submissions Traced

| Screen / Consumer | File & Lines | Exact Query (Table, Columns, Relations, Filters, Order) | Effective RLS Policy | Current Result / Bug |
| :--- | :--- | :--- | :--- | :--- |
| **Parent: `My Submitted Works`** (subtab + count badge) | `StudentDashboard.jsx:364-373, 666-835, 2024, 2136-2266, 2734, 2835-2954` | `.from('submissions').select('*, materials(id, title)').eq('student_id', currentUserId).order('created_at', { ascending: false })`; merges with `localStorage` | `submissions_parent_own_select` (`044:318-320`: `is_confirmed_parent_of_student(student_id)`) | **Fails HTTP 400** (`created_at` & `materials` relation missing) + filters by parent UID (`currentUserId`) instead of `selectedChild.id` + **never loads curriculum `submissions`** -> empty `0` or localStorage-only |
| **Parent: Assigned Weekly Curriculum Activities (`Teacher's Uploads`)** | `StudentDashboard.jsx:201-230, 2031, 2740`; `progressFlowService.js:300-346` | 1) `enrollments` (`status='active'`, `student_id=childId`); 2) `assignments` (`in class_id`, `archived_at is null`); 3) `.from('submissions').select('id, assignment_id, student_id, notes, status, attempt_number, is_current, redo_reason, redo_requested_at, feedback, submitted_at, checked_at, submission_files(...), topic_skill_ratings(...)').eq('student_id', studentId).eq('is_current', true)` | `submissions_parent_own_select` (`044:318-320`); `submission_files_parent_select` (`044:363-371`) | **Works for approved child with active enrollment**, except shows `'Update Submission'` when `status='submitted'` (`ParentAssignedActivitiesList.jsx:201`) and opens file via `window.open(signed)` (`ParentAssignedActivitiesList.jsx:35`) instead of in-app modal |
| **Parent: Progress View (`My Child's Progress` + `Progress` tab)** | `StudentDashboard.jsx:149, 219, 1243-1267, 2274-2347`; `ParentProgressView.jsx:6-95`; `dashboardService.js:51-66`; `010:47-56`; `044:1475-1558` | `get_child_progress_overview(p_student_id)` RPC (`SECURITY DEFINER`) + `v_student_dashboard_summary` (`count(*) submissions where student_id = s.id`) | `SECURITY DEFINER` checks `is_confirmed_parent_of_student`; view is `security_invoker = true` | `get_child_progress_overview` works once teacher checks & rates submission (`status='checked'`); `StudentDashboard.jsx:1243-1267` progress % on Home uses `teacherActivities` + `completedTeacherActivities` + `studentUploads` (ignores `assignedActivities`) |
| **Teacher: `Check Submissions` (Curriculum)** | `TeacherDashboard.jsx:542-557, 5652-5670`; `progressFlowService.js:250-269`; `TeacherSubmissionsCheckingPanel.jsx:88-135` | `.from('submissions').select('..., students(...), assignments!inner(..., classes(id, name), topics(...)), submission_files(...), topic_skill_ratings(...)').eq('assignments.teacher_id', teacherId).eq('is_current', true).order('submitted_at', { ascending: false })` | `submissions_teacher_own_select` (`044:278-289`: `is_approved_teacher()` AND `assignments.teacher_id = auth.uid()` AND `classes.teacher_id = auth.uid()`); `submission_files_teacher_select` (`044:348-360`) | **Works when teacher owns both assignment & class & is approved**, **BUT** `loadCurriculumProgressData` swallows any error in `catch {}` (`TeacherDashboard.jsx:552-553`), and hides rows if `assignments.teacher_id != classes.teacher_id` |
| **Teacher: Legacy `loadSubmissions` & `loadProgress` & Header Stat** | `TeacherDashboard.jsx:2099-2165, 2519-2521, 3436-3440` | `loadSubmissions`: `.from('submissions').select('id, material_id, student_id, answer_text, status, created_at, profiles(...), materials(...)').order('created_at', { ascending: false })`; `loadProgress`: `.select('id, student_id, material_id, answer_text, status')` | `submissions_teacher_own_select` (`044:278-289`) | **Fails HTTP 400** (`material_id`, `answer_text`, `created_at`, `profiles`, `materials` nonexistent), swallowed in `if (!error && data)` / `catch {}`. Header `Pending Submissions` stat adds legacy `submissions` + `classProgressSummary.pending_check_count` |
| **Teacher: Summary RPC & View** | `TeacherDashboard.jsx:147, 548, 3583`; `progressFlowService.js:291-295`; `044:1561-1655`; `047:118-159` | `get_teacher_class_progress_summary()` RPC (`SECURITY DEFINER`) + `v_teacher_dashboard_summary` (`pending_submissions` joins `assignments` where `a.teacher_id = t.id AND sub.status = 'submitted'`) | `get_teacher_class_progress_summary`: `SECURITY DEFINER` (`is_approved_teacher()`); view: `security_invoker = true` | RPC works and filters `is_current = true`; `v_teacher_dashboard_summary` omits `is_current = true` (`047:154-158`) |
| **Submissions Service (`submissionsService.js`)** | `src/lib/submissionsService.js:6-47` | `.from('submissions').select('id, assignment_id, student_id, notes, status, score, feedback, submitted_at, reviewed_at, students(...), assignments(...), submission_files(...)')` | Inherited caller RLS | Defined helper with valid schema columns, currently unused by `StudentDashboard`/`TeacherDashboard` |
| **Admin: Overview (`MswdOverview`) & Guide Delete Check** | `src/components/admin/MswdOverview.jsx:90, 448-504`; `044:1658-1745`; `src/lib/curriculumService.js:263-268` | `get_admin_progress_summary()` RPC (`SECURITY DEFINER`: counts `submissions` where `is_current=true AND assignment_id IS NOT NULL`, grouped by `teachers.status='approved' -> assignments(archived_at is null) -> submissions`); `checkCurriculumDependenciesInDb` (`select('id', { count: 'exact', head: true }).in('assignment_id', asgIds)`) | `submissions_admin_all` (`005:188-190`) + `SECURITY DEFINER` (`is_admin_or_superadmin()`) | Admin sees **aggregate counts only** (no individual submission table/list). Counts work for `assignment_id IS NOT NULL` & approved teacher |
| **Notifications & Email Outbox** | `044:638-728`; `src/components/NotificationBell.jsx:13-16`; `src/components/NotificationEmailSettings.jsx:18-19` | `trg_notify_submission` (`SECURITY DEFINER` trigger on `submissions`): skips when `assignment_id IS NULL`; `INSERT` `'submitted'` -> notifies teacher (`'/teacher/submissions'`) | Trigger runs as `SECURITY DEFINER` | Works for curriculum `submissions`; legacy uploads with `assignment_id IS NULL` would never trigger notifications |
| **Realtime Sync (`useRealtimeSync` & dashboards)** | `src/hooks/useRealtimeSync.js:16-17`; `StudentDashboard.jsx:946-958`; `TeacherDashboard.jsx:571-581` | `postgres_changes` on `public.submissions`, `topic_skill_ratings`, `submission_teacher_feedback` | Realtime broadcasts filtered by RLS for `SELECT` | `useRealtimeSync` invalidates React Query keys (`submissions`, `teacherSummary`, `studentSummary`), **but** `StudentDashboard` & `TeacherDashboard` store submissions in local `useState` instead of React Query and listen directly via custom channels (`student-dashboard-sync-*`, `teacher-dashboard-materials-realtime`) |
| **Python Report Service / Admin Reports** | Searched `services/`, `src/lib/reportRegistry.js`, `src/components/admin/ReportsGeneration.jsx` | No references to `public.submissions` in Python report service or `ReportsGeneration.jsx` | N/A | N/A (not affected) |

---

## 3. Candidate Evaluation Matrix `(a)`–`(k)`

| Candidate | Applies? | Evidence (`file:line`) |
| :--- | :---: | :--- |
| **(a) Insert or file upload fails / blocked and UI hides failure** | **YES** *(Legacy & re-upload)* | `StudentDashboard.jsx:1586-1593` (`handleStudentUploadSubmit`) ignores `{ error }` from `.from('submissions').insert(...)` and never uploads file to Storage; `StudentDashboard.jsx:1399-1422` (`submitAnswer`) ignores `{ error }` and logs only `console.warn`. In `ParentAssignedActivitiesList.jsx:64` + `progressFlowService.js:368-392`, clicking `'Update Submission'` when `status='submitted'` uploads an orphan file to `student-submissions` before RPC fails (`044:904`). |
| **(b) Saved with wrong or null `student_id`/`class_id`/`activity_id`** | **YES** *(Legacy paths)* | `StudentDashboard.jsx:1412` and `1587` insert `student_id: currentUserId` (parent `auth.uid()`, not `selectedChild.id`) and omit `assignment_id` (`NOT NULL` in `003:62`). Also `submitAnswer` sends nonexistent `material_id`. |
| **(c) Readers filter by a status/value the writer never uses** | **PARTIAL** | `v_student_dashboard_summary` (`010:53`) counts `completed_activities` using `status IN ('checked', 'approved')` (works for `'checked'`, excludes `'reviewed'`). `submissionsService.js:30` checks `status === 'returned'`, whereas `044` workflow uses `'redo_requested'`. `TeacherDashboard.jsx:2128` collapses legacy non-checked rows to `'submitted'`, and `ParentAssignedActivitiesList.jsx:201` shows `'Update Submission'` for `'submitted'` even though RPC rejects updates on `'submitted'` (`044:898-905`). |
| **(d) Read query returns HTTP 400/404 due to stale table/column/relation** | **YES (CONFIRMED ON LIVE DB)** | **1) Live DB lacks `003` columns:** User SQL run failed with `42703: column s.submitted_at does not exist` because [003_learning_and_submissions.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/003_learning_and_submissions.sql#L60-L76) used `CREATE TABLE IF NOT EXISTS` over a pre-existing `submissions` table without `ADD COLUMN IF NOT EXISTS` for `submitted_at`, `notes`, `score`, `feedback`, or `reviewed_at` — causing `fetchTeacherAssignmentSubmissions`, `fetchParentAssignedActivities`, `submit_child_activity`, and `review_submission_and_rate` to hit `42703`. **2) Legacy queries also fail:** `StudentDashboard.jsx:670-673` (`loadStudentSubmissions`), `TeacherDashboard.jsx:2102-2105` (`loadSubmissions`), and `TeacherDashboard.jsx:2519-2521` (`loadProgress`) also `SELECT` missing `materials` / `profiles` relations or columns -> PostgREST returns **HTTP 400** (swallowed silently). |
| **(e) RLS hides rows from teacher or parent** | **PARTIAL / CONDITIONAL** | 1) Parents with `students.approval_status <> 'approved'` or no active `enrollments` row get `[]` from `fetchParentAssignedActivities` (`progressFlowService.js:302-309`), and RLS `is_confirmed_parent_of_student` (`044:38-53`) excludes non-approved children. 2) Teachers only pass `submissions_teacher_own_select` (`044:278-289`) if `is_approved_teacher()` AND `assignments.teacher_id = auth.uid()` AND `classes.teacher_id = auth.uid()`. Any class/assignment teacher mismatch or unapproved teacher hides all rows. |
| **(f) List not refetched / invalidated after upload, or cache overwrites it** | **YES** | After `submitChildActivityWithFile` succeeds, `ParentAssignedActivitiesList.jsx:69` calls `onSubmitted={loadCurriculumFlowForChild}` (`StudentDashboard.jsx:2036, 2745`), which refreshes `assignedActivities`, **but never updates `studentUploads` (`My Submitted Works`)**. Furthermore, `useRealtimeSync.js:16` invalidates React Query `['submissions']`, which neither `StudentDashboard` nor `TeacherDashboard` reads (`useState` only). |
| **(g) Screen reads local state or old `localStorage` copy instead of table** | **YES** | Parent `"My Submitted Works"` (`StudentDashboard.jsx:364-373, 2136-2266, 2835-2954`) and Home progress count (`1243-1267`) read `studentUploads`, initialized from `localStorage` (`earlylearn_student_uploads_${currentUserId}`) and updated only by broken legacy writes + broken `loadStudentSubmissions()`. Curriculum DB submissions (`assignedActivities` / `submissions` + `submission_files`) are **never** fed into `"My Submitted Works"`. `TeacherDashboard.jsx:2156` also merges `localStorage.getItem('earlylearn_student_uploads')`. |
| **(h) Signed URL or file lookup fails so item is filtered out** | **NO** *(for curriculum list)* / **PARTIAL** *(for My Submitted Works)* | Curriculum `ParentAssignedActivitiesList.jsx:178-186` and `TeacherSubmissionsCheckingPanel.jsx:68-84, 381-416` display rows even without a file (`No file attached`). However, legacy `loadStudentSubmissions()` (`StudentDashboard.jsx:762`) skips DB rows if `meta.file_url`, `meta.file_name`, and `cleanAnswer` are all empty; and Storage signed URL generation (`mediaStorage.js` -> `getSignedPrivateFileUrl`) uses `student_submissions_teacher_read` (`044:387-408`), which fails for teachers if `(storage.foldername(name))[1]` is neither a linked `sp.parent_id` with an `active` enrollment in the teacher's class nor an active `e.student_id`. |
| **(i) Child switcher / `selectedChild` mismatch** | **CONDITIONAL** | Parent `"My Submitted Works"` (`studentUploads` / `earlylearn_student_uploads_${currentUserId}` at `366, 672, 1536`) is keyed by **parent `currentUserId`**, NOT `selectedChild.id`, so switching children shows the same `studentUploads` list across all children! Curriculum `assignedActivities` (`StudentDashboard.jsx:202-230`) properly keys on `selectedChild.id`, returning `[]` when `selectedChild?.approval_status !== 'approved'`. |
| **(j) School year or date filter excludes it** | **NO** | Neither `fetchParentAssignedActivities`, `fetchTeacherAssignmentSubmissions`, `loadStudentSubmissions`, nor `loadSubmissions` filters by `school_year` or date range. (Only `get_child_progress_overview` weekly summary counts `checked_at >= date_trunc('week', now())` at `044:1529`.) |
| **(k) Old data written to legacy `materials`/`answer_text` format ignored by new readers** | **YES** *(Structural split)* | `submitAnswer` (`StudentDashboard.jsx:1374-1419`) and `handleStudentUploadSubmit` (`1567-1590`) attempted JSON metadata inside `answer_text` with `material_id` instead of `assignment_id` + `submission_files`. New readers (`fetchTeacherAssignmentSubmissions`, `fetchParentAssignedActivities`, `get_admin_progress_summary`) require `assignment_id IS NOT NULL` (`assignments!inner`), ignoring any row without an assignment. |

---

## 4. Read-Only Diagnostic SQL

Created [`supabase/diagnostics/submissions_display.sql`](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/submissions_display.sql) (`SELECT` statements only — resilient to missing `003`/`012`/`044` columns using `to_jsonb(s)`):

0. **Query 0:** Inspect actual live columns (`information_schema.columns`) & constraints (`pg_constraint`) on `public.submissions` and `public.submission_files` (confirms which columns exist vs are missing in production).
1. **Query 1:** Latest 50 `submissions` with masked student names (`K*** U***`), `student_id`, `submitted_by`, `assignment_class_id`, `active_enrollment_class_ids`, `assignment_id`, `legacy_material_id`, `topic_id`, `status`, `is_current`, `attempt_number`, `submitted_or_created_at`, `file_count`, and `storage_paths`.
2. **Query 2:** Orphaned / mislinked `submissions` (`missing_student_row`, `missing_assignment_row`, `missing_class_row`, `assignment_archived`, `student_not_approved`, `submitter_not_linked_in_student_parents`, `missing_active_enrollment_in_assignment_class`, `assignment_teacher_differs_from_class_teacher`, `teacher_not_approved`).
3. **Query 3A & 3B:** Orphaned Storage objects in bucket `student-submissions` with no `submission_files` row (`3A`) and `submissions` rows with zero `submission_files` rows (`3B`).
4. **Query 4:** Per-class total `submissions` vs `is_current = true` vs `visible_to_teacher_query` (matching `submissions_teacher_own_select` RLS + `fetchTeacherAssignmentSubmissions`).
5. **Query 5:** Group-by breakdown across `submissions.status`, `is_current`, `students.approval_status`, and `enrollments.status` showing why rows are included or excluded.
6. **Query 6:** Active `pg_policies` on `public.submissions`, `public.submission_files`, and `storage.objects` (`student-submissions`).

---

## 5. Blast Radius & "Before" Snapshot

### Affected Dependent Features
- **Parent `My Submitted Works` tab & count badge** (`StudentDashboard.jsx:2024, 2136-2266, 2734, 2835-2954`): Broken — fails HTTP 400 on legacy read and ignores curriculum submissions.
- **Parent Home progress counter (`totalCompletedCount / totalTasksCount`)** (`StudentDashboard.jsx:1243-1267`): Uses legacy `teacherActivities` + `studentUploads`, missing `assignedActivities` progress unless viewed in `ParentProgressView` / `My Child's Progress` card (`childProgressOverview`).
- **Parent in-app viewer (`studentPreviewModal`) & file open** (`StudentDashboard.jsx:2251-2258, 2940-2947, 4398-4405` & `ParentAssignedActivitiesList.jsx:30-42, 178-186`): `studentPreviewModal` currently renders a `Download` button for parents, and `ParentAssignedActivitiesList` uses `window.open(signed)` (`My Upload` / `Teacher File`) instead of an in-app viewer without download controls.
- **Teacher `Check Submissions` tab (`TeacherSubmissionsCheckingPanel.jsx`) & Header `Pending Submissions` stat (`TeacherDashboard.jsx:3436-3440`):**
  - Curriculum queue (`curriculumSubmissions`) works **if** `assignments.teacher_id = classes.teacher_id = auth.uid()` and teacher is `approved`, **but** `loadCurriculumProgressData` silently swallows failures (`TeacherDashboard.jsx:552-553`).
  - Legacy queue (`submissions` from `loadSubmissions`) fails HTTP 400 silently (`TeacherDashboard.jsx:2102-2153`).
- **Teacher `markChecked`, `handleDeleteSubmission`, `handleRetrieveSubmission`, `handlePermanentDeleteSubmission`** (`TeacherDashboard.jsx:2299-2505`): Legacy-only handlers referencing `answer_text` / `.delete()`. Curriculum panel (`TeacherSubmissionsCheckingPanel.jsx`) already has **no delete** for teachers (uses `reviewSubmissionAndRateInDb` & `askSubmissionRedoInDb`).
- **Teacher `Student Progress` tab (`loadProgress`)** (`TeacherDashboard.jsx:2519-2593`): Legacy table query at `2519-2521` fails HTTP 400 (`material_id`, `answer_text`); Curriculum `Class Topic Mastery Summary` (`classProgressSummary` via `get_teacher_class_progress_summary`) works.
- **Notifications & Emails (`trg_notify_submission` at `044:638-728`):** Works for curriculum submissions (`assignment_id IS NOT NULL`). Teacher notification links `/teacher/submissions` -> `TeacherDashboard` `submissions` tab.
- **Admin (`MswdOverview.jsx:448-525` -> `get_admin_progress_summary`):** Works for aggregate pending/checked/redo counts on curriculum submissions (`assignment_id IS NOT NULL`, `is_current = true`); no individual submission list view exists.
- **`v_teacher_dashboard_summary` (`047:118-159`) & `v_student_dashboard_summary` (`010:47-56`):** `v_teacher_dashboard_summary.pending_submissions` joins `assignments` (`status = 'submitted'`) without `is_current = true`; `v_student_dashboard_summary` counts all `submissions` without `is_current = true`.

### "Before" Snapshot (Baseline State Before Stage 2 Edits)
- **Database schema (`public.submissions`):**
  - Migrations `003` + `012` + `044` expect `student_id REFERENCES students(id)`, `submitted_at`, `notes`, `score`, `feedback`, `reviewed_at`, etc.
  - **Live DB confirmed:** `submissions_student_id_fkey` still points to `profiles(id)`, `submissions_material_id_fkey` still exists, `submitted_at` is missing (`42703`), and there are 4 FKs to `profiles(id)` (`student_id`, `submitted_by`, `reviewed_by`, `checked_by`). Only 2 rows exist (`18bb4158...`, `2fdaaad7...`), both with `assignment_id = null`, `student_id` pointing to `profiles.id` (no `students` row), and 0 files in Storage. (`Query 0a` `information_schema.columns` will confirm the exact column list.)
- **Active RLS policies (`005` + `044`):**
  - `submissions_admin_all` (`005:189-190`)
  - `submissions_teacher_own_select` (`044:278-289`) & `submissions_teacher_own_update` (`044:291-312`)
  - `submissions_parent_own_select` (`044:318-320`), `submissions_parent_own_insert` (`044:322-334`), `submissions_parent_own_update_editable` (`044:336-345`)
  - `submission_files_admin_all` (`005:204-205`), `submission_files_teacher_select` (`044:348-360`), `submission_files_parent_select` (`044:363-371`), `submission_files_parent_write_editable` (`044:374-383`)
  - `storage.objects`: `storage_admin_all`, `student_submissions_owner_all`, `student_submissions_teacher_read` (currently compiles `(storage.foldername(c.name))[1]` — broken due to `classes.name` shadowing `objects.name`!)
  - **Plus 6 stale pre-migration policies confirmed still present on `public.submissions` (`Query 6`):** `"Students and teachers can insert and update submissions"` (`ALL`), `"Students can insert their own submissions"`, `"Students can view their own submissions"`, `"Submissions readable by authenticated users"`, `"Teachers and admins can view all submissions"`, `"Teachers and admins can update submissions"`.
- **RPCs (`044`):** `submit_child_activity` (`044:842-964`), `review_submission_and_rate`, `ask_submission_redo`, `get_child_progress_overview` (`044:1475-1558`), `get_teacher_class_progress_summary` (`044:1561-1655`), `get_admin_progress_summary` (`044:1658-1745`).
- **Views (`010` + `047`):** `v_student_dashboard_summary` (`010:47-56`), `v_teacher_dashboard_summary` (`047:118-159`).
- **UI & Services:** `src/components/parent/ParentAssignedActivitiesList.jsx`, `src/pages/StudentDashboard.jsx`, `src/pages/TeacherDashboard.jsx`, `src/lib/progressFlowService.js`, `src/lib/mediaStorage.js`.

---

## 6. Stage 2 Changes Applied & Comparison Against "Before" Snapshot

### Changes Applied
1. **[048_fix_submissions_schema_rls_and_storage.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/048_fix_submissions_schema_rls_and_storage.sql)** (with rollback [048_rollback_fix_submissions_display.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/rollbacks/048_rollback_fix_submissions_display.sql) and optional separate repair script [repair_legacy_submissions.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/repairs/repair_legacy_submissions.sql)):
   - Idempotently adds missing `003`/`012`/`044` columns (`notes`, `score`, `feedback`, `submitted_at`, `reviewed_at`, etc.) and backfills `submitted_at` from `created_at` (if present) when `submitted_at` did not exist.
   - Replaces `submissions_student_id_fkey` (`REFERENCES profiles(id)`) with `FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE CASCADE NOT VALID`, so curriculum child submissions succeed without deleting or breaking the 2 historical `profiles.id` rows (`18bb4158...`, `2fdaaad7...`).
   - Fixes `student_submissions_teacher_read` on `storage.objects` (`(storage.foldername(objects.name))[1]` instead of `c.name` shadowing).
   - Drops the 6 stale pre-migration policies (`"Students and teachers can insert and update submissions"`, etc.), ensuring per-class teacher isolation and **no delete for teachers**.
   - Scopes `v_teacher_dashboard_summary.pending_submissions` and `v_student_dashboard_summary` submission counts to `coalesce(sub.is_current, true) = true`, keeping all column names and `GRANT SELECT` grants intact.
2. **[src/lib/progressFlowService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/progressFlowService.js):**
   - Added `invalidateSubmissionQueries()` (`submissions`, `teacherSummary`, `studentSummary`, `adminSummary`) and `fetchChildSubmissionsHistory(studentId)`.
   - Updated `submitChildActivityWithFile` to enforce **no submit without a file**, confirm the RPC returned row (`data?.id`), invalidate React Query submission/summary keys, and delete newly uploaded Storage objects (`student-submissions`) on failure so no orphaned files remain.
3. **[src/components/parent/ParentAssignedActivitiesList.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/parent/ParentAssignedActivitiesList.jsx):**
   - Requires a file on submit; disables upload/edit after submission unless returned (`redo_requested`, `returned`, `needs_revision`); routes `"View Lesson File"` and `"My Upload"` through `onPreviewFile` for in-app viewing without download.
4. **[src/pages/StudentDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/StudentDashboard.jsx):**
   - Replaced broken `loadStudentSubmissions()` and `localStorage`-only `studentUploads` with DB-backed `fetchChildSubmissionsHistory(selectedChild.id)` mapped per child (`My Submitted Works`), keeping prior items on screen during background refetches.
   - Updated Home progress counters and `"Teacher's Uploads (count)"` badge to reflect `assignedActivities` submissions immediately.
   - Wired `+ Upload My Activity` and `submitAnswer` cleanly to `submitChildActivityWithFile` (enforcing file attachment, assigned activity target, locked post-submit behavior, and honest error display — no fake success or `localStorage` fallback).
   - Removed parent `Download` / `Open in New Tab` buttons from `"My Submitted Works"` and `studentPreviewModal` (`in-app view only`, `controlsList="nodownload"`).
5. **[src/pages/TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx):**
   - Fixed HTTP 300/400 queries in `loadSubmissions` and `loadProgress` (removed ambiguous `profiles(...)` embed, removed nonexistent `materials(...)` / `material_id` / `answer_text` / `created_at` fields, stopped merging stale `localStorage` uploads).
   - Surfaced errors cleanly in `loadCurriculumProgressData` via a visible Retry banner instead of swallowing errors in `catch {}`.

### Comparison Against "Before" Snapshot
- **Before:** Pre-migration `submissions` table lacked `submitted_at`/`notes`/`feedback`, pointed `student_id` to `profiles(id)`, allowed teachers `ALL` (including delete) via stale policies while blocking teachers from signed Storage URLs (`classes.name`), and parent/teacher legacy queries returned HTTP 300/400 silently while `My Submitted Works` ignored curriculum submissions.
- **After:** Live schema/FK/RLS/Storage policies align with `students(id)` + `assignments(id)` + `submission_files`, parent/teacher readers share the same `student_id`/`is_current`/`status` definitions, upload/DB writes are atomic with orphan cleanup, and no unrelated features (`Registered Children`, auth, routes, reports, ECCD, admin user management) were modified.

---

## 7. Verification Scope & Limits

- **Verified locally:** Code review across all callers of `submitChildActivityWithFile`, `fetchChildSubmissionsHistory`, `ParentAssignedActivitiesList`, `loadCurriculumFlowForChild`, `loadStudentSubmissions`, `loadSubmissions`, `loadProgress`, and `loadCurriculumProgressData`; Vite production build (`npm run build`: exited 0, `7689` modules transformed, built in `41.48s`).
- **Could not verify against live database/runtime in this workspace:** Live SQL execution of [048_fix_submissions_schema_rls_and_storage.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/048_fix_submissions_schema_rls_and_storage.sql), live PostgREST requests, cross-teacher/cross-parent browser RLS isolation tests, signed Storage URL playback, and live Realtime triggers (no live Supabase DB connection or test accounts in workspace).

---

## 8. How I Can Check It Myself

1. **Apply Migration `048` in Supabase SQL Editor:**
   - Run [048_fix_submissions_schema_rls_and_storage.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/048_fix_submissions_schema_rls_and_storage.sql) in the Supabase SQL Editor.
   - *(Optional)* Review [repair_legacy_submissions.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/repairs/repair_legacy_submissions.sql) Step 1 (`SELECT` only) to inspect whether the 2 historical pre-migration rows (`18bb4158...`, `2fdaaad7...`) match single approved children before optionally running Step 2.
2. **Verify as Parent:**
   - Sign in as a parent with an **approved** child enrolled in an active class that has an assigned weekly topic.
   - Try submitting without a file -> confirm it blocks submission with a message requiring a file.
   - Upload a photo/video/PDF for an assigned activity -> confirm success toast appears, `"My Submitted Works"` immediately displays the item, Home progress count increments, clicking `"View"` / `"Play"` / `"My Upload"` opens the file in the **in-app viewer with no Download button**, and re-uploading is disabled (`Submitted (View)`) unless returned by the teacher (`redo_requested`).
   - Refresh the page and log out / back in (or test on another browser/device) -> confirm the submission stays visible under `"My Submitted Works"`.
3. **Verify as Teacher (same class) & Cross-User Isolation:**
   - Sign in as the **teacher of that class** -> open **Check Submissions** -> confirm the child's submission renders with status `Submitted`, the file loads cleanly via signed URL in the checking panel, **no Delete button** is shown for the teacher, and **Rate & Mark Checked** / **Ask Redo** works.
   - Sign in as **another teacher** (different class/CDC) and **another parent** -> confirm neither can see this child's submission row or Storage file.
4. **Verify via SQL in Supabase SQL Editor:**
   - Re-run Queries 0–6 in [submissions_display.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/submissions_display.sql).
   - Expected healthy result:
     - `Query 0`: `submitted_at`, `notes`, `score`, `feedback`, `reviewed_at` exist on `public.submissions`; `submissions_student_id_fkey` points to `students(id)`.
     - `Query 1`: new test upload appears with `student_id`, `assignment_id`, `status = 'submitted'`, `is_current = true`, `file_count = 1`, and `storage_paths = 'storage://student-submissions/...'`.
     - `Query 3A`: zero orphaned files in `student-submissions`.
     - `Query 4`: teacher's class shows `total_submissions_in_class = visible_to_teacher_query` for new uploads.
     - `Query 6`: `student_submissions_teacher_read` references `(storage.foldername(objects.name))[1]` (no `c.name`), and the 6 stale `public.submissions` policies are gone.
5. **Rollback Steps (if needed):**
   - Run [048_rollback_fix_submissions_display.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/rollbacks/048_rollback_fix_submissions_display.sql) in Supabase SQL Editor and revert the frontend commit (`git checkout -- src/lib/progressFlowService.js src/components/parent/ParentAssignedActivitiesList.jsx src/pages/StudentDashboard.jsx src/pages/TeacherDashboard.jsx`).
