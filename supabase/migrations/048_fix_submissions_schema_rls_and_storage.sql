-- Migration 048: Align Live Submissions Schema, Foreign Keys, RLS & Storage Policies
-- Idempotent. Do NOT apply automatically; run manually via Supabase SQL Editor or `supabase db push`.
-- Fixes live DB mismatches uncovered in Stage 1:
--   1. Adds 003/012/044 columns to public.submissions when pre-003 table skipped CREATE TABLE IF NOT EXISTS.
--   2. Replaces legacy submissions_student_id_fkey (profiles(id)) with public.students(id) NOT VALID
--      so new/curriculum child submissions succeed without failing on un-repaired historical rows.
--   3. Fixes student_submissions_teacher_read storage policy where classes.name shadowed objects.name.
--   4. Drops 6 stale pre-migration RLS policies on public.submissions (restores per-class isolation
--      and ensures teachers have no DELETE access on submissions).
--   5. Scopes v_teacher_dashboard_summary & v_student_dashboard_summary to is_current = true.

-- ============================================================================
-- 1. Ensure all required public.submissions columns & indexes exist
-- ============================================================================
DO $$
DECLARE
  v_had_submitted_at boolean;
  v_has_created_at boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'submissions' AND column_name = 'submitted_at'
  ) INTO v_had_submitted_at;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'submissions' AND column_name = 'created_at'
  ) INTO v_has_created_at;

  ALTER TABLE public.submissions
    ADD COLUMN IF NOT EXISTS assignment_id uuid REFERENCES public.assignments(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS student_id uuid,
    ADD COLUMN IF NOT EXISTS submitted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS notes text,
    ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'submitted',
    ADD COLUMN IF NOT EXISTS score numeric(6, 2),
    ADD COLUMN IF NOT EXISTS feedback text,
    ADD COLUMN IF NOT EXISTS submitted_at timestamptz DEFAULT now(),
    ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
    ADD COLUMN IF NOT EXISTS rating smallint,
    ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS attempt_number integer NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS is_current boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS superseded_by uuid REFERENCES public.submissions(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS redo_reason text,
    ADD COLUMN IF NOT EXISTS redo_requested_at timestamptz,
    ADD COLUMN IF NOT EXISTS checked_at timestamptz,
    ADD COLUMN IF NOT EXISTS checked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

  IF NOT v_had_submitted_at THEN
    IF v_has_created_at THEN
      EXECUTE 'UPDATE public.submissions SET submitted_at = coalesce(created_at, now()) WHERE submitted_at IS NULL OR created_at IS NOT NULL';
    ELSE
      UPDATE public.submissions SET submitted_at = now() WHERE submitted_at IS NULL;
    END IF;
  END IF;

  ALTER TABLE public.submissions
    ALTER COLUMN submitted_at SET DEFAULT now(),
    ALTER COLUMN submitted_at SET NOT NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_submissions_assignment_id
  ON public.submissions(assignment_id);

CREATE INDEX IF NOT EXISTS idx_submissions_student_id
  ON public.submissions(student_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_one_current_per_assignment_student
  ON public.submissions(assignment_id, student_id)
  WHERE is_current = true AND assignment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_submissions_checked_at
  ON public.submissions(student_id, checked_at DESC)
  WHERE status = 'checked' AND is_current = true;

-- ============================================================================
-- 2. Point submissions_student_id_fkey to public.students(id) (NOT VALID preserves legacy rows)
-- ============================================================================
ALTER TABLE public.submissions
  DROP CONSTRAINT IF EXISTS submissions_student_id_fkey;

ALTER TABLE public.submissions
  ADD CONSTRAINT submissions_student_id_fkey
  FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE CASCADE NOT VALID;

-- ============================================================================
-- 3. Drop stale pre-migration RLS policies on public.submissions
--    Preserves: submissions_admin_all, submissions_teacher_own_select/update,
--               submissions_parent_own_select/insert/update_editable.
-- ============================================================================
DROP POLICY IF EXISTS "Students and teachers can insert and update submissions" ON public.submissions;
DROP POLICY IF EXISTS "Students can insert their own submissions" ON public.submissions;
DROP POLICY IF EXISTS "Students can view their own submissions" ON public.submissions;
DROP POLICY IF EXISTS "Submissions readable by authenticated users" ON public.submissions;
DROP POLICY IF EXISTS "Teachers and admins can view all submissions" ON public.submissions;
DROP POLICY IF EXISTS "Teachers and admins can update submissions" ON public.submissions;
DROP POLICY IF EXISTS "parents_update_returned_submissions" ON public.submissions;

-- ============================================================================
-- 4. Fix student_submissions_teacher_read storage policy (objects.name vs classes.name)
-- ============================================================================
DROP POLICY IF EXISTS "student_submissions_teacher_read" ON storage.objects;
CREATE POLICY "student_submissions_teacher_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'student-submissions'
    AND (
      EXISTS (
        SELECT 1
        FROM public.student_parents sp
        JOIN public.enrollments e ON e.student_id = sp.student_id
        JOIN public.classes c ON c.id = e.class_id
        WHERE sp.parent_id::text = (storage.foldername(objects.name))[1]
          AND c.teacher_id = (select auth.uid())
          AND e.status = 'active'
      )
      OR EXISTS (
        SELECT 1
        FROM public.enrollments e
        JOIN public.classes c ON c.id = e.class_id
        WHERE e.student_id::text = (storage.foldername(objects.name))[1]
          AND c.teacher_id = (select auth.uid())
          AND e.status = 'active'
      )
    )
  );

-- ============================================================================
-- 5. Scope dashboard summary views to is_current = true submissions (preserve columns & grants)
-- ============================================================================
DROP VIEW IF EXISTS public.v_teacher_dashboard_summary;
CREATE VIEW public.v_teacher_dashboard_summary
WITH (security_invoker = true) AS
SELECT
  t.id AS teacher_id,
  (SELECT count(*) FROM public.assignments a WHERE a.teacher_id = t.id)::bigint AS assigned_topics_total,
  (SELECT count(*) FROM public.assignments a WHERE a.teacher_id = t.id AND (a.due_at IS NULL OR a.due_at > now()))::bigint AS assigned_topics_pending,
  (SELECT count(*) FROM public.materials m WHERE m.teacher_id = t.id AND m.is_published = false AND m.title NOT LIKE '[%')::bigint AS materials_pending,
  (SELECT count(*) FROM public.materials m WHERE m.teacher_id = t.id AND m.is_published = true AND m.title NOT LIKE '[%')::bigint AS materials_approved,
  (SELECT count(*) FROM public.materials m WHERE m.teacher_id = t.id AND m.is_published = true AND m.title NOT LIKE '[%')::bigint AS materials_posted,
  (
    SELECT count(DISTINCT e.student_id)
    FROM public.enrollments e
    JOIN public.classes c ON c.id = e.class_id
    JOIN public.students s ON s.id = e.student_id
    WHERE c.teacher_id = t.id
      AND e.status = 'active'
      AND s.approval_status = 'approved'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t2 WHERE t2.id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = s.id AND p.role IN ('teacher', 'admin')
      )
  )::bigint AS enrolled_students_count,
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.cdc_id = t.cdc_id
      AND s.approval_status = 'pending'
      AND NOT EXISTS (SELECT 1 FROM public.teachers t2 WHERE t2.id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = s.id AND p.role IN ('teacher', 'admin')
      )
  )::bigint AS pending_parent_approvals,
  (
    SELECT count(*)
    FROM public.submissions sub
    JOIN public.assignments a ON a.id = sub.assignment_id
    WHERE a.teacher_id = t.id
      AND sub.status = 'submitted'
      AND coalesce(sub.is_current, true) = true
  )::bigint AS pending_submissions
