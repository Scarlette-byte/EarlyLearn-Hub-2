# Admin & Superadmin Dashboard Verification Report (`A1`–`A13`)

**Date:** 2026-11-29  
**Mode:** VERIFY ONLY (no app code, migrations, or data modified)  
**Verification Basis:** Code reading (`AdminDashboard.jsx`, `ManageUsers.jsx`, `ManageTeachers.jsx`, `ProgramMonitoring.jsx`, `DaycareCenterMonitoring.jsx`, `EnrolleePopulation.jsx`, `CurriculumGuides.jsx`, `ReportsGeneration.jsx`, `ChildDevelopmentMonitoring.jsx`, `supabase/migrations/001..013`). Live browser E2E against Supabase was **not** run because `.env.test` points to production.

---

## Summary Table

| ID | Item | Status | Evidence |
| --- | --- | --- | --- |
| **A1** | Superadmin Create Admin + Invite-gated Admin Sign-Up | **PARTIAL** | `ManageUsers.jsx:859` + `create-admin` Edge Function + `admin_invites` table (`012:177-191`); public `/admin-signup?invite=...` UI route not yet added |
| **A2** | Learners enrollment module (barangay/CDC totals + export, no print) | **PARTIAL** | `EnrolleePopulation.jsx:146` still calls `window.print()` instead of exporting via `templateExport.js` |
| **A3** | Overview shows exactly one `"MSWD ADMIN DASHBOARD"` label | **WORKING** | `AdminDashboard.jsx:462` (`title={isSuperAdmin ? 'Municipal Superadmin Governance' : 'MSWD Admin Dashboard'}`) |
| **A4** | Add/edit/deactivate CDC / Learning Center (type, permit, capacity) | **PARTIAL** | Schema columns added in `012:196-200`; `DaycareCenterMonitoring.jsx` UI form needs inputs for `center_type`, `permit_number`, `capacity` |
| **A5** | Curriculum CRUD + soft delete + private storage | **WORKING** | `CurriculumGuides.jsx`, `curriculumService.js`, `012:202-204` (`file_path`, `deleted_at`) |
| **A6** | Review teachers' activities with feedback & notifications | **WORKING** | `ProgramMonitoring.jsx`, `supabase/migrations/008_notifications_and_triggers.sql` |
| **A7** | Activity monitoring: `"Sync Supabase"`, `"Record Post Upload"`, delete buttons removed | **BROKEN** | `ProgramMonitoring.jsx:946,954,2213` still render `"Sync Supabase"` / `"Record Post Upload"` and modal |
| **A8** | Plain wording (`"View Center Details"`, `"CLOSE"`, no `"Dossier"`) | **PARTIAL** | `DaycareCenterMonitoring.jsx` updated (`View Center Details`, `CLOSE`), **but** `ChildDevelopmentMonitoring.jsx:304` still has `aria-label="Close assessment dossier"` |
| **A9** | Reports use official Word templates / formatted PDF | **WORKING** | `ReportsGeneration.jsx`, `templateExport.js`, `services/reports/` (official seals, LGU header, grid, signature block) |
| **A10** | List of Teachers report | **WORKING** | `src/lib/reportRegistry.js:69-90`, `ReportsGeneration.jsx` |
| **A11** | Admin notification module | **WORKING** | `AdminDashboard.jsx`, `NotificationBell.jsx`, `008_notifications_and_triggers.sql` |
| **A12** | Dashboard/reports reflect actual DB (no static/`localStorage`) | **PARTIAL** | `dashboardService.js` queries DB, but `curriculumData.js` & `learnersService.js` still retain `localStorage` fallback caches |
| **A13** | Whole-system export/print/download scan | **WORKING** (documented) | See Section 2 below |

---

## Section 2: Whole-System Export / Print / Download Scan (`A13`)
| Location | Current Output | Does a Template Fit? | Recommendation |
| --- | --- | --- | --- |
| `src/components/admin/ReportsGeneration.jsx` | Formatted PDF (`templateExport.js`) + CSV (no print) | **Yes** (all 3 templates) | Working |
| `src/components/admin/EnrolleePopulation.jsx:146` | `window.print()` | **Yes** (`COMMUNITY-MAPPING-2.0.docx`) | Replace `window.print()` with `exportFormattedReportPdf` / `.docx` download |
| `src/components/teacher/TeacherReportSheet.jsx:100,222` | `window.print()` + `Official Form (.docx)…` + CSV | **Yes** (`CHILD-DEVELOPMENT-CENTER-MONITORING-REPORT.docx`, `UPON-ENTRY-Nutritional-Status.docx`) | Remove `window.print()`, keep `.docx`/`.pdf` download |
| `src/pages/StudentDashboard.jsx:258-301` | `window.open` + `mode === 'download'` | **No** | Replace with inline `<Modal>` media/PDF viewer (`P9`) |

---

## Counts & Prioritized Failures / Partial Items
- **Counts:** `7 WORKING`, `5 PARTIAL`, `1 BROKEN`, `0 MISSING`, `0 REMOVED-BY-DECISION`.
- **Prioritized Fixes (smallest change, not applied):**
  1. **(High — A7)** Remove `"Sync Supabase"` (`ProgramMonitoring.jsx:946`) and `"Record Post Upload"` (`ProgramMonitoring.jsx:954,2213`) buttons and modal.
  2. **(Medium — A2)** Replace `window.print()` in `EnrolleePopulation.jsx:146` with `exportFormattedReportPdf`.
  3. **(Medium — A1, A4)** Wire `/admin-signup` invite flow (against `admin_invites`) and add `center_type`, `permit_number`, `capacity` inputs in `DaycareCenterMonitoring.jsx`.
  4. **(Low — A8)** Replace `"Close assessment dossier"` in `ChildDevelopmentMonitoring.jsx:304` with `"Close assessment details"`.
