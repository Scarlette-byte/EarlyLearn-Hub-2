# Safe Web & Code Cleanup Applied (`docs/CLEANUP_APPLIED.md`)

**Date:** 2026-12-15  
**Safety Rule:** Only items verified as **UNUSED** and **Low-Risk** across `src/`, `tests/`, `scripts/`, `supabase/`, and `services/reports/` (plus dynamic imports, route tables, and string-based invocations) were removed or un-exported. Any uncertain or potentially referenced item was retained intentionally.

---

## 1. Removed Unused Files (11 Files)

| Removed File | Evidence & Search Scope | Risk |
|---|---|---|
| `src/pages/ManageTeachers.jsx` | Superseded by `src/components/admin/AdminManageUsers.jsx`; 0 imports/routes in `src/` | Low |
| `src/pages/ManageUsers.jsx` | Superseded by `src/components/admin/AdminManageUsers.jsx`; 0 imports/routes in `src/` | Low |
| `src/pages/TeacherSignUp.jsx` | Superseded by `/login` unified registration + `/auth/setup`; 0 imports/routes in `src/` | Low |
| `src/components/admin/ChildDevelopmentMonitoring.jsx` | Superseded by `src/components/admin/DaycareCenterMonitoring.jsx` & `ProgramMonitoring.jsx`; 0 imports | Low |
| `src/components/admin/ChildRecordsManagement.jsx` | Superseded by `src/components/admin/EnrolleePopulation.jsx`; 0 imports | Low |
| `src/components/teacher/TeacherActivityNotifications.jsx` | Superseded by `src/components/NotificationBell.jsx`; 0 imports | Low |
| `src/components/ui/ActionOverflowMenu.jsx` | 0 imports across `src/` & `tests/` | Low |
| `src/components/ui/HeroBanner.jsx` | Re-exported by `src/components/ui/index.js` only, 0 page/component callers | Low |
| `src/lib/cdcService.js` | Legacy `cdcs` CRUD helper; 0 imports across `src/` & `tests/` | Low |
| `src/lib/submissionsService.js` | Legacy `submissions` helper replaced by `src/lib/progressFlowService.js`; 0 imports | Low |
| `src/assets/lottie/loader-dots.json` | Unused Lottie asset (0 imports across `src/` & `index.html`) | Low |

---

## 2. Removed Dead Exports, Styles, State & Dependencies

| Target File | Change Made | Evidence |
|---|---|---|
| `src/components/ui/index.js` | Removed dead re-exports: `Toast`, `HeroBanner`, `StatCardSkeleton`, `TableRowSkeleton` | 0 callers outside `ui/` |
| `src/components/DashboardLayout.jsx` | Removed unused `PIN_STORAGE_KEY` constant | 0 references anywhere |
| `src/index.css` | Removed unused 8 `--elh-*` custom CSS properties, `.safe-x`, `.animate-rise`, and `.cloud*` classes | 0 matches in JSX/CSS |
| `src/lib/loadingTimings.js` | Removed unused `LOADER_SHOW_DELAY_MS` export | 0 references in `src/`, `tests/`, `scripts/` |
| `src/lib/mediaStorage.js` | Dropped `export` on internal `FILE_SIZE_LIMITS`; removed unused `ACCEPTED_FILE_TYPES_STRING` | `Select-String` verified internal-only / 0 callers |
| `src/lib/progressFlowService.js` | Dropped `export` on internal `invalidateSubmissionQueries` (still called internally at line 439) | `Select-String` verified internal-only |
| `src/lib/queryClient.js` | Removed unused `invalidateAllDashboardData` export | 0 references |
| `src/lib/curriculumService.js` | Removed unused `createTopicInDb`, `createAssignmentInDb` exports | Replaced by RPC `assign_topic_to_class` |
| `src/pages/AdminDashboard.jsx` | Removed dead state/handlers: `profiles`, `usersMsg`, `approvals`, `loadUsers`, `deleteMaterial`, `loadApprovals`, `decideApproval` | Replaced by child admin components |
| `src/pages/TeacherDashboard.jsx` | Removed dead legacy handlers `handleDeleteSubmission`, `handleRetrieveSubmission`, `handlePermanentDeleteSubmission` and legacy `[TEACHER_ANNOUNCEMENT]` `materials` query | Legacy UI paths removed; announcements served via `public.announcements` |
| `src/pages/StudentDashboard.jsx` | Removed unused state/helpers `dbStudentSummary`, `studentSummaryLoading`, `mobileNavOpen`, `renderNavIcon`, and legacy `[TEACHER_ANNOUNCEMENT]` `materials` query | 0 active UI bindings |
| `services/reports/requirements.txt` | Removed unused `docxtpl` dependency | Report builder uses `python-docx` (`docx`) directly |

---

## 3. Intentionally Retained Items (Protected / Uncertain / Compatibility)

- **`supabase/functions/create-admin/index.ts`:** Kept — `tests/api/earlylearn.postman_collection.json` line `937` asserts that calls return `410 Gone`.
- **`public/templates/reports/*.docx`:** Kept — used as offline/unset-URL fallback by `src/lib/templateExport.js` line `91`.
- **`public/_redirects` & legacy route redirects:** Kept so SPA client routing and bookmarked URLs continue working across static hosts.
- **`StatCardSkeleton` & `TableRowSkeleton` internal definitions in `src/components/ui/Skeleton.jsx`:** Kept inside `Skeleton.jsx` (used internally by `DashboardSkeleton` at lines 63–66), only removed from barrel `ui/index.js`.
- **Legacy fallback reads in `src/lib/learnersService.js`, `src/lib/teacherAuthService.js`, `src/lib/curriculumService.js`, `src/lib/curriculumData.js`:** Retained behind guarded fallbacks & prefix-exclusion filters until you execute `supabase/pending/pending_01` and `pending_04`.
- **`localStorage` UI preferences:** Kept unchanged so existing cached view preferences and visit flags work identically.

---

## 4. Verification After Final Cleanup

- **Zero-reference check (`Select-String` across `src/`, `tests/`, `scripts/`, `index.html`):** Exit code `0`; 0 remaining references to any removed file, dead export (`LOADER_SHOW_DELAY_MS`, `ACCEPTED_FILE_TYPES_STRING`, `invalidateAllDashboardData`), `PIN_STORAGE_KEY`, or removed CSS classes/variables.
- **Production build (`npm run build`):** Passed (`7689` modules transformed in `54.10s`).
- **Frontend unit tests (`npm run test`):** Passed (`9` test files, `32` tests passed in `5.85s`).
- **Palette check (`npm run check:palette`):** Exit code `0`.
- **Python report service tests (`python -m pytest tests/test_reports.py -v`):** `4 passed` (`3` upstream deprecation/key-length warnings).
