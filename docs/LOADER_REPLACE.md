# Loader Replacement Report (`loader.lottie`)

## 1. Diagnosis of the Old Loader (`loader-dots.json` + `lottie-react`)

Before replacing the loader, the previous implementation was inspected across `src/assets/lottie/loader-dots.json`, `src/components/ui/Loader.jsx`, `src/components/ui/FeedbackProvider.jsx`, `src/lib/loadingTimings.js`, and call sites:

1. **Rendered size vs. animation canvas:** `loader-dots.json` had an `800×800` canvas (`w: 800, h: 800, fr: 60, ip: 0, op: 90, layers: 3`) with large transparent margins around the dots. `Loader.jsx` rendered it inside `sm: w-8 h-5` (`32×20px`), `md: w-14 h-9` (`56×36px`), and `lg: w-20 h-12` (`80×48px`) boxes, shrinking the visible dots to roughly ~12px.
2. **Low contrast against the backdrop:** `loader-dots.json` used pale aqua/cyan gradient colors (`[0.51, 0.98, 0.93]` / `#83FAEE`) rendered over `bg-ui-bg/85` cream (`#FAF5EC`), making the animation blend into the background.
3. **Lazy-load fallback showed nothing animated:** `StaticDotsFallback` rendered static dots while the lazy-loaded Lottie chunk was still downloading, so short or throttled loads looked frozen.
4. **Show-delay / minimum-time & Suspense gaps:**
   - `App.jsx` `<Suspense fallback>` used `DashboardTabSkeleton` instead of the shared `<Loader />`.
   - `ReportsGeneration.jsx` (`handleGenerateReport`, `handleExportCsv`) and `TeacherDashboard.jsx` (`handleCreateParent`) did not wrap async waits in `feedback.withLoader(...)`, leaving users without the blocking overlay during those operations.
   - `loadingTimings.js` did not define an explicit `LOADER_SHOW_DELAY_MS` constant alongside `ACTION_LOADER_MIN_MS` (`2000`), `AUTH_LOADER_MIN_MS` (`3000`), and `LOADER_SAFETY_TIMEOUT_MS` (`30000`).

---

## 2. Inspection of New Asset (`src/assets/lottie/loader.lottie`)

Downloaded from `https://lottie.host/2a0d4d82-0a81-40e3-b0d1-f8eca0b40cfb/czkTkwpZDE.lottie` into `src/assets/lottie/loader.lottie` (not hotlinked).

Unzipped inspection results:
- **Archive contents:** `manifest.json`, `animations/8adb6c65-cd64-49b5-ac03-6d14e9faf5a7.json`
- **Manifest settings:** `loop: false`, `autoplay: false` (because of this, `<DotLottieReact>` explicitly passes `loop` and `autoplay`)
- **Canvas size:** `3840×2160` (16:9)
- **Frame rate & duration:** `fr: 24`, `ip: 0`, `op: 1440` (60s)
- **Layers:** `3` (`Global Control Panel`, `Control Panel`, `Circles Right`)
- **Slots:** `None`
- **Colors:** `#000000` (`(0, 0, 0)`) and `#FFCF00` (`(1, 0.814, 0)`)

---

## 3. Changes Implemented

- **Asset & bundler config:**
  - Saved `src/assets/lottie/loader.lottie`.
  - Updated `vite.config.js` with `assetsInclude: ['**/*.lottie']`.
  - Installed `@lottiefiles/dotlottie-react` and uninstalled `lottie-react`.
- **Timing constants (`src/lib/loadingTimings.js`):**
  - Added `LOADER_SHOW_DELAY_MS = 100` alongside `ACTION_LOADER_MIN_MS` (`2000`), `AUTH_LOADER_MIN_MS` (`3000`), and `LOADER_SAFETY_TIMEOUT_MS` (`30000`).
- **Shared `<Loader />` and `<LoaderOverlay />` (`src/components/ui/Loader.jsx`):**
  - Lazy-loads `@lottiefiles/dotlottie-react` with `src/assets/lottie/loader.lottie?url`.
  - Passes `loop`, `autoplay`, and `layout={{ fit: 'cover', align: [0.5, 0.5] }}` so transparent margins do not shrink the visual mark.
  - Updated `SIZE_MAP`: `sm: 'w-10 h-6'`, `md: 'w-28 h-16'`, `lg: 'w-52 h-32'`.
  - Added animated `DotsFallback` while the lazy player loads, static dots when `prefers-reduced-motion` is active, and `visibilitychange` pause/resume handling.
  - Updated `LoaderOverlay` backdrop to `bg-ui-bg/90 backdrop-blur-xs` so `#000000` and `#FFCF00` maintain high contrast.
- **Loader call sites:**
  - `src/App.jsx`: `<Suspense fallback>` now renders centered `<Loader size="lg" />`.
  - `src/components/admin/ReportsGeneration.jsx`: Wrapped `handleGenerateReport` and `handleExportCsv` with `feedback.withLoader(...)`.
  - `src/pages/TeacherDashboard.jsx`: Wrapped `handleCreateParent` (`createParentAccountByTeacher` + `loadMyLearners`) with `feedback.withLoader(...)`.
  - Existing `<Loader />` / `<LoaderOverlay />` usages retained: `src/components/ProtectedRoute.jsx`, `src/components/admin/AdminManageUsers.jsx`, `src/components/admin/DaycareCenterMonitoring.jsx`, `src/components/ui/FeedbackProvider.jsx`, `src/pages/Login.jsx`.
- **Old asset/package cleanup:**
  - `lottie-react` was uninstalled from `package.json`.
  - `src/assets/lottie/loader-dots.json` has zero remaining references in `src/` and `package.json`, and should be deleted locally (sandbox file deletion was denied by Windows permissions).

---

## 4. How I Can Check It Myself

Test with Chrome DevTools **Network → Slow 4G** throttling enabled to verify both the `DotsFallback` and the lazy-loaded `.lottie` animation:

1. **Login / Auth (`Login.jsx`, `ProtectedRoute.jsx`):**
   - Sign in as any role. Verify the full-screen `LoaderOverlay` appears immediately with centered black/gold animation on the cream backdrop and stays at least 3s for auth transitions.
2. **Admin (`ReportsGeneration.jsx`, `AdminManageUsers.jsx`, `DaycareCenterMonitoring.jsx`):**
   - Open **Admin → Manage Users** or **Daycare Center Monitoring** to verify inline `<Loader size="md" />`.
   - Open **Admin → Reports** and click **Generate Report** or **Export CSV** to verify `LoaderOverlay` blocks double clicks and shows clearly.
3. **Teacher (`TeacherDashboard.jsx`):**
   - Open **Create Parent & Learner Account**, submit the form, and verify `LoaderOverlay` displays while `createParentAccountByTeacher` and `loadMyLearners` complete.
4. **Reduced Motion:**
   - Enable `prefers-reduced-motion: reduce` in DevTools Rendering tab and verify static dots render instead of the `.lottie` animation.
