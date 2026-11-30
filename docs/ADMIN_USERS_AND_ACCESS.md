# EarlyLearn Hub — Admin, Users, Access & Recovery Guide

**Date:** 2026-11-30  
**Scope:** Single `admin` role, invite-only admin onboarding, teacher self-registration & approval, scoped password resets, and unified Manage Users tab.

---

## 1. Roles & Route Matrix

EarlyLearn Hub uses **three** server-trusted roles in JWT `app_metadata.role` (`src/lib/roles.js`):

| Role | `app_metadata.role` | Canonical Route | Access Summary |
| --- | --- | --- | --- |
| **MSWD Administrator** | `admin` | `/admin-dashboard` | Full municipal oversight, Manage Users (Teachers, Parents, Admins), Teacher Approvals, Admin Invites, Audit Logs, Curriculum, CDCs, Reports. |
| **Day Care Teacher** | `teacher` (`teacher_status = 'approved'`) | `/teacher-dashboard` | Scoped to assigned `cdc_id` & `classes`: learners, ECCD assessments, submissions, announcements, scoped parent password resets. Non-approved teachers (`pending`/`rejected`/`suspended`) see only a status screen and have zero data access in RLS. |
| **Parent / Learner** | `student` | `/student-dashboard` | Scoped to own child via `student_parents`. Must be approved by assigned teacher. |

Legacy routes `/manage-users` and `/manage-teachers` redirect to `/admin-dashboard?tab=users`.

---

## 2. Password Reset & Provisioning Scope Matrix

| Actor | Target: `admin` | Target: `teacher` | Target: `student` (Parent) | Target: Self |
| --- | --- | --- | --- | --- |
| **Admin (`admin`)** | **Forbidden (403)** — Admins recover via email reset link on `/login` | **Allowed** (one-time server-generated code, 60-min expiry, reason required) | **Allowed** (one-time server-generated code, 60-min expiry, reason required) | **Forbidden (403)** |
| **Teacher (`teacher`)** | **Forbidden (403)** | **Forbidden (403)** | **Allowed ONLY for own approved parents** (via `student_parents` → `enrollments` → `classes.teacher_id`) | **Forbidden (403)** |
| **Parent (`student`)** | **Forbidden (403)** | **Forbidden (403)** | **Forbidden (403)** | Self-service only (if real email) |

### Reset Guarantees (`admin-reset-password` Edge Function)
- **No actor-chosen passwords:** Server generates a 12-char CSPRNG one-time secret (`crypto.getRandomValues`), returned **once**, never stored in DB or `localStorage`.
- **60-minute expiry & forced change:** Sets `must_change_password: true` and `temp_password_expires_at` in `app_metadata`. Cleared server-side by `complete-password-change` Edge Function after the user sets their own password on `/login`.
- **Session revocation:** Calls `auth.admin.signOut(targetUserId, 'global')` immediately.
- **Rate limits:** Max 10 resets/hour per actor; max 3 resets/hour per target.
- **Audit & Notification:** Logs `password_reset` (without secret) to `audit.logs` and creates an in-app notification in `public.notifications`.

---

## 3. Admin Onboarding, Safeguards & Break-Glass Recovery

- **First-Admin Bootstrap (Manual):**
  ```bash
  SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... ADMIN_EMAIL=admin@manolofortich.gov.ph ADMIN_NAME="MSWDO Admin" node scripts/bootstrap-first-admin.mjs
  ```
- **Subsequent Admins (Invite-Only):**
  1. Existing active admin opens **Manage Users → Admins → Invite Admin** (`admin-invite` Edge Function, `action: 'issue'`).
  2. Invited colleague opens `/admin-invite?code=...`, enters a **real, non-synthetic email** (not `@earlylearn.ph`) and sets their own password.
- **Safeguards (Enforced in DB Trigger `trg_guard_admin_self_and_last_admin` & `admin-account-action`):**
  - Admins cannot change their own role or deactivate themselves.
  - The last active admin cannot be deactivated, demoted, or deleted.
  - Every admin creation, deactivation, and reactivation is logged to `audit.logs` and notifies all other active admins.
- **Break-Glass Recovery:** If all admins lose access, the project owner uses the **Supabase Dashboard → Authentication → Users** (or SQL Editor with service role) to send a recovery email or update `raw_app_meta_data` / `public.profiles.is_active`.

---

## 4. Teacher Self-Registration & Approval Flow

1. Prospective teacher visits `/teacher-signup` (linked from `/login`), selects their Day Care Center (`list_public_cdcs` RPC), uploads optional proof of appointment (`teacher-proofs` private bucket), accepts privacy consent, and sets their own password (`teacher-register` Edge Function).
2. Account is created with `app_metadata = { role: 'teacher', teacher_status: 'pending' }` and `teachers.status = 'pending'`.
3. Signing in while `pending`, `rejected`, or `suspended` shows only the status screen in `ProtectedRoute.jsx`; `current_teacher_cdc_id()` returns `NULL` in RLS so zero CDC/student data is accessible.
4. MSWD Admin opens **Manage Users → Teachers**, reviews proof, confirms CDC, and clicks **Approve**, **Reject** (reason required), or **Suspend** (`teacher-approval` Edge Function). Approval generates the teacher's parent registration code and ensures a `classes` row exists.

---

## 5. How I Can Check It Myself

- **As Admin:**
  1. Sign in → open **Manage Users** → verify 3 segments (**Teachers**, **Parents**, **Admins**) and pending badge on Teachers.
  2. Approve/reject a pending teacher → verify `classes` row and `registration_code` are created and teacher receives a notification.
  3. Issue an **Admin Invite** → open `/admin-invite?code=...` in an incognito window → confirm `@earlylearn.ph` is rejected and a real email succeeds.
  4. Verify you **cannot** deactivate yourself or the last active admin, and **no** Reset Password button appears on Admins.
- **As Teacher:**
  1. Register at `/teacher-signup` → sign in → confirm you see **Pending MSWDO Approval** and cannot access `/teacher-dashboard`.
  2. Once approved, sign in → open **Learners** → click **Reset Password** on an approved parent → enter a reason → confirm a 12-char one-time code is shown once and `localStorage` has no `earlylearn_parent_credentials`.
- **As Parent:**
  1. Sign in with the one-time code → set a new personal password → confirm you land on `/student-dashboard` without a redirect loop, and the old password no longer works.

---

## 6. Conflicts with `CLEANUP_REPORT.md` / `USE_CASE_STATUS.md` (For Your Decision)

1. **`localStorage` fallback caches (`src/lib/curriculumData.js`, `src/lib/learnersService.js`):** Flagged in `CLEANUP_REPORT.md` & `USE_CASE_STATUS.md`. Credential caches (`earlylearn_parent_credentials`, `LOCAL_TEACHER_CREDS_KEY`) have been removed; non-credential demo/offline caches remain for your decision.
2. **Teacher Self-Registration & Admin Invite Flows:** Added beyond the original 15 use cases in `USE_CASE_STATUS.md` to eliminate admin-chosen passwords and support MSWDO governance.
3. **Unified Manage Users Tab:** Replaces separate `ManageTeachers.jsx` and `ManageUsers.jsx` views (`AdminDashboard.jsx` now routes both `/manage-teachers` and `/manage-users` to `?tab=users`).
