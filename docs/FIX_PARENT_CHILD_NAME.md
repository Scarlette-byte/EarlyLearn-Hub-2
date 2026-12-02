# Fix: Parent Dashboard Showing Parent's Name Instead of Child's Name

## 1. Root Cause
In `src/pages/StudentDashboard.jsx`:
- `greetingName` was computed directly from `profile?.full_name`, which is the **parent's** `profiles` row (`full_name`), not the child's `students` record.
- `fetchStudentDashboardSummary(currentUserId)` was called with `currentUserId` (the parent's `auth.uid()`) instead of the linked `student_id` from `student_parents -> students`.
- `greetingName` was then reused across the header/greeting, learner card, submissions, progress, announcements, and report titles.

## 2. Fix
- **Shared Helper ([src/lib/childNameHelper.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/childNameHelper.js)):** Added `getChildDisplayName(student, fallback = 'Your child')` which builds the child's name strictly from `students` (`first_name`, `middle_name`, `last_name`) and never falls back to the parent's profile, plus `fetchLinkedChildrenForParent(parentId)` to query `student_parents -> students -> enrollments`.
- **Parent Dashboard & Child Switcher ([src/pages/StudentDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/StudentDashboard.jsx)):**
  - Resolves linked children via `fetchLinkedChildrenForParent(currentUserId)`.
  - Persists the selected child in the URL (`?child=<student_id>`) and renders a child switcher when a parent has more than one linked child (hidden for a single child).
  - Passes `selectedChild?.id` to `fetchStudentDashboardSummary(...)` and derives `greetingName` from `getChildDisplayName(selectedChild, 'Your child')`.
  - Shows `"Your child's record isn't linked yet. Please contact your teacher or MSWDO."` when no child is linked.
- **Diagnostics & Data Repair:**
  - [supabase/diagnostics/child_names.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/child_names.sql) (read-only) lists parents whose linked student's name equals the parent's profile name, and parents with no linked student.
  - [supabase/migrations/030_repair_parent_child_names.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/030_repair_parent_child_names.sql) idempotently repairs student names from `auth.users.raw_user_meta_data ->> 'child_name'` (no deletes) and logs `MANUAL_FOLLOWUP` notices for any row that cannot be repaired automatically.

## 3. How I Can Check It Myself
1. Log in as a parent with **one child**: confirm the child's name appears on the parent dashboard (greeting, learner card, progress, submissions, announcements) and no child switcher is shown.
2. Log in as a parent with **two children**: confirm the child switcher appears, switching updates the URL (`?child=...`), refreshing preserves the selected child, and all cards/lists follow the selected child.
3. Confirm the same child name appears in the Teacher roster and Admin Manage Users.
