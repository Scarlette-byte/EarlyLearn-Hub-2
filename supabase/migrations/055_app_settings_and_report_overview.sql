-- Migration 055 (IDEMPOTENT): Global Report Signatory Settings + DB-Side Overview Aggregate RPC
-- Non-destructive expand migration: keeps all existing report tables, views, and detailed flows intact.

-- 1. Global Application Settings Table (Admin read/write only via RLS)
CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY CHECK (key ~ '^[a-z0-9_]{2,80}$'),
  value text NOT NULL DEFAULT '',
  description text,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_app_settings_updated_by ON public.app_settings(updated_by);

DO $$
BEGIN
  IF to_regprocedure('public.set_updated_at()') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_set_updated_at ON public.app_settings;
    CREATE TRIGGER trg_set_updated_at
      BEFORE UPDATE ON public.app_settings
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

INSERT INTO public.app_settings (key, value, description)
VALUES (
  'report_noted_by_name',
  'Catherine Palomar',
  'Signatory name rendered on the "Noted by" / "Reviewed by" line across generated MSWDO & ECCD reports.'
)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.app_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_settings TO authenticated;

DROP POLICY IF EXISTS "app_settings_admin_all" ON public.app_settings;
CREATE POLICY "app_settings_admin_all" ON public.app_settings
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

-- 2. Narrow Read RPC for Signatory Name (callable under Admin OR Teacher JWT by UI & report service)
CREATE OR REPLACE FUNCTION public.get_report_signatories()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'noted_by',
    coalesce(
      (SELECT nullif(trim(a.value), '') FROM public.app_settings a WHERE a.key = 'report_noted_by_name'),
      'Catherine Palomar'
    )
  );
$$;

REVOKE ALL ON FUNCTION public.get_report_signatories() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_report_signatories() TO authenticated, service_role;

-- 3. Admin-Only Audited Mutation RPC for Report Signatory Setting
CREATE OR REPLACE FUNCTION public.set_report_signatory(p_noted_by_name text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean text := trim(regexp_replace(coalesce(p_noted_by_name, ''), '\s+', ' ', 'g'));
  v_prev text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin_or_superadmin() THEN
    RAISE EXCEPTION 'Only MSWDO administrators can update report signatories.' USING ERRCODE = '42501';
  END IF;
  IF v_clean = '' THEN
    RAISE EXCEPTION 'Signatory name cannot be empty.' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_clean) > 120 THEN
    RAISE EXCEPTION 'Signatory name must be 120 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  SELECT value INTO v_prev FROM public.app_settings WHERE key = 'report_noted_by_name';

  INSERT INTO public.app_settings (key, value, updated_by)
  VALUES ('report_noted_by_name', v_clean, auth.uid())
  ON CONFLICT (key) DO UPDATE SET
    value = EXCLUDED.value,
    updated_by = auth.uid(),
    updated_at = now();

  IF to_regprocedure('public.log_event(text,jsonb,jsonb)') IS NOT NULL THEN
    PERFORM public.log_event(
      'report_setting_updated',
      jsonb_build_object(
        'setting_key', 'report_noted_by_name',
        'old_value', coalesce(v_prev, 'Catherine Palomar'),
        'new_value', v_clean
      ),
      '{}'::jsonb
    );
  ELSIF to_regprocedure('public.log_event(text,jsonb)') IS NOT NULL THEN
    PERFORM public.log_event(
      'report_setting_updated',
      jsonb_build_object(
        'setting_key', 'report_noted_by_name',
        'old_value', coalesce(v_prev, 'Catherine Palomar'),
        'new_value', v_clean
      )
    );
  END IF;

  RETURN jsonb_build_object('noted_by', v_clean);
END;
$$;

