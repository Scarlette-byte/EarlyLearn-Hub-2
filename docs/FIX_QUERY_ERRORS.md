# Fix Report: Admin Dashboard Query Errors (404, 400, 409)

## 1. Root Causes & Grouping

### Same Root Cause (Table Rename + PostgREST Schema Cache):
1. **`404 GET /rest/v1/child_development_centers?...&deleted_at=is.null`**
2. **`400 GET /rest/v1/teachers?...child_development_centers(id,name,barangay)`**
3. **`400 GET /rest/v1/students?...child_development_centers(id,name)...`**
   - **Cause:** The frontend already queries `child_development_centers`, while the database either had not completed Migration `027`, was missing `deleted_at` on `child_development_centers`, or PostgREST's schema cache had not been reloaded (`NOTIFY pgrst, 'reload schema'`).

### Separate Root Causes:
4. **`400 GET /rest/v1/eccd_assessments?select=*&order=updated_at.desc`**
   - **Cause:** `004_eccd_and_consents.sql` created `eccd_assessments` with `created_at` only — no `updated_at` column existed, so `order=updated_at.desc` failed with `400`.
5. **Repeated `409` on `/rest/v1/profiles?id=eq.<uuid>` (4 UUIDs)**
   - **Cause:** `AdminDashboard.jsx` (`loadUsers`) and `curriculumData.js` ran `supabase.from('profiles').delete().eq('id', u.id)` on every load for rows matching `isDummyTeacherAccount(u)`. Because those 4 profiles are referenced by foreign keys (e.g. `teachers`, `eccd_assessments.assessor_id` with `ON DELETE RESTRICT`), PostgreSQL rejected the `DELETE` with `409 Conflict` on every dashboard load/sync.

---

## 2. Fixes Applied

- **Diagnostic SQLs:**
  - `supabase/diagnostics/rename_check.sql`: Read-only check for `cdcs` vs `child_development_centers`, columns (including `deleted_at`), FKs, and RLS policies.
  - `supabase/diagnostics/profiles_conflicts.sql`: Read-only check for the 4 UUIDs and their referencing rows.
- **Migration `028_schema_alignment_and_eccd_updated_at.sql`:**
  - Ensures `deleted_at` exists on `child_development_centers`.
  - Adds `updated_at timestamptz NOT NULL DEFAULT now()` to `eccd_assessments` + `BEFORE UPDATE` trigger `trg_eccd_assessments_updated_at`.
  - Runs `NOTIFY pgrst, 'reload schema';` to refresh PostgREST's schema cache.
- **Frontend (`AdminDashboard.jsx`, `curriculumData.js`):**
  - Removed the automatic `profiles.delete()` side-effect from `loadUsers()` and `curriculumData.js` so 409 Conflict loops never occur.

---

## 3. How I Can Check It Myself

1. **Run Diagnostic & Migrations in Supabase SQL Editor (in order):**
   1. Run `supabase/diagnostics/rename_check.sql` to inspect current table state.
   2. Run `supabase/migrations/027_rename_cdcs_to_child_development_centers.sql` (if not already applied).
   3. Run `supabase/migrations/028_schema_alignment_and_eccd_updated_at.sql`.
   4. Run `NOTIFY pgrst, 'reload schema';` (included at the end of `028`).
2. **Verify in Browser Network Tab:**
   - **Role:** Admin -> open `/admin/overview` with DevTools **Network** tab open.
   - **Expected:** `child_development_centers`, `teachers`, `students`, and `eccd_assessments` all return **200 OK**, zero `409` requests to `profiles` appear, and KPI cards display live database counts.
