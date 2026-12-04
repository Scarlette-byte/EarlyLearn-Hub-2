# EarlyLearn Hub — Client Fixes Batch Report (`docs/CLIENT_FIXES_BATCH.md`)

---

## Summary Status by Item

| Item | Status | Summary of Findings |
|---|---|---|
| **Item 1 — Admin: Add Curriculum Guide** | **DONE (Fixed)** | Fixed `.rpc().catch is not a function` (`curriculumService.js`), fixed ambiguous `teachers -> profiles` embed (`id` vs `approved_by`), made Guide File explicitly optional with type/size validation (`Guide File (PDF/DOCX, optional)`), ensured immediate list refetch & count update, and handled guides without files everywhere. |
| **Item 2 — Admin -> Teacher Guide Visibility** | **DONE (Fixed)** | Fixed `TeacherDashboard.jsx` failing on `fetchCurriculaFromDb()`, added optional file button & description in `TeacherAssignedCurriculumPanel.jsx`, added **Assign to All Approved Teachers** + unassigned badges in `CurriculumGuides.jsx`, added multi-target `trg_notify_curriculum_assigned` (in-app + opt-in email) and verified read-only Teacher RLS in `046`. |
| **Item 3 — Admin: Class Enrollment Report** | **DONE (Fixed)** | Fixed `AdminDashboard.jsx` (`s.child_development_centers?.name`, `contact_number`), deduplicated `class_enrollment` & `student_progress` strictly by `student.id` (excluding rejected rows & any non-child rows), updated columns to Child Name, Birthdate, Computed Age, Barangay, Center, Teacher / Class, Status, and secondary Parent / Guardian, and keyed `Table.jsx` by `id`. |
| **Item 4 — Teacher: Student-Targeted Announcements** | **DONE (Fixed)** | Replaced broken `announcements` inserts (`message`/`created_by`) and parent-UID `[TEACHER_ANNOUNCEMENT]` matching with explicit `target_type` (`'class'` / `'student'`) and `target_student_id` on `public.announcements` (`046`), strict Teacher/Parent RLS, and `trg_notify_announcement_created` resolving confirmed `student_parents` + opt-in emails. |
| **Item 5 — Teacher: My Learners Clean Data & Actions** | **Already partially fixed (`045`) + DONE (`046` & UI)** | **Already fixed in `045`/prior commit:** children-only `getTeacherClassRoster` & removal of Reset Password from Teacher UI/Edge Function. **Fixed now:** stopped all `||META:` / `||CODE:` writes in `learnersService.js`, added safe idempotent data migration with `legacy_contact_backup` columns in `046`, derived real status from `approval_status` + `enrollment_status`, rendered `"No contact number"` when missing, and added a sticky first column + accessible 44px `Actions` menu. |
| **Item 6 — Parent: Child Birthdate & Live Age** | **DONE (Fixed)** | Replaced `child_age` dropdown in `ParentOnboarding.jsx` and `TeacherDashboard.jsx` (Create Parent modal) with required local date picker (`min="2010-01-01"`, `max=today`), live read-only age display (`"4 years, 2 months"`), Pre-K (3–4y11m) guidance banner, server-side validation in `link_parent_children_with_code` + `create-parent`, and `parent_update_child_birthdate` RPC (`log_event` + teacher notification). |
| **Item 7 — Age Accuracy Everywhere & Review List** | **DONE (Fixed)** | Created single shared `src/lib/age.js` helper (local calendar parsing, Feb 29 leap day, today birthdays, invalid/future checks -> `"Birthdate needed"`), updated `ageBrackets.js`, Teacher `My Learners` / details / `TeacherReportSheet` / `TeacherChildDevelopment`, Admin `EnrolleePopulation` / `ChildRecordsManagement` / `reportRegistry`, and Parent `Your Child` / `My Child` cards; added Admin **Needs Review** badge + filter for missing/bad/out-of-range birthdates. |
| **Item 8 — Consistency Sweep** | **DONE (Fixed)** | Swept all `src/` `.catch(` calls, `||META:` markers, `child_age` references, `student_parents` embeds, and multi-FK relationship risks (`MswdOverview.jsx`, `DaycareCenterMonitoring.jsx`, `ProgramMonitoring.jsx`, `curriculumData.js`, `SignUp.jsx`, `EmailAction.jsx`, `AdminManageUsers.jsx`). |

