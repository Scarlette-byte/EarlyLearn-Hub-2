-- Read-only Diagnostic SQL: Admin KPI "Registered Children (Pre-K 3–4.11 y/o)" Audit
-- Strictly SELECT-only. Makes zero changes to schema or data.
-- Run in Supabase Dashboard -> SQL Editor and share the outputs for comparison with the card value.

-- ============================================================================
-- 1. CARD REPRODUCTION VS TRUE DISTINCT CHILDREN COUNT
--    Reproduces `src/pages/AdminDashboard.jsx` (`loadLearners` + `preK3To4Count`)
--    and compares against distinct children excluding any teacher/admin/parent-name rows.
-- ============================================================================
WITH active_enrollment AS (
  SELECT DISTINCT ON (e.student_id)
    e.student_id,
    e.status AS enrollment_status,
    c.id AS class_id,
    c.level AS class_level,
    c.school_year
  FROM public.enrollments e
  LEFT JOIN public.classes c ON c.id = e.class_id
  ORDER BY e.student_id, (e.status = 'active') DESC, e.created_at DESC
),
teacher_people AS (
  SELECT
    t.id AS teacher_id,
    lower(trim(regexp_replace(coalesce(nullif(trim(t.full_name), ''), p.full_name, ''), '\s+', ' ', 'g'))) AS norm_name
  FROM public.teachers t
  LEFT JOIN public.profiles p ON p.id = t.id
  UNION
  SELECT
    p.id AS teacher_id,
    lower(trim(regexp_replace(coalesce(p.full_name, ''), '\s+', ' ', 'g'))) AS norm_name
  FROM public.profiles p
  WHERE p.role = 'teacher'
),
admin_people AS (
  SELECT
    p.id AS admin_id,
    lower(trim(regexp_replace(coalesce(p.full_name, ''), '\s+', ' ', 'g'))) AS norm_name
  FROM public.profiles p
  WHERE p.role IN ('admin', 'superadmin')
),
classified_students AS (
  SELECT
    s.id AS student_id,
    trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g')) AS full_name,
    lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g'))) AS norm_full_name,
    lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.last_name), '\s+', ' ', 'g'))) AS norm_first_last,
    s.birthdate,
    s.approval_status,
    s.cdc_id,
    cdc.name AS cdc_name,
    ae.enrollment_status,
    coalesce(ae.class_level, 'Pre-K1') AS effective_level,
    ae.school_year,
    CASE
      WHEN s.birthdate IS NOT NULL THEN
        (extract(year FROM age(current_date, s.birthdate))::int * 12)
        + extract(month FROM age(current_date, s.birthdate))::int
      ELSE NULL
    END AS age_months,
    -- Age bracket matching `src/lib/ageBrackets.js` (`computeAgeBracket(s.birthdate, classLevel)`)
    CASE
      WHEN s.birthdate IS NOT NULL THEN
        CASE
          WHEN ((extract(year FROM age(current_date, s.birthdate))::int * 12) + extract(month FROM age(current_date, s.birthdate))::int) < 36 THEN 'ITED (0-2 y/o)'
          WHEN ((extract(year FROM age(current_date, s.birthdate))::int * 12) + extract(month FROM age(current_date, s.birthdate))::int) BETWEEN 36 AND 47 THEN 'Pre-K1 (3-3.11 y/o)'
          WHEN ((extract(year FROM age(current_date, s.birthdate))::int * 12) + extract(month FROM age(current_date, s.birthdate))::int) BETWEEN 48 AND 59 THEN 'Pre-K2 (4-4.11 y/o)'
          ELSE 'Kindergarten (5+ y/o)'
        END
      WHEN lower(coalesce(ae.class_level, 'Pre-K1')) LIKE '%ited%' OR lower(coalesce(ae.class_level, 'Pre-K1')) LIKE '%0-2%' THEN 'ITED (0-2 y/o)'
      WHEN lower(coalesce(ae.class_level, 'Pre-K1')) LIKE '%pre-k2%' OR lower(coalesce(ae.class_level, 'Pre-K1')) LIKE '%pre-k 2%' OR lower(coalesce(ae.class_level, 'Pre-K1')) LIKE '%4-4.11%' THEN 'Pre-K2 (4-4.11 y/o)'
      WHEN lower(coalesce(ae.class_level, 'Pre-K1')) LIKE '%kinder%' OR lower(coalesce(ae.class_level, 'Pre-K1')) LIKE '%5%' THEN 'Kindergarten (5+ y/o)'
      ELSE 'Pre-K1 (3-3.11 y/o)'
    END AS js_computed_bracket,
    -- Match checks against non-child accounts
    EXISTS (
      SELECT 1 FROM teacher_people tp
      WHERE tp.teacher_id = s.id
         OR (tp.norm_name <> '' AND tp.norm_name IN (
              lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g'))),
              lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.last_name), '\s+', ' ', 'g')))
            ))
    ) AS matches_teacher_directly,
    EXISTS (
      SELECT 1
      FROM public.student_parents sp
      JOIN teacher_people tp ON tp.teacher_id = sp.parent_id
      WHERE sp.student_id = s.id
    ) AS linked_to_teacher_as_parent,
    EXISTS (
      SELECT 1 FROM admin_people ap
      WHERE ap.admin_id = s.id
         OR (ap.norm_name <> '' AND ap.norm_name IN (
              lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g'))),
              lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.last_name), '\s+', ' ', 'g')))
            ))
    ) AS matches_admin,
    EXISTS (
      SELECT 1
      FROM public.student_parents sp
      JOIN public.profiles pr ON pr.id = sp.parent_id
      WHERE sp.student_id = s.id
        AND lower(trim(regexp_replace(coalesce(pr.full_name, ''), '\s+', ' ', 'g'))) IN (
          lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g'))),
          lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.last_name), '\s+', ' ', 'g')))
        )
    ) AS name_equals_linked_parent
  FROM public.students s
  LEFT JOIN active_enrollment ae ON ae.student_id = s.id
  LEFT JOIN public.child_development_centers cdc ON cdc.id = s.cdc_id
),
typed_students AS (
  SELECT
    *,
    CASE
      WHEN matches_teacher_directly THEN 'teacher'
      WHEN matches_admin THEN 'admin'
      WHEN linked_to_teacher_as_parent AND name_equals_linked_parent THEN 'teacher'
      WHEN name_equals_linked_parent THEN 'parent_name_only'
      WHEN full_name = '' THEN 'other_blank_name'
      ELSE 'child'
    END AS detected_type,
    (
      approval_status <> 'rejected'
      AND full_name <> ''
      AND js_computed_bracket IN ('Pre-K1 (3-3.11 y/o)', 'Pre-K2 (4-4.11 y/o)')
    ) AS matches_current_card_filter
  FROM classified_students
)
SELECT
  count(DISTINCT student_id) FILTER (WHERE matches_current_card_filter) AS current_card_shown_count,
  count(DISTINCT student_id) FILTER (WHERE approval_status <> 'rejected' AND full_name <> '') AS current_all_ages_non_rejected,
  count(DISTINCT student_id) FILTER (WHERE matches_current_card_filter AND approval_status = 'approved') AS current_card_approved_count,
  count(DISTINCT student_id) FILTER (WHERE matches_current_card_filter AND approval_status = 'pending') AS current_card_pending_count,
  count(DISTINCT student_id) FILTER (WHERE matches_current_card_filter AND detected_type = 'child') AS true_distinct_prek_children,
  count(DISTINCT student_id) FILTER (WHERE matches_current_card_filter AND detected_type = 'child' AND birthdate IS NOT NULL) AS true_distinct_prek_children_with_birthdate,
  count(DISTINCT student_id) FILTER (WHERE approval_status <> 'rejected' AND detected_type = 'child') AS true_distinct_all_ages_children,
  (SELECT count(*) FROM public.teachers WHERE status = 'approved' AND is_active = true) AS approved_active_teachers_count,
  (SELECT count(*) FROM public.teachers) AS total_teachers_table_count
