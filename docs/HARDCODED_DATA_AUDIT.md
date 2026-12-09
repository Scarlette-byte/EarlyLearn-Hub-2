# Hardcoded / Static Data Audit & Stage 2 Fix Report

**Status:** Stage 1 & Stage 2 Complete. All Admin, Teacher, Parent, and service layers now read strictly from live Supabase tables (`students`, `enrollments`, `teachers`, `child_development_centers`, `barangays`, `materials`, `eccd_assessments`), with zero hardcoded baseline counts (`3,041`, `1,001`, `1,596`, `439`, `5`), zero static teacher fallbacks (`84`), and zero demo assessment/activity records (`mswdData.js`).

---

## 1. Admin Overview & Enrollee Population Findings

Every figure and label listed in the Admin screenshots originates from static JS files rather than the live database:

| UI Text / Value | Source File & Line | Underlying Source |
| --- | --- | --- |
| `"Official Municipal Baseline"`, `"As of June 22, 2026"` | `src/components/admin/EnrolleePopulation.jsx:226-230, 402` | `enrolleePopulationSummary.asOfDate` (`src/lib/enrolleePopulationData.js:6`) |
| `Total Enrollees: 3,041` | `EnrolleePopulation.jsx:261`, `MswdOverview.jsx:272, 279-280` | `enrolleePopulationSummary.grandTotal = 3041` + literal strings in `MswdOverview.jsx` |
| `Pre-K 1 (3 – 3.11 y/o): 1,001` | `EnrolleePopulation.jsx:274`, `MswdOverview.jsx:272` | `enrolleePopulationSummary.totalPreK1 = 1001` |
| `Pre-K 2 (4 – 4.11 y/o): 1,596` | `EnrolleePopulation.jsx:287`, `MswdOverview.jsx:272` | `enrolleePopulationSummary.totalPreK2 = 1596` |
| `ITED (0 – 2 y/o): 439` | `EnrolleePopulation.jsx:297-300`, `MswdOverview.jsx:272` | `enrolleePopulationSummary.totalIted = 439` |
| `5 Yrs Old (Transition): 5` | `EnrolleePopulation.jsx:310-313`, `MswdOverview.jsx:272` | `enrolleePopulationSummary.total5YearsOld = 5` |
| `"22 Barangays • 62 CDCs"` / `"Official municipal census covering all 22 Barangays and 62 Child Development Centers"` | `EnrolleePopulation.jsx:237, 264, 361, 407`, `MswdOverview.jsx:219, 272, 311` | `enrolleePopulationSummary.totalBarangays` (22), `totalCdcs` (62), and literal strings |
| `"Barangay Census (63 CDCs)"` | `EnrolleePopulation.jsx:334` | `barangayEnrolleesData.length` (`63` items in `enrolleePopulationData.js`) |
| `"Initial Enrollees Table (As of June 22, 2026)"` & rows | `EnrolleePopulation.jsx:398-510` | `filteredPopulation` derived from `barangayEnrolleesData` (never queries Supabase `students` or `enrollments`) |

---

## 2. Full-App Audit Table

