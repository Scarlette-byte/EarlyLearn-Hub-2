-- Separate Reviewable Repair Script for Historical Legacy Submissions
-- NOT a migration; NOT run automatically. No DELETE statements.
--
-- Stage 1 diagnostics found 2 historical rows in public.submissions where:
--   - student_id points to a parent/user profiles.id (missing_student_row = true in public.students)
--   - assignment_id is NULL (legacy material_id submission without a curriculum assignment)
--
-- Step 1 (READ-ONLY): Run this SELECT first to inspect which rows CAN be repaired
-- cleanly (single linked approved child in student_parents) vs CANNOT be repaired automatically.

WITH legacy_rows AS (
  SELECT
    s.id AS submission_id,
    s.student_id AS current_student_id,
    s.submitted_by AS current_submitted_by,
    (to_jsonb(s) ->> 'material_id') AS legacy_material_id,
    (to_jsonb(s) ->> 'assignment_id') AS assignment_id,
    s.status,
    coalesce(
      (to_jsonb(s) ->> 'submitted_at')::timestamptz,
      (to_jsonb(s) ->> 'created_at')::timestamptz
    ) AS submitted_or_created_at
  FROM public.submissions s
  WHERE NOT EXISTS (SELECT 1 FROM public.students st WHERE st.id = s.student_id)
),
parent_child_candidates AS (
  SELECT
    sp.parent_id,
    count(*)::integer AS approved_child_count,
    min(sp.student_id::text)::uuid AS sole_child_id
  FROM public.student_parents sp
  JOIN public.students st ON st.id = sp.student_id
  WHERE st.approval_status = 'approved'
  GROUP BY sp.parent_id
)
SELECT
  lr.submission_id,
  lr.current_student_id,
  lr.current_submitted_by,
  lr.legacy_material_id,
  lr.assignment_id,
  lr.status,
  lr.submitted_or_created_at,
  pcc.approved_child_count,
  pcc.sole_child_id AS candidate_student_id,
  CASE
    WHEN pcc.approved_child_count = 1 AND lr.assignment_id IS NOT NULL THEN 'REPAIRABLE: map student_id -> sole approved child, submitted_by -> parent'
    WHEN pcc.approved_child_count = 1 AND lr.assignment_id IS NULL THEN 'PARTIAL_ONLY: can set submitted_by -> parent and student_id -> sole approved child, but assignment_id is NULL (legacy material submission)'
    WHEN coalesce(pcc.approved_child_count, 0) = 0 THEN 'CANNOT_REPAIR: parent/profile has no approved linked child in student_parents'
    ELSE 'CANNOT_REPAIR: parent has multiple approved children (' || pcc.approved_child_count || '); ambiguous owner'
  END AS repair_status
FROM legacy_rows lr
LEFT JOIN parent_child_candidates pcc ON pcc.parent_id = lr.current_student_id
ORDER BY lr.submitted_or_created_at DESC NULLS LAST;

-- Step 2 (OPTIONAL MANUAL REPAIR — review Step 1 output BEFORE running):
-- Only updates rows where the parent profile has an exact 1-to-1 approved child in student_parents.
-- Never deletes rows, and leaves ambiguous / unlinked legacy rows untouched for manual inspection.
--
-- BEGIN;
-- WITH repair_map AS (
--   SELECT
--     s.id AS submission_id,
--     s.student_id AS parent_profile_id,
--     min(sp.student_id::text)::uuid AS sole_child_id
--   FROM public.submissions s
--   JOIN public.student_parents sp ON sp.parent_id = s.student_id
--   JOIN public.students st ON st.id = sp.student_id AND st.approval_status = 'approved'
--   WHERE NOT EXISTS (SELECT 1 FROM public.students existing_st WHERE existing_st.id = s.student_id)
--   GROUP BY s.id, s.student_id
--   HAVING count(DISTINCT sp.student_id) = 1
-- )
-- UPDATE public.submissions s
-- SET
--   submitted_by = coalesce(s.submitted_by, rm.parent_profile_id),
--   student_id = rm.sole_child_id
-- FROM repair_map rm
-- WHERE s.id = rm.submission_id
-- RETURNING s.id, s.student_id AS repaired_student_id, s.submitted_by, s.assignment_id, s.status;
-- COMMIT;