FROM typed_students;


-- ============================================================================
-- 2. COUNT BY SOURCE / DETECTED TYPE (WITHIN `public.students`)
--    Shows how many rows in `public.students` are children vs teachers/parents/admins/other.
-- ============================================================================
WITH active_enrollment AS (
  SELECT DISTINCT ON (e.student_id)
    e.student_id,
    c.level AS class_level
  FROM public.enrollments e
  LEFT JOIN public.classes c ON c.id = e.class_id
  ORDER BY e.student_id, (e.status = 'active') DESC, e.created_at DESC
),
teacher_people AS (
  SELECT
    t.id AS teacher_id,
    lower(trim(regexp_replace(coalesce(nullif(trim(t.full_name), ''), p.full_name, ''), '\s+', ' ', 'g'))) AS norm_name
  FROM public.teachers t
  LEFT JOIN public.profiles p ON p.id = t.id
  UNION
  SELECT
    p.id AS teacher_id,
    lower(trim(regexp_replace(coalesce(p.full_name, ''), '\s+', ' ', 'g'))) AS norm_name
  FROM public.profiles p
  WHERE p.role = 'teacher'
),
admin_people AS (
  SELECT
    p.id AS admin_id,
    lower(trim(regexp_replace(coalesce(p.full_name, ''), '\s+', ' ', 'g'))) AS norm_name
  FROM public.profiles p
  WHERE p.role IN ('admin', 'superadmin')
),
classified AS (
  SELECT
    s.id AS student_id,
    s.approval_status,
    s.birthdate,
    trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g')) AS full_name,
    CASE
      WHEN s.birthdate IS NOT NULL THEN
        CASE
          WHEN ((extract(year FROM age(current_date, s.birthdate))::int * 12) + extract(month FROM age(current_date, s.birthdate))::int) < 36 THEN 'ITED (0-2 y/o)'
          WHEN ((extract(year FROM age(current_date, s.birthdate))::int * 12) + extract(month FROM age(current_date, s.birthdate))::int) BETWEEN 36 AND 47 THEN 'Pre-K1 (3-3.11 y/o)'
          WHEN ((extract(year FROM age(current_date, s.birthdate))::int * 12) + extract(month FROM age(current_date, s.birthdate))::int) BETWEEN 48 AND 59 THEN 'Pre-K2 (4-4.11 y/o)'
          ELSE 'Kindergarten (5+ y/o)'
        END
      WHEN lower(coalesce(ae.class_level, 'Pre-K1')) LIKE '%ited%' THEN 'ITED (0-2 y/o)'
      WHEN lower(coalesce(ae.class_level, 'Pre-K1')) LIKE '%pre-k2%' OR lower(coalesce(ae.class_level, 'Pre-K1')) LIKE '%pre-k 2%' THEN 'Pre-K2 (4-4.11 y/o)'
      WHEN lower(coalesce(ae.class_level, 'Pre-K1')) LIKE '%kinder%' THEN 'Kindergarten (5+ y/o)'
      ELSE 'Pre-K1 (3-3.11 y/o)'
    END AS js_computed_bracket,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM teacher_people tp
        WHERE tp.teacher_id = s.id
           OR (tp.norm_name <> '' AND tp.norm_name IN (
                lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g'))),
                lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.last_name), '\s+', ' ', 'g')))
              ))
      ) THEN 'teacher'
      WHEN EXISTS (
        SELECT 1 FROM admin_people ap
        WHERE ap.admin_id = s.id
           OR (ap.norm_name <> '' AND ap.norm_name IN (
                lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g'))),
                lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.last_name), '\s+', ' ', 'g')))
              ))
      ) THEN 'admin'
      WHEN EXISTS (
        SELECT 1 FROM public.student_parents sp
        JOIN public.profiles pr ON pr.id = sp.parent_id
        WHERE sp.student_id = s.id
          AND lower(trim(regexp_replace(coalesce(pr.full_name, ''), '\s+', ' ', 'g'))) IN (
            lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g'))),
            lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.last_name), '\s+', ' ', 'g')))
          )
      ) THEN 'parent'
      WHEN trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) = '' THEN 'other'
      ELSE 'child'
    END AS source_type
  FROM public.students s
  LEFT JOIN active_enrollment ae ON ae.student_id = s.id
)
SELECT
  source_type,
  count(DISTINCT student_id) AS total_rows_in_students,
  count(DISTINCT student_id) FILTER (WHERE approval_status <> 'rejected' AND full_name <> '') AS non_rejected_rows,
  count(DISTINCT student_id) FILTER (
    WHERE approval_status <> 'rejected'
      AND full_name <> ''
      AND js_computed_bracket IN ('Pre-K1 (3-3.11 y/o)', 'Pre-K2 (4-4.11 y/o)')
  ) AS matched_by_registered_children_card,
  count(DISTINCT student_id) FILTER (WHERE birthdate IS NULL) AS missing_birthdate_rows
