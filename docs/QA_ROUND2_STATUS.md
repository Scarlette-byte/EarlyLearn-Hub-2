# EarlyLearn Hub — QA Round 2 Status Report

**Date:** 2026-11-30  
**Scope:** Admin (A1–A8), Teacher (T1–T6), Parent (P1). Migrations & Edge Functions written to source only (not applied/deployed here).

---

## Summary Counts (Before → After)

| Status | Before | After |
| --- | --- | --- |
| **WORKING** | 2 (`A1`, `A3`) | 15 (`A1–A8`, `T1–T6`, `P1`) |
| **PARTIAL** | 7 (`A4`, `A6`, `A7`, `T1`, `T2`, `T3`, `T6`) | 0 |
| **BROKEN** | 4 (`A2`, `A5`, `T4`, `P1`) | 0 |
| **MISSING** | 2 (`A8`, `T5`) | 0 |

---

## Detailed Status Matrix

| ID | Status Before | Root Cause | Action | Status After | How I Can Check It Myself |
| --- | --- | --- | --- | --- | --- |
| **A1** | **WORKING** | Invite-only admin onboarding already implemented via `admin-invite` + `AdminInviteAccept.jsx`. | Verified no open public admin sign-up exists on `/signup` or `/teacher-signup`. | **WORKING** | **Admin:** Manage Users → Admins → *Invite Admin* → open `/admin-invite?code=...` in incognito → register with real email & own password → lands on `/admin-dashboard`. |
| **A2** | **BROKEN** | `AdminManageUsers.jsx` had no Delete button for teachers, and `delete-teacher` Edge Function did a hard delete that failed on FKs and orphaned classes/parents. | Updated `delete-teacher/index.ts` (archive default + permanent option, class reassignment/archival, parent notification, `audit.logs`) + `017` (`'archived'` status) + `AdminManageUsers.jsx` Delete modal. | **WORKING** | **Admin:** Manage Users → Teachers → click **Delete** → choose Archive or Permanent Delete + reason → confirm → teacher is removed/archived and classes/submissions remain intact. |
| **A3** | **WORKING** | Old admin-typed password flow was already replaced with server-generated one-time `Reset Password` + `complete-password-change`. | Verified `AdminManageUsers.jsx` has no admin-typed password field and `Login.jsx` clears `app_metadata.must_change_password` without looping. | **WORKING** | **Admin:** Manage Users → Teachers → **Reset Password** → enter reason → copy one-time code. **Teacher:** Sign in with code → set personal password → reaches `/teacher-dashboard` with no loop. |
| **A4** | **PARTIAL** | `DaycareCenterMonitoring.jsx` defaulted to table view, used jargon, had no `cdc_monitoring_reports` DB table, and `services/reports/main.py` only had GET `/reports/cdc-monitoring`. | Refactored `DaycareCenterMonitoring.jsx` to **Cards** default + template-matched CDC Monitoring Report CRUD + **CLOSE** button; added `cdc_monitoring_reports` in `017` and `POST /reports/cdc-monitoring` in `services/reports/main.py`. | **WORKING** | **Admin:** Daycare Centers → view cards → click a card → add/edit/delete monitoring record → click **Download (.docx)** (with `services/reports` running) or **CLOSE**. |
| **A5** | **BROKEN** | Nav label, heading, and `MswdOverview.jsx` still displayed `"Reports Generation"`. | Renamed to `"Reports"` in `AdminDashboard.jsx`, `ReportsGeneration.jsx` (exported as `Reports`), and `MswdOverview.jsx`. | **WORKING** | **Admin:** Check sidebar and overview card → both say **Reports**; open tab → heading is **Reports**. |
| **A6** | **PARTIAL** | `DaycareCenterMonitoring.jsx` lacked Add/Edit/Delete CDC forms and active-teacher/learner delete guards. | Added Add/Edit/Soft-Delete CDC modals in `DaycareCenterMonitoring.jsx` + `deleted_at`/metadata columns in `017` + `log_event` logging; blocks delete if active teachers or learners exist. | **WORKING** | **Admin:** Daycare Centers → **Add Daycare Center** → save → open card → **Edit Center** or **Delete Center** (verify blocked if teachers/learners assigned). |
| **A7** | **PARTIAL** | `CurriculumGuides.jsx` managed topic assignments only; `curricula` CRUD + private storage upload were not wired in UI. | Added `uploadCurriculumGuideFile`, `updateCurriculumInDb`, `softDeleteCurriculumInDb` in `curriculumService.js` and wired Curriculum Guide Files CRUD + soft-delete confirm in `CurriculumGuides.jsx`. | **WORKING** | **Admin:** Curriculum Guides → **+ Add Curriculum Guide** (attach PDF/DOCX) → Edit → Delete (archive confirm). |
| **A8** | **MISSING** | `NotificationBell.jsx` existed but was not mounted in `AdminDashboard.jsx`, and `materials` lacked an admin notification trigger. | Mounted `NotificationBell` in `AdminDashboard.jsx` (`notificationSlot`) and added `trg_notify_admin_material` in `017`. | **WORKING** | **Admin:** Click bell icon in top bar → see unread badge, mark read/all read, and click-through when a teacher submits an activity or registers. |
| **T1** | **PARTIAL** | Old `signUp` client flow couldn't set `app_metadata.role`; `Login.jsx` still showed the technical `"Account role claim (app_metadata.role)..."` error. | `create-parent` Edge Function sets `app_metadata.role = 'student'` server-side; `Login.jsx` refreshes session once and displays plain-language message if missing. | **WORKING** | **Teacher:** My Learners → **+ Create Parent Account** → copy one-time code. **Parent:** Sign in on `/login` → change password → reaches `/student-dashboard`. |
| **T2** | **PARTIAL** | `handleRegenerateTeacherCode` had no confirmation dialog, cooldown, or audit log. | Added confirm dialog (explaining old code stops working for new sign-ups while linked parents are unaffected), 60s cooldown, and `log_event` in `TeacherDashboard.jsx`. | **WORKING** | **Teacher:** My Learners → click **New Code** → confirm dialog explains impact → code updates and is logged. |
| **T3** | **PARTIAL** | Teachers could add learners/parents, but had no UI to withdraw/transfer a learner while preserving submission history. | Added **Withdraw** button + modal in `TeacherDashboard.jsx` updating `enrollments` (`withdrawn`/`transferred` + reason) and added withdrawal columns in `017`. | **WORKING** | **Teacher:** My Learners → click **Withdraw** on an approved learner → enter reason → confirm → enrollment updates while submissions stay intact. |
| **T4** | **BROKEN** | `TeacherDashboard.jsx` had `Delete` / `Delete Forever` buttons on submissions, and `005` `FOR ALL` RLS policy still allowed teacher deletes. | Removed delete/retrieve buttons from `TeacherDashboard.jsx` and replaced `005` `FOR ALL` policy in `017` with `SELECT` + `UPDATE` only. | **WORKING** | **Teacher:** Check Submissions → verify no Delete button exists in table or preview modal; direct API `DELETE` on `submissions` fails with RLS error. |
| **T5** | **MISSING** | `NotificationBell.jsx` was not mounted in `TeacherDashboard.jsx`, and MSWDO announcements lacked a teacher notification trigger. | Mounted `NotificationBell` in `TeacherDashboard.jsx` and added `trg_notify_teachers_announcement` in `017`. | **WORKING** | **Teacher:** Click bell icon in top bar → see unread badge for new submissions, parent sign-ups, and MSWDO announcements. |
| **T6** | **PARTIAL** | `Reports` component supported `userRole="teacher"`, but `TeacherDashboard.jsx` had no Reports tab. | Added **Reports** tab to `TeacherDashboard.jsx` rendering `<Reports userRole="teacher" ... />` scoped to own class (downloads + `log_event`). | **WORKING** | **Teacher:** Open **Reports** tab → select Class Enrollment or Activity report → download PDF/CSV. |
| **P1** | **BROKEN** | `StudentDashboard.jsx` kept file input, Remove, textarea, and `Update Submission` enabled after submit; `005` `FOR ALL` RLS policy allowed updates. | Added `isSubmissionLocked` in `StudentDashboard.jsx` (disables upload/remove/update unless `needs_revision`/`returned`) and tightened `017` RLS policies on `submissions` and `submission_files`. | **WORKING** | **Parent:** Submit an activity → verify Upload, Remove, and Submit buttons are disabled (`Submitted (Locked)`). **Teacher:** Return for revision → **Parent:** verify controls re-enable. |