---

## Detailed Findings & Changes

### Item 1 — Admin: "Add Curriculum Guide"
- **Causes Found:**
  1. `src/lib/curriculumService.js` chained `.catch(() => {})` directly on `supabase.rpc('log_event', ...)` and `supabase.rpc('create_notification', ...)`. PostgREST builders are thenables without `.catch()`, throwing `be.rpc(...).catch is not a function`.
  2. `fetchCurriculaFromDb()` and `fetchCurriculumAssignmentTargets()` in `curriculumService.js` embedded `profiles(full_name)` inside `teachers(...)`. Because `public.teachers` has **two** foreign keys referencing `public.profiles` (`teachers.id` from `001` and `teachers.approved_by` from `016`), PostgREST threw `"Could not embed because more than one relationship was found"`.
  3. `CurriculumGuides.jsx` labeled the optional file input as `"Guide File (PDF/DOCX, Private Storage)"` without file type/size feedback or an explicit optional label.
- **What Changed:**
  - Replaced all `.rpc(...).catch()` calls in [src/lib/curriculumService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/curriculumService.js) with `async/await` + `try/catch` (`safeLogEvent`) checking `{ data, error }`.
  - Removed ambiguous `teachers -> profiles` embeds in [src/lib/curriculumService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/curriculumService.js) and resolved teacher names in a second `.from('profiles').select('id, full_name').in('id', teacherIds)` lookup.
  - Updated [src/components/admin/CurriculumGuides.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/CurriculumGuides.jsx) with `"Guide File (PDF/DOCX, optional)"`, PDF/DOC/DOCX MIME & extension + 20 MB validation (`validateCurriculumGuideFile`), remove-file button, immediate `reloadDbCurricula()` refresh updating `Curriculum Guide Files (n)`, and safe `"No file attached"` handling (hiding Open button when absent).

### Item 2 — Admin -> Teacher Guide Visibility
- **Causes Found:**
  1. [src/pages/TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx) called `fetchCurriculaFromDb().then(setAssignedGuides).catch(() => setAssignedGuides([]))`, silently failing due to Item 1b's ambiguous embed error.
  2. [src/components/teacher/TeacherAssignedCurriculumPanel.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/teacher/TeacherAssignedCurriculumPanel.jsx) did not surface optional guide `description` or signed-URL `Open Guide File` button when attached.
  3. `CurriculumGuides.jsx` (`guideDetailModal`) lacked an **"Assign to All Approved Teachers"** quick action and clear `"Not assigned to any teacher yet"` notice after save.
  4. `trg_notify_curriculum_assigned` in `026` only notified `NEW.teacher_id` (skipping `cdc_id` and `class_id` assignments and missing `enqueue_notification_email`).
- **What Changed:**
  - Added `"Not assigned to any teacher yet"` badge + post-save confirm prompt (`Assign to Teachers` / `Later`) + `"Assign to All Approved Teachers"` button in [CurriculumGuides.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/CurriculumGuides.jsx).
  - Updated [TeacherAssignedCurriculumPanel.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/teacher/TeacherAssignedCurriculumPanel.jsx) to show guide description and conditional signed-URL `Open Guide File` button when `guide.file_path` exists.
  - Added explicit read-only teacher RLS reassertion and multi-target `trg_notify_curriculum_assigned()` (direct teacher, CDC, or class -> in-app `create_notification` + opt-in `enqueue_notification_email`) in [046_client_fixes_batch.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/046_client_fixes_batch.sql).

### Item 3 — Admin: Class Enrollment Report
- **Causes Found:**
  1. `AdminDashboard.jsx:loadLearners` selected `child_development_centers(id, name)` and `profiles(id, full_name, contact_number)` but read `s.cdcs?.name` (undefined) and `profile?.phone_number` (not selected), and omitted `teacher_id`/`teacher_name`.
  2. `reportRegistry.js` (`class_enrollment`) did not deduplicate by `student.id`, omitted Birthdate, Computed Age, and Teacher / Class columns, and `ReportsGeneration.jsx` keyed rows on `full_name` instead of `student.id`.