FROM classified
GROUP BY source_type
ORDER BY matched_by_registered_children_card DESC, source_type;


-- ============================================================================
-- 3. PROFILES & ROLE BREAKDOWN (FOR COMPARISON WITH CARD TOTAL)
--    Helps confirm whether any teachers/admins/parents exist in `profiles`
--    with `role = 'student'`, or whether `v_admin_dashboard_summary` matches.
-- ============================================================================
SELECT
  p.role AS profile_role,
  count(*) AS profile_count,
  count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = p.id)) AS also_in_teachers_table,
  count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.parents pa WHERE pa.id = p.id)) AS also_in_parents_table,
  count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.student_parents sp WHERE sp.parent_id = p.id)) AS has_student_parents_link
FROM public.profiles p
GROUP BY p.role
ORDER BY p.role;


-- ============================================================================
-- 4. LIST OF ROWS THAT SHOULD NOT BE COUNTED AS CHILDREN (MASKED NAMES)
--    Shows every row in `public.students` matching a teacher, admin, parent-name-only,
--    missing-birthdate, or out-of-range record, with masked name and match reason.
-- ============================================================================
WITH active_enrollment AS (
  SELECT DISTINCT ON (e.student_id)
    e.student_id,
    e.status AS enrollment_status,
    c.level AS class_level,
    c.school_year
  FROM public.enrollments e
  LEFT JOIN public.classes c ON c.id = e.class_id
  ORDER BY e.student_id, (e.status = 'active') DESC, e.created_at DESC
),
teacher_people AS (
  SELECT
    t.id AS teacher_id,
    lower(trim(regexp_replace(coalesce(nullif(trim(t.full_name), ''), p.full_name, ''), '\s+', ' ', 'g'))) AS norm_name
  FROM public.teachers t
  LEFT JOIN public.profiles p ON p.id = t.id
  UNION
  SELECT
    p.id AS teacher_id,
    lower(trim(regexp_replace(coalesce(p.full_name, ''), '\s+', ' ', 'g'))) AS norm_name
  FROM public.profiles p
  WHERE p.role = 'teacher'
),
admin_people AS (
  SELECT
    p.id AS admin_id,
    lower(trim(regexp_replace(coalesce(p.full_name, ''), '\s+', ' ', 'g'))) AS norm_name
  FROM public.profiles p
  WHERE p.role IN ('admin', 'superadmin')
),
inspected AS (
  SELECT
    s.id AS student_id,
    -- Mask first & last name to initial + *** for privacy
    CASE
      WHEN coalesce(trim(s.first_name), '') = '' AND coalesce(trim(s.last_name), '') = '' THEN '(blank)'
      ELSE left(coalesce(trim(s.first_name), '?'), 1) || '*** ' || left(coalesce(trim(s.last_name), '?'), 1) || '***'
    END AS masked_name,
    s.birthdate,
    s.approval_status,
    coalesce(ae.enrollment_status, 'no_enrollment') AS enrollment_status,
    coalesce(ae.class_level, 'Pre-K1 (default)') AS class_level,
    coalesce(ae.school_year, 'unassigned') AS school_year,
    cdc.name AS cdc_name,
    s.created_at,
    EXISTS (
      SELECT 1 FROM teacher_people tp
      WHERE tp.teacher_id = s.id
         OR (tp.norm_name <> '' AND tp.norm_name IN (
              lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g'))),
              lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.last_name), '\s+', ' ', 'g')))
            ))
    ) AS is_teacher_match,
    EXISTS (
      SELECT 1 FROM public.student_parents sp
      JOIN teacher_people tp ON tp.teacher_id = sp.parent_id
      WHERE sp.student_id = s.id
    ) AS linked_parent_is_teacher,
    EXISTS (
      SELECT 1 FROM admin_people ap
      WHERE ap.admin_id = s.id
         OR (ap.norm_name <> '' AND ap.norm_name IN (
              lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g'))),
              lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.last_name), '\s+', ' ', 'g')))
            ))
    ) AS is_admin_match,
    EXISTS (
      SELECT 1 FROM public.student_parents sp
      JOIN public.profiles pr ON pr.id = sp.parent_id
      WHERE sp.student_id = s.id
        AND lower(trim(regexp_replace(coalesce(pr.full_name, ''), '\s+', ' ', 'g'))) IN (
          lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.middle_name, s.last_name), '\s+', ' ', 'g'))),
          lower(trim(regexp_replace(concat_ws(' ', s.first_name, s.last_name), '\s+', ' ', 'g')))
        )
    ) AS name_matches_parent_profile,
    (s.birthdate IS NULL) AS missing_birthdate,
    (
      s.birthdate IS NOT NULL
      AND ((extract(year FROM age(current_date, s.birthdate))::int * 12) + extract(month FROM age(current_date, s.birthdate))::int) NOT BETWEEN 36 AND 59
    ) AS outside_prek_age,
    (
      s.approval_status <> 'rejected'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND (
        s.birthdate IS NULL
        OR ((extract(year FROM age(current_date, s.birthdate))::int * 12) + extract(month FROM age(current_date, s.birthdate))::int) BETWEEN 36 AND 59
      )
    ) AS counted_by_card_today
  FROM public.students s
  LEFT JOIN active_enrollment ae ON ae.student_id = s.id
  LEFT JOIN public.child_development_centers cdc ON cdc.id = s.cdc_id
)
SELECT
  student_id,
  masked_name,
  CASE
    WHEN is_teacher_match THEN 'teacher'
    WHEN is_admin_match THEN 'admin'
    WHEN linked_parent_is_teacher AND name_matches_parent_profile THEN 'teacher'
    WHEN name_matches_parent_profile THEN 'parent_name_only'
    WHEN missing_birthdate THEN 'other_missing_birthdate'
    WHEN outside_prek_age THEN 'other_outside_prek_age'
    ELSE 'other'
  END AS detected_type,
  counted_by_card_today,
  birthdate,
  approval_status,
  enrollment_status,
  class_level,
  school_year,
  cdc_name,
  array_remove(ARRAY[
    CASE WHEN is_teacher_match THEN 'student_row_id_or_name_matches_teacher' END,
    CASE WHEN linked_parent_is_teacher THEN 'linked_parent_id_is_in_teachers' END,
    CASE WHEN is_admin_match THEN 'student_row_id_or_name_matches_admin' END,
    CASE WHEN name_matches_parent_profile THEN 'student_name_equals_parent_profile_name_(possible_023_backfill)' END,
    CASE WHEN missing_birthdate THEN 'birthdate_is_null_falls_back_to_PreK1' END,
    CASE WHEN outside_prek_age THEN 'birthdate_outside_36_to_59_months' END
  ], NULL) AS why_matched_or_flagged,
  created_at
