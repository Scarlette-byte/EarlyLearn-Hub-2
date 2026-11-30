# EarlyLearn Hub — Password Reset & Provisioning Security Evaluation

**Date:** 2026-11-30  
**Scope:** Evaluation only (no app code, migrations, or data modified).  
**Context Reviewed:** [docs/CLEANUP_REPORT.md](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/docs/CLEANUP_REPORT.md), `src/`, `supabase/functions/`, `supabase/migrations/`. *(Note: `EARLYLEARN_HUB_CONTEXT.md` was not present in the repository root.)*

---

## Executive Answer: Is Current Practice Appropriate?

**No.** While EarlyLearn Hub genuinely needs an **assisted account-recovery route** (many parents and Day Care Teachers use phone-based synthetic emails like `09123456789@earlylearn.ph` or Teacher IDs rather than real email inboxes), the **current implementation is not good security practice** and has several critical flaws:

1. **Actors choose or see reusable passwords:** Admins and teachers can type custom passwords or generate weak `Math.random()` passwords in the browser, see them on screen, and copy them without any expiry or single-use guarantee.
2. **Plaintext password storage in database & `localStorage`:** Creating a parent account (`createParentAccountByTeacher`) writes the plaintext password into **`localStorage`** (`earlylearn_parent_credentials`) and **`public.materials`** (`[PARENT_CREDENTIAL_SYNC] ...`). Legacy sync readers also look for plaintext passwords in `public.teachers.contact_number` (`||PASS:` / `||META:`) and `public.materials`.
3. **Broken forced-password-change loop:** `admin-reset-password` sets `app_metadata.must_change_password = true`, which `ProtectedRoute.jsx` enforces—but `Login.jsx` only calls `supabase.auth.updateUser({ password })` (which cannot modify `app_metadata`) and updates `public.teachers`. A non-teacher or any user with `app_metadata.must_change_password = true` cannot clear their own `app_metadata` flag.
4. **No server-side target-role or scope checks:** Any `admin` can call `admin-reset-password` with *any* `userId` or `email`—including a `superadmin`, another `admin`, or any `student`—with no hierarchy or barangay/CDC scope check.
5. **No session revocation, no user notification, and no reset audit event:** An admin can silently reset a user's password, log in as them to read child/ECCD data, and leave existing sessions active with no `password_reset` entry in `audit.logs` and no entry in `public.notifications`.
6. **Broken "Forgot password?" promise:** `Login.jsx` tells parents to ask their assigned Day Care Teacher for a password reset, but teachers have **no UI or server permission** to reset an existing parent's password.

---

## 1. Complete Map of Password-Setting, Reset, and Viewing Paths

*(Confirmed: there are **no bulk password actions** anywhere in `src/` or `supabase/functions/`.)*

