# Fix Report: Registered Children Count & URL-Based Routing

---

## PART A: Admin Card "Registered Children (3.11 – 4.11 y/o)" Always Shows 0

### 1. End-to-End Trace & Root Causes Identified
The header stat card is rendered by `DashboardLayout.jsx` (`stats[0]`) from `src/pages/AdminDashboard.jsx`. Tracing the value end to end revealed **five** compounding causes:

1. **Legacy/packed learner storage vs. normalized `public.students`:**
   - Parent self-registration (`/signup` -> `SignUp.jsx` -> `recordRegisteredLearner` in `learnersService.js`) wrote registered children only to the legacy `public.learners` table and packed `||META:{...}` inside `profiles.contact_number`, **not** into `public.students`, `public.parents`, `public.student_parents`, or `public.enrollments`. Meanwhile `AdminDashboard.jsx` (`loadLearners`) queried `public.students`.
2. **Loading & query errors collapsed to `0`:**
   - `learners` initialized to `[]`, so while `loadLearners()` was in flight `DashboardLayout` immediately rendered `0` (no loading skeleton on stat cards).
   - Any query error (such as the `classes` RLS recursion prior to `020_rls_recursion_fix.sql` or network failure) was caught and swallowed in `console.warn`, leaving `learners = []` and displaying `0` instead of an `"Unavailable"` state.
3. **Broken status & column names in `010_dashboard_aggregates.sql` (`v_admin_dashboard_summary` / `v_teacher_dashboard_summary`):**
   - Filtered `public.enrollments WHERE status = 'enrolled'` and `status = 'pending'`, whereas `002_students_classes_enrollments.sql` defines `enrollments.status IN ('active', 'transferred', 'completed', 'dropped')` and stores approval on `students.approval_status IN ('pending', 'approved', 'rejected')`. It also referenced `materials.status` and `submissions.material_id` instead of `materials.is_published` and `submissions.assignment_id`.
4. **Unshared / inconsistent age-bracket calculation & label:**
   - `"3.11 – 4.11 y/o"` was shorthand for the two Pre-K brackets (`Pre-K1: 3–3.11 y/o` = 36–47 months, `Pre-K2: 4–4.11 y/o` = 48–59 months), yet `AdminDashboard.jsx` used `learners.length` with a rough `365.25`-day floor calculation while reports and rosters used separate ad-hoc fallbacks.
5. **Audit of all other cards across Overview, Enrollee Population, and Reports:**
   - **Admin Header Card 2 (`Daycare Centers`) & Card 3 (`Child Dev Workers / Teachers`):** Previously initialized to static baseline arrays (`realCdcsList` = 64, `realTeachersList` = 84) without DB loading skeletons or error states. Fixed to query live `public.cdcs` (`deleted_at IS NULL`) and `public.teachers` (`status = 'approved' AND is_active = true`).
   - **`MswdOverview.jsx` (`Barangay Enrollee Population` card):** Previously showed only the hardcoded `"3,041 Total Enrollees (62 CDCs)"` June 22, 2026 baseline census string. Updated to display the live DB registered learner count alongside the labeled baseline census reference.
   - **`EnrolleePopulation.jsx`:** Subview 1 (`Barangay Census`) is the official static municipal baseline census dataset (`enrolleePopulationData.js`, no DB table by design); Subview 2 (`Enrolled Learners`) is live DB records and now displays loading/unavailable states and the shared age-bracket badge.
   - **`ReportsGeneration.jsx` / `reportRegistry.js`:** `Class Enrollment Report` now uses the shared `computeAgeBracket` helper so report rows match dashboard cards.

### 2. Fixes Implemented for Part A
- **Read-only diagnostic SQL:** [supabase/diagnostics/counts.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/counts.sql) (`SELECT` only) reports children per age bracket, `approval_status`, `enrollment_status`, and `school_year`, lists excluded/flagged rows with reasons, and lists any unmigrated `profiles` (`role IN ('student', 'parent')`) missing a `student_parents` link.
- **Migration [023_age_brackets_and_legacy_learners_backfill.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/023_age_brackets_and_legacy_learners_backfill.sql) *(review before running)*:**
  1. Adds `public.compute_eccd_age_bracket(p_birthdate, p_fallback_level)` (`<36m` ITED, `36–47m` Pre-K1, `48–59m` Pre-K2, `>=60m` Kindergarten).
  2. Idempotently backfills legacy `public.learners` and packed `profiles` (`||META:`) into `parents`, `students`, `student_parents`, and `enrollments` (**zero deletes**).
  3. Adds `public.sync_parent_signup_to_normalized(...)` RPC (wired into [SignUp.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/SignUp.jsx)) so new parent sign-ups populate `public.students` immediately.
  4. Recreates `v_admin_dashboard_summary` and `v_teacher_dashboard_summary` (`security_invoker = true`) with accurate column names and `prek_3_to_4_students`.
- **Shared JS helper & distinct states:** Created [src/lib/ageBrackets.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/ageBrackets.js) and updated [DashboardLayout.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/DashboardLayout.jsx) + [AdminDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AdminDashboard.jsx) so stat cards show pulse skeletons while loading and an `"Unavailable"` warning badge on query failure (never `0`), labeled **`Registered Children (Pre-K 3–4.11 y/o)`** with approved/pending subtext.

---

## PART B: URL-Based Routing & Session Restore Across All Roles

