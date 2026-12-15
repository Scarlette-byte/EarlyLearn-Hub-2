-- Migration 054 (BACKFILL 2): Backfill ECCD Domain Scores, Archive/Seed Legacy Curriculum Guide,
-- Reconcile Learners -> Students, & Validate Clean Constraints (guarded & idempotent).

-- 1. Backfill eccd_domain_scores from eccd_assessments.domain_scores JSONB (idempotent)
INSERT INTO public.eccd_domain_scores (assessment_id, domain_code, status_label)
SELECT
  ea.id,
  kv.key,
  NULLIF(trim(kv.value), '')
FROM public.eccd_assessments ea,
LATERAL jsonb_each_text(coalesce(ea.domain_scores, '{}'::jsonb)) kv
WHERE kv.key IN (
  'gross_motor', 'fine_motor', 'self_help',
  'receptive_language', 'expressive_language', 'cognitive', 'socio_emotional',
  'physical_status', 'language_status', 'social_status', 'overall_status'
)
  AND NULLIF(trim(kv.value), '') IS NOT NULL
ON CONFLICT (assessment_id, domain_code) DO NOTHING;

-- 2. Reconcile any remaining normalized metadata from legacy public.learners (18 rows on cloud)
--    Never overwrites existing non-null normalized values on students.
DO $$
BEGIN
  IF to_regclass('public.learners') IS NOT NULL THEN
    UPDATE public.students s
    SET
      birthdate = coalesce(s.birthdate, l.birthdate),
      cdc_id = coalesce(s.cdc_id, l.cdc_id),
      updated_at = now()
    FROM public.learners l
    JOIN public.student_parents sp ON sp.parent_id = l.parent_user_id
    WHERE sp.student_id = s.id
      AND lower(trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name))) = lower(trim(l.full_name))
      AND (
        (s.birthdate IS NULL AND l.birthdate IS NOT NULL)
        OR (s.cdc_id IS NULL AND l.cdc_id IS NOT NULL)
      );
  END IF;
END $$;

-- 3. Safely validate CHECK / FK constraints ONLY when 0 violating rows exist
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'students_birthdate_bounds_chk' AND NOT convalidated
  ) AND NOT EXISTS (
    SELECT 1 FROM public.students
    WHERE birthdate IS NOT NULL AND (birthdate < DATE '2010-01-01' OR birthdate > current_date)
  ) THEN
    ALTER TABLE public.students VALIDATE CONSTRAINT students_birthdate_bounds_chk;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'submissions_status_check' AND NOT convalidated
  ) AND NOT EXISTS (
    SELECT 1 FROM public.submissions
    WHERE status IS NOT NULL AND status NOT IN (
      'submitted', 'checked', 'redo_requested', 'needs_revision',
      'returned', 'approved', 'reviewed', 'pending', 'rejected', 'draft'
    )
  ) THEN
    ALTER TABLE public.submissions VALIDATE CONSTRAINT submissions_status_check;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'topic_skill_ratings_skill_topic_fkey' AND NOT convalidated
  ) AND NOT EXISTS (
    SELECT 1 FROM public.topic_skill_ratings r
    LEFT JOIN public.topic_skills ts ON ts.id = r.skill_id AND ts.topic_id = r.topic_id
    WHERE ts.id IS NULL
  ) THEN
    ALTER TABLE public.topic_skill_ratings VALIDATE CONSTRAINT topic_skill_ratings_skill_topic_fkey;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'notifications_archive_user_id_fkey' AND NOT convalidated
  ) AND NOT EXISTS (
    SELECT 1 FROM public.notifications_archive na
    WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = na.user_id)
  ) THEN
    ALTER TABLE public.notifications_archive VALIDATE CONSTRAINT notifications_archive_user_id_fkey;
  END IF;

  -- Note: submissions_student_id_fkey stays NOT VALID if historical assignment_id IS NULL rows exist
  -- (2 observed in cloud Section 13); validate only when 0 missing student_id rows remain.
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'submissions_student_id_fkey' AND NOT convalidated
  ) AND NOT EXISTS (
    SELECT 1 FROM public.submissions s
    WHERE s.student_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.students st WHERE st.id = s.student_id)
  ) THEN
    ALTER TABLE public.submissions VALIDATE CONSTRAINT submissions_student_id_fkey;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
