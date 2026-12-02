# Rename Table: `cdcs` -> `child_development_centers`

## 1. Dependency Audit
Before renaming, all references to `public.cdcs` were audited across:
- **Database & Migrations:** `001` (table, `cdcs_pkey`, `idx_cdcs_barangay`), `002`/`003`/`005`/`006`/`009`/`010`/`012`/`016`/`017`/`018`/`022`/`023`/`024`/`025` (`v_cdc_enrollment_counts`, `supabase_realtime` publication, FK references from `teachers.cdc_id`, `classes.cdc_id`, `students.cdc_id`, `announcements.cdc_id`, `curriculum_guide_assignments.cdc_id`).
- **Diagnostic SQL:** `supabase/diagnostics/registration_codes.sql`.
- **Edge Functions:** `notification-email-preferences/index.ts`, `teacher-approval/index.ts`, `teacher-register/index.ts`.
- **Python Report Service:** `services/reports/main.py` (`fetch_supabase_rows("cdcs", ...)`).
- **Frontend & Services:** `AdminManageUsers.jsx`, `DaycareCenterMonitoring.jsx`, `cdcService.js`, `curriculumData.js`, `curriculumService.js`, `learnersService.js`, `AdminDashboard.jsx`, `ManageTeachers.jsx`, `ManageUsers.jsx`, `TeacherDashboard.jsx`, `useRealtimeSync.js`.

## 2. Migration & Column-Naming Choice
- **Migration:** `supabase/migrations/027_rename_cdcs_to_child_development_centers.sql`
  - Idempotently renames `public.cdcs` -> `public.child_development_centers`.
  - Renames `cdcs_pkey` -> `child_development_centers_pkey` and `idx_cdcs_barangay` -> `idx_child_development_centers_barangay`.
  - Refreshes `public.v_cdc_enrollment_counts` (`security_invoker = true`) and ensures `child_development_centers` is in `supabase_realtime`.
  - **Column Names Preserved:** Foreign key columns named `cdc_id` on `teachers`, `classes`, `students`, `announcements`, and `curriculum_guide_assignments` were intentionally kept as `cdc_id` because they are clear, unambiguous, and preserving them avoids unnecessary breaking changes to every payload and RLS policy.
- **Rollback Script:** `supabase/migrations/027_rollback_child_development_centers_to_cdcs.sql`
  - Reverts `child_development_centers` -> `cdcs` and restores the original constraint/index names.

## 3. Exact Deployment Order (Critical)
> [!CAUTION]
> **Do NOT deploy the updated app before running Migration 027.** If the app is deployed first, all queries to `.from('child_development_centers')` and `child_development_centers(...)` relation selects will fail with `404 / relation does not exist`.

1. **Run Migration 027** (`supabase/migrations/027_rename_cdcs_to_child_development_centers.sql`) in Supabase SQL Editor.
2. **Deploy Edge Functions** (`notification-email-preferences`, `teacher-approval`, `teacher-register`) and the **Python Report Service** (`services/reports/main.py`).
3. **Deploy the Frontend App** (`npm run build` + hosting deploy).
4. **If Rollback is Needed:** Run `supabase/migrations/027_rollback_child_development_centers_to_cdcs.sql` and redeploy the previous app/functions/report-service versions.

## 4. How I Can Check It Myself
1. **Role:** Admin -> **Daycare Centers** (`/admin/centers`) and **Manage Users** (`/admin/users/teachers`).
   - **Expected:** All Child Development Centers load, create/edit works, and teacher/student CDC names display normally.
2. **Role:** Teacher -> **My Learners** (`/teacher/learners`).
   - **Expected:** Assigned CDC name loads from `child_development_centers` without errors.
3. **Role:** Admin -> **Reports** (`/admin/reports`).
   - **Expected:** Python report service generates CDC/enrollment reports without `cdcs` table errors.
