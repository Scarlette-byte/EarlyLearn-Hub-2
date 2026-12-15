-- =============================================================================
-- PENDING CONTRACT 01: Archive/Delete Legacy [PREFIX] Hack Rows from public.materials
-- =============================================================================
-- Reason   : Cloud audit Section 14B found 12 [MSWD_ASSIGNMENT] rows and 9 [MEDIA_CHUNK] rows
--            (~15.6 MB in materials.content_text). After migration 053 backfills [MSWD_ASSIGNMENT]
--            into public.mswd_topic_assignments and migrate_chunked_media_to_storage.mjs
--            moves [MEDIA_CHUNK] rows into teacher-materials Storage, these source rows bloat backups.
-- Evidence : Audit Section B & 14B; Frontend switched to mswd_topic_assignments & Storage.
-- Safety   : Run Step 1 Pre-Checks first. BOTH counts MUST be 0 before running Step 2.
-- =============================================================================

-- STEP 1 (READ-ONLY PRE-CHECKS — MUST RETURN 0 FOR ALL ROWS)
SELECT 'unmigrated_mswd_assignments' AS check_name, count(*) AS blocking_rows
FROM public.materials m
WHERE m.title LIKE '[MSWD_ASSIGNMENT]%'
  AND NOT EXISTS (
    SELECT 1 FROM public.mswd_topic_assignments a WHERE a.legacy_material_id = m.id
  )
UNION ALL
SELECT 'unmigrated_sbchunk_urls', count(*)
FROM public.materials m
WHERE coalesce(to_jsonb(m)->>'content_url', '') LIKE 'sbchunk://%';

-- STEP 2 (DESTRUCTIVE CONTRACT — execute ONLY after Step 1 returns 0 and backup exists)
-- Creates a backup table in audit schema first before deleting.
/*
BEGIN;

CREATE TABLE IF NOT EXISTS audit.archived_legacy_material_hacks AS
SELECT * FROM public.materials
WHERE false;

INSERT INTO audit.archived_legacy_material_hacks
SELECT m.*
FROM public.materials m
WHERE m.title LIKE '[MSWD_ASSIGNMENT]%'
   OR m.title LIKE '[MEDIA_CHUNK]%'
   OR m.title LIKE '[TEACHER_PROFILE_SYNC]%'
   OR m.title LIKE '[TEACHER_ANNOUNCEMENT]%'
   OR m.title LIKE '[ECCD_ASSESSMENT]%'
   OR m.title LIKE '[PARENT_CREDENTIAL_SYNC]%'
   OR m.title LIKE '[TEACHER_CREDENTIAL_SYNC]%'
ON CONFLICT DO NOTHING;

DELETE FROM public.materials
WHERE title LIKE '[MSWD_ASSIGNMENT]%'
   OR title LIKE '[MEDIA_CHUNK]%'
   OR title LIKE '[TEACHER_PROFILE_SYNC]%'
   OR title LIKE '[TEACHER_ANNOUNCEMENT]%'
   OR title LIKE '[ECCD_ASSESSMENT]%'
   OR title LIKE '[PARENT_CREDENTIAL_SYNC]%'
   OR title LIKE '[TEACHER_CREDENTIAL_SYNC]%';

COMMIT;
*/

-- ROLLBACK SCRIPT
/*
BEGIN;
INSERT INTO public.materials
SELECT * FROM audit.archived_legacy_material_hacks
ON CONFLICT (id) DO NOTHING;
COMMIT;
*/