FROM inspected
WHERE is_teacher_match
   OR is_admin_match
   OR name_matches_parent_profile
   OR missing_birthdate
   OR outside_prek_age
ORDER BY counted_by_card_today DESC, created_at DESC;


-- ============================================================================
-- 5. SUMMARY VIEW & LEGACY TABLE CHECK
-- ============================================================================
SELECT
  to_regclass('public.learners') IS NOT NULL AS legacy_learners_table_exists,
  to_regclass('public.v_admin_dashboard_summary') IS NOT NULL AS admin_summary_view_exists,
  to_regclass('public.v_cdc_enrollment_counts') IS NOT NULL AS cdc_counts_view_exists;

-- Optional: compare with v_admin_dashboard_summary (run if view exists)
SELECT
  total_students,
  approved_students,
  pending_students,
  prek_3_to_4_students,
  enrolled_students,
  total_teachers
FROM public.v_admin_dashboard_summary;

-- Optional: if `legacy_learners_table_exists` = true above, uncomment & run this SELECT:
-- SELECT
--   count(*) AS legacy_learners_total,
--   count(*) FILTER (WHERE EXISTS (
--     SELECT 1 FROM public.teachers t
--     LEFT JOIN public.profiles p ON p.id = t.id
--     WHERE t.id = learners.id
--        OR lower(trim(coalesce(nullif(trim(t.full_name), ''), p.full_name, ''))) = lower(trim(coalesce(learners.full_name, '')))
--   )) AS legacy_learners_matching_teachers
-- FROM public.learners;


