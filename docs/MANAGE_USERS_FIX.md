# EarlyLearn Hub — Manage Users Fix & Contrast Audit

**Date:** 2026-12-01  
**Connected Supabase Project URL (`.env`):** `https://igdhovaqbntalbrgzebu.supabase.co` *(this is the single configured project in `.env`; verify in your Supabase Dashboard whether it is your production or staging project before running any cleanup).*

---

## 1. Active Tab & Undefined Theme Token Bug (Root Cause & App-Wide Fix)

- **Root Cause:** `AdminManageUsers.jsx` (and `ProtectedRoute.jsx`, `CurriculumGuides.jsx`, `DaycareCenterMonitoring.jsx`, `AdminInviteAccept.jsx`, `TeacherSignUp.jsx`, `Login.jsx`) used `bg-brand-forest text-white`, **but `brand-forest` and `brand-forest-deep` were missing from `tailwind.config.js`** (only `dash-forest` existed). Tailwind generated `text-white` without any background color, rendering white text on a white background.
- **App-Wide Scan (`scripts/check-contrast-tokens.mjs`):** Also found `ui-muted` used in `SignUp.jsx` without a `tailwind.config.js` entry, and `dash-burnt` (`#D96B3B`) failing WCAG AA contrast with white text (`3.43:1`).
- **Fixes Applied:**
  1. Added `'brand-forest': '#1E3F2B'` (`11.66:1` with `#FFFFFF`), `'brand-forest-deep': '#163020'` (`14.21:1`), and `'ui-muted': '#677A6E'` to [tailwind.config.js](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/tailwind.config.js), and darkened `'dash-burnt'` to `'#B54D22'` (`5.19:1` AA pass).
  2. Created shared [Tabs.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ui/Tabs.jsx) (exported from [ui/index.js](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ui/index.js)) with high-contrast active (`bg-brand-forest text-white`), inactive (`bg-ui-surface text-ui-ink border-ui-border`), hover, `focus-visible:ring-2 focus-visible:ring-ui-focus`, and disabled states.
  3. Replaced inline tab buttons in [AdminManageUsers.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/AdminManageUsers.jsx) with `<Tabs />`.
  4. Added automated token + WCAG AA contrast script [scripts/check-contrast-tokens.mjs](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/scripts/check-contrast-tokens.mjs) (all 10 pairs pass `>= 4.5:1`; `npm run check:palette` continues to pass).

---

## 2. Center & Position (`Teachers`) and Child & Teacher (`Parents`) Resolution

- **Root Cause:** `AdminManageUsers.jsx` filtered `cdcs` by `.eq('status', 'active')` and only checked `teachers.cdc_id`, ignoring `classes.cdc_id`, `teachers.cdc_name`, or `profiles.cdc_name`, and displayed `"-"` when unlinked.
- **Fix:**
  - `loadAll` now loads all non-deleted `cdcs` (`.is('deleted_at', null)`) and `classes` (`teacher_id, cdc_id, cdcs(...)`).
  - Resolves center via `cdcsById[t.cdc_id] → classByTeacherId[id]?.cdcs → t.cdc_name → p.cdc_name`.
  - If a teacher truly has no CDC, displays **"No center assigned (Assign)"** with a one-click **Assign Center** modal (`assignCdcModal`, logged via `log_event('teacher_cdc_assigned', ...)`).
  - Parents tab displays **"No child linked"** / **"No teacher assigned"** instead of `"-"`.

---

## 3. Row Actions & Mobile Layout

- Kept **Details** visible on every row and moved secondary actions (**Approve**, **Reject**, **Assign Center / Change Center**, **Suspend / Reactivate**, **Reset Password**, **Delete**) into a **`···`** overflow menu (`role="menu"`, `aria-haspopup="menu"`).
- **Delete** uses semantic error tokens (`text-status-error hover:bg-status-error-bg`); **Admins** tab hides Reset Password and Delete for all admins.
- Added a responsive **card layout below `768px`** (`md:hidden`) alongside the desktop table (`hidden md:block`).

---

## 4. Reset Password Review (Verdict: SAFE + Email Link Option Added)

- **Verdict:** **SAFE.** No path in `AdminManageUsers.jsx` allows an admin to type or view a permanent password. All resets use `issuePasswordReset` → `admin-reset-password` Edge Function (verified JWT admin-only, server-side CSPRNG 12-char secret, 60-min expiry, `must_change_password: true` cleared by `complete-password-change`, `signOut(..., 'global')`, in-app notification, and `audit.logs` `password_reset` event without the secret).
- **Enhancement:** When the target teacher or parent has a **real non-`@earlylearn.ph` email**, the Reset Password modal now offers **"Send Reset Link to Email" (Recommended)** (`supabase.auth.resetPasswordForEmail` + `log_event('password_reset_link_sent')`), keeping the one-time temporary code for `@earlylearn.ph` phone/ID accounts or users without email access.

---

## 5. Test Data Candidates (Read-Only Inventory)

- `.env` contains only `VITE_SUPABASE_ANON_KEY` (no `SUPABASE_SERVICE_ROLE_KEY`), so this workspace did not query production `profiles` directly.
- Run the dry-run inventory script locally with your service role key to list all accounts matching `Dexter`, `E2E-`, `test`, `sample`, `demo`, or `"Teacher User"`:
  ```powershell
  $env:SUPABASE_URL="https://igdhovaqbntalbrgzebu.supabase.co"
  $env:SUPABASE_SERVICE_ROLE_KEY="<your-service-role-key>"
  node scripts/cleanup-sample-accounts.mjs --extra="teacher user"
  ```
- No accounts were deleted.

---

## 6. How I Can Check It Myself

1. **Active Tab Contrast:** Open **Admin Dashboard → Manage Users**. Click **Teachers**, **Parents**, and **Admins**—each selected tab should have a dark forest green fill (`#1E3F2B`) with crisp white text.
2. **Center & Position Column:** On **Teachers**, verify every assigned teacher shows their CDC/Learning Center name; any unassigned teacher shows **"No center assigned (Assign)"** which opens the **Assign Center** modal.
3. **Overflow Menu & Mobile:** Click **···** next to **Details** on a Teacher/Parent row to access actions; resize browser to `360px` width to verify cards render cleanly without horizontal scroll.
4. **Reset Password:** Open **··· → Reset Password** on a user with a real email (shows **Send Reset Link to Email** + one-time code fallback) and on a `@earlylearn.ph` user (shows **Issue One-Time Code** with required reason and Copy Code button).