- **What Changed:**
  - Fixed `loadLearners` in [AdminDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AdminDashboard.jsx) to dedupe strictly by `student.id`, resolve CDC, guardian contacts, teacher name, and shared `computeChildAge(s.birthdate)`.
  - Updated `class_enrollment` and `student_progress` in [reportRegistry.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/reportRegistry.js) (`dedupeChildrenOnly`, columns: Child Name, Birthdate, Age, Barangay, Child Development Center, Teacher / Class, Status, Parent / Guardian) and [ReportsGeneration.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/ReportsGeneration.jsx) to use unique `id` as React `keyField` for both screen rendering and CSV/PDF export.
  - Fixed `cls?.cdcs` leftover in [AdminManageUsers.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/AdminManageUsers.jsx).

### Item 4 — Teacher: Student-Targeted Announcements
- **Causes Found:**
  1. `TeacherDashboard.jsx` wrote `message` & `created_by` into `public.announcements` (nonexistent columns — schema uses `body`, `author_id`, `class_id`, `cdc_id`).
  2. Fallback `[TEACHER_ANNOUNCEMENT]` materials saved the child's `students.id`, while `StudentDashboard.jsx:isAnnForMe` compared `target_student_id === currentUserId` (parent `auth.uid()`) and compared child names against `profile.full_name` (parent's name).
  3. `public.announcements` lacked a `target_student_id` column and student-scoped RLS/notification resolution.
- **What Changed:**
  - Added `target_type` (`'class' | 'student' | 'cdc' | 'all'`) and `target_student_id` (`REFERENCES students(id)`), defensive `ADD COLUMN IF NOT EXISTS` for `author_id`, `body`, `published_at`, `created_at`, `cdc_id`, `class_id` (plus safe backfill and `sync_announcements_legacy_columns()` bridging legacy `message` / `created_by` / `author_role` schemas so `42703` does not occur), dropped the conflicting `019` `trg_notify_announcement_posted` trigger, strict Teacher/Parent/Admin RLS (`announcements_admin_all`, `announcements_teacher_own`, `announcements_parent_select`), and targeted `trg_notify_announcement_created()` resolving confirmed `student_parents` + opt-in email in [046_client_fixes_batch.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/046_client_fixes_batch.sql).
  - Updated [TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx) (`loadAnnouncements`, `postAnnouncement`, `deleteAnnouncement`) and [StudentDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/StudentDashboard.jsx) (`loadAnnouncements`, Home `Teacher Announcements` card, Announcements tab) to read/write `public.announcements` cleanly with `"For <Child>"` / `"Personal Update for <Child>"` badges.

### Item 5 — Teacher: My Learners Clean Data, Status, Actions & No Reset Password
- **Already Fixed in Codebase Prior to This Batch:**
  - `getTeacherClassRoster` in [learnersService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/learnersService.js) already separates active enrolled children from pending link requests, excludes `profiles WHERE role = 'student'`, and dedupes by `student.id`.
  - Reset Password UI/handlers (`issuePasswordReset`, `parentResetModal`) were already removed from [TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx) and blocked (`403`) in [supabase/functions/admin-reset-password/index.ts](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/functions/admin-reset-password/index.ts), while Admin `Manage Users` password reset remains untouched.
- **What Remained Wrong & Fixed Now:**
  - Stopped writing `||META:` and `||CODE:` into contact fields across [learnersService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/learnersService.js) (`packLearnerContactMeta`, `recordRegisteredLearner`, `saveTeacherRegistrationCode`, `updateParentApprovalStatus`, `upsertSingleAssessmentInSupabase`).
  - Added safe idempotent data migration in [046_client_fixes_batch.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/046_client_fixes_batch.sql) splitting existing `||META:` / `||CODE:` rows on `public.learners`, `public.teachers`, and `public.profiles` into clean phone numbers + structured columns while preserving raw values in `legacy_contact_backup`.
  - Updated [TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx) My Learners table: sticky first column (`CHILD / LEARNER NAME`), derived status pill from real `approval_status` + `enrollment_status`, clean phone or `"No contact number"` muted text, guardian names only under child's name, and an accessible `44px` **Actions** menu (`View Details`, `Assess ECCD`, `Withdraw / Transfer`).

