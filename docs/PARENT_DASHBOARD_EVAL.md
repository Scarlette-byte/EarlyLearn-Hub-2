# Parent Dashboard Evaluation (`StudentDashboard.jsx`)

## PART A — Pre-Update Evaluation

### 1. Responsive & Layout Audit (320, 360, 390, 768, 1024, 1280, landscape-phone)
- **320px–390px (phones):**
  - Custom `<aside>` is hidden on `< md` and uses a custom mobile drawer; no persistent bottom navigation bar for the 5 core tabs (Home, Activities, Announcements, Progress, Profile).
  - Greeting header and child switcher can wrap awkwardly when long names appear without `min-w-0` / `truncate`.
- **768px–1280px (tablet / desktop):**
  - `<aside>` in `StudentDashboard.jsx` is a custom inline sidebar (`md:w-56 lg:w-60 xl:w-64`) rather than the shared `DashboardLayout` sticky/hover-expand sidebar; it scrolls with the page instead of staying pinned to `100dvh` with an independently scrollable nav list and pinned Logout button.
- **Landscape phone:**
  - Fixed headers/drawers without `100dvh` and `safe-area-inset` padding can clip bottom actions.

### 2. Greeting & Identity
- Line 1778 currently renders `Hi, {greetingName}!` where `greetingName` was changed to `getChildDisplayName(selectedChild)` — so it greets the **child's** name instead of the **parent's** first name (`profile.full_name`), while the child should appear separately as `"Learning with <child's first name>"`.

### 3. Parity with Admin & Teacher Dashboards
- **Shell:** Uses custom `<aside>` + mobile header instead of shared `DashboardLayout`.
- **Routes:** Already uses `resolveParentRoute` / `PARENT_TAB_TO_PATH` (`/parent/home`, `/parent/activities`, etc.) so refresh keeps the tab.
- **Loaders / Pop-ups:** Uses `feedback` and `Loader`, though `handleLogout` should consistently use the Loader overlay and clear state before navigating to `/login`.

### 4. Parent QA Items Status
- **Announcements rename:** WORKING
- **No Bisaya audio with English-only pronunciation:** WORKING
- **Upload and update disabled after submission / No submit without a file:** WORKING
- **In-app file viewer with no download:** WORKING
- **Notifications, submission tracking, progress metrics, profile editing:** WORKING
- **"Upload my activity" shortcut on Home:** WORKING

### 5. Ranked Findings
1. **High:** Greeting says `"Hi, <child name>!"` instead of `"Hi, <parent first name>!"` with a separate `"Learning with <child first name>"` chip.
2. **High:** Desktop sidebar is not sticky (`h-dvh sticky top-0`) with pinned bottom Logout.
3. **Medium:** Mobile lacks a bottom navigation bar for quick 1-tap access to Home, Activities, Announcements, Progress, Profile.
