# EarlyLearn Hub — Unified Pop-Up Feedback & Modal Report

**Date:** 2026-12-01  
**Scope:** Shared `FeedbackProvider` + `Modal` + `Toast`, Auth (`Login`, `SignUp`, `TeacherSignUp`, `AdminInviteAccept`, `DashboardLayout`), Admin (`AdminManageUsers`, `DaycareCenterMonitoring`, `CurriculumGuides`, `ProgramMonitoring`, `ChildRecordsManagement`, `AdminDashboard`), Teacher (`TeacherDashboard`), and Parent (`StudentDashboard`).

---

## 1. Shared Feedback System

- **Files:** [Modal.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ui/Modal.jsx), [FeedbackProvider.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ui/FeedbackProvider.jsx), [Toast.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ui/Toast.jsx), [ui/index.js](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ui/index.js), mounted in [App.jsx](file:///c:/earlyLearningHub/EarlyLearn-Hub-2/src/App.jsx).
- **API:** `feedback.success()`, `feedback.error()`, `feedback.warning()`, `feedback.info()`, `feedback.confirm()` (returns `Promise<boolean>`), `feedback.welcome()`, and `feedback.toast()` (tiny non-blocking toast for `"Copied"`).
- **Behavior:**
  - Single-item FIFO queue on a dimmed, softly blurred backdrop (`bg-black/45 backdrop-blur-xs`).
  - `success` (4s) and `welcome` (2.2s) auto-close with a visible countdown and can be closed immediately; `error`, `warning`, and `confirm` stay until acted on.
  - `Esc` and backdrop click close non-critical pop-ups (and cancel `confirm`).
  - Focus capture + focus restoration on close, `role="alertdialog"`, `aria-modal="true"`, `aria-live="polite"`, `motion-safe` respect for `prefers-reduced-motion`, body scroll locked, fits at `360px` (`max-h-[90vh] overflow-y-auto`).
  - **Playful tier:** `playful: true` (used on `/student-dashboard` and parent sign-up/welcome) uses larger `rounded-3xl` spacing and icon badge in the same theme palette.

---

## 2. Places Converted

| Area | What Was Converted |
| --- | --- |
| **Login (`Login.jsx`)** | Successful sign-in & forced password-change completion show centered `feedback.welcome({ title: "Welcome, <firstName>", roleLabel, ... })` before navigating; failed sign-in, expired temp password, pending/rejected parent approval, and forced-change notice appear as centered pop-ups. Field-level validation stays inline. |
| **Sign-Up & Invites (`SignUp.jsx`, `TeacherSignUp.jsx`, `AdminInviteAccept.jsx`)** | Registration success (waiting for approval / activated) and server errors appear as centered pop-ups. |
| **Logout (`DashboardLayout.jsx`)** | Signing out shows a centered `"Signed Out"` pop-up before redirecting to `/login`. |
| **Admin Manage Users (`AdminManageUsers.jsx`)** | Converted the **User Details** right-side slide-over drawer into a centered `<Modal>`; replaced inline `banner` & `alert()` with `feedback.success()`, `feedback.error()`, and `feedback.toast("One-time code copied.")`. |
| **Admin Daycare Centers (`DaycareCenterMonitoring.jsx`)** | Replaced inline `banner`, `confirm()`, and `alert()` with `feedback.success()`, `feedback.error()`, `feedback.info()`, and `feedback.confirm()`. |
| **Admin Curriculum Guides (`CurriculumGuides.jsx`)** | Replaced `alert()` and `confirm()` with `feedback.warning()` and `feedback.confirm()`. |
| **Admin Activity Monitoring (`ProgramMonitoring.jsx`)** | Removed inline `successToast` banner, `alert()`, and `confirm()`, converting all approvals, rejections, soft-deletes, restores, and permanent deletes to `feedback.*`. |
| **Admin Dashboard & Child Records (`AdminDashboard.jsx`, `ChildRecordsManagement.jsx`)** | Replaced `confirm()` calls on category, material, and learner deletion with `feedback.confirm()` + `feedback.success()`. |
| **Teacher Dashboard (`TeacherDashboard.jsx`)** | Routed `showTeacherToast` through `feedback.success()` / `feedback.confirm()` (Undo), and replaced `alert()` and `confirm()` across deadline warnings, material/topic/announcement deletes, registration code regeneration, parent creation, and credential copying (`feedback.toast`). |
| **Parent Dashboard (`StudentDashboard.jsx`)** | Submission & standalone activity upload successes now trigger playful centered pop-ups (`feedback.success({ ..., playful: true })`). |

---

## 3. What Stayed As-Is (and Why)

- **Notification Bell & List (`NotificationBell.jsx`):** Kept as a dropdown panel per requirement 6.
- **Loaders & Skeletons (`Loader.jsx`, `Skeleton.jsx`):** Kept in-place for loading states.
- **Field-Level Validation:** Empty-field, password strength meter, and confirm-password mismatch messages stay inline next to their inputs.
- **Tiny Copy Confirmations:** `"One-time code copied."` / `"Parent credentials copied."` use `feedback.toast()` (`Toast.jsx`) so they don't block the user.
- **Large Forms / Pages:** Full-page flows (`TeacherSignUp.jsx`, `AdminInviteAccept.jsx`, `SignUp.jsx`) and multi-section creation/edit modals remain structured as pages/modals rather than cramped alerts.
- **Legacy Unused Files (`ManageTeachers.jsx`, `ManageUsers.jsx`):** Not imported anywhere in `App.jsx` or `AdminDashboard.jsx`.

---

## 4. Friendly Message Rewrites (`formatFriendlyError`)

- `"Invalid login credentials"` → `"That login ID or password did not match. Please double-check and try again."`
- `429` / `"rate limit"` → `"Too many attempts in a short time. Please wait a few minutes and try again."`
- `"expired"` → `"This code or link has expired. Please request a new one."`
- `403` / `"row-level security"` → `"You do not have permission to perform this action."`
- `"app_metadata"` / `"JWT"` → `"Your account is still being set up. Please try signing in again, or contact your teacher or administrator."`
- Raw technical details are logged to `console.warn` (and optionally expandable via `"Details"` for admins).

---

## 5. Verification & What Could Not Be Checked Visually

- **Verified via code checks:** `esbuild.transform` passed across all 64 `.js`/`.jsx` files in `src/` with 0 errors; `scripts/check-contrast-tokens.mjs` and `npm run check:palette` passed.
- **Not checked visually in this environment:** Live browser rendering, animations, backdrop blur, focus-trap tab order, and 360px mobile scrolling were not visually inspected in a running browser here.

---

## 6. How I Can Check It Myself

- **All Roles (Login & Logout):** Sign in at `/login` → observe the centered **Welcome, \<First Name\>** pop-up with role badge and countdown before entering your dashboard. Click **Sign Out** → observe the **Signed Out** pop-up. Enter a wrong password → observe the centered error pop-up (no inline card banner).
- **Admin:** Open **Manage Users** → click **Details** (opens centered modal, not a side drawer) → click **··· → Reset Password** → copy code (shows tiny bottom-right toast). Open **Daycare Centers** or **Activity Monitoring** → approve/delete a record → observe centered confirm & success pop-ups.
- **Teacher:** Open **My Learners → New Code** → observe centered confirm pop-up. Create a parent account and click **Copy Credentials** → observe tiny toast.
- **Parent:** Submit or upload an activity on `/student-dashboard` → observe the larger, rounded playful centered **"Work Submitted!"** / **"Activity Uploaded!"** pop-up.