### Item 6 & Item 7 — Birthdate Collection, Server Validation, Birthdate Correction & Shared Age Helper (`src/lib/age.js`)
- **Causes Found:**
  - `ParentOnboarding.jsx`, `TeacherDashboard.jsx` (Create Parent modal), and `create-parent/index.ts` still used `child_age` (`'3-3.11'` / `'4-4.11'`) dropdowns instead of real birthdate inputs.
  - Multiple ad-hoc age calculators existed (`ChildRecordsManagement.jsx` `new Date(bday)`, `TeacherReportSheet.jsx` hardcoded fallback `'3 to 3.11 years'`, `ageBrackets.js` separate parser), causing mismatches or wrong fallback ages.
- **What Changed:**
  - Created [src/lib/age.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/age.js) (`computeChildAge`, `formatAgeLabel`, `formatAgeLongLabel`, `formatBirthdateDisplay`, `parsePlainIsoDate`, `MIN_CHILD_BIRTHDATE`, `getTodayLocalIso`) using plain local calendar dates (no UTC shift), handling leap day (Feb 29), birthdays today, future/invalid dates (`"Birthdate needed"`), and Pre-K (3y0m–4y11m) eligibility notices. Re-wired [src/lib/ageBrackets.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/ageBrackets.js) to use it.
  - Updated [ParentOnboarding.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ParentOnboarding.jsx), [TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx) (Create Parent modal + My Learners + Pending Requests + Details modal), [supabase/functions/create-parent/index.ts](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/functions/create-parent/index.ts), [TeacherReportSheet.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/teacher/TeacherReportSheet.jsx), [TeacherChildDevelopment.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/teacher/TeacherChildDevelopment.jsx), [EnrolleePopulation.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/EnrolleePopulation.jsx), [ChildRecordsManagement.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/ChildRecordsManagement.jsx), and [StudentDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/StudentDashboard.jsx).
  - Added **Edit / Add Birthdate** flow on parent `My Child` calling `parent_update_child_birthdate` (`046`), which validates dates server-side (`compute_child_age_months`), updates `students.birthdate`, logs `child_birthdate_corrected` via `log_event` (IDs only), and notifies the teacher (`create_notification` + opt-in email).
  - Added **Needs Review** badge & filter toggle in Admin `EnrolleePopulation` (`roster`) and `ChildRecordsManagement` for children with missing, impossible, future, or out-of-range birthdates.

### Item 8 — Consistency Sweep Results
- **`.catch(` on `supabase.*` calls fixed:** `curriculumService.js` (7 instances), `MswdOverview.jsx` (2 instances), `DaycareCenterMonitoring.jsx` (1), `ProgramMonitoring.jsx` (1), `curriculumData.js` (1), `TeacherDashboard.jsx` (3), `AdminDashboard.jsx` (1), `StudentDashboard.jsx` (1), `SignUp.jsx` (`.then/.finally`), `EmailAction.jsx` (1).
- **Remaining `.catch(` in `src/` (verified genuine Promises, NOT PostgREST):** `AdminManageUsers.jsx` (`navigator.clipboard.writeText`), `CurriculumGuides.jsx:121` (`fetchCurriculumAssignmentTargets` async fn), `MswdOverview.jsx:94` (`fetchAdminProgressSummary` async fn), `TeacherSubmissionsCheckingPanel.jsx:76` (`getSignedPrivateFileUrl` async fn), `Loader.jsx` (`player.play`), `templateExport.js` (`res.text`).
- **Ambiguous embed / renamed-table fixes:** Fixed `teachers -> profiles` embeds in `curriculumService.js` and `MswdOverview.jsx`; fixed remaining `cdcs?.name` lookups in `curriculumData.js:1091`, `learnersService.js:389`, `AdminDashboard.jsx:215`, `AdminManageUsers.jsx:231`.
- **Remaining `||META:` / `child_age` occurrences:** Zero writes anywhere in `src/`. Only defensive legacy stripping (`split('||META:')[0]`) remains on read paths.

