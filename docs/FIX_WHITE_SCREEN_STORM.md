# Root-Cause Investigation & Fix Report: White Screen, Request Storm, 401s & Auth Errors

**Branch:** `fix/white-screen-request-storm`
**Status:** Stage 1 Investigation & Stage 2 Fixes Complete.

---

## Stage 1: Root-Cause Investigation (`file:line` Evidence)

### A. Blank White Screen on Parent Dashboard (MIME `text/html` Chunk Load Failure)
1. **Catch-all Rewrite Catches `/assets/*` (`vercel.json:29-34`):**
   - `vercel.json` defines `{ "source": "/(.*)", "destination": "/index.html" }` with no negative lookahead excluding `/assets/*` or file extensions.
   - When a redeploy changes Vite's content-hashed asset names (`StudentDashboard-IGSQoyWZ.js`, `Modal-CrPF4UyE.js`), any user holding a cached `index.html` requests the old hashed chunk URL and receives **`index.html` (`200 OK`, `Content-Type: text/html`)** instead of a `404`, causing `Failed to load module script ... MIME type of text/html` and `TypeError: Failed to fetch dynamically imported module`.
2. **Missing `Cache-Control` Headers (`vercel.json:2-28`):**
   - `vercel.json` sets security headers only (`CSP`, `X-Frame-Options`, etc.) and does **not** set `Cache-Control: no-cache, must-revalidate` on `index.html` or `public, max-age=31536000, immutable` on `/assets/*`. (No service worker exists in `src/` or `public/`.)
3. **No `lazyWithRetry`, No `vite:preloadError`, and No `ErrorBoundary` (`src/App.jsx:19-21, 66-120` & `src/main.jsx:7-13`):**
   - `AdminDashboard`, `TeacherDashboard`, and `StudentDashboard` use raw `React.lazy(() => import(...))`.
   - `App.jsx` wraps `<Routes>` in `<Suspense>` (with `<DashboardTabSkeleton />` fallback), but there is **zero `ErrorBoundary`** at the app root or around routed dashboards, so an uncaught dynamic import error crashes the entire React tree into a blank white screen.

### B. 89,539-Entry Request Storm & Specific Dashboard Responsible
- **Which Dashboard Caused This:** **`src/pages/TeacherDashboard.jsx`** (specifically `useEffect` at `3319-3335` and `useCallback` chains `410`, `418`, `1919`, `2101`, `2477`, `2553`, `2819`). Every query in Symptom 2 traces directly to `TeacherDashboard.jsx`:
  - `GET students?select=id,first_name,...,enrollments(...classes(teacher_id)),student_parents(...)` -> `getTeacherClassRoster` called by `loadMyLearners` (`TeacherDashboard.jsx:2883`).
  - `GET submissions?...&assignment_id=is.null` + `"Could not load legacy submissions: TypeError: Failed to fetch"` -> `loadSubmissions` (`TeacherDashboard.jsx:2118-2125`).
  - `GET materials?...title=ilike.[TEACHER_ANNOUNCEMENT]%...&created_by=eq.<id>` -> `loadAnnouncements` (`TeacherDashboard.jsx:1964`).
  - `GET materials?select=...categories(name)` -> `loadMyMaterials` (`TeacherDashboard.jsx:420-422`).
  - `GET categories` -> `loadCategoryOptions` (`TeacherDashboard.jsx:411`).
  - `GET teachers?...registration_code...` -> `TeacherDashboard.jsx:2872, 3129`.
  - `"Could not load curriculum submissions:"` (empty message when `err?.message` is empty) -> `loadCurriculumProgressData` (`TeacherDashboard.jsx:552`).
