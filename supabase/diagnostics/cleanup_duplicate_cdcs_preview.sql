-- Reviewable Cleanup Script: Inspect All 125 Active CDCs & Group Case-Insensitively by Normalized Base Name
-- DO NOT RUN ANY DELETE/UPDATE AUTOMATICALLY. Run Section 1 & Section 2 (SELECT only) to inspect first.

-- ============================================================
-- 1. PREVIEW: Case-insensitive duplicate / overlapping CDC names (even across barangay casing or NULL barangay_id)
-- ============================================================
WITH normalized AS (
  SELECT
    c.id,
    c.name,
    c.barangay_id,
    coalesce(b.name, c.barangay, '') AS raw_barangay,
    lower(trim(regexp_replace(coalesce(b.name, c.barangay, ''), '\s*\([^)]*\)\s*', '', 'g'))) AS norm_barangay,
    c.status,
    c.created_at,
    lower(trim(regexp_replace(c.name, '\s*(child\s*development\s*center|child\s*development|supervised\s*neighborhood\s*play|cdc|child)\s*$', '', 'i'))) AS base_name,
    (SELECT count(*) FROM public.teachers t WHERE t.cdc_id = c.id) AS teacher_refs,
    (SELECT count(*) FROM public.classes cl WHERE cl.cdc_id = c.id) AS class_refs,
    (SELECT count(*) FROM public.students s WHERE s.cdc_id = c.id) AS student_refs,
    (SELECT count(*) FROM public.curriculum_guide_assignments cga WHERE cga.cdc_id = c.id) AS guide_refs
  FROM public.child_development_centers c
  LEFT JOIN public.barangays b ON b.id = c.barangay_id
  WHERE c.deleted_at IS NULL
),
ranked AS (
  SELECT
    *,
    count(*) OVER (PARTITION BY base_name) AS base_name_matches,
    row_number() OVER (
      PARTITION BY base_name
      ORDER BY (teacher_refs + class_refs + student_refs + guide_refs) DESC, (barangay_id IS NOT NULL) DESC, length(name) DESC, created_at ASC
    ) AS keep_rank
  FROM normalized
)
SELECT
  base_name,
  base_name_matches,
  CASE WHEN keep_rank = 1 THEN 'KEEP (Canonical)' ELSE 'DUPLICATE (Candidate)' END AS suggested_action,
  id,
  name,
  raw_barangay,
  status,
  teacher_refs,
  class_refs,
  student_refs,
  guide_refs
FROM ranked
WHERE base_name_matches > 1
   OR lower(name) ~ '(test|sample|demo|dummy)'
ORDER BY base_name, keep_rank;

-- ============================================================
-- 2. FULL LIST: All non-deleted CDCs ordered by Barangay & Name (so you can see why there are 125)
-- ============================================================
SELECT
  c.id,
  coalesce(b.name, c.barangay, 'UNASSIGNED') AS barangay,
  c.name,
  c.center_type,
  c.status,
  (SELECT count(*) FROM public.teachers t WHERE t.cdc_id = c.id) AS teacher_refs,
  (SELECT count(*) FROM public.students s WHERE s.cdc_id = c.id) AS student_refs,
  c.created_at
FROM public.child_development_centers c
LEFT JOIN public.barangays b ON b.id = c.barangay_id
WHERE c.deleted_at IS NULL
ORDER BY 2, 3;
