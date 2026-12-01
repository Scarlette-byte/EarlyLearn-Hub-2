# EarlyLearn Hub — LoaderOverlay & Pop-Up Feedback Report

**Date:** 2026-12-01  
**Scope:** Shared `LoaderOverlay` + `loadingTimings.js` + `FeedbackProvider` across Auth, Admin, Teacher, and Parent flows.

---

## 1. Architecture & Timing Constants

- **Timing Constants ([src/lib/loadingTimings.js](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/loadingTimings.js)):**
  - `ACTION_LOADER_MIN_MS = 2000` (2 seconds minimum for normal actions)
  - `AUTH_LOADER_MIN_MS = 3000` (3 seconds minimum for login, sign-up, forced password change, and logout)
  - `LOADER_SAFETY_TIMEOUT_MS = 30000` (30 seconds safety timeout so the overlay never hangs)
- **`LoaderOverlay` ([src/components/ui/Loader.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ui/Loader.jsx)):**
  - Full-screen soft backdrop (`bg-ui-bg/85 backdrop-blur-xs`) with centered lazy-loaded Lottie three-dot `<Loader size="lg" />`, **no card, no box, no text, no buttons**.
  - Locks body scroll (`document.body.style.overflow = 'hidden'`), `role="status"`, `aria-live="polite"`, `aria-busy="true"`, respects `prefers-reduced-motion` with static dots.
- **Non-Stacking Guarantee ([src/components/ui/FeedbackProvider.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ui/FeedbackProvider.jsx)):**
  - `feedback.withLoader(fn, { minMs })` increments `overlayCount` immediately (blocking double submits) and waits `Math.max(minMs, elapsed)` whether `fn()` succeeds or fails.
  - Centered pop-ups (`error`, `warning`, `info`, `confirm`) render **only when `overlayCount === 0`**, so the overlay and pop-up layers never stack.

---

## 2. What Uses `LoaderOverlay` vs. Pop-Ups vs. Inline

### Uses `LoaderOverlay` (No Success Pop-Up)
- **Login (`Login.jsx`, 3s min):** Sign-in and forced password change show `LoaderOverlay` for at least 3s regardless of outcome (constant-time on failure so timing reveals nothing). On success, navigates directly to the role dashboard (no welcome box). On failure, clears the overlay and shows a centered error pop-up.
- **Sign-Up & Invites (`SignUp.jsx`, `TeacherSignUp.jsx`, `AdminInviteAccept.jsx`, 3s min):** Submit shows `LoaderOverlay`, then advances straight to the confirmation/pending screen (or shows an error pop-up if failed).
- **Logout (`DashboardLayout.jsx`, 3s min):** Shows `LoaderOverlay`, then redirects straight to `/login`.
- **Admin Actions (`AdminManageUsers.jsx`, `DaycareCenterMonitoring.jsx`, `ProgramMonitoring.jsx`, `AdminDashboard.jsx`, 2s min):** Teacher approve/reject/suspend/reactivate/assign-center, password reset, archive/delete account, admin deactivate/reactivate, CDC save/archive, monitoring record save/delete, material approve/soft-delete/restore/permanent-delete, category/material delete.
- **Teacher & Parent Actions (`TeacherDashboard.jsx`, `StudentDashboard.jsx`, 2s min):** Material/topic/announcement actions, student activity submission, and standalone activity upload.

### Stays as Centered Pop-Ups (with Button)
- **Errors (`feedback.error`)** — plain-language message via `formatFriendlyError` (optional `"Details"` expander for admins).
- **Warnings (`feedback.warning`)** — missing selection, expired deadline, etc.
- **Confirmations (`feedback.confirm`)** — risky actions (delete, permanent delete, archive, regenerate registration code, undo).
- **Non-blocking `"Copied"` Toast (`feedback.toast`)** — tiny toast for clipboard copy confirmations.
- **Background fetches / tab switches / realtime:** Keep existing `Loader` / `Skeleton` / `NotificationBell` without blocking overlay.

---

## 3. Verification & What Could Not Be Checked Visually

- **Verified via code checks:** `esbuild.transform` across all `src/` files, `node scripts/check-contrast-tokens.mjs`, `npm run check:palette`, and grep confirming zero remaining `feedback.success` / `feedback.welcome` calls.
- **Not checked visually:** Live browser rendering, 2s/3s animation timing feel, backdrop blur, and focus-trap behavior were not visually inspected in a running browser here.

---

## 4. How I Can Check It Myself

- **Login (3s overlay):** Enter valid credentials at `/login` → see the full-screen soft-blur Lottie dots for ~3s → land directly on your dashboard (no welcome box). Enter a wrong password → see the same ~3s Lottie dots → overlay disappears → centered error pop-up appears.
- **Logout (3s overlay):** Click **Sign Out** → see ~3s Lottie dots → land on `/login`.
- **Admin / Teacher / Parent Actions (2s overlay):** Confirm a delete or approve/submit action → see the centered confirm pop-up (if risky) → see ~2s Lottie dots → return straight to the refreshed screen with updated rows/status.