- **Exact Infinite Loop Trigger Chain:**
  1. `loadMyProfile` (`TeacherDashboard.jsx:2553-2711`) includes `teacherRegCode` in its dependency list (`[currentUserId, profile, teacherRegCode]`) and calls `setTeacherRegCode(loadedRegCode)` (`2677`) + `setMyBarangay` / `setMyCdcName` (`2680-2684`) + mutates `profile` (`2687-2691`) + calls `supabase.auth.updateUser(...)` (`2696`) and `saveTeacherProfileSyncToSupabase` (`2707`, inserting `[TEACHER_PROFILE_SYNC]` into `materials` which triggers Realtime `materials` events).
  2. `loadMyLearners` (`TeacherDashboard.jsx:2819-2907`) depends on `[currentUserId, profile, myBarangay, myCdcName, loadProgress, loadSubmissions]`, mutates `setMyCdcName` / `setMyBarangay` (`2866-2868`) and `setTeacherRegCode` (`2877`), and invokes `loadProgress(cleanList)` + `loadSubmissions(cleanList)` (`2895-2896`).
  3. `loadAnnouncements` (`1999`) depends on `[currentUserId, myClassName, myCdcName]` and `loadSubmissions` (`2267`) depends on `[currentUserId, myFullName, profile, myCdcName]`.
  4. `useEffect` at **`TeacherDashboard.jsx:3319-3335`** depends on all seven callbacks: `[loadCategoryOptions, loadMyMaterials, loadAnnouncements, loadSubmissions, loadProgress, loadMyProfile, loadMyLearners]`.
  5. Whenever `loadMyProfile` or `loadMyLearners` resolves state (`teacherRegCode`, `myCdcName`, `myBarangay`) or mutates `profile`, the callbacks get recreated and **immediately re-fire `useEffect` at line 3319 in a tight continuous loop**, saturating Chrome connections until requests fail with `net::ERR_INSUFFICIENT_RESOURCES` / `TypeError: Failed to fetch`.
- **Secondary Issues:**
  - `TeacherDashboard.jsx` & `StudentDashboard.jsx` run duplicate Realtime channels on top of `useRealtimeSync` (`DashboardLayout.jsx` / `StudentDashboard.jsx`) and lack in-flight dedupe, `AbortController`, exponential backoff, or circuit-breaker guards on failed/4xx queries.
  - Note on `StudentDashboard.jsx`: `loadDbMaterials` (`741-765`) runs before `childrenLoading` settles, and `loadAnnouncements` (`689-726`) still queries legacy `[TEACHER_ANNOUNCEMENT]` materials rows, though `StudentDashboard` does **not** call teacher/admin legacy reads (`assignment_id=is.null` submissions, `teachers`, etc.).

### C. Why `401` Responses Happened on `/rest/v1/materials` and `/rest/v1/categories`
1. `ProtectedRoute.jsx` (`170-172`) only runs `checkAccess()` once on mount and has **no `onAuthStateChange` listener** for `SIGNED_OUT` or expired/failed token refresh, so an unmounted/expired session keeps firing REST requests with an expired JWT or falling back to `anon` role (`401`).
2. During `TeacherDashboard`'s storm, repeated calls to `supabase.auth.updateUser` (`2696`) + high request volume cause auth token invalidation/rate limiting while concurrent `materials` and `categories` requests fail with `401` and keep firing.
3. **Public vs Protected Endpoints:** Public routes (`/login`, `/signup`) only call anon-safe RPCs (`lookup_teacher_login_email`, `verify_teacher_registration_code`, `list_public_cdcs`). Neither `materials` nor `categories` should ever be public (`anon` stays revoked).

### D. Handling of `422` (`/auth/v1/signup`) and `400` (`/auth/v1/token?grant_type=password`)
- In `SignUp.jsx:127-153`, when a user submits an existing/duplicate email or Supabase rejects weak passwords / rate limits with `422`, lines `141-144` automatically follow up with `signInWithPassword`, which returns `400` if the password doesn't match, and other `422` errors fall through as raw Supabase error text (`throw error` at `151`).
- In `Login.jsx:249-259`, iterating candidate emails via `signInWithPassword` triggers a `400` if an identifier resolves multiple candidates or fails credentials; `Login.jsx` should map rate limits (`429`), weak password (`422`), invalid credentials (`400`), and duplicate sign-ups to friendly messages without retry loops.

