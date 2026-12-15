# Pending Destructive / Contract Scripts (`supabase/pending/`)

**IMPORTANT:** The Supabase CLI (`supabase db push`) does **NOT** execute files in `supabase/pending/`. Nothing destructive is placed inside `supabase/migrations/`.

## Prerequisites Before Running Any File Here
1. Migrations `001`–`054` have been applied and verified cleanly.
2. `node scripts/migrate_chunked_media_to_storage.mjs` has been run cleanly (moving `[MEDIA_CHUNK]` rows into Storage and updating `sbchunk://` URLs to `storage://` / signed paths).
3. The updated frontend, Edge Functions, and Python report service have been deployed and verified in production for **at least 7–14 days** with zero errors referencing legacy tables/columns.
4. You have taken a fresh backup (`pg_dump` + Storage export) right before executing each script.

## Execution Order & Pre-Check Rule
Every script begins with **Pre-Check SQL (`SELECT`)** that **MUST return `0`** (for bad/unmigrated counts) before running the commented/wrapped transaction block (`BEGIN; ... COMMIT;`). Each file also contains its rollback SQL or backup-restore note at the bottom.

1. `pending_01_archive_legacy_material_prefix_rows.sql` — Delete migrated `[MSWD_ASSIGNMENT]` and `[MEDIA_CHUNK]` (plus empty `[TEACHER_PROFILE_SYNC]`/`[TEACHER_ANNOUNCEMENT]`/`[ECCD_ASSESSMENT]`) rows from `public.materials`.
2. `pending_02_drop_redundant_indexes.sql` — Drop the 5 prefix-redundant indexes identified in `schema_inventory.sql` Section 10C (plus `idx_email_outbox_due`).
3. `pending_03_drop_legacy_hybrid_columns.sql` — Drop redundant legacy columns (`legacy_contact_backup`, `announcements.message/created_by`, `child_development_centers.barangay/official_teacher_name/official_enrollment_count`, `profiles.barangay/cdc_name`, `teachers.barangay/teacher_code`, `submissions.material_id/answer_text/created_at`, `materials.content_url/curriculum_guide_id`) after verifying 0 reads/writes.
4. `pending_04_drop_legacy_tables_and_unused_rpcs.sql` — Drop superseded legacy tables (`public.curriculum_assignments`, `public.submission_feedback`, `public.curriculum_guide`, `public.learners`) and confirmed-unused cloud-only functions (`get_my_role`, `get_teachers_for_barangay_public`, `trg_notify_announcement_posted`, `assign_app_role` if verified unused).