---

## Decisions for You
1. **Do guides auto-assign on save?** Implemented **No**: saving a guide saves it unassigned (`Not assigned to any teacher yet`) and asks whether to assign immediately. Changeable easily if you ever prefer a default class/CDC assignment.
2. **Announcement target options:** Implemented **Whole Class** (`target_type = 'class'`) and **Specific Child** (`target_type = 'student'`, which resolves that child's confirmed `student_parents` recipients cleanly).
3. **Age display format:** Used `"4 yrs 2 mos"` (and `"8 mos"` under 1 year) in compact tables/cards, `"4 years, 2 months"` beside birthdate inputs, and `"Birthdate needed"` when invalid/missing.
4. **Out-of-range children (< 3 yrs or >= 5 yrs):** Parent self-linking & birthdate correction show a plain-language notice and guide parents to their Day Care Center / MSWDO office, while existing/legacy DB records outside range are preserved (not guessed or deleted) and flagged in Admin **Needs Review**.

---

## How I Can Check It Myself
1. **Create a guide with no file and save:** Log in as Admin -> *Curriculum Guides* -> `+ Add Curriculum Guide` -> fill Title, Level, School Year, Description (leave *Guide File (PDF/DOCX, optional)* blank) -> **Save**. Confirm it saves without `.catch is not a function` or relationship errors, appears immediately in the list with *"Not assigned to any teacher yet"*, updates *Curriculum Guide Files (n)*, and shows no broken Open button.
2. **Assign guide to one teacher (read-only):** Open *Assign / Details* on that guide -> select 1 approved Teacher -> **Assign Selected**. Confirm notification + opt-in email enqueue fire. Sign in as that Teacher -> *Assigned Topics* -> confirm the guide appears (read-only, no edit/delete buttons, no broken file link) and sign in as a different unassigned Teacher -> confirm the guide does NOT appear.
3. **Admin enrollment report shows children only:** As Admin -> *Reports* -> *Class Enrollment Report*. Confirm each child appears once (`Child Name`, `Birthdate`, `Age`, `Barangay`, `Child Development Center`, `Teacher / Class`, `Status`, secondary `Parent / Guardian`), parents never appear as separate rows, and CSV/PDF export matches table counts.
4. **Student-targeted teacher announcement:** As Teacher -> *Announcements* -> choose `Specific Student: <Child A>` -> post. Sign in as `<Child A>`'s parent -> confirm it appears in *Teacher Announcements* on Home & *Announcements* tab with `"Personal Update for <Child A>"` and notification. Sign in as `<Child B>`'s parent in the same class -> confirm `<Child B>` does NOT see `<Child A>`'s personal announcement.
5. **Teacher My Learners clean data & actions:** As Teacher -> *My Learners* -> confirm clean phone numbers (or `"No contact number"`), zero `||META:` JSON strings, pending requests separated above active enrolled children, one row per child, sticky name column + usable **Actions** menu without cut-off text, and zero `"Reset password"` buttons.
6. **Parent birthdate & live age + correction:** In Parent onboarding (`ParentOnboarding`) or Teacher *Create Parent Account*, pick a child birthdate -> confirm read-only live age (e.g. `"4 years, 2 months"`) updates immediately, out-of-range dates show clear guidance, and editing a child's birthdate in Parent *My Child* saves cleanly and notifies the teacher.
7. **Age consistency & Admin Needs Review:** Compare a child's computed age on Parent Home/My Child, Teacher My Learners/Details/ECCD, and Admin Enrollee Register/Reports. Confirm a child with a missing/invalid/out-of-range birthdate displays `"Birthdate needed"` (or review badge) and appears when toggling **Needs Review** in *Enrollee Population -> Enrolled Students Register* or *Child Records*.

---

## Rollout Summary

### Packages Added
- **None.**

### Files Changed / Added
- Added [src/lib/age.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/age.js)
- Added [supabase/migrations/046_client_fixes_batch.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/046_client_fixes_batch.sql)
- Added [docs/CLIENT_FIXES_BATCH.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/CLIENT_FIXES_BATCH.md)
- Modified [src/lib/ageBrackets.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/ageBrackets.js)
- Modified [src/lib/curriculumService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/curriculumService.js)
- Modified [src/lib/curriculumData.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/curriculumData.js)
- Modified [src/lib/learnersService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/learnersService.js)
- Modified [src/lib/reportRegistry.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/reportRegistry.js)
- Modified [src/components/admin/CurriculumGuides.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/CurriculumGuides.jsx)
- Modified [src/components/admin/MswdOverview.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/MswdOverview.jsx)
- Modified [src/components/admin/DaycareCenterMonitoring.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/DaycareCenterMonitoring.jsx)
- Modified [src/components/admin/ProgramMonitoring.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/ProgramMonitoring.jsx)
- Modified [src/components/admin/ReportsGeneration.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/ReportsGeneration.jsx)
- Modified [src/components/admin/EnrolleePopulation.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/EnrolleePopulation.jsx)
- Modified [src/components/admin/ChildRecordsManagement.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/ChildRecordsManagement.jsx)
- Modified [src/components/admin/AdminManageUsers.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/AdminManageUsers.jsx)
- Modified [src/components/teacher/TeacherAssignedCurriculumPanel.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/teacher/TeacherAssignedCurriculumPanel.jsx)
- Modified [src/components/teacher/TeacherReportSheet.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/teacher/TeacherReportSheet.jsx)
- Modified [src/components/teacher/TeacherChildDevelopment.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/teacher/TeacherChildDevelopment.jsx)
- Modified [src/components/ParentOnboarding.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ParentOnboarding.jsx)
- Modified [src/pages/AdminDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AdminDashboard.jsx)
- Modified [src/pages/TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx)
- Modified [src/pages/StudentDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/StudentDashboard.jsx)
- Modified [src/pages/SignUp.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/SignUp.jsx)
- Modified [src/pages/EmailAction.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/EmailAction.jsx)
- Modified [supabase/functions/create-parent/index.ts](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/functions/create-parent/index.ts)

### Migrations to Run in Order
> **IMPORTANT BACKUP STEP BEFORE `046`:** Migration `046` performs a one-time data migration splitting legacy `||META:` and `||CODE:` contact strings into clean structured columns (and stores raw values into `legacy_contact_backup`). **Back up your Supabase database / export a snapshot before running `046`.**

1. [supabase/migrations/044_curriculum_to_progress_flow.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/044_curriculum_to_progress_flow.sql) (if not yet applied)
2. [supabase/migrations/045_invite_flows_and_learners_audit_fixes.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/045_invite_flows_and_learners_audit_fixes.sql) (if not yet applied)
3. [supabase/migrations/046_client_fixes_batch.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/046_client_fixes_batch.sql) *(data migration included — back up first)*

### Edge Functions to Deploy
- `npx supabase functions deploy create-parent` *(plus `admin-invite` and `teacher-register` from `045` batch if not yet deployed)*

### Manual Steps in Order
1. Take a database backup / snapshot in Supabase Dashboard.
2. Run migrations `044`, `045`, and `046` in Supabase SQL Editor in that exact order.
3. Deploy updated Edge Functions (`create-parent`, plus `admin-invite` and `teacher-register` if not yet deployed).
4. Rebuild (`npm run build`) and deploy the frontend Vite bundle.
5. Verify everything works using *How I Can Check It Myself* above. Once confirmed in production, `legacy_contact_backup` columns can be dropped later if desired.

### What Could Not Be Checked Live
- Live SQL execution of migrations `044`, `045`, and `046` against Supabase Postgres (SQL was not applied).
- Live Edge Function HTTP execution (`create-parent`, `admin-invite`, `teacher-register`) and live Brevo email dispatch.
- Live browser end-to-end UI interactions across Admin, Teacher, and Parent sessions (verified statically via code review and production Vite build).
