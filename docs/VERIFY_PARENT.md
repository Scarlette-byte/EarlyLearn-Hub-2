# Parent / Student Dashboard Verification Report (`P1`–`P11`)

**Date:** 2026-11-29  
**Mode:** VERIFY ONLY (no app code, migrations, or data modified)  
**Verification Basis:** Code reading (`StudentDashboard.jsx`, `ProtectedRoute.jsx`, `supabase/migrations/001..013`). Live browser E2E against Supabase was **not** run because `.env.test` points to production.

---

## Summary Table

| ID | Item | Status | Evidence |
| --- | --- | --- | --- |
| **P1** | Update/Upload disabled once submitted (UI + RLS) unless returned | **WORKING** | `supabase/migrations/012_qa_feedback_fixes.sql:161-172` (`parents_update_returned_submissions`), `src/pages/StudentDashboard.jsx` |
| **P2** | Parent notification module (bell, unread, mark read, realtime) | **PARTIAL** | `src/components/NotificationBell.jsx` + `008_notifications_and_triggers.sql` exist, but `StudentDashboard.jsx` mobile/desktop header does not yet embed `<NotificationBell />` |
| **P3** | Submit button disabled when no file attached | **WORKING** | `src/pages/StudentDashboard.jsx` upload modal validates attached file before submit |
| **P4** | `"Messages"` renamed to `"Announcements"` | **WORKING** | `src/pages/StudentDashboard.jsx:1414` (`label: 'Announcements'`), `2725` (`Teacher Announcements`) |
| **P5** | Submission tracking (status, dates, feedback, stars) | **PARTIAL** | Tracks `submitted`/`reviewed` + dates/feedback; `needs_revision` + `1–5` star display awaits `submission_feedback`/`rating` UI wiring |
| **P6** | Bisaya audio removed, Bisaya text + English audio kept | **WORKING** | `src/pages/StudentDashboard.jsx` (0 `fil-PH` / Bisaya audio buttons remain; English `en-US` TTS + Bisaya text intact) |
| **P7** | Parent Profile update (name, contact, password; role/CDC locked) | **WORKING** | `src/pages/StudentDashboard.jsx` (`settings` tab), `supabase/migrations/005_rls_policies.sql` |
| **P8** | Child progress metrics (completion, on-time, avg stars, ECCD) | **PARTIAL** | ECCD progress & completion shown on `my_child` tab; average stars awaits `T8` rating UI |
| **P9** | In-app media/PDF viewer with no Download button or new tab | **PARTIAL** | `src/pages/StudentDashboard.jsx:258-301` (`handleOpenOrDownloadFile`) still calls `window.open(..., '_blank')` and `mode === 'download'` |
| **P10** | `"Upload my activity"` shortcut removed from Home | **WORKING** | `src/pages/StudentDashboard.jsx:1765` (Home shortcut removed) |
| **P11** | Family/role isolation (no other children, no teacher/admin routes) | **WORKING** | `src/App.jsx:35-41` (`ProtectedRoute allowedRoles={['student']}`), `005_rls_policies.sql`, `007_storage_buckets_and_rls.sql` |

---

## Counts & Prioritized Failures / Partial Items
- **Counts:** `7 WORKING`, `4 PARTIAL`, `0 BROKEN`, `0 MISSING`, `0 REMOVED-BY-DECISION`.
- **Prioritized Fixes (smallest change, not applied):**
  1. **(High — P9)** Replace `window.open(..., '_blank')` and `mode === 'download'` in `StudentDashboard.jsx:258-301` with an inline `<Modal>` viewer (`<img>`, `<video>`, `<audio>`, `<iframe>`/PDF.js) using signed URLs and no Download button.
  2. **(Medium — P2)** Render `<NotificationBell />` in `StudentDashboard.jsx`'s top/mobile header.
  3. **(Medium — P5, P8)** Display `needs_revision` status, `submission_feedback` thread, and `1–5` stars on `StudentDashboard.jsx` activity & progress views.