### 1. Diagnosis of Previous Navigation
- `App.jsx` mounted single flat routes (`/admin-dashboard`, `/teacher-dashboard`, `/student-dashboard`), while `AdminDashboard`, `TeacherDashboard`, `StudentDashboard`, `AdminManageUsers`, `EnrolleePopulation`, and `CurriculumGuides` held active tabs/segments/filters in `useState` — wiped on every F5 refresh.
- `ProtectedRoute.jsx` redirected unauthenticated visitors to `/login` without saving the requested URL, `Login.jsx` always sent users to the default role root, and `wrong_role` redirects gave no user feedback.

### 2. URL Route Table Implemented ([src/lib/routes.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/routes.js))

- **Admin (`/admin/*`):**
  - `/admin/overview`
  - `/admin/enrollees`, `/admin/enrollees/census`, `/admin/enrollees/learners` (`?barangay=&q=`)
  - `/admin/daycare-centers` (`?cdc=&barangay=&status=&q=` — selected CDC detail view is URL-addressable via `?cdc=<id>`)
  - `/admin/reports` (`?type=&sy=&barangay=&cdc=&class=`)
  - `/admin/activity-monitoring` (`?tab=&layout=&q=&barangay=&level=&status=`)
  - `/admin/curriculum`, `/admin/curriculum/matrix`, `/admin/curriculum/assignments` (`?level=&quarter=&barangay=&q=`)
  - `/admin/users/teachers`, `/admin/users/parents`, `/admin/users/admins` (`?q=&status=&page=`)
  - `/admin/email-log` (`?status=`)
  - `/admin/categories`
- **Teacher (`/teacher/*`):**
  - `/teacher/overview`, `/teacher/assigned-topics`, `/teacher/learners`, `/teacher/child-development`, `/teacher/materials`, `/teacher/announcements`, `/teacher/submissions`, `/teacher/progress`, `/teacher/reports`, `/teacher/profile`
- **Parent (`/parent/*`):**
  - `/parent/home`, `/parent/my-child`, `/parent/activities`, `/parent/resources`, `/parent/messages`, `/parent/settings`
- **Legacy Redirects:** `/admin-dashboard`, `/teacher-dashboard`, `/student-dashboard` (preserving `?tab=...`), `/manage-users`, and `/manage-teachers` redirect cleanly to the new nested URLs.
- **Modals kept out of URL:** Short-lived action/edit modals (Add/Edit Guide, Invite Admin, Delete/Archive confirm, Learner edit form, Email Alerts modal) stay in component state so refreshing doesn't reopen half-filled forms, while Daycare Center inspection (`?cdc=<id>`) is addressable in the URL.
- **Session restore, deep-link return & scroll handling:**
  - `ProtectedRoute.jsx` renders `<LoaderOverlay open />` while verifying the session and JWT `app_metadata` role, preserves `?next=<encoded-path>` when unauthenticated, and shows a friendly notice when redirecting a wrong-role URL.
  - `Login.jsx` validates `next` via `isPathAllowedForRole` and returns the user to their requested deep link after sign-in.
  - `DashboardLayout.jsx` and `StudentDashboard.jsx` reset scroll to top on new tab navigation (`PUSH`/`REPLACE`) and restore scroll position from `sessionStorage` on browser Back/Forward (`POP`).
- **SPA Hosting Config:** [vercel.json](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/vercel.json) (`/(.*) -> /index.html`), [public/_redirects](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/public/_redirects) (`/* /index.html 200`), and [vite.config.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/vite.config.js) (`appType: 'spa'`) ensure deep links never 404. In Vercel Project Settings, confirm **Framework Preset = Vite**, **Root Directory = `.`**, and **Output Directory = `dist`**.

---

## How I Can Check It Myself

1. **Part A — Registered Children Count:**
   - Run [supabase/diagnostics/counts.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/counts.sql) in Supabase SQL Editor to inspect current `students` brackets, exclusions, and unmigrated `profiles`.
   - Review and run [023_age_brackets_and_legacy_learners_backfill.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/023_age_brackets_and_legacy_learners_backfill.sql), then re-run `counts.sql`.
   - Open `/admin/overview`: verify the top card shows a skeleton briefly while loading, then displays the live count for `Registered Children (Pre-K 3–4.11 y/o)` matching `/admin/enrollees/learners` and `/admin/reports?type=class_enrollment`.
2. **Part B — URL Routing & Refresh Persistence:**
   - **Admin:** Open `/admin/users/parents?status=active`, `/admin/curriculum/assignments?level=PRE-K2`, and `/admin/daycare-centers?barangay=Dalirig`, press **F5** on each, and confirm the exact tab, segment, and filters stay active.
   - **Teacher & Parent:** Open `/teacher/submissions` or `/parent/activities`, press **F5**, use **Back / Forward**, and paste the URL into a new tab while logged in.
   - **Role Guard:** While logged in as a **Teacher**, visit `/admin/users/teachers` — confirm you are redirected to `/teacher/overview` with the friendly `"Redirected to Your Dashboard"` notice.
   - **Logged-Out Deep Link:** Log out, open `/admin/curriculum/assignments` directly, sign in as Admin, and confirm you land directly on `/admin/curriculum/assignments`.

### What Could Not Be Checked in Sandbox
- Live SQL execution against Supabase, browser F5/history navigation in a live browser, and `npm run build` (blocked by Vite config timestamp `EPERM` in the Windows sandbox).
