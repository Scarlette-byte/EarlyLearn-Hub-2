# Cross-Dashboard Synchronization & Report History (`docs/FIX_SYNC.md`)

## 1. Entities × Dashboards Matrix

| Entity | Where Written | Admin Reads | Teacher Reads | Parent Reads | Live DB vs. Copy / Disagreement Risk |
| --- | --- | --- | --- | --- | --- |
| **Teachers** | `teacher-register`, `teacher-approval`, `AdminManageUsers`, `TeacherDashboard` | `teachers` + `profiles` | `teachers` + `profiles` | `teachers` (via `classes`) | **Fixed:** `AdminDashboard` previously initialized to static `realTeachersList` (84); now queries live `public.teachers`. |
| **Parents** | `SignUp`, `create-parent`, `AdminManageUsers`, `EnrolleePopulation` | `profiles` + `parents` + `student_parents` | `student_parents` + `profiles` | Own `profiles` + `parents` | **Fixed:** `024` syncs `profiles.full_name` (parent) and `auth.users.raw_app_meta_data.role`. |
| **Learners** | `SignUp` (`sync_parent_signup_to_normalized`), `EnrolleePopulation` (`update_learner_and_guardian`) | `students` + `v_cdc_enrollment_counts` | `students` (CDC/class RLS) | `students` (`student_parents` RLS) | **Fixed:** `023` backfilled legacy `learners` / `||META:` into `students`; shared `ageBrackets.js` + `compute_eccd_age_bracket`. |
| **Enrollments** | `sync_parent_signup_to_normalized`, `022` class backfill | `enrollments` + `v_cdc_enrollment_counts` | `enrollments` (class RLS) | `enrollments` (own child RLS) | **Fixed:** `023` fixed `v_admin_dashboard_summary` / `v_teacher_dashboard_summary` (`status = 'active'`). |
| **Classes** | `022` backfill, `AdminManageUsers` (`Assign Center`) | `classes` | `classes` | `classes` (enrolled) | Live DB (`020` cycle-free RLS). |
| **CDCs** | `DaycareCenterMonitoring`, `006` seed | `cdcs` (`deleted_at IS NULL`) | `cdcs` | `cdcs` | **Fixed:** `AdminDashboard` now counts live `cdcs` instead of static `realCdcsList` (64). |
| **Curriculum Guides & Assignments** | `CurriculumGuides.jsx` (`curriculumService.js`) | `curricula` + `curriculum_guide_assignments` | `curricula` (assigned RLS) | N/A | Live DB + Private Storage (`018` + `020`). |
| **Topics / Activities** | `TeacherDashboard` | `assignments` / `materials` | `assignments` / `materials` | `assignments` / `materials` (enrolled class) | Live DB + `019` triggers. |
| **Submissions & Feedback** | `StudentDashboard`, `TeacherDashboard` | `submissions` | `submissions` + `submission_feedback` | `submissions` + `submission_feedback` | Live DB + `017`/`019` triggers. |
| **Announcements** | `TeacherDashboard`, `AdminDashboard` | `announcements` | `announcements` | `announcements` | Live DB + `019` triggers. |
| **Notifications** | DB triggers (`008`, `019`) + Edge Functions | `notifications` (`NotificationBell`) | `notifications` (`NotificationBell`) | `notifications` (`NotificationBell`) | Live DB + Realtime (`useRealtimeSync` + `NotificationBell`). |
| **Generated Reports** | `ReportsGeneration.jsx` (`logReportExport`) | `generated_reports` (all) | `generated_reports` (own) | N/A | **Fixed:** `025` adds `public.generated_reports` with role-scoped RLS & **Download Again**. |

---

## 2. Live Refresh & Realtime Architecture

- **Shared Query Layer (`src/lib/queryClient.js` + `src/App.jsx`):** `@tanstack/react-query` `QueryClientProvider` with `staleTime: 15_000`, `refetchOnWindowFocus: true`, `refetchOnReconnect: true`, and `placeholderData: (prev) => prev` so lists never blank out while refetching.
- **Single Global Realtime Listener (`src/hooks/useRealtimeSync.js`):** Mounted once in `DashboardLayout.jsx` (Admin & Teacher) and `StudentDashboard.jsx` (Parent), invalidating affected `QUERY_KEYS` and dispatching `earlylearn_realtime_sync` on `postgres_changes` across all 14 key tables, with clean `supabase.removeChannel` on unmount.
- **Tables Enabled in `supabase_realtime` (`025_cross_dashboard_sync_and_reports.sql`):** `teachers`, `students`, `enrollments`, `classes`, `cdcs`, `curricula`, `curriculum_guide_assignments`, `assignments`, `materials`, `submissions`, `submission_feedback`, `announcements`, `notifications`, `generated_reports`.

---

## 3. Create / Update / Delete Reflection Across Dashboards

- **Reflects immediately via DB + Realtime:** CDC create/edit/archive, Curriculum Guide create/assign/unassign/delete, Teacher approval/suspension/CDC assignment, Parent approval/edit/archive/delete, Enrollment updates, Assignments/Materials/Announcements/Submissions/Feedback, Notifications, and Generated Report History.
- **Static by design (no DB table):** `EnrolleePopulation` Subview 1 (`Barangay Census`) and `CurriculumGuides` static DepEd matrix (`curriculumData.js`) are official baseline reference datasets.

---

## 4. How I Can Check It Myself

1. **Cross-Dashboard Live Sync:** Open **Admin (`/admin/overview`)** in Browser A and **Teacher (`/teacher/learners`)** in Browser B. Approve a pending parent as Teacher — within seconds (without F5), Admin's **Registered Children** count and **Enrolled Learners** roster update.
2. **Generated Report History:** As **Teacher**, open **Reports**, export a **Class Enrollment Report** (PDF or CSV). Confirm it appears under **Generated Report History** with **Download Again**, and log in as **Admin** (`/admin/reports`) to confirm Admin sees it too.

### What Could Not Be Checked in Sandbox
- `npm install @tanstack/react-query` could not reach `registry.npmjs.org` inside the offline Windows sandbox (`ENOTFOUND`), so `@tanstack/react-query` must be installed locally before running `npm run build`.
- Live Supabase Realtime events and `025` SQL execution could not be run in the sandbox.
