-- Rollback for Migration 047: Restore pre-047 summary views
-- Note: If you also need to restore the 8 unlinked rows deleted in section 1 of Migration 047,
-- restore them from the pre-047 Supabase database backup/snapshot taken before running 047.

DROP VIEW IF EXISTS public.v_admin_dashboard_summary;
CREATE VIEW public.v_admin_dashboard_summary
WITH (security_invoker = true) AS
SELECT
  (SELECT count(*) FROM public.students WHERE approval_status <> 'rejected')::bigint AS total_students,
  (SELECT count(*) FROM public.students WHERE approval_status = 'approved')::bigint AS approved_students,
  (SELECT count(*) FROM public.students WHERE approval_status = 'pending')::bigint AS pending_students,
  (
    SELECT count(*)
    FROM public.students s
    WHERE s.approval_status <> 'rejected'
      AND public.compute_eccd_age_bracket(s.birthdate, NULL) IN ('Pre-K1 (3-3.11 y/o)', 'Pre-K2 (4-4.11 y/o)')
  )::bigint AS prek_3_to_4_students,
  (
    SELECT count(DISTINCT e.student_id)
    FROM public.enrollments e
    JOIN public.students s ON s.id = e.student_id
    WHERE e.status = 'active' AND s.approval_status = 'approved'
  )::bigint AS enrolled_students,
  (SELECT count(*) FROM public.child_development_centers WHERE deleted_at IS NULL)::bigint AS total_cdcs,
  (SELECT count(*) FROM public.teachers WHERE status = 'approved' AND is_active = true)::bigint AS total_teachers,
  (SELECT count(*) FROM public.teachers WHERE status = 'pending')::bigint AS pending_teachers,
  (SELECT count(*) FROM public.materials WHERE is_published = false AND title NOT LIKE '[%')::bigint AS pending_materials,
  (SELECT count(*) FROM public.materials WHERE is_published = true AND title NOT LIKE '[%')::bigint AS approved_materials,
  (SELECT count(*) FROM public.eccd_assessments)::bigint AS total_assessments,
  (SELECT count(*) FROM public.students WHERE approval_status = 'pending')::bigint AS pending_enrollments;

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
    WHERE c.teacher_id = t.id AND e.status = 'active' AND s.approval_status = 'approved'
  )::bigint AS enrolled_students_count,
  (
    SELECT count(*)
    FROM public.students s
    WHERE s.cdc_id = t.cdc_id AND s.approval_status = 'pending'
  )::bigint AS pending_parent_approvals,
  (
    SELECT count(*)
    FROM public.submissions sub
    JOIN public.assignments a ON a.id = sub.assignment_id
    WHERE a.teacher_id = t.id AND sub.status = 'submitted'
  )::bigint AS pending_submissions
FROM public.teachers t;

DROP VIEW IF EXISTS public.v_cdc_enrollment_counts;
CREATE VIEW public.v_cdc_enrollment_counts
WITH (security_invoker = true) AS
SELECT
  c.id AS cdc_id,
  c.name AS cdc_name,
  c.barangay,
  count(DISTINCT e.student_id) FILTER (
    WHERE e.status = 'active' AND coalesce(s.approval_status, 'approved') = 'approved'
  ) AS active_learners,
  count(DISTINCT e.student_id) FILTER (
    WHERE s.approval_status = 'pending'
  ) AS pending_learners
FROM public.child_development_centers c
LEFT JOIN public.classes cl ON cl.cdc_id = c.id
LEFT JOIN public.enrollments e ON e.class_id = cl.id
LEFT JOIN public.students s ON s.id = e.student_id
GROUP BY c.id, c.name, c.barangay;

GRANT SELECT ON public.v_admin_dashboard_summary TO authenticated;
GRANT SELECT ON public.v_teacher_dashboard_summary TO authenticated;
GRANT SELECT ON public.v_cdc_enrollment_counts TO authenticated;

NOTIFY pgrst, 'reload schema';