| file:line | what | type | database source that should replace it | action |
| --- | --- | --- | --- | --- |
| `src/lib/enrolleePopulationData.js:1-863` | 3,041 census summary & 63 CDC rows ("As of June 22, 2026") | metric / list / date | `students` + `enrollments` + `child_development_centers` + `barangays` | **remove** (archived in `docs/removed-baseline-data.md` & `.csv`) |
| `src/components/admin/EnrolleePopulation.jsx:3-7, 83-109, 224-510` | Static KPI cards, hardcoded "June 22, 2026", "All 22 Barangays", `barangayGroupedData` dropdown counts, static `Initial Enrollees Table` | metric / list / label / date | Live `students`, `enrollments`, `child_development_centers`, `barangays` using `computeAgeBracket` | **wire to DB** |
| `src/components/admin/EnrolleePopulation.jsx:242-249` | `Print / Export` button calling `window.print()` / print sheet | action / label | Approved template download (`downloadOfficialTemplate` / CSV/PDF report) | **wire to DB / replace with Download report** |
| `src/components/admin/MswdOverview.jsx:219` | Literal `"across all 22 barangays of our municipality"` | label | Dynamic count from `barangays` / live CDC jurisdictions | **wire to DB** |
| `src/components/admin/MswdOverview.jsx:272, 279-280` | Literal `"3,041 enrollees ... 62 CDCs (Pre-K 1: 1,001 • Pre-K 2: 1,596 • ITED: 439 • 5 Yrs: 5)"` & `"Census: 3,041"` | metric / label | Live `learnersCount`, `preKCount`, `cdcsCount`, live bracket counts from `students` + `enrollments` | **wire to DB / remove** |
| `src/components/admin/MswdOverview.jsx:311` | Literal `"Centers Across 22 Barangays"` | label | Dynamic barangay count from `barangays` / active `child_development_centers` | **wire to DB** |
| `src/pages/AdminDashboard.jsx:18-20, 126` | `useState(baselineActivityReports)` initialized from `mswdData.js` | list / sample person | Live `materials` / teacher activity submissions (`status`, `created_at`) | **wire to DB / remove** |
| `src/pages/AdminDashboard.jsx:163, 166` | `rows.length > 0 ? rows : realCdcsList` and `catch -> setCdcs(realCdcsList)` fallback | list / fallback | Pure live `child_development_centers` array (empty `[]` on 0 rows; error state on failure) | **remove fallback** |
| `src/pages/AdminDashboard.jsx:321` | `catch -> setTeachers(realTeachersList)` fallback | list / fallback | Pure live `teachers` array (empty `[]` on 0 rows; error state on failure) | **remove fallback** |
| `src/lib/curriculumData.js:134-682` | `realCdcsList` (64 CDCs with fake capacity/attendance) & `realTeachersList` (84 CDTs with synthetic phone numbers/emails) | list / sample person | `child_development_centers` and `teachers` + `profiles` tables | **remove fallback usage in dashboards** |
| `src/lib/curriculumData.js:970-1035` | `fetchSyncedTeachersList()` seeds roster with all 84 `realTeachersList` entries before overlaying DB rows | list / metric distortion | Query `public.teachers` JOIN `profiles` JOIN `child_development_centers` directly | **wire to DB** |
| `src/lib/mswdData.js:4-237` | `baselineCdcs` (static 88–96% attendance), `baselineAssessments` (fake learner names, Oct 2026 dates), `baselineActivityReports` | list / sample person / date | `child_development_centers`, `eccd_assessments`, `materials` | **remove** |
| `src/pages/ManageTeachers.jsx:48-49, 120, 130-139` | `useState(realTeachersList)`, `useState(realCdcsList)` and `catch` fallbacks | list / fallback | Live `teachers` and `child_development_centers` | **remove fallback** |
| `src/components/admin/CurriculumGuides.jsx:217, 1446, 2078` | `dbTeachers.length > 0 ? dbTeachers : realTeachersList`, `"All 22 Barangays"`, `realCdcsList.map(...)` | list / label | Live `teachers`, live `barangays`, live `child_development_centers` | **wire to DB** |
| `src/components/admin/ProgramMonitoring.jsx:687, 918` | `cdcs.length > 0 ? cdcs : realCdcsList`, `"All 22 Barangays"` | list / label | Live `cdcs` prop, dynamic barangay count | **wire to DB** |
| `src/components/admin/ChildRecordsManagement.jsx` | Uses live `learners` + `barangays` (keep) | — | — | **keep** |
| `src/components/admin/ChildDevelopmentMonitoring.jsx` | Consumes `assessments` prop (sourced cleanly from `eccd_assessments`) | — | — | **keep** |
| `src/lib/learnersService.js:2-3, 381-448` | `getTeachersForBarangaySync`, `getTeachersForBarangay` merging `realTeachersList`, `getCdcForBarangay` scanning `realCdcsList` | list / fallback | Live `teachers` and `child_development_centers` queries | **wire to DB** |
| `src/lib/teacherAuthService.js:57, 84` | Fallback to `realTeachersList` when `lookup_teacher_login_email` fails | list / fallback | Server RPC `lookup_teacher_login_email` | **remove baseline roster fallback** |
| `src/pages/TeacherDashboard.jsx:378, 2644, 2655-2789, 2876, 5893-5972` | `a.assignedDate === '2026-10-17'`, `realCdcsList` dropdowns/lookups, `findBaselineTeacherMatch`, `"-- Select Barangay (22 Barangays) --"`, fallback `'Manolo Fortich CDC'` | list / date / label / fallback | Live `child_development_centers`, `barangays`, `teachers` | **wire to DB / remove** |
| `src/pages/StudentDashboard.jsx:438` | `useState(BILINGUAL_CATEGORIES)` (static alphabet/numbers/colors reference content) | curriculum content | Move to DB or keep strictly as read-only bilingual learning content (see Section 3) | **keep / optional future DB seed** |
| `src/components/teacher/TeacherChildDevelopment.jsx` & `TeacherReportSheet.jsx` | Municipality header `'Municipality of Manolo Fortich, Bukidnon - MSWDO'` | UI header | Jurisdiction branding (not fake counts) | **keep** |
| `services/reports/main.py:74-197` | Queries live `child_development_centers`, `students`, `teachers`, `barangays` | live DB | Already wired to live Supabase REST | **keep** |

