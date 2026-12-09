-- Read-only Diagnostic SQL for Activity Submissions Display Bug
-- Safety: SELECT statements only. Does NOT modify, insert, update, or delete any data.
-- Resilient version: uses information_schema + to_jsonb(s) so queries run even when
-- some columns from migration 003/012/044 are absent on the live public.submissions table.

-- ============================================================================
-- 0. Inspect ACTUAL live columns & constraints on public.submissions and submission_files
-- ============================================================================
SELECT
  table_name,
  ordinal_position,
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('submissions', 'submission_files')
ORDER BY table_name, ordinal_position;

SELECT
  conname AS constraint_name,
  contype AS constraint_type,
  pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.submissions'::regclass
ORDER BY contype, conname;

-- ============================================================================
-- 1. Latest submissions with masked student names, IDs, class, assignment,
--    status, timestamps, file count, and storage paths.
-- ============================================================================
SELECT
  s.id AS submission_id,
  trim(
    concat_ws(
      ' ',
      CASE WHEN coalesce(st.first_name, '') <> '' THEN left(st.first_name, 1) || '***' END,
      CASE WHEN coalesce(st.last_name, '') <> '' THEN left(st.last_name, 1) || '***' END
    )
  ) AS masked_student_name,
  s.student_id,
  (to_jsonb(s) ->> 'submitted_by') AS submitted_by,
  a.class_id AS assignment_class_id,
  (
    SELECT string_agg(DISTINCT e.class_id::text, ', ')
    FROM public.enrollments e
    WHERE e.student_id = s.student_id
      AND e.status = 'active'
  ) AS active_enrollment_class_ids,
  (to_jsonb(s) ->> 'assignment_id') AS activity_id,
  (to_jsonb(s) ->> 'material_id') AS legacy_material_id,
  a.topic_id,
  a.title AS assignment_title,
  s.status,
  (to_jsonb(s) ->> 'is_current')::boolean AS is_current,
  (to_jsonb(s) ->> 'attempt_number')::integer AS attempt_number,
  coalesce(
    (to_jsonb(s) ->> 'submitted_at')::timestamptz,
    (to_jsonb(s) ->> 'created_at')::timestamptz
  ) AS submitted_or_created_at,
  (to_jsonb(s) ->> 'checked_at')::timestamptz AS checked_at,
  count(sf.id)::integer AS file_count,
  coalesce(string_agg(sf.file_url, ' | ' ORDER BY sf.created_at), '') AS storage_paths
FROM public.submissions s
LEFT JOIN public.students st ON st.id = s.student_id
LEFT JOIN public.assignments a ON a.id = nullif(to_jsonb(s) ->> 'assignment_id', '')::uuid
LEFT JOIN public.submission_files sf ON sf.submission_id = s.id
GROUP BY
  s.id,
  st.first_name,
  st.last_name,
  s.student_id,
  a.class_id,
  a.topic_id,
  a.title,
  s.status
ORDER BY
  coalesce(
    (to_jsonb(s) ->> 'submitted_at')::timestamptz,
    (to_jsonb(s) ->> 'created_at')::timestamptz
  ) DESC NULLS LAST
LIMIT 50;

