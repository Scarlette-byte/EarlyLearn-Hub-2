-- Rollback for Migration 048: Restore previous summary views and FK/policy state
-- Non-destructive: does NOT drop columns added to public.submissions.

-- 1. Restore pre-048 views (without is_current filter)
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
    WHERE a.teacher_id = t.id AND sub.status = 'submitted'
  )::bigint AS pending_submissions
FROM public.teachers t;

DROP VIEW IF EXISTS public.v_student_dashboard_summary;
CREATE VIEW public.v_student_dashboard_summary
WITH (security_invoker = true) AS
SELECT
  s.id AS student_id,
  (SELECT count(*) FROM public.materials m WHERE m.is_published = true AND m.status = 'approved')::bigint AS total_posted_activities,
  (SELECT count(*) FROM public.submissions sub WHERE sub.student_id = s.id)::bigint AS submissions_count,
  (SELECT count(*) FROM public.submissions sub WHERE sub.student_id = s.id AND sub.status IN ('checked', 'approved'))::bigint AS completed_activities,
  (SELECT count(*) FROM public.announcements a WHERE a.cdc_id = s.cdc_id OR a.cdc_id IS NULL)::bigint AS announcements_count,
  (SELECT max(ea.assessed_at) FROM public.eccd_assessments ea WHERE ea.student_id = s.id) AS latest_assessment_at
FROM public.students s;

GRANT SELECT ON public.v_teacher_dashboard_summary TO authenticated;
GRANT SELECT ON public.v_student_dashboard_summary TO authenticated;

-- 2. Restore prior storage policy definition from 044 (if explicitly rolling back)
DROP POLICY IF EXISTS "student_submissions_teacher_read" ON storage.objects;
CREATE POLICY "student_submissions_teacher_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'student-submissions'
    AND (
      EXISTS (
        SELECT 1 FROM public.student_parents sp
        JOIN public.enrollments e ON e.student_id = sp.student_id
        JOIN public.classes c ON c.id = e.class_id
        WHERE sp.parent_id::text = (storage.foldername(name))[1]
          AND c.teacher_id = (select auth.uid())
          AND e.status = 'active'
      )
      OR EXISTS (
        SELECT 1 FROM public.enrollments e
        JOIN public.classes c ON c.id = e.class_id
        WHERE e.student_id::text = (storage.foldername(name))[1]
          AND c.teacher_id = (select auth.uid())
          AND e.status = 'active'
      )
    )
  );

-- 3. Restore submissions_student_id_fkey to profiles(id) NOT VALID if needed
ALTER TABLE public.submissions
  DROP CONSTRAINT IF EXISTS submissions_student_id_fkey;
ALTER TABLE public.submissions
  ADD CONSTRAINT submissions_student_id_fkey
  FOREIGN KEY (student_id) REFERENCES public.profiles(id) ON DELETE CASCADE NOT VALID;

NOTIFY pgrst, 'reload schema';
