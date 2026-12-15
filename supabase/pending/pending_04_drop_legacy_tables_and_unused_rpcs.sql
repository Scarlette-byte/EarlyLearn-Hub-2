-- =============================================================================
-- PENDING CONTRACT 04: Drop Superseded Pre-001 Tables & Cloud-Only Unused Functions
-- =============================================================================
-- Reason   : Live cloud still retains 4 legacy/superseded tables (curriculum_assignments: 0 rows,
--            submission_feedback: 0 rows, curriculum_guide: 51 rows, learners: 18 rows) and
--            stale cloud-only functions (get_my_role, get_teachers_for_barangay_public,
--            trg_notify_announcement_posted, assign_app_role).
-- Evidence : Audit Sections A.5, B, D; Section 15 confirmed 0 unlinked parents in learners.
-- =============================================================================

-- STEP 1 (READ-ONLY PRE-CHECK — verify zero active code reads & check live counts)
SELECT
  (SELECT count(*) FROM public.curriculum_assignments) AS curriculum_assignments_rows,
  (SELECT count(*) FROM public.submission_feedback) AS submission_feedback_rows,
  (SELECT count(*) FROM public.curriculum_guide) AS curriculum_guide_rows,
  (SELECT count(*) FROM public.learners) AS learners_rows;

SELECT schemaname, relname, seq_scan, idx_scan, n_tup_ins, n_tup_upd, n_tup_del
FROM pg_stat_user_tables
WHERE schemaname = 'public'
  AND relname IN ('curriculum_assignments', 'submission_feedback', 'curriculum_guide', 'learners');

-- STEP 2 (DESTRUCTIVE CONTRACT — execute ONLY after verifying 0 new scans post-Switch & backup)
/*
BEGIN;

-- Archive non-empty legacy tables to audit schema before dropping from public
CREATE TABLE IF NOT EXISTS audit.archive_curriculum_guide AS SELECT * FROM public.curriculum_guide;
CREATE TABLE IF NOT EXISTS audit.archive_learners AS SELECT * FROM public.learners;

-- Remove learners from supabase_realtime if present
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'learners'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.learners;
  END IF;
END $$;

DROP TABLE IF EXISTS public.curriculum_assignments CASCADE;
DROP TABLE IF EXISTS public.submission_feedback CASCADE;
DROP TABLE IF EXISTS public.curriculum_guide CASCADE;
DROP TABLE IF EXISTS public.learners CASCADE;

-- Drop confirmed unused stale / cloud-only functions (after confirming pg_stat_user_functions = 0)
DROP FUNCTION IF EXISTS public.get_my_role();
DROP FUNCTION IF EXISTS public.get_teachers_for_barangay_public(text);
DROP FUNCTION IF EXISTS public.trg_notify_announcement_posted();
-- Review assign_app_role before uncommenting:
-- DROP FUNCTION IF EXISTS public.assign_app_role(uuid, text, text);

NOTIFY pgrst, 'reload schema';
COMMIT;
*/

-- ROLLBACK SCRIPT (restores schema/rows from audit.archive_* or pre-contract pg_dump)
/*
CREATE TABLE IF NOT EXISTS public.curriculum_guide AS SELECT * FROM audit.archive_curriculum_guide;
CREATE TABLE IF NOT EXISTS public.learners AS SELECT * FROM audit.archive_learners;
*/