-- ============================================================================
-- 2. Orphaned or mislinked submission rows (missing student, class/assignment,
--    parent link, active enrollment, or teacher ownership mismatch)
-- ============================================================================
SELECT
  s.id AS submission_id,
  s.student_id,
  (to_jsonb(s) ->> 'submitted_by') AS submitted_by,
  nullif(to_jsonb(s) ->> 'assignment_id', '')::uuid AS assignment_id,
  nullif(to_jsonb(s) ->> 'material_id', '')::uuid AS legacy_material_id,
  a.class_id,
  s.status,
  (to_jsonb(s) ->> 'is_current')::boolean AS is_current,
  coalesce(
    (to_jsonb(s) ->> 'submitted_at')::timestamptz,
    (to_jsonb(s) ->> 'created_at')::timestamptz
  ) AS submitted_or_created_at,
  (st.id IS NULL) AS missing_student_row,
  (a.id IS NULL) AS missing_assignment_row,
  (c.id IS NULL) AS missing_class_row,
  (a.archived_at IS NOT NULL) AS assignment_archived,
  (coalesce(st.approval_status, 'missing') <> 'approved') AS student_not_approved,
  (
    nullif(to_jsonb(s) ->> 'submitted_by', '') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.student_parents sp
      WHERE sp.student_id = s.student_id
        AND sp.parent_id = (to_jsonb(s) ->> 'submitted_by')::uuid
    )
  ) AS submitter_not_linked_in_student_parents,
  (
    a.class_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.enrollments e
      WHERE e.student_id = s.student_id
        AND e.class_id = a.class_id
        AND e.status = 'active'
    )
  ) AS missing_active_enrollment_in_assignment_class,
  (
    a.id IS NOT NULL
    AND c.id IS NOT NULL
    AND a.teacher_id IS DISTINCT FROM c.teacher_id
  ) AS assignment_teacher_differs_from_class_teacher,
  (
    t.id IS NULL OR coalesce(t.status, 'missing') <> 'approved'
  ) AS teacher_not_approved
FROM public.submissions s
LEFT JOIN public.students st ON st.id = s.student_id
LEFT JOIN public.assignments a ON a.id = nullif(to_jsonb(s) ->> 'assignment_id', '')::uuid
LEFT JOIN public.classes c ON c.id = a.class_id
LEFT JOIN public.teachers t ON t.id = coalesce(c.teacher_id, a.teacher_id)
WHERE
  st.id IS NULL
  OR a.id IS NULL
  OR c.id IS NULL
  OR a.archived_at IS NOT NULL
  OR coalesce(st.approval_status, 'missing') <> 'approved'
  OR (
    nullif(to_jsonb(s) ->> 'submitted_by', '') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.student_parents sp
      WHERE sp.student_id = s.student_id
        AND sp.parent_id = (to_jsonb(s) ->> 'submitted_by')::uuid
    )
  )
  OR NOT EXISTS (
    SELECT 1
    FROM public.enrollments e
    WHERE e.student_id = s.student_id
      AND e.class_id = a.class_id
      AND e.status = 'active'
  )
  OR a.teacher_id IS DISTINCT FROM c.teacher_id
  OR t.id IS NULL
  OR coalesce(t.status, 'missing') <> 'approved'
ORDER BY submitted_or_created_at DESC NULLS LAST;

-- ============================================================================
-- 3A. Files in Storage bucket 'student-submissions' with NO submission_files row
-- ============================================================================
SELECT
  o.id AS storage_object_id,
  o.bucket_id,
  o.name AS object_path,
  o.owner,
  o.created_at AS uploaded_at,
  ('storage://' || o.bucket_id || '/' || o.name) AS expected_file_url
FROM storage.objects o
WHERE o.bucket_id = 'student-submissions'
  AND NOT EXISTS (
    SELECT 1
    FROM public.submission_files sf
    WHERE sf.file_url = ('storage://' || o.bucket_id || '/' || o.name)
       OR sf.file_url = o.name
  )
ORDER BY o.created_at DESC;

-- ============================================================================
-- 3B. Submissions rows with NO file row in public.submission_files
-- ============================================================================
SELECT
  s.id AS submission_id,
  trim(
    concat_ws(
      ' ',
      CASE WHEN coalesce(st.first_name, '') <> '' THEN left(st.first_name, 1) || '***' END,
      CASE WHEN coalesce(st.last_name, '') <> '' THEN left(st.last_name, 1) || '***' END
    )
  ) AS masked_student_name,
  s.student_id,
  nullif(to_jsonb(s) ->> 'assignment_id', '')::uuid AS assignment_id,
  s.status,
  (to_jsonb(s) ->> 'is_current')::boolean AS is_current,
  coalesce(
    (to_jsonb(s) ->> 'submitted_at')::timestamptz,
    (to_jsonb(s) ->> 'created_at')::timestamptz
  ) AS submitted_or_created_at,
  (coalesce(nullif(trim(coalesce(to_jsonb(s) ->> 'notes', '')), ''), nullif(trim(coalesce(to_jsonb(s) ->> 'answer_text', '')), '')) IS NOT NULL) AS has_text_note