REVOKE ALL ON FUNCTION public.set_report_signatory(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_report_signatory(text) TO authenticated;

-- 4. Aggregate-Only Overview Report Counts RPC (Zero per-child PII leaves PostgreSQL)
-- Matches the exact distinct child filter predicate of public.v_admin_dashboard_summary (051).
-- Teachers calling this RPC remain strictly scoped to their own assigned classes.
CREATE OR REPLACE FUNCTION public.get_report_overview_counts(
  p_school_year text DEFAULT NULL,
  p_barangay text DEFAULT NULL,
  p_cdc_id uuid DEFAULT NULL,
  p_class_id uuid DEFAULT NULL,
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_is_admin boolean := public.is_admin_or_superadmin();
  v_is_teacher boolean := public.is_approved_teacher();
  v_sy text := nullif(trim(coalesce(p_school_year, '')), '');
  v_brgy text := nullif(trim(coalesce(p_barangay, '')), '');
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR (NOT v_is_admin AND NOT v_is_teacher) THEN
    RAISE EXCEPTION 'Access denied for overview report aggregates.' USING ERRCODE = '42501';
  END IF;

  WITH teacher_classes AS (
    SELECT c.id AS class_id
    FROM public.class_ids_for_teacher() AS c(id)
    WHERE NOT v_is_admin
  ),
  scoped_children AS (
    SELECT DISTINCT ON (s.id)
      s.id AS student_id,
      coalesce(nullif(trim(s.approval_status), ''), 'approved') AS approval_status,
      coalesce(cl.cdc_id, s.cdc_id) AS eff_cdc_id,
      coalesce(cdc_cl.name, cdc_s.name, 'Unassigned CDC') AS eff_cdc_name,
      coalesce(
        b_cdc_cl.name,
        b_cdc_s.name,
        b_stu.name,
        nullif(trim(to_jsonb(cdc_cl)->>'barangay'), ''),
        nullif(trim(to_jsonb(cdc_s)->>'barangay'), ''),
        'Unspecified'
      ) AS eff_barangay,
      public.compute_eccd_age_bracket(s.birthdate, cl.level) AS age_bracket
    FROM public.students s
    LEFT JOIN LATERAL (
      SELECT e.class_id, e.status, e.enrolled_at
      FROM public.enrollments e
      JOIN public.classes c2 ON c2.id = e.class_id
      WHERE e.student_id = s.id
        AND coalesce(e.status, 'active') IN ('active', 'completed', 'transferred')
        AND (v_is_admin OR e.class_id IN (SELECT class_id FROM teacher_classes))
        AND (p_class_id IS NULL OR e.class_id = p_class_id)
        AND (v_sy IS NULL OR c2.school_year IS NULL OR c2.school_year = v_sy)
      ORDER BY (e.status = 'active') DESC, e.enrolled_at DESC NULLS LAST
      LIMIT 1
    ) enr ON true
    LEFT JOIN public.classes cl ON cl.id = enr.class_id
    LEFT JOIN public.child_development_centers cdc_cl ON cdc_cl.id = cl.cdc_id AND cdc_cl.deleted_at IS NULL
    LEFT JOIN public.child_development_centers cdc_s ON cdc_s.id = s.cdc_id AND cdc_s.deleted_at IS NULL
    LEFT JOIN public.barangays b_cdc_cl ON b_cdc_cl.id = cdc_cl.barangay_id
    LEFT JOIN public.barangays b_cdc_s ON b_cdc_s.id = cdc_s.barangay_id
    LEFT JOIN public.barangays b_stu ON b_stu.id = s.barangay_id
    WHERE coalesce(s.approval_status, 'approved') <> 'rejected'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
      AND (v_is_admin OR enr.class_id IS NOT NULL)
      AND (p_class_id IS NULL OR enr.class_id = p_class_id)
      AND (v_sy IS NULL OR cl.id IS NULL OR cl.school_year IS NULL OR cl.school_year = v_sy)
      AND (p_cdc_id IS NULL OR coalesce(cl.cdc_id, s.cdc_id) = p_cdc_id)
      AND (p_date_from IS NULL OR s.created_at::date >= p_date_from)
      AND (p_date_to IS NULL OR s.created_at::date <= p_date_to)
      AND (
        v_brgy IS NULL
        OR lower(trim(coalesce(
          b_cdc_cl.name,
          b_cdc_s.name,
          b_stu.name,
          nullif(trim(to_jsonb(cdc_cl)->>'barangay'), ''),
          nullif(trim(to_jsonb(cdc_s)->>'barangay'), ''),
          ''
        ))) = lower(v_brgy)
      )
    ORDER BY s.id
  ),
  by_brgy AS (
    SELECT
      eff_barangay AS barangay,
      count(DISTINCT eff_cdc_id) FILTER (WHERE eff_cdc_id IS NOT NULL)::bigint AS cdc_count,
      count(*)::bigint AS total_children,
      count(*) FILTER (WHERE approval_status = 'approved')::bigint AS approved_children,
      count(*) FILTER (WHERE approval_status = 'pending')::bigint AS pending_children,
      count(*) FILTER (WHERE age_bracket = 'Infants & Toddlers (0-2 y/o)')::bigint AS ited_count,
      count(*) FILTER (WHERE age_bracket = 'Pre-K1 (3-3.11 y/o)')::bigint AS prek1_count,
      count(*) FILTER (WHERE age_bracket = 'Pre-K2 (4-4.11 y/o)')::bigint AS prek2_count,
      count(*) FILTER (WHERE age_bracket = '5 Yrs Old & Above (Transition)')::bigint AS kinder_count
    FROM scoped_children
    GROUP BY eff_barangay
    ORDER BY eff_barangay ASC
  ),
  by_cdc AS (
    SELECT
      eff_cdc_id AS cdc_id,
      eff_cdc_name AS cdc_name,
      eff_barangay AS barangay,
      count(*)::bigint AS total_children,
      count(*) FILTER (WHERE approval_status = 'approved')::bigint AS approved_children,
      count(*) FILTER (WHERE approval_status = 'pending')::bigint AS pending_children,
      count(*) FILTER (WHERE age_bracket = 'Infants & Toddlers (0-2 y/o)')::bigint AS ited_count,
      count(*) FILTER (WHERE age_bracket = 'Pre-K1 (3-3.11 y/o)')::bigint AS prek1_count,
      count(*) FILTER (WHERE age_bracket = 'Pre-K2 (4-4.11 y/o)')::bigint AS prek2_count,
      count(*) FILTER (WHERE age_bracket = '5 Yrs Old & Above (Transition)')::bigint AS kinder_count
    FROM scoped_children
    GROUP BY eff_cdc_id, eff_cdc_name, eff_barangay
    ORDER BY eff_barangay ASC, eff_cdc_name ASC
  ),
  by_level AS (
    SELECT age_bracket AS bracket, count(*)::bigint AS total_children
    FROM scoped_children
    GROUP BY age_bracket
    ORDER BY age_bracket ASC
  ),
  by_stat AS (
    SELECT approval_status AS status, count(*)::bigint AS total_children
    FROM scoped_children
    GROUP BY approval_status
    ORDER BY approval_status ASC
  ),
  totals_cte AS (
    SELECT
      count(*)::bigint AS total_children,
      count(*) FILTER (WHERE approval_status = 'approved')::bigint AS approved_children,
      count(*) FILTER (WHERE approval_status = 'pending')::bigint AS pending_children,
      count(DISTINCT eff_cdc_id) FILTER (WHERE eff_cdc_id IS NOT NULL)::bigint AS total_cdcs,
      count(DISTINCT eff_barangay) FILTER (WHERE eff_barangay <> 'Unspecified')::bigint AS total_barangays
    FROM scoped_children
  )
  SELECT jsonb_build_object(
    'scope', jsonb_build_object(
      'school_year', v_sy,
      'barangay', v_brgy,
      'cdc_id', p_cdc_id,
      'class_id', p_class_id,
      'date_from', p_date_from,
      'date_to', p_date_to,
      'role_scope', CASE WHEN v_is_admin THEN 'admin' ELSE 'teacher' END
    ),
    'totals', (SELECT row_to_json(t)::jsonb FROM totals_cte t),
    'by_barangay', coalesce((SELECT jsonb_agg(row_to_json(b)::jsonb) FROM by_brgy b), '[]'::jsonb),
    'by_cdc', coalesce((SELECT jsonb_agg(row_to_json(c)::jsonb) FROM by_cdc c), '[]'::jsonb),
    'by_level_age_group', coalesce((SELECT jsonb_agg(row_to_json(l)::jsonb) FROM by_level l), '[]'::jsonb),
    'by_status', coalesce((SELECT jsonb_agg(row_to_json(st)::jsonb) FROM by_stat st), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_report_overview_counts(text, text, uuid, uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_report_overview_counts(text, text, uuid, uuid, date, date) TO authenticated;

NOTIFY pgrst, 'reload schema';
