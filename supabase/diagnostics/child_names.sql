-- Read-only diagnostic: detect parent/child name mismatches, unlinked parents,
-- and students whose name equals the parent's profile name.

-- 1. Parents whose linked student's name equals the parent's own profile name
SELECT
  pr.id AS parent_id,
  pr.full_name AS parent_profile_name,
  st.id AS student_id,
  trim(concat_ws(' ', st.first_name, st.middle_name, st.last_name)) AS student_name,
  u.raw_user_meta_data ->> 'child_name' AS metadata_child_name,
  u.created_at
FROM public.profiles pr
JOIN auth.users u ON u.id = pr.id
JOIN public.student_parents sp ON sp.parent_id = pr.id
JOIN public.students st ON st.id = sp.student_id
WHERE lower(trim(pr.full_name)) = lower(trim(concat_ws(' ', st.first_name, st.last_name)))
   OR lower(trim(pr.full_name)) = lower(trim(concat_ws(' ', st.first_name, st.middle_name, st.last_name)))
ORDER BY u.created_at DESC;

-- 2. Parents with no linked student
SELECT
  pr.id AS parent_id,
  pr.full_name AS parent_profile_name,
  u.raw_user_meta_data ->> 'child_name' AS metadata_child_name,
  u.created_at
FROM public.profiles pr
JOIN auth.users u ON u.id = pr.id
LEFT JOIN public.student_parents sp ON sp.parent_id = pr.id
WHERE pr.role IN ('student', 'parent')
  AND sp.student_id IS NULL
ORDER BY u.created_at DESC;
