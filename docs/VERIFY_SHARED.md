# Shared Verification Report (`S1`, `D1`, `D2`, `D3`)

**Date:** 2026-11-29  
**Mode:** VERIFY ONLY (no app code, migrations, or data modified)  
**Verification Basis:** Code reading, migration inspection (`supabase/migrations/001..013`), and unit tests (`tests/qaFeedback.test.js`, `tests/roles.test.js`). Live browser E2E against Supabase was **not** run because `.env.test` points to the production Supabase URL (safety guard aborts E2E runs against production).

---

## Summary Table

| ID | Item | Status | Evidence |
| --- | --- | --- | --- |
| **S1** | Teacher Registration Code Parent Sign-Up | **PARTIAL** | `src/pages/SignUp.jsx:58-237`, `src/lib/learnersService.js:167-227`, `supabase/migrations/012_qa_feedback_fixes.sql:7-65`, `tests/qaFeedback.test.js` (code reading + Vitest; migrations `001..013` applied in Supabase; live browser test against staging not run because `.env.test` points to production) |
| **D1** | Normalized Schema (`teachers`, `students`, `parents`, `classes`, `enrollments`, `cdcs`, `barangays`, `submissions`, etc.) | **PARTIAL** | `supabase/migrations/001..013` define all normalized tables, FKs, indexes, and RLS, **but** `SignUp.jsx:171-190` still calls `packLearnerContactMeta` (packed metadata string in `profiles.contact_number`) |
| **D2** | Private Storage for Student Submissions | **WORKING** | `supabase/migrations/007_storage_buckets_and_rls.sql`, `src/lib/mediaStorage.js` (code reading: private buckets, signed URLs, path-based RLS; no Base64/chunk storage in new flows) |
| **D3** | Data Truth (DB vs Static / `localStorage`) | **PARTIAL** | `src/lib/dashboardService.js`, `src/lib/cdcService.js`, `src/lib/curriculumService.js` use Supabase, **but** `src/lib/curriculumData.js` and `src/lib/learnersService.js` still retain `localStorage` fallback caches and `realTeachersList` baseline fallback |

---

## Item Details & Manual Verification Steps

### S1 — Teacher Registration Code Parent Sign-Up (`PARTIAL`)
- **Evidence:**
  - `src/lib/learnersService.js:167-227`: Normalizes code (`trim().toUpperCase().replace(/\s+/g, '')`), calls `supabase.rpc('verify_teacher_registration_code', { p_code })`, returns explicit `reason` (`blank`, `invalid`, `inactive`, `ok`).
  - `supabase/migrations/012_qa_feedback_fixes.sql:7-65`: Defines `SECURITY DEFINER` RPC `verify_teacher_registration_code(p_code text)` granted to `anon, authenticated` without exposing `teachers` rows to `anon`.
  - `src/pages/SignUp.jsx:120-162`: Enforces `validatePassword` (`PASSWORD_MIN_LENGTH = 8`), passes `class_id`, `cdc_id`, and `approval_status: 'pending'`.
  - **Gap:** Live browser E2E has not been run on a separate staging DB yet (`.env.test` points to production), and there is no expiration/single-use tracking on `teachers.registration_code` (codes are reusable per teacher until deactivated).
- **How to check yourself:**
  1. Open `/signup` logged out: test a blank code, an invalid code (`INVALID-999`), and a valid teacher code in lowercase with spaces (`  elh-dalirig-01  `).
  3. **Expected:** Blank/invalid codes show clear inline errors; valid code shows the matched teacher, CDC, and barangay and creates a `pending` parent account. Failure looks like `"Invalid registration code"` on a valid teacher code or exposing a list of all teachers to `anon`.

### D1 — Normalized Schema (`PARTIAL`)
- **Evidence:** `supabase/migrations/001_core_locations_and_users.sql` through `013_nutritional_and_mapping.sql` define `barangays`, `cdcs`, `profiles`, `teachers`, `parents`, `students`, `student_parents`, `classes`, `enrollments`, `curricula`, `topics`, `assignments`, `materials`, `submissions`, `submission_files`, `submission_feedback`, `announcements`, `notifications`, `audit_logs`, and `admin_invites`.
- **Gap:** `SignUp.jsx:171-190` still packs metadata into `profiles.contact_number` via `packLearnerContactMeta` for backward compatibility, and `learnersService.js` queries both `students` and legacy `learners` references in older helpers.
- **Smallest fix:** Once `001..013` are applied, remove `packLearnerContactMeta` writes from `SignUp.jsx` and write only to `parents` / `students` / `student_parents` / `enrollments`.
- **How to check yourself:** Log in to Supabase Dashboard → Table Editor and verify `students`, `parents`, `teachers`, `classes`, `enrollments`, `submissions`, `submission_feedback`, and `cdcs` exist with RLS enabled.

### D2 — Private Storage for Student Submissions (`WORKING`)
- **Evidence:** `supabase/migrations/007_storage_buckets_and_rls.sql` defines private buckets and path-scoped RLS policies; `src/lib/mediaStorage.js` uploads files to Storage and retrieves short-lived signed URLs rather than storing Base64 chunks in `materials`.
- **How to check yourself:** Log in as a **Parent**, submit an activity file on `/student-dashboard`, then check Supabase Storage → bucket permissions (direct unauthenticated public URL should fail; signed URL works in-app).

### D3 — Data Truth (`PARTIAL`)
- **Evidence:**
  - **DB-backed:** `dashboardService.js`, `cdcService.js`, `curriculumService.js`, `submissionsService.js`, `NotificationBell.jsx`, `ReportsGeneration.jsx`.
  - **Static / `localStorage` fallbacks remaining:** `src/lib/curriculumData.js` (`earlylearn_teacher_profiles_override`, `earlylearn_curriculum_assignments`, `earlylearn_teacher_modules`), `src/lib/learnersService.js` (`realTeachersList`, `earlylearn_student_eccd_*`).
- **Smallest fix:** Remove the `localStorage` fallback reads/writes in `curriculumData.js` and `learnersService.js` after confirming all migrations (`001..013`) are applied.
- **How to check yourself:** Open `/admin-dashboard`, `/teacher-dashboard`, and `/student-dashboard` in an incognito window (empty `localStorage`) and confirm counts match Supabase table rows.

---

## Counts & Prioritized Failure List
- **Counts:** `1 WORKING`, `3 PARTIAL`, `0 BROKEN`, `0 MISSING`, `0 REMOVED-BY-DECISION`.
- **Prioritized Next Fixes:**
  1. **(High)** Test `S1` in a live browser against staging (or incognito on your environment) since migrations `001..013` are now applied.
  2. **(Medium)** Remove `localStorage` fallbacks (`D3`) and `packLearnerContactMeta` (`D1`).
