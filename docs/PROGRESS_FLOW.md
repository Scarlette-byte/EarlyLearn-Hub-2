# Curriculum-to-Progress Flow (Admin -> Teacher -> Parent)

## Step 0 — Audit Findings (Existing vs. Extended)

Before adding tables, RPCs, or UI components, the codebase was audited against migrations `003`–`043`, Edge Functions, and React pages:

| Flow Stage | Already Existed | Missing / Extended in `044` + UI |
|---|---|---|
| **1. Admin Curriculum Guide & Skills** | `curricula`, `topics`, `curriculum_guide_assignments` (`003`, `018`), `CurriculumGuides.jsx` (`curriculumService.js`), `curricula`/`topics` SELECT RLS for assigned teachers (`018`), `teacher-materials` storage bucket (`007`, `018`). | Extended `topics` (`theme`, `week_label`, `suggested_activities`, `archived_at`); added `topic_skills` (`title`, `eccd_reference`, `sort_order`, `archived_at`) with safe `admin_remove_or_archive_topic_skill` RPC and Admin `Topics & Skills` modal (`CurriculumTopicsSkillsModal.jsx`). |
| **2. Teacher Read-Only Guide & Class Assignment** | `classes`, `enrollments`, `assignments`, `materials` (`003`, `005`). | Extended `assignments` (`topic_id`, `quarter`, `week_label`, `material_id`, `archived_at`), enforced read-only guide RLS for teachers (`is_teacher_assigned_curriculum`), added `assign_topic_to_class` RPC and `TeacherAssignedCurriculumPanel.jsx`. |
| **3. Parent Activity Viewing & Private Submission** | `submissions`, `submission_files` (`003`, `012`, `017`), `student-submissions` private bucket (`007`, max 25 MB), `ParentOnboarding`, multi-child switcher (`childNameHelper.js`). | Dropped `UNIQUE(assignment_id, student_id)` (`submissions_assignment_id_student_id_key`) so redo/resubmit preserves full attempt history (`attempt_number`, `is_current`, `superseded_by`, `redo_reason`, `redo_requested_at`, `checked_at`, `checked_by`). Built `submit_child_activity` RPC and `ParentAssignedActivitiesList.jsx`. Fixed strict parent link checks via `confirmed_student_ids_for_parent()` & `confirmed_class_ids_for_parent()` (`approval_status = 'approved'`) and ensured `selectedChild.id` (never parent `profile.id`) is passed to progress & submission queries. |
| **4. Teacher Checking, Rating & Redo + Password Reset Removal** | `TeacherDashboard.jsx` (`submissions`, `mylearners`, `progress`), `trg_notify_submission` (`026`), `admin-reset-password` Edge Function. | Added `topic_skill_ratings`, `submission_teacher_feedback`, `review_submission_and_rate` (atomic single RPC + idempotency key guard), `ask_submission_redo`, and `TeacherSubmissionsCheckingPanel.jsx` (`Check & Rate` inline panel + signed URL preview). Removed parent password reset completely from `TeacherDashboard.jsx` (`My Learners`) and restricted `admin-reset-password/index.ts` strictly to `admin` callers (`403` for teachers), leaving Admin `Manage Users` password reset untouched. |
| **5. Parent Progress Tab & Dashboards** | `StudentDashboard.jsx` Home placeholder card (`0 of 1 activities completed`), `MswdOverview.jsx`. | Added `/parent/progress` route, `Progress` sidebar item with `NEW` badge cleared on first visit (`localStorage`), server-computed `My Child's Progress` Home card, `ParentProgressView.jsx` (`v_child_topic_progress`, `v_child_skill_latest`, `student_badges`, `get_child_progress_overview`), `get_teacher_class_progress_summary`, and read-only `Municipal Curriculum Progress Overview` in `MswdOverview.jsx`. |

### Key Assumptions & Fixes Made During Audit
1. **Live Child ID vs. Auth Profile ID:** In `StudentDashboard.jsx`, `currentUserId` is the parent's `auth.uid()`, whereas child enrollment and submissions belong to `students.id` (`selectedChild.id`). Unapproved parents see onboarding only and receive empty lists (`approval_status = 'approved'` enforced server-side).
2. **Legacy Materials Preserved:** Existing `[SUBMISSION]` material rows in `TeacherDashboard.jsx` (`submissions`) and `[TEACHER_UPLOAD]` items in `StudentDashboard.jsx` continue to render alongside DB `assignments`/`submissions`.
3. **25 MB Storage Ceiling Enforced:** `student-submissions` and `teacher-materials` private buckets (`007_storage_buckets_and_rls.sql`) set `file_size_limit = 26214400` (25 MB). Both client validation (`validateActivityFile`) and server RPC (`submit_child_activity`) validate `p_file_size_bytes <= 26214400`.
4. **Notification Privacy & Audit Logs:** Notification emails (`enqueue_notification_email`) reuse `043` opt-in rules (`verified email`, `delivery_status = 'active'`, `prefs->>'submissions_and_approvals'`), and never expose child names, rating scores, comments, file URLs, or secrets. Audit triggers (`audit.record_change()`) log structural changes while avoiding token or file-content leaks.

