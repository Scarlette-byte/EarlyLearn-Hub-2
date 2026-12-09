-- Read-only Diagnostic: Reconcile Barangays, CDCs (why count = 125), Students, Teachers, Enrollments (SELECT only)

-- 1. Barangays summary
SELECT count(*) AS total_barangays FROM public.barangays;

-- 2. CDCs breakdown: active vs soft-deleted vs inactive
SELECT
  count(*) AS total_rows,
  count(*) FILTER (WHERE deleted_at IS NULL) AS non_deleted_rows,
  count(*) FILTER (WHERE deleted_at IS NOT NULL) AS soft_deleted_rows,
  count(*) FILTER (WHERE deleted_at IS NULL AND status = 'active') AS active_non_deleted_rows,
  count(*) FILTER (WHERE deleted_at IS NULL AND status <> 'active') AS inactive_or_pending_rows
FROM public.child_development_centers;

-- 3. Detect duplicate / similar CDC names within the same barangay (normalized without "Child Development Center" suffix)
WITH normalized AS (
  SELECT
    c.id,
    c.name,
    coalesce(b.name, c.barangay, '') AS barangay_name,
    c.status,
    c.deleted_at,
    lower(trim(regexp_replace(c.name, '\s*(child\s*development\s*center|cdc|child)\s*$', '', 'i'))) AS base_name,
    (SELECT count(*) FROM public.teachers t WHERE t.cdc_id = c.id) AS teacher_refs,
    (SELECT count(*) FROM public.classes cl WHERE cl.cdc_id = c.id) AS class_refs,
    (SELECT count(*) FROM public.students s WHERE s.cdc_id = c.id) AS student_refs
  FROM public.child_development_centers c
  LEFT JOIN public.barangays b ON b.id = c.barangay_id
)
SELECT *
FROM normalized
WHERE base_name IN (
  SELECT base_name FROM normalized WHERE deleted_at IS NULL GROUP BY barangay_name, base_name HAVING count(*) > 1
)
   OR lower(name) ~ '(test|sample|demo|dummy)'
ORDER BY barangay_name, base_name, name;

-- 4. Distinct children by approval_status & ECCD age bracket (excluding teachers/admins)
SELECT
  s.approval_status,
  public.compute_eccd_age_bracket(s.birthdate, NULL) AS age_bracket,
  count(DISTINCT s.id) AS child_count
FROM public.students s
WHERE trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
  AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
  AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
GROUP BY 1, 2
ORDER BY 1, 2;

-- 5. Teachers by status & is_active
SELECT
  status,
  coalesce(is_active, false) AS is_active,
  count(*) AS teacher_count
FROM public.teachers
GROUP BY 1, 2
ORDER BY 1, 2;

-- 6. Enrollments by status & school_year
SELECT
  e.status,
  coalesce(c.school_year, 'unassigned') AS school_year,
  count(*) AS enrollment_count,
  count(DISTINCT e.student_id) AS distinct_students
FROM public.enrollments e
LEFT JOIN public.classes c ON c.id = e.class_id
GROUP BY 1, 2
ORDER BY 2, 1;