-- ============================================================================
-- 6. REGISTERED CHILDREN VS PARENTS RECONCILIATION SUMMARY
--    Explains why the Registered Children count and Manage Users -> Parents count differ.
-- ============================================================================
SELECT
  (SELECT count(*) FROM public.students WHERE approval_status <> 'rejected') AS non_rejected_students,
  (SELECT count(*) FROM public.students s WHERE s.approval_status <> 'rejected'
     AND EXISTS (SELECT 1 FROM public.student_parents sp WHERE sp.student_id = s.id)) AS students_with_parent_link,
  (SELECT count(*) FROM public.students s WHERE s.approval_status <> 'rejected'
     AND NOT EXISTS (SELECT 1 FROM public.student_parents sp WHERE sp.student_id = s.id)) AS students_without_parent_link,
  (SELECT count(*) FROM public.profiles WHERE role IN ('student', 'parent')) AS total_parent_profiles,
  (SELECT count(*) FROM public.profiles p WHERE p.role IN ('student', 'parent')
     AND NOT EXISTS (SELECT 1 FROM public.student_parents sp WHERE sp.parent_id = p.id)) AS parent_profiles_with_0_children,
  (SELECT count(*) FROM public.profiles p WHERE p.role IN ('student', 'parent')
     AND (SELECT count(*) FROM public.student_parents sp JOIN public.students st ON st.id = sp.student_id
          WHERE sp.parent_id = p.id AND st.approval_status <> 'rejected') = 1) AS parent_profiles_with_1_child,
  (SELECT count(*) FROM public.profiles p WHERE p.role IN ('student', 'parent')
     AND (SELECT count(*) FROM public.student_parents sp JOIN public.students st ON st.id = sp.student_id
          WHERE sp.parent_id = p.id AND st.approval_status <> 'rejected') >= 2) AS parent_profiles_with_2plus_children;


