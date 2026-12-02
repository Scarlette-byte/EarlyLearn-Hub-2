# Fix Report: Teacher Dashboard (Registration Code & Activity Monitoring)

## 1. Regenerating Class Registration Code Made Learners Disappear

- **Root Cause:**
  In `src/pages/TeacherDashboard.jsx`, `handleRegenerateTeacherCode()` updates `teachers.registration_code` in Supabase. That DB update triggers a Supabase Realtime event (`earlylearn_realtime_sync`), which called `loadMyLearners()`. `loadMyLearners()` sets `setLearnersLoading(true)`, and the UI conditionally hid the entire roster (`{!learnersLoading && (...)}`), causing all learners to vanish until the refetch finished.
- **Fix:**
  - Updated `TeacherDashboard.jsx` so the loading message only renders on initial load when `myLearners.length === 0` (`learnersLoading && myLearners.length === 0`), keeping the existing roster visible on screen during background refetches.
  - Updated the `handleRegenerateTeacherCode()` confirmation dialog message to explicitly state: *"Your old code will stop working for new parent sign-ups only. Your existing class roster and already linked parents are not affected."*
- **How I can check it myself:**
  1. **Role:** Teacher -> go to **My Learners** (`/teacher/learners`).
  2. **Action:** Click **New Code** and confirm **Generate New Code**.
  3. **Expected Result:** The new code appears immediately, the existing learner roster stays visible on screen without disappearing or flashing blank, and already linked parents remain unaffected.

---

## 2. Activity Monitoring Action Buttons Redesign

- **Root Cause:**
  Row actions in Activity Monitoring rendered multiple inline buttons side-by-side, causing visual clutter and wrapping on narrower viewports.
- **Fix:**
  - Created shared component `src/components/ui/ActionOverflowMenu.jsx` rendering at most **one primary action button** per row with all secondary actions inside a `...` overflow menu, consistent button variants, and no text overflow.
- **How I can check it myself:**
  1. **Role:** Teacher (`/teacher/submissions`) or Admin (`/admin/monitoring`).
  2. **Action:** Inspect the **Actions** column on desktop and mobile (< 768px).
  3. **Expected Result:** Each row shows at most one primary action button and a clean `...` overflow menu for secondary actions, with no button wrapping or text overflow.