---

## Stage 2 Fix Plan (Smallest Changes Per File)
1. **`vercel.json`:** Exclude `/assets/.*` and paths with file extensions from SPA rewrite (`/((?!assets/|.*\\..*).*)` -> `/index.html`), add `Cache-Control: no-cache, no-store, must-revalidate` for `/index.html` and `/` and `Cache-Control: public, max-age=31536000, immutable` for `/assets/(.*)`.
2. **`src/lib/lazyWithRetry.js` & `src/components/ui/ErrorBoundary.jsx` & `src/App.jsx`:** Add `lazyWithRetry` (one dynamic retry + one `sessionStorage`-guarded reload), global `vite:preloadError` listener, root + per-route `ErrorBoundary` with friendly `"The app was updated. Please reload."`, Reload + Log out buttons, and admin-only technical error expander.
3. **`src/lib/requestGuard.js`:** Add lightweight shared in-flight request dedupe (`dedupeInFlight`), exponential backoff / circuit breaker (stops on `401`/`403`/`400`/`422` or after 3 consecutive failures, never retries 4xx), plus a dev-only loop detector warning if the same URL is hit >20 times in 10 seconds.
4. **`src/components/ProtectedRoute.jsx`:** Subscribe once to `supabase.auth.onAuthStateChange`; if session disappears (`SIGNED_OUT`), refresh fails (`401`/`Invalid Refresh Token`), sign out cleanly and redirect to `/login` with a friendly session-expired message.
5. **`src/pages/TeacherDashboard.jsx` & `src/lib/progressFlowService.js`:** Break the infinite loop at its source by removing `teacherRegCode`, `myBarangay`, `myCdcName`, `myFullName`, `myClassName`, and `profile` from the bootstrap `useEffect` / `useCallback` cycles (use refs + single mount/userId-gated fetch), stop calling `auth.updateUser` + `[TEACHER_PROFILE_SYNC]` inside `loadMyProfile`, guard legacy queries (`submissions?assignment_id=is.null` & `[TEACHER_ANNOUNCEMENT]`) to run at most once per mount cleanly with `requestGuard`, and guarantee non-empty messages in `loadCurriculumProgressData`.
6. **`src/pages/StudentDashboard.jsx`, `src/pages/Login.jsx`, `src/pages/SignUp.jsx`:** Gate `StudentDashboard` data loading strictly until `currentUserId` is authenticated and `childrenLoading` settles, guard `[TEACHER_ANNOUNCEMENT]` fallback via `requestGuard` (once per mount), and map `400`/`422`/`429` auth responses to friendly messages without auto-retrying `signInWithPassword` on `422` password/rate-limit errors.


---

## Stage 2: Fixes Implemented & Decisions

### 1. Hosting Rewrites, Caching, Chunk-Load Retry & Error Boundaries
- **`vercel.json`:**
  - Updated SPA rewrite to `/((?!assets/|.*\..*).*)` -> `/index.html` so requests for `/assets/*` or any file with an extension return a real `404` when missing, never `index.html` (`text/html`).
  - Added `Cache-Control: no-cache, no-store, must-revalidate` for `/` and `/index.html`, and `Cache-Control: public, max-age=31536000, immutable` for `/assets/(.*)`.
- **`src/lib/lazyWithRetry.js` & `src/main.jsx` & `src/App.jsx`:**
  - Replaced `React.lazy` on `AdminDashboard`, `TeacherDashboard`, and `StudentDashboard` with `lazyWithRetry()` (retries dynamic import once, then triggers at most ONE `sessionStorage`-guarded `window.location.reload()` so it can never loop).
  - Installed global `vite:preloadError` listener (`installVitePreloadErrorGuard()`).