---

## 3. Legitimate Reference Data vs. Demo/Baseline Data & Single Age-Level Definition

- **Reference Data vs. Static Census/Demo Data:**
  - `barangays` list (`src/lib/supabaseClient.js:31-54`): Official list of the 22 barangays of Manolo Fortich (also seeded in `public.barangays` by `006`). Can query `public.barangays` dynamically so added/renamed barangays stay authoritative without hardcoded `"22 Barangays"` strings.
  - `preK1Curriculum` & `preK2Curriculum` (`src/lib/curriculumData.js`): Official DepEd/ECCD competency reference framework (used to inspect guides and seed `curricula`/`topics`). Not fake user/student counts.
  - `BILINGUAL_CATEGORIES` (`src/lib/studentLearningData.js`): Pre-K Alphabet/Numbers educational flashcards (learning content, not enrolled learner metrics).
- **Single Source of Truth for Age-Level Definitions:**
  - **SQL:** `public.compute_eccd_age_bracket(p_birthdate date, p_fallback_level text)` (`023_age_brackets_and_legacy_learners_backfill.sql`)
  - **JS:** `computeAgeBracket(birthdate, fallbackLevel)` (`src/lib/ageBrackets.js`)
  - **Boundaries (exact completed calendar months from `birthdate`):**
    - `< 36 months` -> `'ITED (0-2 y/o)'` -> **Proposed plain-English display label:** `Infants & Toddlers (0-2 y/o)`
    - `36–47 months` -> `'Pre-K1 (3-3.11 y/o)'` -> `Pre-K 1 (3-3.11 y/o)`
    - `48–59 months` -> `'Pre-K2 (4-4.11 y/o)'` -> `Pre-K 2 (4-4.11 y/o)`
    - `>= 60 months` -> `'Kindergarten (5+ y/o)'` -> `5 Yrs Old & Above (Transition)`
  - Levels are always computed from `students.birthdate` whenever present; `class.level` is only a fallback when `birthdate` is null.

---

## 4. Number Reconciliation

1. **"Registered Children" (7) vs. "Total Enrollees" (3,041):**
   - `Registered Children` (`7`) in `AdminDashboard.jsx` & `v_admin_dashboard_summary` counts **real verified learner rows in `public.students`** (`approval_status <> 'rejected'`, excluding teachers/admins).
   - `Total Enrollees` (`3,041`) comes from `enrolleePopulationSummary.grandTotal` in `src/lib/enrolleePopulationData.js` (a static historical census file never connected to `students` or `enrollments`).
2. **KPI "Daycare Centers (CDCs) 125" vs. "62 CDCs" / "63 CDCs":**
   - Migration `006_seed_barangays_and_cdcs.sql` inserted **63** rows using abbreviated census names (`BALANBAN CHILD`, `POBLACION TANKULAN`, `ALAE CHILD`, `UPPER GUILANG-`, etc.).
   - Meanwhile, `realCdcsList` (`64` entries) and teacher/admin onboarding used full names (`Balanban Child Development Center`, `St. Joseph Child Development Center`, `Alae Child Development Center`, etc.), creating **~62 duplicate full-name rows alongside the 63 abbreviated rows (`63 + 62 = 125`)** in `public.child_development_centers`.
   - Meanwhile `"62 CDCs"` was hardcoded in `enrolleePopulationSummary.totalCdcs = 62` while `barangayEnrolleesData` had `63` rows!
