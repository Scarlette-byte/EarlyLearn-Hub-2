-- Read-only diagnostic queries: Registered Children Counts, Age Brackets, Exclusions & Unmigrated Legacy Rows
-- Paste into Supabase Dashboard -> SQL Editor and run (SELECT only; makes zero changes).

-- 1. Normalized `public.students` counts by ECCD age bracket, approval status, enrollment status & school year
WITH student_enriched AS (
  SELECT
    s.id,
    trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) AS full_name,
    s.birthdate,
    s.approval_status,
    s.cdc_id,
    e.status AS enrollment_status,
    c.level AS class_level,
    c.school_year,
    CASE
      WHEN s.birthdate IS NOT NULL THEN
        (extract(year FROM age(current_date, s.birthdate))::int * 12)
        + extract(month FROM age(current_date, s.birthdate))::int
      ELSE NULL
    END AS age_months
  FROM public.students s
  LEFT JOIN LATERAL (
    SELECT en.status, en.class_id
    FROM public.enrollments en
    WHERE en.student_id = s.id
    ORDER BY (en.status = 'active') DESC, en.created_at DESC
    LIMIT 1
  ) e ON true
  LEFT JOIN public.classes c ON c.id = e.class_id
)
SELECT
  CASE
    WHEN age_months IS NOT NULL AND age_months < 36 THEN 'ITED (0-2 y/o)'
    WHEN age_months IS NOT NULL AND age_months BETWEEN 36 AND 47 THEN 'Pre-K1 (3-3.11 y/o)'
    WHEN age_months IS NOT NULL AND age_months BETWEEN 48 AND 59 THEN 'Pre-K2 (4-4.11 y/o)'
    WHEN age_months IS NOT NULL AND age_months >= 60 THEN 'Kindergarten (5+ y/o)'
    WHEN coalesce(class_level, '') ILIKE '%2%' THEN 'Pre-K2 (4-4.11 y/o) [from class level]'
    WHEN coalesce(class_level, '') ILIKE '%kinder%' THEN 'Kindergarten (5+ y/o) [from class level]'
    ELSE 'Pre-K1 (3-3.11 y/o) [no birthdate fallback]'
  END AS age_bracket,
  approval_status,
  coalesce(enrollment_status, 'no_enrollment_row') AS enrollment_status,
  coalesce(school_year, 'unassigned') AS school_year,
  count(*) AS child_count
FROM student_enriched
GROUP BY 1, 2, 3, 4
ORDER BY 1, 2, 3;

-- 2. Rows in `public.students` excluded from active Pre-K (3-4.11 y/o) count and why
SELECT
  s.id AS student_id,
  trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) AS full_name,
  s.birthdate,
  s.approval_status,
  e.status AS enrollment_status,
  array_remove(ARRAY[
    CASE WHEN s.approval_status = 'rejected' THEN 'rejected_approval' END,
    CASE WHEN s.approval_status = 'pending' THEN 'pending_teacher_approval' END,
    CASE WHEN e.status IN ('dropped', 'transferred') THEN 'withdrawn_enrollment_' || e.status END,
    CASE WHEN s.birthdate IS NULL THEN 'missing_birthdate_using_level_fallback' END,
    CASE
      WHEN s.birthdate IS NOT NULL
       AND (
         (extract(year FROM age(current_date, s.birthdate))::int * 12 + extract(month FROM age(current_date, s.birthdate))::int) < 36
         OR (extract(year FROM age(current_date, s.birthdate))::int * 12 + extract(month FROM age(current_date, s.birthdate))::int) >= 60
       )
      THEN 'outside_3_to_4_11_age_bracket'
    END,
    CASE WHEN s.cdc_id IS NULL THEN 'missing_cdc_id' END
  ], NULL) AS exclusion_or_warning_flags
FROM public.students s
LEFT JOIN LATERAL (
  SELECT en.status
  FROM public.enrollments en
  WHERE en.student_id = s.id
  ORDER BY (en.status = 'active') DESC, en.created_at DESC
  LIMIT 1
) e ON true
WHERE s.approval_status <> 'approved'
   OR coalesce(e.status, 'active') NOT IN ('active', 'completed')
   OR s.birthdate IS NULL
   OR s.cdc_id IS NULL
   OR (extract(year FROM age(current_date, s.birthdate))::int * 12 + extract(month FROM age(current_date, s.birthdate))::int) NOT BETWEEN 36 AND 59
ORDER BY s.created_at DESC;

-- 3. Check for unmigrated parent/student accounts in `public.profiles` missing a `student_parents` link
SELECT
  p.id AS profile_id,
  p.full_name,
  p.role,
  (coalesce(to_jsonb(p) ->> 'contact_number', '') LIKE '%||META:%') AS has_legacy_packed_meta,
  EXISTS (SELECT 1 FROM public.student_parents sp WHERE sp.parent_id = p.id) AS linked_to_normalized_student,
  p.created_at
FROM public.profiles p
WHERE p.role IN ('student', 'parent')
  AND NOT EXISTS (SELECT 1 FROM public.student_parents sp WHERE sp.parent_id = p.id)
ORDER BY p.created_at DESC;
