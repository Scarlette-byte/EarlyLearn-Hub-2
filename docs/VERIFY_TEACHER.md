# Teacher Dashboard Verification Report (`T1`–`T12`)

**Date:** 2026-11-29  
**Mode:** VERIFY ONLY (no app code, migrations, or data modified)  
**Verification Basis:** Code reading (`TeacherDashboard.jsx`, `TeacherUploadModal.jsx`, `TeacherReportSheet.jsx`, `TeacherChildDevelopment.jsx`, `supabase/migrations/001..013`). Live browser E2E against Supabase was **not** run because `.env.test` points to production.

---

## Summary Table

| ID | Item | Status | Evidence |
| --- | --- | --- | --- |
| **T1** | View submission history (per learner/topic) | **WORKING** | `src/pages/TeacherDashboard.jsx` (`submissions` state + `submissionsService.js`) |
| **T2** | Feedback thread + return for resubmission (`submitted`/`needs_revision`/`approved`) | **PARTIAL** | DB schema/RLS ready in `supabase/migrations/012_qa_feedback_fixes.sql:97-152`; UI in `TeacherDashboard.jsx` still uses single-note review instead of `submission_feedback` chat thread |
| **T3** | Track enrolled students in own class/CDC only | **WORKING** | `src/pages/TeacherDashboard.jsx` (`myLearners`), `supabase/migrations/005_rls_policies.sql` |
| **T4** | Submit button disabled when no file attached | **PARTIAL** | `src/components/teacher/TeacherUploadModal.jsx:494` (`disabled={mswdTopicChoices.length === 0}`); missing `!file` check on submit |
| **T5** | Teacher notification module | **WORKING** | `src/pages/TeacherDashboard.jsx:3204` (`NotificationBell`), `supabase/migrations/008_notifications_and_triggers.sql` |
| **T6** | No delete button on submission review (UI + RLS) | **PARTIAL** | RLS delete policy dropped in `012_qa_feedback_fixes.sql:157`; UI in `TeacherDashboard.jsx:2306,2411,5145,5165,5782` still renders `handleDeleteSubmission` buttons |
| **T7** | Password requirements when teacher creates parent account | **PARTIAL** | `src/lib/passwordPolicy.js` exists, `TeacherDashboard.jsx` parent creation needs `PasswordStrengthMeter` + `validatePassword` check |
| **T8** | Star rating (1–5) on child's activity | **PARTIAL** | `rating smallint CHECK (rating BETWEEN 1 AND 5)` added in `012_qa_feedback_fixes.sql:99`; UI star selector not yet wired in `TeacherDashboard.jsx` |
| **T9** | No delete button in Assigned Topics & Tasks | **WORKING** | Delete buttons removed in `TeacherDashboard.jsx` (lines 3720–3895); RLS delete policies dropped in `012_qa_feedback_fixes.sql:158-159` |
| **T10** | Student individual progress report | **WORKING** | `src/components/teacher/TeacherReportSheet.jsx`, `src/lib/reportRegistry.js` |
| **T11** | Class enrollment report | **WORKING** | `src/components/teacher/TeacherReportSheet.jsx`, `src/lib/reportRegistry.js` |
| **T12** | Word templates in teacher reports (downloadable, no print) | **PARTIAL** | `TeacherReportSheet.jsx:222` has `Official Form (.docx)…` selector, but `window.print()` at `TeacherReportSheet.jsx:100` is still present |

---

## Counts & Prioritized Failures / Partial Items
- **Counts:** `5 WORKING`, `7 PARTIAL`, `0 BROKEN`, `0 MISSING`, `0 REMOVED-BY-DECISION`.
- **Prioritized Fixes (smallest change, not applied):**
  1. **(High — T6)** Remove `handleDeleteSubmission` / `handlePermanentDeleteSubmission` buttons from `TeacherDashboard.jsx:5145,5165,5782`.
  2. **(High — T4)** Add `!uploadFile` to the submit button `disabled` condition in `TeacherUploadModal.jsx:494`.
  3. **(Medium — T2, T8)** Wire `submission_feedback` thread and a 1–5 star rating selector into `TeacherDashboard.jsx` submission review modal.
  4. **(Medium — T7)** Add `validatePassword` + `PasswordStrengthMeter` to the teacher's "Create Parent Account" form in `TeacherDashboard.jsx`.
  5. **(Low — T12)** Replace `window.print()` in `TeacherReportSheet.jsx:100` with direct `.docx`/`.pdf` download via `templateExport.js`.