-- ============================================================================
-- 7. LIST OF UNLINKED STUDENTS (NO `student_parents` ROW) - MASKED
--    Inspect before deciding whether to link, exclude from counts, or remove.
-- ============================================================================
SELECT
  s.id AS student_id,
  CASE
    WHEN coalesce(trim(s.first_name), '') = '' AND coalesce(trim(s.last_name), '') = '' THEN '(blank)'
    ELSE left(coalesce(trim(s.first_name), '?'), 1) || '*** ' || left(coalesce(trim(s.last_name), '?'), 1) || '***'
  END AS masked_name,
  s.birthdate,
  s.approval_status,
  cdc.name AS cdc_name,
  (SELECT count(*) FROM public.enrollments e WHERE e.student_id = s.id) AS enrollment_rows,
  (SELECT count(*) FROM public.submissions sub WHERE sub.student_id = s.id) AS submission_rows,
  (SELECT count(*) FROM public.eccd_assessments ea WHERE ea.student_id = s.id) AS eccd_assessment_rows,
  s.created_at
FROM public.students s
LEFT JOIN public.child_development_centers cdc ON cdc.id = s.cdc_id
WHERE NOT EXISTS (
  SELECT 1 FROM public.student_parents sp WHERE sp.student_id = s.id
)
ORDER BY s.created_at DESC;

