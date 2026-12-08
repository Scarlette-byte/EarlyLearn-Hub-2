-- Migration 047: Fix Registered Children Count Views & Remove Confirmed Unlinked Legacy Students (Option 2)
-- Idempotent. Back up your Supabase database before running. Do NOT run automatically.
-- 1. Removes ONLY the 8 confirmed unlinked `public.students` rows identified in `children_count.sql` Query 7
--    (all have 0 student_parents, 0 submissions, 0 eccd_assessments), guarded against deleting any linked/active child.
-- 2. Recreates `v_admin_dashboard_summary`, `v_teacher_dashboard_summary`, and `v_cdc_enrollment_counts`
--    (`security_invoker = true`) so teachers, parents-only, and admins can never enter learner counts.
-- Preserves all tables, columns, RLS policies, view result shapes, and GRANTs.

-- ============================================================
-- 1. Guarded, Idempotent Cleanup of the 8 Confirmed Unlinked Student Rows
-- ============================================================
DELETE FROM public.students s
WHERE s.id IN (
  '34cb0e94-4385-4640-bf39-b9f3eb8eaa43',
  '87485051-f051-40e7-91ba-3078a7fd7cd7',
  '95b4e34f-1bcf-4689-aa2d-60a88e511d90',
  '339216cd-4174-40af-a561-9db2b8ff178c',
  'ea91fa19-61b7-488d-9edb-9c2e8a6670b4',
  'f3defcc9-99a3-4d27-a6e5-9b7f21f37fca',
  '2c12604a-238c-4934-bda8-f23b8adb8a76',
  'e86493c9-af02-45d5-9421-5c42f8b291e2'
)
AND NOT EXISTS (
  SELECT 1 FROM public.student_parents sp WHERE sp.student_id = s.id
)
AND NOT EXISTS (
  SELECT 1 FROM public.submissions sub WHERE sub.student_id = s.id
)
AND NOT EXISTS (
  SELECT 1 FROM public.eccd_assessments ea WHERE ea.student_id = s.id
);

-- ============================================================
-- 2. Recreate Summary Views (`security_invoker = true`)
--    Count distinct `students.id` from verified child learner rows only;
--    explicitly exclude any ID present in `public.teachers` or non-learner `public.profiles`.
-- ============================================================
DROP VIEW IF EXISTS public.v_admin_dashboard_summary;
CREATE VIEW public.v_admin_dashboard_summary
WITH (security_invoker = true) AS
SELECT
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.approval_status <> 'rejected'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = s.id AND p.role IN ('teacher', 'admin')
      )
  )::bigint AS total_students,
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.approval_status = 'approved'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = s.id AND p.role IN ('teacher', 'admin')
      )
  )::bigint AS approved_students,
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.approval_status = 'pending'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = s.id AND p.role IN ('teacher', 'admin')
      )
  )::bigint AS pending_students,
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.approval_status <> 'rejected'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = s.id AND p.role IN ('teacher', 'admin')
      )
      AND public.compute_eccd_age_bracket(s.birthdate, NULL) IN ('Pre-K1 (3-3.11 y/o)', 'Pre-K2 (4-4.11 y/o)')
  )::bigint AS prek_3_to_4_students,
  (
    SELECT count(DISTINCT e.student_id)
    FROM public.enrollments e
    JOIN public.students s ON s.id = e.student_id
    WHERE e.status = 'active'
      AND s.approval_status = 'approved'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = s.id AND p.role IN ('teacher', 'admin')
      )
  )::bigint AS enrolled_students,
  (SELECT count(*) FROM public.child_development_centers WHERE deleted_at IS NULL)::bigint AS total_cdcs,
  (SELECT count(*) FROM public.teachers WHERE status = 'approved' AND is_active = true)::bigint AS total_teachers,
  (SELECT count(*) FROM public.teachers WHERE status = 'pending')::bigint AS pending_teachers,
  (SELECT count(*) FROM public.materials WHERE is_published = false AND title NOT LIKE '[%')::bigint AS pending_materials,
  (SELECT count(*) FROM public.materials WHERE is_published = true AND title NOT LIKE '[%')::bigint AS approved_materials,
  (SELECT count(*) FROM public.eccd_assessments)::bigint AS total_assessments,
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.approval_status = 'pending'
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = s.id AND p.role IN ('teacher', 'admin')
      )
  )::bigint AS pending_enrollments;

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

DROP VIEW IF EXISTS public.v_cdc_enrollment_counts;
CREATE VIEW public.v_cdc_enrollment_counts
WITH (security_invoker = true) AS
SELECT
  c.id AS cdc_id,
  c.name AS cdc_name,
  c.barangay,
  count(DISTINCT e.student_id) FILTER (
    WHERE e.status = 'active'
      AND coalesce(s.approval_status, 'approved') = 'approved'
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = s.id AND p.role IN ('teacher', 'admin')
      )
  ) AS active_learners,
  count(DISTINCT e.student_id) FILTER (
    WHERE s.approval_status = 'pending'
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = s.id AND p.role IN ('teacher', 'admin')
      )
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
