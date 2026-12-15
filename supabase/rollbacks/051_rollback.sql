-- Rollback for Migration 051
DROP VIEW IF EXISTS public.v_eccd_assessments_compat;

-- Restore pre-051 summary & CDC views cleanly
DROP VIEW IF EXISTS public.v_cdc_enrollment_counts;
CREATE VIEW public.v_cdc_enrollment_counts
WITH (security_invoker = true) AS
SELECT
  c.id AS cdc_id,
  c.name AS cdc_name,
  coalesce(b.name, to_jsonb(c)->>'barangay') AS barangay,
  count(DISTINCT e.student_id) FILTER (
    WHERE e.status = 'active' AND coalesce(s.approval_status, 'approved') = 'approved'
  ) AS active_learners,
  count(DISTINCT e.student_id) FILTER (
    WHERE s.approval_status = 'pending'
  ) AS pending_learners
FROM public.child_development_centers c
LEFT JOIN public.barangays b ON b.id = c.barangay_id
LEFT JOIN public.classes cl ON cl.cdc_id = c.id
LEFT JOIN public.enrollments e ON e.class_id = cl.id
LEFT JOIN public.students s ON s.id = e.student_id
GROUP BY c.id, c.name, b.name, (to_jsonb(c)->>'barangay');

GRANT SELECT ON public.v_cdc_enrollment_counts TO authenticated;

DROP TABLE IF EXISTS public.mswd_topic_assignment_items;
DROP TABLE IF EXISTS public.mswd_topic_assignments;
DROP TABLE IF EXISTS public.eccd_domain_scores;
DROP FUNCTION IF EXISTS public.is_legacy_material_hack_title(text);

NOTIFY pgrst, 'reload schema';