- **`src/components/ui/ErrorBoundary.jsx`:**
  - Wrapped root app (`src/main.jsx`) and all three role routes (`/admin/*`, `/teacher/*`, `/parent/*` in `src/App.jsx`) in `<ErrorBoundary>`.
  - Shows a friendly centered recovery screen (*"The app was updated. Please reload."*) with **Reload** and **Log out** buttons, plus an **Admin-only** `<details>` block for technical stack traces.

### 2. Stopping the Request Storm (`TeacherDashboard.jsx` & `requestGuard.js`)
- **`src/lib/requestGuard.js`:**
  - Added shared `dedupeInFlight` (in-flight request deduplication + optional TTL cache), `withBackoff` (exponential backoff up to 3 tries for transient network errors, never retrying `4xx` or auth errors), circuit breaker (`MAX_CONSECUTIVE_FAILURES = 3`, opens immediately on `401`/`403`/`4xx`), and `installDevRequestLoopGuard()` (logs a `[DevLoopGuard]` warning in dev mode if the same URL is hit `>20` times in 10 seconds).
- **`src/pages/TeacherDashboard.jsx`:**
  - Broke the self-referential loop at its root: moved mutable state values (`myFullName`, `myBarangay`, `myCdcName`, `myClassName`, `teacherRegCode`) into refs (`*Ref`) so `loadAnnouncements`, `loadSubmissions`, `loadMyMaterials`, `loadMyProfile`, and `loadMyLearners` are no longer recreated whenever they update state.
  - Gated initial bootstrap (`useEffect`) strictly with `bootstrappedUserIdRef.current === currentUserId` so bootstrap runs once per session.
  - Removed the `supabase.auth.updateUser(...)` and `saveTeacherProfileSyncToSupabase(...)` writes from inside `loadMyProfile`.
  - Guaranteed non-empty error messages in `loadCurriculumProgressData` (`formatFriendlyProgressError`) and `loadSubmissions`.
  - Gated legacy reads (`submissions?assignment_id=is.null` and `[TEACHER_ANNOUNCEMENT]` materials) with `legacySubmissionsLoadedRef` and `legacyAnnouncementsLoadedRef` so they run **at most once per mount**.
  - **Legacy Reads Kept (Decision Needed for Future Removal):**
    1. `submissions?assignment_id=is.null` (`TeacherDashboard.jsx`) — legacy unlinked submissions fallback; once all old rows are migrated to `assignments`, this read can be safely removed.
    2. `materials?title=ilike.[TEACHER_ANNOUNCEMENT]%` (`TeacherDashboard.jsx` & `StudentDashboard.jsx`) — legacy announcement fallback superseded by `public.announcements`; once old records are migrated, this read can be safely removed.
    3. Notice `AdminManageUsers.jsx`, `Login.jsx`, and `SignUp.jsx` only call public-safe RPCs (`lookup_teacher_login_email`, `verify_teacher_registration_code`, `list_public_cdcs`) when logged out; **no `anon` table access was re-granted to `materials` or `categories`**.

### 3. Auth Gate, `401` Loop Prevention & Friendly Auth Errors (`ProtectedRoute.jsx`, `StudentDashboard.jsx`, `SignUp.jsx`, `Login.jsx`)
- **`src/components/ProtectedRoute.jsx`:**
  - Gated initial check with `accessCheckedRef` and subscribed once to `supabase.auth.onAuthStateChange` (ignoring `TOKEN_REFRESHED` and `INITIAL_SESSION`; on `SIGNED_OUT` or missing session after expiry, signs out cleanly and redirects to `/login`).
  - Handled expired/invalid `getSession()`/`getUser()` tokens cleanly with a friendly `"Session Expired"` message instead of letting dashboards continue polling with an expired/anonymous JWT.
- **`src/pages/StudentDashboard.jsx`:**
  - Gated `loadDbMaterials` until `!childrenLoading && approvedChildren.length > 0`, deduplicated `refreshChildren` and `loadDbMaterials` via `dedupeInFlight`, and capped legacy `[TEACHER_ANNOUNCEMENT]` reads to once per mount.