---

## Step 1 — Data Model (`044_curriculum_to_progress_flow.sql`)

### Tables Extended & Added
- **`public.topics` (extended):** added `theme text`, `week_label text`, `suggested_activities text`, `archived_at timestamptz`.
- **`public.topic_skills` (new):** `id`, `topic_id -> topics(id)`, `title`, `eccd_reference`, `sort_order`, `archived_at`, timestamps.
- **`public.assignments` (extended):** added `topic_id -> topics(id)`, `quarter smallint`, `week_label text`, `material_id -> materials(id)`, `archived_at timestamptz`.
- **`public.submissions` (extended):** dropped unique constraint `submissions_assignment_id_student_id_key`; added `attempt_number`, `is_current`, `superseded_by`, `redo_reason`, `redo_requested_at`, `checked_at`, `checked_by`. Enforced partial unique index `(assignment_id, student_id) WHERE is_current = true AND assignment_id IS NOT NULL`.
- **`public.topic_skill_ratings` (new):** append/update history per submission & skill: `submission_id`, `assignment_id`, `student_id`, `topic_id`, `skill_id`, `level` (`not_yet | emerging | developing | mastered`), generated `score` (`0..3`), `rated_by`, `rated_at`, `is_latest_for_submission`. Latest rating per `(student_id, skill_id)` is read from `v_child_skill_latest` (`DISTINCT ON (student_id, skill_id) ORDER BY rated_at DESC, created_at DESC`).
- **`public.submission_teacher_feedback` (new):** `submission_id`, `assignment_id`, `student_id`, `teacher_id`, `kind` (`checked | redo_requested`), `comment`, `sent_at`.
- **`public.badge_definitions` & `public.student_badges` (new):** server-evaluated badge rules and per-child awarded badges (`UNIQUE(student_id, badge_code)`).

### Score Mapping, Topic Percentage & Thresholds (`v_child_topic_progress`)
Each skill rating maps deterministically to an integer score:
- `not_yet` = **0** (`Not yet`)
- `emerging` = **1** (`Emerging`)
- `developing` = **2** (`Developing`)
- `mastered` = **3** (`Mastered`)

Per `(student_id, topic_id)`, using only the latest rating per active (non-archived) skill of that topic:
- **Topic Percentage (`progress_pct`):** `ROUND((AVG(score) / 3.0) * 100)::integer` (0%–100%).
- **Topic Level Label (`level_code` / `level_label`):**
  - `avg_score < 0.75` → `not_yet` (**Not yet**)
  - `0.75 <= avg_score < 1.75` → `emerging` (**Emerging**)
  - `1.75 <= avg_score < 2.50` → `developing` (**Developing**)
  - `avg_score >= 2.50` → `mastered` (**Mastered**)

### Server-Side Badge Rules (Inside `review_submission_and_rate`)
1. **`first_activity_done` ("First Activity Done"):** Awarded automatically when a child has at least 1 `checked` submission.
2. **`topic_master:<topic_id>` ("`<Topic Title>` Master"):** Awarded automatically when all non-archived skills of that topic (`COUNT(*) > 0`) have their latest rating equal to `mastered`.
- Parents have read-only access to `student_badges` for their confirmed children and cannot insert, update, or delete badges, ratings, or progress levels.

### Computed "This Week" Summary (`get_child_progress_overview`)
Computed strictly server-side from database records (never free text):
- `activities_finished_this_week`: count of `submissions` for the child with `status = 'checked'`, `is_current = true`, and `checked_at >= date_trunc('week', now())`.
- `strongest_topic`: topic in `v_child_topic_progress` with highest `progress_pct` (tie-break: most recent `last_rated_at`).
- `practice_topic`: topic in `v_child_topic_progress` with `progress_pct < 100` and lowest `progress_pct` (omitted if identical to `strongest_topic`).

---

## Step 2 — RPCs, RLS & Role Visibility Matrix