| Path | Who Can Do It | Who Is Affected | What Actor Chooses or Sees | How Delivered to User | Forced Change at 1st Login? | Logged (`audit.logs`)? | User Notified? | Sessions Revoked? | Server-Side Auth Check (Role & Scope) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **1. Reset Teacher Password**<br>([ManageTeachers.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/ManageTeachers.jsx#L347-L384) → [teacherAuthService.js](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/teacherAuthService.js#L124-L161) → [admin-reset-password](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/supabase/functions/admin-reset-password/index.ts#L1-L150)) | `admin`, `superadmin` | Any user (UI targets `teachers`, Edge Function accepts any `userId`/`email`) | Actor types any password (min 6 in UI, min 8 in Edge Function) or clicks Generate (`Math.random()`, 9 chars); sees plaintext in modal & Copy button | Out-of-band manual copy/share by admin | `must_change_password: true` set on `app_metadata` & `teachers`, **but `Login.jsx` cannot clear `app_metadata`** | **Partial/Indirect:** Only `teachers.must_change_password` update triggers `trg_audit_teachers`; no `password_reset` event | **No** | **No** | Checks caller is `admin` or `superadmin` via JWT `app_metadata`. **No target-role, hierarchy, or CDC/barangay scope check.** |
| **2. Reset User Password**<br>([ManageUsers.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/ManageUsers.jsx#L312-L384) → `admin-reset-password`) | `admin`, `superadmin` | UI shows button for `isCurrent \|\| u.role === 'teacher'`; Edge Function allows **any** user | Actor types password (validated by `passwordPolicy.js`) or clicks `buildRandomPassword()` (`Math.random()`, 10 chars); sees plaintext + Copy button | Out-of-band manual copy/share by admin | `true` for other users (`adminSetTeacherPassword`); `false` for self (`supabase.auth.updateUser`) | **No** explicit `password_reset` event (only `teachers` trigger if target is in `teachers`) | **No** | **No** | Same as Path 1: caller role checked; **no target-role protection** (admin could call endpoint for a superadmin). |
| **3. Admin Create Teacher**<br>([ManageTeachers.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/ManageTeachers.jsx#L222-L290) & [ManageUsers.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/ManageUsers.jsx#L481-L500) → `adminSetTeacherPassword`) | `admin`, `superadmin` | New `teacher` | Actor enters or generates password (`Math.random()`); sees plaintext in credentials modal + Copy button | Out-of-band manual copy/share | `must_change_password: true` passed to `admin-reset-password` | **No** (and fails with `404 Target user not found` if Auth user wasn't pre-created) | **No** | N/A (new account) | Edge Function checks caller is `admin`/`superadmin`, but only calls `getUserById`/`updateUserById` (does **not** call `createUser`). |
| **4. Superadmin Create Admin**<br>([ManageUsers.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/ManageUsers.jsx#L159-L210) → [create-admin](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/supabase/functions/create-admin/index.ts#L1-L164)) | `superadmin` only | New `admin` | Actor enters or generates password (`buildRandomPassword()`, `Math.random()`, 10 chars); sees plaintext + Copy button | Out-of-band manual copy/share | **No** (`must_change_password` not set) | **Partial:** `profiles` insert triggers `trg_audit_profiles`; no `app_event` | **No** | N/A | Checks `callerRole === 'superadmin' \|\| is_superadmin === true` via `app_metadata`. Edge Function only enforces `password.length >= 6`. |
| **5. Teacher Create Parent/Learner**<br>([TeacherDashboard.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx#L2975-L3025) → [learnersService.js](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/learnersService.js#L709-L820) → `supabaseSecondaryAuth.auth.signUp`) | `teacher` | New `student` (parent) | Actor enters or generates password (`Math.random()`, 8 chars, no symbols); sees plaintext in modal + Copy button | Out-of-band manual copy/share | **No** (`must_change_password` not set) | **Partial:** `profiles` & `students` triggers fire, **not** password creation | **No** | N/A | **Client-side `signUp` only** (anon key). Relies on Supabase public signup; no server-side teacher-to-CDC scope check on creation. |
| **6. Admin Create Parent/Learner**<br>([ManageUsers.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/ManageUsers.jsx#L500-L521) → `createParentAccountByTeacher`) | `admin`, `superadmin` | New `student` (parent) | Same as Path 5 (`buildRandomPassword()`, 10 chars) | Out-of-band manual copy/share | **No** | Same as Path 5 | **No** | N/A | Same as Path 5 (client-side `signUp`). |
| **7. Self-Service "Forgot Password?"**<br>([Login.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/Login.jsx#L1102-L1124)) | Anyone on `/login` | Parents, Teachers | Static help text only; no reset action | N/A | N/A | N/A | N/A | N/A | N/A (Claims teachers can reset parent passwords, which is currently false). |
| **8. Forced Password Change**<br>([Login.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/Login.jsx#L396-L460) & [ProtectedRoute.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ProtectedRoute.jsx#L75-L91)) | Account owner | Any user with `must_change_password = true` | User enters new password (validated by `passwordPolicy.js`) | Self-service on `/login` | Clears `teachers.must_change_password` only; **leaves `app_metadata.must_change_password = true`** | **Partial:** `teachers` update triggers `trg_audit_teachers`; no `password_change` event | **No** | **No** | `supabase.auth.updateUser` checks own session; cannot update `app_metadata`. |
| **9. Plaintext Credential Sync**<br>([teacherAuthService.js](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/teacherAuthService.js#L170-L388)) | Anyone with `localStorage` or `materials` / `teachers` read access | Parents (active write) & Teachers (legacy read) | `saveParentSyncedCredential` writes `temporary_password` in plaintext; `getTeacherSyncedCredential` reads `\|\|PASS:`, `\|\|META:`, `materials`, `localStorage` | Stored persistently in DB & browser | N/A | **No** | **No** | N/A | `materials` RLS allows admins all, teachers per-CDC, parents enrolled (`class_id = null` rows may be blocked or exposed depending on policy). |

---

## 2. Evaluation Against OWASP & NIST SP 800-63B Good Practice

| Control | Standard (OWASP / NIST SP 800-63B) | Current State in EarlyLearn Hub |
| --- | --- | --- |
| **Secret knowledge** | Nobody other than the user should know their long-term password. | **Fail.** Admins/teachers choose or view passwords. Where `must_change_password` fails to clear `app_metadata` or isn't set (admins, parents), the actor knows the permanent password. |
| **Single-use, short-lived reset secret** | Resets must use a cryptographically random, single-use, short-lived secret (OTP/link/temp password) that forces immediate change. | **Fail.** No expiry on reset passwords. `create-admin` and `createParentAccountByTeacher` do not force change at first login. |
| **User notification & session revocation** | Notify the user on password change/reset and invalidate all active sessions/refresh tokens. | **Fail.** `notifications` table exists ([008_notifications_and_triggers.sql](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/008_notifications_and_triggers.sql)) but is never called. `admin-reset-password` never revokes active sessions. |
| **No plaintext storage / single reveal** | Never store plaintext passwords; show a generated secret at most once. | **Critical Fail.** `saveParentSyncedCredential` persists plaintext `temporary_password` in `localStorage` and `public.materials`. |
| **Strong randomness** | Use CSPRNG (`crypto.getRandomValues`) for generated secrets. | **Fail in UI.** [passwordPolicy.js](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/passwordPolicy.js#L269-L300) has `generateStrongPassword()` using `crypto.getRandomValues`, **but none of the UI pages call it**—`ManageTeachers.jsx`, `ManageUsers.jsx`, and `TeacherDashboard.jsx` all use `Math.random()`. |
| **Rate limiting & lockout abuse** | Rate-limit reset requests per actor and per target; avoid DoS lockout. | **Fail.** No rate limiting in `admin-reset-password` or `create-admin`. |
| **Account enumeration & consistent messages** | Do not reveal whether an identifier exists to unauthenticated callers; return consistent responses. | **Fail.** `admin-reset-password` returns `404 Target user not found.` Unauthenticated helpers (`lookup_teacher_login_email`, `resolveParentForLogin`, `getTeacherSyncedCredential`) allow identifier/record probing. |
| **Privacy & Accountability** | Prevent silent impersonation; log who reset whom, when, and why. | **Critical Fail.** An `admin` can reset *any* user's password (including a `superadmin` or a parent), log in as them, and read child/ECCD/submission data with **no `password_reset` audit event** in `audit.logs` and **no notification** to the victim. |

---

## 3. Real-World Constraints & Realistic Recovery Options

EarlyLearn Hub serves **Manolo Fortich MSWDO**, **Day Care Teachers**, and **Parents/Guardians** in rural/semi-urban barangays:
- **Synthetic emails:** Many parents and teachers have no email inbox and authenticate with `<mobile>@earlylearn.ph` or `<teacher_id>@earlylearn.ph`.
- **Low technical skill & shared/low-end devices:** Multi-step authenticator apps or complex email flows will lock users out.
- **Operational reality:** MSWDO Admins and Day Care Teachers *must* have an assisted recovery path when a parent or teacher forgets their password.

### Evaluation of Realistic Recovery Options

1. **Admin/Teacher-Issued One-Time Temporary Credential (Recommended Primary Fallback for Non-Email Users)**
   - *How it works:* Server generates a CSPRNG one-time code/password, hashes it into Supabase Auth, sets a short expiry (e.g., 30 minutes for resets; 24 hours for new account onboarding), forces change on first login, revokes old sessions, logs the reason, and displays the code **once** to the verified actor to hand over in person or by phone/SMS.
   - *Trade-off:* Requires an in-person or verified phone interaction, but works 100% offline-friendly for users without email or SMS budget.
2. **Email Recovery Link (`resetPasswordForEmail` / `generateLink`) (Recommended Where Real Email Exists)**
   - *How it works:* Only enabled when the account has a real, non-`@earlylearn.ph` email address.
   - *Trade-off:* Zero admin visibility into any secret, self-service; unusable for synthetic `@earlylearn.ph` accounts.
3. **SMS OTP (Optional Future Enhancement)**
   - *How it works:* Send a 6–8 digit one-time code to the registered PH mobile number via an SMS provider (e.g., Semaphore/Twilio) from an Edge Function.
   - *Trade-off:* Best UX for phone-only parents without involving teachers, but requires recurring SMS budget and gateway integration.
4. **Mandatory Pre-Reset Identity Verification & Reason (Required Guardrail)**
   - Before an Admin or Teacher may trigger a reset, the UI/API should require:
     - **Verification check:** Actor confirms at least 2 known details with the requester (e.g., child's full name + barangay/CDC + registered phone number or birth age bracket).
     - **Mandatory reason:** Selected/typed reason (e.g., `"Forgot password — verified in person at CDC"`) stored in `audit.logs`.

---

## 4. Verdicts Per Path & Recommended Target Design

### Verdicts Per Existing Path

| Path | Verdict | Reason & Smallest Safe Design |
| --- | --- | --- |
| **1 & 2. `admin-reset-password` (ManageTeachers / ManageUsers)** | **CHANGE** | Enforce target-role & scope rules, generate temp password **server-side** via `crypto.getRandomValues`, set expiry, revoke all existing sessions, log `password_reset` to `audit.logs`, notify user, and return temp password **once**. |
| **3. Admin Create Teacher via `adminSetTeacherPassword`** | **CHANGE** | Split into a dedicated `create-teacher` (or `provision-user`) Edge Function that calls `auth.admin.createUser`, sets `must_change_password: true` + 24h onboarding expiry, and returns a server-generated temp password once. |
| **4. `create-admin` Edge Function** | **CHANGE** | Enforce `PASSWORD_MIN_LENGTH = 8` (currently `6`), set `must_change_password: true` on `app_metadata`, generate temp password server-side, and write an `audit.logs` event. |
| **5 & 6. `createParentAccountByTeacher` (TeacherDashboard / ManageUsers)** | **CHANGE** | Move creation to a server-side Edge Function (`create-parent`) that verifies the caller is a `teacher` (scoped to their own CDC) or `admin`/`superadmin`, generates a one-time temp password server-side with `must_change_password: true`, and **stops calling `saveParentSyncedCredential`**. |
| **7. Login "Forgot Password?" Help Box** | **CHANGE** | Add self-service email reset for real-email accounts, and give Teachers a scoped "Reset Parent Password" action so the help text is actually true. |
| **8. Forced Password Change (`Login.jsx` + `ProtectedRoute.jsx`)** | **CHANGE** | Add an authenticated Edge Function (e.g., `complete-password-change`) that verifies the user updated their password and clears `app_metadata.must_change_password = false` + `teachers.must_change_password = false` + `profiles.must_change_password = false`. |
| **9. `saveParentSyncedCredential` / `getTeacherSyncedCredential` / `getParentSyncedCredential`** | **REMOVE** | Plaintext credential storage in `localStorage`, `public.materials`, and `teachers.contact_number` is a severe security leak. Remove all writes/reads and purge existing `[PARENT_CREDENTIAL_SYNC]` / `[TEACHER_CREDENTIAL_SYNC]` rows. |

### Recommended Target Design

#### Role & Scope Matrix (Who Can Reset Whom)
| Actor | `superadmin` | `admin` | `teacher` | `student` (Parent) |
| --- | --- | --- | --- | --- |
| **Superadmin** | Own account only (self-service) | Yes (any admin) | Yes (any teacher) | Yes (any parent) |
| **Admin (MSWDO)** | **No** (403 Forbidden) | **No** (403 Forbidden; own account via self-service only) | Yes (any teacher in municipality) | Yes (any parent in municipality) |
| **Teacher** | **No** | **No** | Own account only (self-service) | **Yes — scoped strictly to learners/parents in their own `cdc_id` / assigned class** |
| **Parent (`student`)** | **No** | **No** | **No** | Own account only (self-service / email recovery if non-synthetic email) |

#### Core Mechanics
- **What the actor sees:** Never chooses or sees a permanent password. Clicks **"Issue Temporary Reset Code"** (after entering verification confirmation + reason); the Edge Function generates a 12-character CSPRNG secret (`crypto.getRandomValues`), displays it **once** in a non-persisted modal, and never stores it in plaintext.
- **Expiry:** Store `temp_password_expires_at` (e.g., `now + 60 minutes` for resets, `now + 24 hours` for new account onboarding) in `app_metadata`. Reject login or force re-issue if expired.
- **Forced change on first login:** `app_metadata.must_change_password = true` enforced by `ProtectedRoute.jsx` and cleared **only** by a server-side `complete-password-change` Edge Function after the user sets a personal password.
- **Session revocation:** Edge Function calls `supabaseAdmin.auth.admin.signOut(targetUserId, 'global')` immediately upon reset.
- **Audit log:** Edge Function inserts an `audit.logs` row (`event_type: 'password_reset'`, `actor_uid`, `actor_role`, `metadata: { target_user_id, target_role, reason, verified_by }`)—never logging the secret.
- **User notification:** Edge Function calls `public.create_notification(targetUserId, 'password_reset', ...)` so the user sees an alert on next login (and sends email if non-synthetic).
- **Rate limits:** Enforce per-actor (e.g., max 10 resets/hour) and per-target (e.g., max 3 resets/hour) cooldowns in the Edge Function.

#### Summary of Required Changes
- **Edge Functions:** Harden `admin-reset-password` (scope matrix, server-side CSPRNG, expiry, session revocation, audit log, notification, rate limit); update `create-admin` (min 8 chars, `must_change_password: true`, audit log); add `create-teacher`, `create-parent`, and `complete-password-change`.
- **RLS & DB:** Remove/purge `[PARENT_CREDENTIAL_SYNC]` and `[TEACHER_CREDENTIAL_SYNC]` rows from `public.materials` and `||PASS:` from `public.teachers`; add `password_reset_rate_limits` or audit query index; ensure `profiles.must_change_password` stays synced.
- **UI:** Remove `Math.random()` generators (`ManageTeachers.jsx`, `ManageUsers.jsx`, `TeacherDashboard.jsx`); remove manual password input on resets; add verification + reason fields to reset modal; add scoped "Reset Parent Password" button in `TeacherDashboard.jsx`; update `Login.jsx` to call `complete-password-change`.
- **Tests:** Add unit/integration tests for Edge Function role/scope rejection (e.g., Admin cannot reset Superadmin; Teacher cannot reset Parent from another CDC), forced-change clearing `app_metadata`, session revocation, and absence of plaintext credentials in `localStorage` and `materials`.

---

## 5. Plaintext or Reversible Password Storage & Leaks

| Finding | Location | Severity |
| --- | --- | --- |
| **Plaintext parent passwords written to `public.materials`** (`[PARENT_CREDENTIAL_SYNC] <email>` with `temporary_password` in `content_text` JSON) | [teacherAuthService.js](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/teacherAuthService.js#L272-L329) | **Critical** |
| **Plaintext parent passwords written to `localStorage`** (`earlylearn_parent_credentials`) | [teacherAuthService.js](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/teacherAuthService.js#L288-L296) | **High** |
| **Legacy plaintext teacher password readers** (`localStorage` `LOCAL_TEACHER_CREDS_KEY`, `teachers.contact_number` `\|\|PASS:` / `\|\|META:`, `materials` `[TEACHER_CREDENTIAL_SYNC]%`) | [teacherAuthService.js](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/teacherAuthService.js#L170-L265) | **High** |
| **Clipboard & `select-all` plaintext exposure** on every create/reset modal without auto-clear or expiry warning | [ManageTeachers.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/ManageTeachers.jsx#L1016-L1080), [ManageUsers.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/ManageUsers.jsx#L1212-L1251), [TeacherDashboard.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx#L4240-L4294) | **Medium** |

---

## 6. How I Can Check It Myself

1. **Test Teacher Password Reset & Forced-Change Loop (Admin + Teacher in two browser windows):**
   - **Window A (Admin):** Sign in as Admin → open **Manage Teachers** → click **Password** on a teacher → click **Save Password** → note you can type/see the exact password and copy it.
   - **Window B (Teacher, already signed in before reset):** Refresh the page or navigate between tabs—**observe the open session survives** (sessions are not revoked). Sign out, check **Notifications** (none received).
   - **Window B (Teacher, signing in with reset password):** Sign in with the new password → you are prompted to set a new password. Submit it and check whether `ProtectedRoute.jsx` redirects back to `/login` (because `app_metadata.must_change_password` remains `true`!).
2. **Test Parent Account Creation Plaintext Leak (Teacher):**
   - Sign in as Teacher → **Learners** → **Create Parent Account** → submit.
   - Open Browser DevTools → **Application → Local Storage** → inspect `earlylearn_parent_credentials` (the plaintext `temporary_password` is visible).
   - In Supabase Dashboard → **Table Editor → `materials`**, filter `title` ilike `[PARENT_CREDENTIAL_SYNC]%` (the JSON with `temporary_password` is stored in `content_text`).
3. **Test Missing Audit Log & Missing Teacher→Parent Reset:**
   - On `/login`, click **Forgot password?** → it tells parents to ask their Day Care Teacher. Sign in as a Teacher and look for a "Reset Password" button on an existing parent—none exists.
   - Check Supabase `audit.logs` after an Admin resets a password: there is **no `password_reset` event row**.
4. **Test Superadmin / Admin Scope Gap:**
   - In `ManageUsers.jsx`, notice the **Password** button only appears for `Current User` or `teacher`, yet calling `supabase.functions.invoke('admin-reset-password', { body: { userId: '<admin-or-superadmin-uuid>', newPassword: 'TestPassword123!' } })` from an Admin session succeeds unless blocked server-side.

---

## 7. Prioritized Fix List (Paste-Back Prompt)

```text
Implement the password-reset and credential-provisioning hardening from docs/PASSWORD_RESET_EVAL.md in priority order without breaking existing login flows:

P0 (Critical Security & Correctness):
1. Remove plaintext password storage: delete saveParentSyncedCredential and getTeacherSyncedCredential/getParentSyncedCredential writes/reads in src/lib/teacherAuthService.js and src/lib/learnersService.js, and add a migration to purge [PARENT_CREDENTIAL_SYNC] and [TEACHER_CREDENTIAL_SYNC] rows from public.materials.
2. Fix the forced-password-change loop: create a `complete-password-change` Edge Function that clears `app_metadata.must_change_password`, `profiles.must_change_password`, and `teachers.must_change_password` after password update, and call it from src/pages/Login.jsx.
3. Harden `supabase/functions/admin-reset-password/index.ts`:
   - Enforce scope matrix (Admin cannot reset Superadmin or other Admins; Teacher can reset only Parents in their own CDC/class; nobody resets self here).
   - Generate the temporary password server-side using crypto.getRandomValues (remove caller-chosen passwords for resets) and return it once.
   - Set `temp_password_expires_at` in `app_metadata` (60 min for resets) and enforce expiry on login.
   - Revoke all active sessions (`auth.admin.signOut(targetUserId, 'global')`).
   - Require `reason` and `verification_confirmed`, write a `password_reset` row to `audit.logs`, and call `public.create_notification` for the target user.

P1 (Provisioning & UI Consistency):
4. Replace client-side `Math.random()` password generators in ManageTeachers.jsx, ManageUsers.jsx, and TeacherDashboard.jsx with `generateStrongPassword()` from src/lib/passwordPolicy.js (or server-side generation).
5. Create server-side `create-teacher` and `create-parent` Edge Functions (enforcing role/CDC scope and setting `must_change_password: true` + 24h expiry), and update `create-admin` to require min 8 chars, set `must_change_password: true`, and log an audit event.
6. Add a scoped "Reset Parent Password" action in TeacherDashboard.jsx (with identity-verification prompt + reason) so the "Forgot password?" message on Login.jsx is accurate, and offer self-service email recovery for non-synthetic emails.

P2 (Rate Limiting & Verification):
7. Add per-actor and per-target rate limiting to reset Edge Functions.
8. Add automated tests covering role/scope authorization, forced-change clearing `app_metadata`, session revocation, and zero plaintext leaks in localStorage/materials.
```
