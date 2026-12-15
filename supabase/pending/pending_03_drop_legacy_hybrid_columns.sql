-- =============================================================================
-- PENDING CONTRACT 03: Drop Legacy & Redundant Columns Across Core Tables
-- =============================================================================
-- Reason   : After all UI, Edge Functions, Report Service, and views read exclusively from
--            normalized columns & joins, drop pre-001 hybrid/backup columns.
-- Evidence : Audit Sections A.5, C.2, C.3; zero remaining reads in Stage 3 code.
-- Safety   : Ensure Step 1 returns 0 across every check AND all Edge Functions/UI are deployed.
--            Rebuilds views first without depending on legacy columns.
-- =============================================================================

-- STEP 1 (READ-ONLY PRE-CHECK — ALL CHECKS MUST RETURN 0)
SELECT 'profiles_packed_or_unmigrated_contact' AS check_name, count(*) AS blocking_rows
FROM public.profiles
WHERE coalesce(contact_number, '') ~ '\|\|(META|CODE|PASS):'
UNION ALL
SELECT 'teachers_packed_or_unmigrated_contact', count(*)
FROM public.teachers
WHERE coalesce(contact_number, '') ~ '\|\|(META|CODE|PASS):'
UNION ALL
SELECT 'materials_missing_file_url_from_content_url', count(*)
FROM public.materials
WHERE file_url IS NULL
  AND NULLIF(to_jsonb(materials)->>'content_url', '') IS NOT NULL
  AND NOT public.is_legacy_material_hack_title(title)
UNION ALL
SELECT 'submissions_unrepaired_student_id', count(*)
FROM public.submissions s
WHERE s.student_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.students st WHERE st.id = s.student_id);

-- STEP 2 (DESTRUCTIVE CONTRACT — execute ONLY after verification & backup)
/*
BEGIN;

-- Drop legacy announcements sync trigger before removing message / created_by
DROP TRIGGER IF EXISTS trg_sync_announcements_legacy_columns ON public.announcements;
DROP FUNCTION IF EXISTS public.sync_announcements_legacy_columns();

ALTER TABLE public.profiles
  DROP COLUMN IF EXISTS legacy_contact_backup,
  DROP COLUMN IF EXISTS barangay,
  DROP COLUMN IF EXISTS cdc_name,
  DROP COLUMN IF EXISTS contact_number;

ALTER TABLE public.teachers
  DROP COLUMN IF EXISTS legacy_contact_backup,
  DROP COLUMN IF EXISTS teacher_code,
  DROP COLUMN IF EXISTS barangay;

ALTER TABLE public.child_development_centers
  DROP COLUMN IF EXISTS barangay,
  DROP COLUMN IF EXISTS official_enrollment_count,
  DROP COLUMN IF EXISTS official_teacher_name;

ALTER TABLE public.announcements
  DROP COLUMN IF EXISTS message,
  DROP COLUMN IF EXISTS created_by;

ALTER TABLE public.materials
  DROP COLUMN IF EXISTS content_url,
  DROP COLUMN IF EXISTS curriculum_guide_id;

ALTER TABLE public.submissions
  DROP COLUMN IF EXISTS material_id,
  DROP COLUMN IF EXISTS answer_text,
  DROP COLUMN IF EXISTS created_at;

ALTER TABLE public.cdc_monitoring_reports
  DROP COLUMN IF EXISTS barangay,
  DROP COLUMN IF EXISTS teacher_name;

NOTIFY pgrst, 'reload schema';
COMMIT;
*/

-- ROLLBACK NOTE:
-- Restoring dropped column data requires restoring from the Step 0 pre-contract pg_dump snapshot.
