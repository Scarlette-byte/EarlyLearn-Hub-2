# Database & App Apply Order

> **CRITICAL — Step 0 before ANY database migration:**
> Take a **full database dump** (`pg_dump` / Supabase dashboard backup) AND **export Supabase Storage buckets** (`curriculum-guides`, `learning-materials`, `material-files`, `student-submissions`, `teacher-proofs`) before executing any SQL or deploy.

1. **Step 0 — Full Backup (Mandatory):** Export full Postgres database + Storage bucket objects.
2. **Pre-flight Read-Only Diagnostic:** Run `supabase/diagnostics/schema_inventory.sql` and `supabase/diagnostics/audit_coverage.sql` (SELECT-only) in the Supabase SQL Editor to snapshot baseline counts and coverage.
3. **Run new SQL migrations in numeric order** in `supabase/migrations/`:
   - `049_baseline_missing_repo_objects.sql` .. `054_backfill_eccd_and_legacy_learners.sql`
   - `055_app_settings_and_report_overview.sql`
   - `056_audit_system_normalization_proof.sql`
4. **Ensure audit trigger coverage across normalized/all tables:** Run `SELECT audit.enable_all_tables();` (included at the end of `056`, and re-run anytime after applying normalization/table migrations) and verify `supabase/diagnostics/audit_coverage.sql` Sections 1 & 2 return **0 rows**.
5. **Post-migration schema & integrity verification:**
   - Run the verification queries in `docs/NORMALIZATION_REPORT.md` and `docs/ADMIN_REPORTS_AUDIT.md`.
   - If any table or column was renamed, run `supabase/diagnostics/rename_leftovers.sql` and confirm sections 1–4 return **0 rows**.
   - **Rollback note:** Run matching `supabase/rollbacks/049_rollback.sql` .. `056_rollback.sql` in reverse order if needed.
6. **Reload PostgREST schema cache:** Run `NOTIFY pgrst, 'reload schema';`.
7. **Deploy Edge Functions & Python Report Service:**
   - Edge Functions: `notification-email-preferences`, `delete-teacher`, `teacher-register`, `log-auth-attempt`
   - Python Report Service: `services/reports/` (`uvicorn main:app`)
8. **Deploy the Frontend App:** Run `npm run build` (`vite build`) and deploy `dist/`.
9. **Optional Post-Stabilization Pending Scripts (`supabase/pending/`):** Review pre-checks in `supabase/pending/README.md` (`pending_01`..`pending_05`) only after 7–14 days of live soak testing.