FROM public.teachers t;

DROP VIEW IF EXISTS public.v_student_dashboard_summary;
CREATE VIEW public.v_student_dashboard_summary
WITH (security_invoker = true) AS
SELECT
  s.id AS student_id,
  (SELECT count(*) FROM public.materials m WHERE m.is_published = true AND m.status = 'approved')::bigint AS total_posted_activities,
  (
    SELECT count(*)
    FROM public.submissions sub
    WHERE sub.student_id = s.id
      AND coalesce(sub.is_current, true) = true
  )::bigint AS submissions_count,
  (
    SELECT count(*)
    FROM public.submissions sub
    WHERE sub.student_id = s.id
      AND coalesce(sub.is_current, true) = true
      AND sub.status IN ('checked', 'approved')
  )::bigint AS completed_activities,
  (SELECT count(*) FROM public.announcements a WHERE a.cdc_id = s.cdc_id OR a.cdc_id IS NULL)::bigint AS announcements_count,
  (SELECT max(ea.assessed_at) FROM public.eccd_assessments ea WHERE ea.student_id = s.id) AS latest_assessment_at
FROM public.students s;

GRANT SELECT ON public.v_teacher_dashboard_summary TO authenticated;
GRANT SELECT ON public.v_student_dashboard_summary TO authenticated;

NOTIFY pgrst, 'reload schema';
