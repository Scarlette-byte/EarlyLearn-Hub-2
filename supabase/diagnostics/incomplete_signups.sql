-- Read-only diagnostic: find parent/student sign-ups that are incomplete
-- (missing profile, parents, student_parents, students, cdc_id, or active enrollment).
-- Contacts are masked for privacy.

SELECT
  u.id AS user_id,
  CASE
    WHEN u.email IS NOT NULL AND position('@' IN u.email) > 1 THEN
      left(u.email, 2) || '***@' || split_part(u.email, '@', 2)
    WHEN u.phone IS NOT NULL AND length(u.phone) > 4 THEN
      '***' || right(u.phone, 4)
    ELSE '(none)'
  END AS masked_contact,
  u.created_at,
  u.raw_user_meta_data ->> 'registration_code' AS registration_code,
  u.raw_user_meta_data ->> 'child_name' AS child_name,
  array_remove(ARRAY[
    CASE WHEN pr.id IS NULL THEN 'missing_profile' END,
    CASE WHEN pa.id IS NULL THEN 'missing_parent_row' END,
    CASE WHEN sp.student_id IS NULL THEN 'missing_student_link' END,
    CASE WHEN st.id IS NULL THEN 'missing_student_row' END,
    CASE WHEN st.id IS NOT NULL AND st.cdc_id IS NULL THEN 'missing_student_cdc' END,
    CASE WHEN en.id IS NULL THEN 'missing_active_enrollment' END
  ], NULL) AS whats_missing
FROM auth.users u
LEFT JOIN public.profiles pr ON pr.id = u.id
LEFT JOIN public.parents pa ON pa.id = u.id
LEFT JOIN public.student_parents sp ON sp.parent_id = u.id
LEFT JOIN public.students st ON st.id = sp.student_id
LEFT JOIN public.enrollments en ON en.student_id = st.id AND en.status = 'active'
WHERE coalesce(u.raw_user_meta_data ->> 'role', pr.role, 'student') IN ('student', 'parent')
  AND (
    pr.id IS NULL
    OR pa.id IS NULL
    OR sp.student_id IS NULL
    OR st.id IS NULL
    OR st.cdc_id IS NULL
    OR en.id IS NULL
  )
ORDER BY u.created_at DESC;
