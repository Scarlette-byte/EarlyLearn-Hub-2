# Database & App Apply Order

> **CRITICAL — Step 0 before ANY database migration:**
> Take a **full database dump** (`pg_dump` / Supabase dashboard backup) AND **export Supabase Storage buckets** (`curriculum-guides`, `learning-materials`, `material-files`, `student-submissions`, `teacher-proofs`) before executing any SQL or deploy.

1. **Step 0 — Full Backup (Mandatory):** Export full Postgres database + Storage bucket objects.
2. **Pre-flight Read-Only Diagnostic:** Run `supabase/diagnostics/schema_inventory.sql` (SELECT-only) in the Supabase SQL Editor to snapshot row counts, existing objects, and any cloud-only rows before applying migrations.
3. **Run new SQL migrations in numeric order** in `supabase/migrations/` (currently `049_baseline_missing_repo_objects.sql` through `054_backfill_eccd_and_legacy_learners.sql` after `001`–`048`):
   - `049_baseline_missing_repo_objects.sql`
   - `050_schema_hygiene_timestamps_fks_indexes.sql`
   - `051_normalize_eccd_domain_scores_and_views.sql`
   - `052_fix_broken_functions_triggers_and_rls.sql`
   - `053_backfill_materials_metadata_and_announcements.sql`
   - `054_backfill_eccd_and_legacy_learners.sql`
4. **Post-migration schema & integrity verification:**
   - Run the verification queries recorded in `docs/NORMALIZATION_PLAN.md` / `docs/NORMALIZATION_REPORT.md` (row counts, `eccd_domain_scores` parity, `mswd_topic_assignments` parity, referential integrity checks, access-matrix equivalence).
   - If any table or column was renamed, run `supabase/diagnostics/rename_leftovers.sql` and confirm sections 1–4 return **0 rows**.
   - **Rollback note:** If an additive/backfill step fails or regresses, run the matching `supabase/rollbacks/049_rollback.sql` .. `054_rollback.sql` in reverse order.
5. **Reload PostgREST schema cache:** Run `NOTIFY pgrst, 'reload schema';` immediately after `049`–`054` finish so new tables, columns, views, and RPC signatures are exposed.
6. **Deploy Edge Functions & Python Report Service (if modified):**
   - `notification-email-preferences`
   - `delete-teacher`
   - `teacher-register`
   - `services/reports/` (`uvicorn main:app`)
7. **Deploy the Frontend App:** Run `npm run build` (`vite build`) and deploy `dist/`.
8. **Optional Post-Stabilization Contract (`supabase/pending/`):** Only AFTER live soak testing confirms the updated frontend, Edge Functions, and Python report service work end-to-end across all roles, review pre-checks in `supabase/pending/README.md` and apply `pending_01`–`pending_04` manually if desired.
