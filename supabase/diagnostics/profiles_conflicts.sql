-- Read-only Diagnostic: Inspect the 4 profile UUIDs causing 409 Conflict on DELETE

SELECT
  p.id,
  p.full_name,
  p.role,
  p.approval_status,
  p.is_active,
  EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = p.id) AS has_teacher_row,
  EXISTS (SELECT 1 FROM public.parents pr WHERE pr.id = p.id) AS has_parent_row,
  (SELECT count(*) FROM public.classes c WHERE c.teacher_id = p.id) AS class_count,
  (SELECT count(*) FROM public.eccd_assessments ea WHERE ea.assessor_id = p.id) AS eccd_assessor_count,
  (SELECT count(*) FROM public.notifications n WHERE n.user_id = p.id) AS notification_count
FROM public.profiles p
WHERE p.id IN (
  '66337bee-d9d6-47c5-95d8-8df4f7e0e0b5',
  'adc2533d-9fa7-4d85-bafa-b43311ef9173',
  '45030fdd-83c2-41fa-9743-461a199d7d6f',
  '9ad92215-98c7-4c40-aaa6-01e7dbe252cb'
)
ORDER BY p.full_name;