3. **"9 approved teachers" vs. the Teachers List (84+):**
   - `AdminDashboard.jsx:309-313` queries `teachers` (`status = 'approved' AND is_active = true`) via `count: 'exact', head: true` -> **9** live approved teachers.
   - Immediately beside it, `fetchSyncedTeachersList(supabase)` (`curriculumData.js:974`) initializes the list with **all 84 static records from `realTeachersList`** and overlays the 9 DB teachers on top, making the table display 84+ rows while the KPI shows 9!

Run `supabase/diagnostics/hardcoded_data_check.sql` (read-only SELECTs) to inspect exact DB row counts, CDC duplicates, and status breakdowns.

---

## 5. Archived Baseline Data

All removed baseline figures (`3,041` summary, `June 22, 2026` as-of label, all 63 barangay/CDC rows) have been preserved verbatim in:
- `docs/removed-baseline-data.md`
- `docs/removed-baseline-data.csv`

---

## 6. Stage 2 Changes Applied

- **Deleted Static Data Files (archived in `docs/removed-baseline-data.md` & `docs/removed-baseline-data.csv`):**
  - Removed `src/lib/enrolleePopulationData.js` (`3,041` snapshot & 63 static CDC rows).
  - Removed `src/lib/mswdData.js` (`baselineCdcs`, `baselineAssessments`, `baselineActivityReports`).
- **Admin Overview & Enrollee Population (`MswdOverview.jsx`, `EnrolleePopulation.jsx`, `AdminDashboard.jsx`, `ageBrackets.js`):**
  - Replaced all static counts (`3,041`, `1,001`, `1,596`, `439`, `5`, `"As of June 22, 2026"`, `"22 Barangays • 62 CDCs"`, `"Barangay Census (63 CDCs)"`) with live database counts computed from `students` + `enrollments` + `child_development_centers` + `barangays` using `computeAgeBracket`.
  - Replaced `"ITED (0-2 Y/O)"` with **`Infants & Toddlers (0-2 y/o)`** via `getAgeBracketDisplayLabel()` in `src/lib/ageBrackets.js`.
  - Replaced `"Print / Export"` with **`Download Report`** (live CSV download via `exportReportToCsv`), added **School Year** and **Enrollment Status** filters, dynamic `"As of <latest date>"`, loading skeletons, friendly empty states (`"No enrollees yet. Children appear here once they are registered and approved by their teachers."`), and `"Unavailable"` error states with **Retry**.
  - Wired `activityReports` in `AdminDashboard.jsx` directly to live `materials` rows and `cdcs`/`teachers` directly to `[]` on zero/error instead of static arrays.
- **Services, Admin Subpages & Teacher Dashboard (`curriculumData.js`, `ManageTeachers.jsx`, `CurriculumGuides.jsx`, `ProgramMonitoring.jsx`, `learnersService.js`, `teacherAuthService.js`, `TeacherDashboard.jsx`):**
  - Emptied `realCdcsList` and `realTeachersList` and stopped prepending 84 synthetic teachers in `fetchSyncedTeachersList()` (`curriculumData.js`), so the Teachers list (`9` approved + pending/suspended) matches the live Teachers KPI (`9`).
  - Removed all `realCdcsList` / `realTeachersList` / `"22 Barangays"` / `'2026-10-17'` fallbacks from `ManageTeachers.jsx`, `CurriculumGuides.jsx`, `ProgramMonitoring.jsx`, `learnersService.js`, `teacherAuthService.js`, and `TeacherDashboard.jsx` (which now loads its CDC selector directly from `public.child_development_centers`).
- **Duplicate CDCs Diagnostic (`supabase/diagnostics/cleanup_duplicate_cdcs_preview.sql`):**
  - Added a read-only preview + commented reviewable soft-delete script identifying duplicate abbreviated vs. full-name CDC rows (not run automatically).