### Transactional SECURITY DEFINER RPCs (`044`)
- `admin_remove_or_archive_topic_skill(p_skill_id)` — Admin only; hard-deletes if unrated, soft-archives (`archived_at`) if ratings exist.
- `assign_topic_to_class(p_topic_id, p_class_id, p_title, p_instructions, p_week_label, p_due_at, p_material_id)` — Approved Teacher owning the target class & assigned the curriculum guide; inserts `assignments` and notifies + opt-in emails confirmed parents.
- `submit_child_activity(p_assignment_id, p_student_id, p_notes, p_file_url, p_file_name, p_mime_type, p_file_size_bytes)` — Confirmed parent of `p_student_id` enrolled actively in the assignment's class; supersedes previous `is_current` row if resubmitting, saves `submissions` + `submission_files`, notifies teacher + opt-in emails teacher.
- `review_submission_and_rate(p_submission_id, p_ratings, p_comment, p_idempotency_key)` — Approved Teacher owning the class; requires all active skills of the assignment's topic to be rated; idempotent per submission + key; marks submission `checked`, writes `topic_skill_ratings` + `submission_teacher_feedback`, awards earned badges, notifies & opt-in emails confirmed parents.
- `ask_submission_redo(p_submission_id, p_reason)` — Approved Teacher owning the class; sets `redo_requested`, records `redo_reason`, writes feedback log, notifies & opt-in emails confirmed parents.
- `get_child_progress_overview(p_student_id)` — Verified parent of `p_student_id`, owning teacher, or Admin.
- `get_teacher_class_progress_summary()` — Approved Teacher; aggregates pending/checked/redo counts, per-topic averages, and per-learner latest topic levels for classes they own.
- `get_admin_progress_summary()` — Admin/Superadmin; municipal-wide read-only aggregates by teacher/CDC and by topic.

### Role Visibility & Permissions Matrix
| Capability | MSWDO Admin | Approved Teacher | Approved Parent | Unapproved Parent |
|---|---|---|---|---|
| Create/Edit Curriculum Guides, Topics & Skills | Read/Write | Read-only (assigned guides only) | None | None |
| Assign Topic to Teacher's Class | Read-only | Own classes only | View assigned class topics | None |
| Submit / Resubmit Activity Photo/Video | None | None | Own confirmed child only | None |
| View Private Submission Media (Signed URL) | Authorized Admin | Own class submissions only | Own confirmed child submissions | None |
| Rate Skills, Write Feedback, Ask Redo | Read-only overview | Own class submissions | View own child only | None |
| Issue Parent Password Reset | Yes (`Manage Users`) | **Removed** (403 on Edge Function + no UI) | N/A | N/A |

---

## Deployment Checklist (Exact Order)

1. **Apply SQL Migration:**
   - Apply `supabase/migrations/044_curriculum_to_progress_flow.sql` in Supabase Dashboard SQL Editor or CLI (`supabase db push`) **after** `043_restore_email_enqueue_in_triggers.sql`.
2. **Redeploy Updated Edge Function:**
   - Deploy `admin-reset-password` (`npx supabase functions deploy admin-reset-password`) so teacher password resets are rejected server-side with `403`.
3. **Frontend Build & Hosting:**
   - Build and deploy the Vite bundle cleanly.

---

## How I Can Check It Myself

1. **Admin Curriculum & Skills:** Sign in as Admin -> `Curriculum Guides` -> click `Topics & Skills` on a DB guide -> import Q1 topics (or add one), add 2–3 skills to a topic -> click `Assign / Details` and assign the guide to a teacher/CDC/class.
2. **Teacher Read-Only Guide & Topic Assignment:** Sign in as that approved Teacher -> open `Assigned Topics & Tasks` -> verify zero Edit/Add/Delete buttons exist on guides/topics/skills -> click `Assign Topic to Class` -> pick your class and publish.
3. **Teacher Password Reset Removed:** Open Teacher -> `My Learners` -> verify the **Reset Password** button is gone, while the **Topic Progress** column appears -> verify Admin -> `Manage Users` still retains Admin password reset.
4. **Parent Activity & Child Switcher:** Sign in as an approved Parent linked to that class -> check `Your Child` card (child switcher appears inside if multiple approved children) -> under `Teacher's Uploads`, view the assigned weekly topic and submit a photo or video (<25 MB).
5. **Teacher Check & Rate + Redo:** Switch back to Teacher -> open `Check Submissions` -> confirm `Pending Check (n)` increments -> click `Check & Rate` -> view the signed photo/video preview, rate only some skills (confirm `Save & Send to Parent` stays disabled until all are rated), test `Ask to Redo` with a note -> have Parent resubmit -> rate all skills + add comment -> click `Save & Send to Parent`.
6. **Parent Progress Tab & Dashboards:** Refresh Parent dashboard -> confirm `NEW` badge on `Progress` sidebar item clears after first visit -> verify Home `"My Child's Progress"` card and `Progress` tab display `<Child>'s Progress`, updated levels, teacher feedback, computed `"This week"` summary, and automatic badges (`First Activity Done` / `<Topic> Master`). Check Teacher Overview/Progress and Admin Overview for matching read-only summaries.
7. **Privacy Notice & Notification Opt-In:** Verify `/privacy` and signup privacy dialogs mention teacher review of submitted photos/videos and skill ratings/feedback; verify verified opt-in parent/teacher email settings still trigger via `043` outbox rules without leaking scores or comments.