FROM public.submissions s
LEFT JOIN public.students st ON st.id = s.student_id
WHERE NOT EXISTS (
  SELECT 1
  FROM public.submission_files sf
  WHERE sf.submission_id = s.id
)
ORDER BY submitted_or_created_at DESC NULLS LAST;

-- ============================================================================
-- 4. Per-class submissions count vs what the teacher query would return
-- ============================================================================
SELECT
  c.id AS class_id,
  c.name AS class_name,
  cdc.name AS cdc_name,
  c.teacher_id AS class_teacher_id,
  t.status AS teacher_status,
  count(s.id)::integer AS total_submissions_in_class,
  count(s.id) FILTER (WHERE coalesce((to_jsonb(s) ->> 'is_current')::boolean, true) = true)::integer AS current_submissions_in_class,
  count(s.id) FILTER (
    WHERE coalesce((to_jsonb(s) ->> 'is_current')::boolean, true) = true
      AND a.teacher_id = c.teacher_id
      AND t.status = 'approved'
  )::integer AS visible_to_teacher_query,
  count(s.id) FILTER (
    WHERE (to_jsonb(s) ->> 'is_current')::boolean = false
  )::integer AS excluded_not_current,
  count(s.id) FILTER (
    WHERE a.teacher_id IS DISTINCT FROM c.teacher_id
       OR t.status IS DISTINCT FROM 'approved'
  )::integer AS excluded_by_teacher_rls_or_assignment_owner
FROM public.classes c
LEFT JOIN public.child_development_centers cdc ON cdc.id = c.cdc_id
LEFT JOIN public.teachers t ON t.id = c.teacher_id
LEFT JOIN public.assignments a ON a.class_id = c.id
LEFT JOIN public.submissions s ON nullif(to_jsonb(s) ->> 'assignment_id', '')::uuid = a.id
GROUP BY c.id, c.name, cdc.name, c.teacher_id, t.status
ORDER BY total_submissions_in_class DESC, c.name;

-- ============================================================================
-- 5. Submission breakdown by submission status, is_current, student approval,
--    and enrollment status (showing states that exclude rows in readers/RLS)
-- ============================================================================
SELECT
  s.status AS submission_status,
  (to_jsonb(s) ->> 'is_current')::boolean AS is_current,
  coalesce(st.approval_status, 'missing_student') AS student_approval_status,
  coalesce(e.status, 'no_enrollment_for_assignment_class') AS enrollment_status,
  CASE
    WHEN a.id IS NULL THEN 'excluded: missing assignment'
    WHEN st.id IS NULL THEN 'excluded: missing student'
    WHEN st.approval_status <> 'approved' THEN 'excluded: student not approved (hidden from parent & child lists)'
    WHEN coalesce(e.status, '') <> 'active' THEN 'excluded: enrollment not active (hidden from ParentAssignedActivitiesList)'
    WHEN (to_jsonb(s) ->> 'is_current')::boolean = false THEN 'excluded: historical attempt (is_current = false)'
    ELSE 'included: active current submission'
  END AS visibility_note,
  count(*)::integer AS submission_count
FROM public.submissions s
LEFT JOIN public.students st ON st.id = s.student_id
LEFT JOIN public.assignments a ON a.id = nullif(to_jsonb(s) ->> 'assignment_id', '')::uuid
LEFT JOIN public.enrollments e ON e.student_id = s.student_id AND e.class_id = a.class_id
GROUP BY
  s.status,
  (to_jsonb(s) ->> 'is_current')::boolean,
  st.approval_status,
  e.status,
  a.id,
  st.id
ORDER BY submission_count DESC, s.status;

-- ============================================================================
-- 6. Active RLS policies on submissions, submission_files, and storage.objects
-- ============================================================================
SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE (schemaname = 'public' AND tablename IN ('submissions', 'submission_files'))
   OR (
     schemaname = 'storage'
     AND tablename = 'objects'
     AND (
       policyname ILIKE '%submission%'
       OR coalesce(qual, '') ILIKE '%student-submissions%'
       OR coalesce(with_check, '') ILIKE '%student-submissions%'
     )
   )
ORDER BY schemaname, tablename, cmd, policyname;