- **What Did NOT Change:** Existing dashboard layouts, `BILINGUAL_CATEGORIES` educational flashcards (`studentLearningData.js`), `preK1Curriculum` / `preK2Curriculum` curriculum matrices, `barangays` municipal list, normalized DB triggers/RLS, and real error/zero state semantics.

---

## 7. Before vs. After & Grep Verification

| Metric / Screen | Before | After |
| --- | --- | --- |
| Overview Card / Enrollee Total | Hardcoded `3,041` (`Pre-K 1: 1,001`, `Pre-K 2: 1,596`, `ITED: 439`, `5 Yrs: 5`) | Live `public.students` distinct learner count matching KPI (`7` / actual DB total) |
| Enrollee Population Table | Hardcoded 63 rows `"As of June 22, 2026"` | Live `child_development_centers` × live `students` breakdown `"As of <latest record / today>"` |
| Barangay / CDC Labels | Literal `"22 Barangays • 62 CDCs"` & `"Barangay Census (63 CDCs)"` | Computed dynamically (`N Barangays • M CDCs`) |
| Teachers Roster & Dropdowns | 84 hardcoded rows mixed with 9 live DB teachers | Only real DB rows from `public.teachers` (matches KPI `9`) |
| Activity & Assessment Lists | Initialized with `baselineActivityReports` (fake Oct 2026 rows) | Initialized empty and populated strictly from live `materials` / `eccd_assessments` |

- **Grep Check:** Searched `src/`, `services/`, and `supabase/functions/` for `enrolleePopulationData`, `mswdData`, `baselineActivityReports`, `baselineAssessments`, `baselineCdcs`, `3041`, `3,041`, `1,001`, `1,596`, `June 22, 2026`, `62 CDC`, `63 CDC`, and `22 Barangay` -> **0 matches**.
- **Syntax Check:** All 11 modified `.js` / `.jsx` files parsed cleanly with `esbuild`.
- **Could Not Verify Locally:** Full `npm run build` failed inside the Windows sandbox with `EPERM` on Vite's temporary config file (`vite.config.js.timestamp-*.mjs`), and live Supabase row outputs could not be queried offline.

---

## 8. How I Can Check It Myself

1. **Run Read-Only Checks in Supabase SQL Editor:**
   - Run `supabase/diagnostics/hardcoded_data_check.sql` to see the exact DB counts (`total_barangays`, `active_non_deleted_rows`, `students` by status & age bracket, `teachers` by status, `enrollments`).
   - Run Section 1 of `supabase/diagnostics/cleanup_duplicate_cdcs_preview.sql` to inspect which CDC rows are abbreviated duplicates of full-name centers before deciding whether to run Section 2.
2. **Confirm All Numbers Agree (KPI = Enrollee Population = Teacher Roster = Report):**
   - **Admin Overview (`/admin/overview`):** Confirm **Registered Children (Pre-K 3–4.11 y/o)** matches **Enrollee Population -> Total Enrollees** (filtered to Pre-K 1 + Pre-K 2) and **Core Function 1** summary text. Confirm **Manage Teachers** row count equals the **Approved Teachers** KPI (plus any pending/suspended teachers).
3. **Add & Remove a Test Learner End-to-End:**
   - Register/link a test child via Parent Onboarding with a valid Pre-K 1 birthdate, approve the child in **Teacher -> My Learners** (`/teacher/learners`), refresh **Admin -> Overview** (`/admin/overview`) and **Enrollee Population** (`/admin/enrollees/census`), and export **Reports -> Class Enrollment** (`/admin/reports`).
   - **Expected:** Teacher roster, Admin Registered Children KPI, Enrollee Population Pre-K 1 & CDC total, and the exported CSV report all increment by **+1** simultaneously; removing/withdrawing the learner decrements all of them by **1**.
4. **Empty State Check:**
   - Filter **Enrollee Population** to a School Year or Barangay with `0` learners (or on a fresh empty database).
   - **Expected:** Displays `0` in KPI cards and the friendly empty message *"No enrollees yet. Children appear here once they are registered and approved by their teachers."* (never `3,041`).
5. **Rollback Steps (if ever needed):**
   - Static values are preserved in `docs/removed-baseline-data.md` and `docs/removed-baseline-data.csv`, or revert the frontend git commit (`git revert <commit>`) and rebuild.