- **`src/pages/SignUp.jsx` & `src/pages/Login.jsx`:**
  - Removed the automatic `signInWithPassword` retry on `422` inside `SignUp.jsx` and mapped `422` (`already registered`, weak password, invalid email) and `429` (rate limit) cleanly.
  - Stopped `Login.jsx`'s candidate-email loop immediately on `429` rate limit and mapped `400` / confirmation errors to clear messages.

---

## Verification Results & What Could Not Be Checked
- **Verified:**
  - `esbuild.transformSync` parsed all 10 modified `.js`/`.jsx` files cleanly, and `vercel.json` parsed as valid JSON (`All 11 Stage 2 files parsed cleanly`).
  - Code review confirmed every `useEffect` in `ProtectedRoute.jsx`, `App.jsx`, `TeacherDashboard.jsx`, and `StudentDashboard.jsx` cleans up auth subscriptions, event listeners, intervals, and Realtime channels on unmount.
- **Could Not Check Without Live Deployment:**
  - Full `npm run build` inside the Windows sandbox (blocked by Vite `EPERM` when writing `vite.config.js.timestamp-*.mjs`).
  - Live Vercel edge rewrite/header behavior during/after an active production deployment and live Supabase Usage metrics.

---

## How I Can Check It Myself
1. **Deploy & Vercel Cache Steps (in Order):**
   1. Run `npm run build` locally to confirm the production bundle compiles cleanly.
   2. Deploy `vercel.json` and the updated build to Vercel (`git push` / Vercel Deploy).
   3. In Vercel -> Project -> **Deployments -> Redeploy**, wait for deployment to finish (new `Cache-Control` headers will automatically stop `index.html` caching on future deploys).
2. **Clear Site Data & Reload:**
   - Open `https://early-learn-hub.vercel.app` -> DevTools (`F12`) -> **Application -> Storage -> Clear site data** -> hard reload (`Ctrl+Shift+R`).
3. **Confirm Logged-Out Behavior (Zero Repeating `401`s):**
   - On `/login` and `/signup`, watch DevTools **Network** tab -> confirm zero calls to `/rest/v1/materials` or `/rest/v1/categories` and zero `401` errors.
4. **Confirm Parent & Teacher Network Request Count Settles:**
   - Sign in as Parent (`/parent/home`) and Teacher (`/teacher/overview`).
   - Open DevTools **Network** (`Fetch/XHR`) and wait 15 seconds.
   - **Expected:** Initial requests settle in the low dozens and stop (no continuously growing counter, zero `ERR_INSUFFICIENT_RESOURCES`, zero `[DevLoopGuard]` warnings in dev).
5. **Simulate Stale Chunk (Redeploy Recovery Instead of White Screen):**
   - Keep a tab open on an older deployment, trigger a fresh Vercel deployment, then navigate to another dashboard tab.
   - **Expected:** Instead of a blank white screen with a `MIME type of text/html` error, the app automatically performs one clean reload or displays *"The app was updated. Please reload."* with **Reload** and **Log out** buttons.
6. **Check Supabase Dashboard -> Reports / API Usage:**
   - Confirm REST request volume stays flat instead of spiking after sign-in.
7. **If Anything Ever Loops Again:**
   - Open DevTools **Console** and **Network -> Fetch/XHR** and send either the `[DevLoopGuard]` warning line or the repeating request URL + status code (`401`/`400`/`500`) from the Network tab.

---

## Files Changed
- [vercel.json](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/vercel.json)
- [lazyWithRetry.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/lazyWithRetry.js)
- [requestGuard.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/requestGuard.js)
- [ErrorBoundary.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ui/ErrorBoundary.jsx)
- [main.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/main.jsx)
- [App.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/App.jsx)
- [ProtectedRoute.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ProtectedRoute.jsx)
- [TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx)
- [StudentDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/StudentDashboard.jsx)
- [SignUp.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/SignUp.jsx)
- [Login.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/Login.jsx)
- [FIX_WHITE_SCREEN_STORM.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_WHITE_SCREEN_STORM.md)
