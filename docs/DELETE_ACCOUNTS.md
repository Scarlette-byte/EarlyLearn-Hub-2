# EarlyLearn Hub — Deleting & Archiving Parent and Teacher Accounts

**Date:** 2026-12-01  
**Scope:** Admin > Manage Users (`Teachers` & `Parents` rows and Detail Drawer), unified `delete-teacher` Edge Function, and safe sample-account cleanup script.

---

## 1. Design Summary

- **UI Entry Points (`src/components/admin/AdminManageUsers.jsx`):**
  - **Delete** button on every **Teacher** and **Parent** row, plus **Archive or Delete Account** in the **User Details** drawer.
  - **Admins** segment has **no** Delete button (admins can only deactivate another admin via `admin-account-action`, never delete admins, self, or the last active admin).
  - **Two modes in one modal:**
    1. **Archive (Default, Reversible):** Disables sign-in (`profiles.is_active = false`, `ban_duration = '876000h'`), sets teacher `status = 'archived'`, revokes all active sessions (`auth.admin.signOut(..., 'global')`), and preserves all learner, enrollment, and submission history.
    2. **Delete Permanently:** Shows an explicit list of what will be removed and requires typing the person's exact full name (`confirmName`) before submitting.
- **Server-Side Enforcement (`supabase/functions/delete-teacher/index.ts`):**
  - Verifies caller is an active `admin` via verified JWT `app_metadata.role === 'admin'` and `profiles.is_active === true`.
  - Rejects `admin` targets (`403`), self-targeting (`403`), and missing/mismatched `confirmName` (`400`).
  - **Parent permanent delete:**
    - If a linked child has another guardian in `student_parents`, only unlinks this parent.
    - If this parent is the sole guardian, removes submission files from `student-submissions` Storage, deletes `students` (cascading `enrollments`, `submissions`, `submission_files`, `eccd_assessments`), `consents`, `notifications`, `parents`, `profiles`, and `auth.admin.deleteUser`.
  - **Teacher permanent delete:**
    - Checks for active classes with active learners. If present and neither `reassignToTeacherId` nor `deleteClassData: true` is provided, returns `409 TEACHER_HAS_ACTIVE_LEARNERS`.
    - Supports reassigning classes/assignments/materials/assessments/announcements to another approved teacher OR explicitly deleting class data + `teacher-materials` / `teacher-proofs` Storage files.
    - Notifies affected parents, deletes `teachers`, `profiles`, and `auth.admin.deleteUser`.
  - **Audit & Sessions:** Logs `account_archived` / `account_deleted` to `audit.logs` (who, whom, role, mode, reason; never personal contents) and revokes sessions via `auth.admin.signOut(..., 'global')`.

---

## 2. Sample / Test Account Cleanup Script

Location: `scripts/cleanup-sample-accounts.mjs`

- **Dry-run by default:** Lists candidate accounts matching `Dexter`, `E2E-`, `test`, `sample`, `demo` (plus `--extra=word1,word2`) with role, CDC, linked children, and record counts. Never targets `admin` accounts.
  ```powershell
  $env:SUPABASE_URL="https://igdhovaqbntalbrgzebu.supabase.co"
  $env:SUPABASE_SERVICE_ROLE_KEY="..."
  node scripts/cleanup-sample-accounts.mjs
  ```
- **Execute mode:** Requires `--execute`, prints the target `SUPABASE_URL`, requires typing the exact URL (or `--confirm-url=...`), and accepts `--ids=uuid1,uuid2` allow-list (or interactive `"DELETE"` confirmation).

---

## 3. How I Can Check It Myself

1. **Archive a Parent or Teacher:**
   - Sign in as **Admin** → **Manage Users** → **Parents** (or **Teachers**) → click **Delete** (or open **Details** → **Archive or Delete Account**).
   - Keep **Archive (Recommended)**, enter a reason, click **Archive Account**.
   - **Expected:** Target's active session ends; signing in as that user fails; learner/submission history remains intact; `audit.logs` records `account_archived`.
2. **Permanent Delete of a Parent:**
   - Open **Delete** on a test parent → switch to **Delete Permanently** → verify button is disabled until you type the exact full name → enter reason → **Delete Permanently**.
   - **Expected:** Auth user, `profiles`, `parents`, sole-guardian `students`, `enrollments`, `submissions`, `submission_files`, Storage files, `notifications`, and `consents` are removed; `audit.logs` records `account_deleted`.
3. **Blocked Teacher Delete with Active Learners:**
   - Open **Delete** on an `E2E-` teacher who has active learners → choose **Delete Permanently** without selecting a reassignment teacher or checking "Also permanently delete this teacher's class data".
   - **Expected:** Server returns a clear error blocking deletion until you choose a reassignment teacher or check the explicit class-data deletion box.
4. **Admin / Self / Teacher Guards:**
   - On **Manage Users → Admins**, verify no Delete button appears.
   - Sign in as **Teacher** → verify `/admin-dashboard?tab=users` redirects to `/teacher-dashboard` and calling `delete-teacher` Edge Function returns `403 Forbidden`.