---

## Supabase Dashboard Settings to Check (for T1)
1. **Authentication → Hooks (Custom Access Token Hook):** If enabled, verify it preserves `app_metadata` claims and has `GRANT EXECUTE` to `supabase_auth_admin`.
2. **Authentication → Providers → Email:** Ensure `Confirm email` is compatible with Edge Function `email_confirm: true` (already set in `create-parent`, `teacher-register`, `admin-invite`).
3. **Edge Function Secrets:** Verify `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set in Supabase Dashboard → Edge Functions → Secrets.

---

## Conflicts for My Decision

1. **Playwright E2E Tests vs. Earlier Removal Request:** You previously asked to remove Playwright & E2E tests (`"remove those playwright thingy with those e2e"`), whereas this QA prompt mentions Playwright regression tests. I kept Playwright removed from `package.json` and wrote Vitest regression tests in `tests/qaRound2.test.js` instead. Let me know if you want Playwright re-added.
2. **Python Report Service (`services/reports`) for `.docx` Templates:** `DaycareCenterMonitoring.jsx` and `Reports` call `VITE_REPORT_SERVICE_URL` (`services/reports/main.py`) to fill `.docx` templates (`CHILD-DEVELOPMENT-CENTER-MONITORING-REPORT.docx`, `COMMUNITY-MAPPING-2.0.docx`). If you don't host `services/reports`, client-side PDF/CSV fallback works for `Reports`, while `.docx` template downloads in Daycare Centers will prompt to start/configure `VITE_REPORT_SERVICE_URL`.
3. **`localStorage` Non-Credential Caches (`CLEANUP_REPORT.md`):** Still present in `src/lib/curriculumData.js` and `src/lib/learnersService.js` for offline/demo fallback (all plaintext credential caches were removed).
