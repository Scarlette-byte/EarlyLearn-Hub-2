-- Read-only diagnostic query: Registration Code health for every teacher
-- Paste into Supabase Dashboard -> SQL Editor and run (SELECT only; makes zero changes).

SELECT
  t.id AS teacher_id,
  p.full_name,
  t.status,
  t.is_active,
  c.name AS cdc_name,
  EXISTS (
    SELECT 1 FROM public.classes cl
    WHERE cl.teacher_id = t.id AND cl.is_active = true
  ) AS has_active_class,
  (coalesce(trim(t.registration_code), '') <> '') AS code_present,
  CASE
    WHEN coalesce(trim(t.registration_code), '') = '' THEN NULL
    ELSE '***-' || right(trim(t.registration_code), 4)
  END AS code_masked_suffix,
  t.created_at,
  t.updated_at,
  -- Failure cause flags:
  (coalesce(trim(t.registration_code), '') = '') AS fail_a_missing_code_row,
  (t.status IS DISTINCT FROM 'approved') AS fail_c_not_approved_status,
  (coalesce(t.is_active, false) = false) AS fail_c_inactive_flag,
  (
    t.cdc_id IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM public.classes cl
      WHERE cl.teacher_id = t.id AND cl.is_active = true
    )
  ) AS fail_d_missing_cdc_or_class,
  (
    coalesce(to_jsonb(t) ->> 'contact_number', '') LIKE '%||CODE:%'
    AND upper(split_part(split_part(to_jsonb(t) ->> 'contact_number', '||CODE:', 2), '||', 1))
        IS DISTINCT FROM upper(coalesce(t.registration_code, ''))
  ) AS fail_b_packed_code_mismatch,
  (
    coalesce(trim(t.registration_code), '') <> ''
    AND t.status = 'approved'
    AND coalesce(t.is_active, false) = true
    AND t.cdc_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.classes cl
      WHERE cl.teacher_id = t.id AND cl.is_active = true
    )
  ) AS would_pass_verify
FROM public.teachers t
JOIN public.profiles p ON p.id = t.id
LEFT JOIN public.child_development_centers c ON c.id = t.cdc_id
ORDER BY would_pass_verify ASC, t.status ASC, p.full_name ASC;
