-- Migration 022: Registration Code Backfill, Lenient Normalization, Rate Limiting & Admin Attempt Log (Idempotent)

-- ============================================================
-- 1. Registration Code Attempts Log (Admin Read Only)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.registration_code_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_key text NOT NULL,
  code_suffix text,
  outcome text NOT NULL,
  teacher_id uuid REFERENCES public.teachers(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reg_code_attempts_rate
  ON public.registration_code_attempts(client_key, created_at DESC);

ALTER TABLE public.registration_code_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "reg_code_attempts_admin_select" ON public.registration_code_attempts;
CREATE POLICY "reg_code_attempts_admin_select" ON public.registration_code_attempts
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- ============================================================
-- 2. Lenient Code Normalization & Server-Side Generator
-- ============================================================
CREATE OR REPLACE FUNCTION public.normalize_registration_code(p_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT upper(
    regexp_replace(
      regexp_replace(
        trim(coalesce(p_code, '')),
        '[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]',
        '-',
        'g'
      ),
      '\s+',
      '',
      'g'
    )
  );
$$;

REVOKE ALL ON FUNCTION public.normalize_registration_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.normalize_registration_code(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.generate_teacher_reg_code(p_cdc_name text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_slug text;
  v_suffix text;
  v_candidate text;
BEGIN
  v_slug := upper(regexp_replace(coalesce(p_cdc_name, 'MF'), '[^A-Za-z0-9]', '', 'g'));
  v_slug := left(coalesce(NULLIF(v_slug, ''), 'MF'), 8);
  LOOP
    v_suffix := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    v_candidate := 'ELH-' || v_slug || '-' || v_suffix;
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.teachers WHERE registration_code = v_candidate
    );
  END LOOP;
  RETURN v_candidate;
END;
$$;

-- Backfill missing cdc_id (from classes or profiles.cdc_name), missing registration codes,
-- and a default active class for approved teachers.
DO $$
DECLARE
  r record;
  v_legacy_code text;
  v_final_code text;
  v_resolved_cdc_id uuid;
BEGIN
  -- 0. Backfill teachers.cdc_id when null using existing classes or profiles.cdc_name
  FOR r IN
    SELECT
      t.id,
      coalesce(to_jsonb(p) ->> 'cdc_name', '') AS profile_cdc_name
    FROM public.teachers t
    JOIN public.profiles p ON p.id = t.id
    WHERE t.cdc_id IS NULL
  LOOP
    SELECT cl.cdc_id INTO v_resolved_cdc_id
    FROM public.classes cl
    WHERE cl.teacher_id = r.id AND cl.cdc_id IS NOT NULL
    ORDER BY cl.created_at DESC
    LIMIT 1;

    IF v_resolved_cdc_id IS NULL AND trim(r.profile_cdc_name) <> '' THEN
      SELECT c.id INTO v_resolved_cdc_id
      FROM public.cdcs c
      WHERE lower(trim(c.name)) = lower(trim(r.profile_cdc_name))
      LIMIT 1;
    END IF;

    -- Fallback for Andresa Panlaan Alloso (frontend: St. Joseph Child Development Center, Tankulan)
    IF v_resolved_cdc_id IS NULL THEN
      SELECT p.full_name INTO v_legacy_code FROM public.profiles p WHERE p.id = r.id;
      IF coalesce(v_legacy_code, '') ILIKE '%Andresa%Alloso%' THEN
        SELECT c.id INTO v_resolved_cdc_id
        FROM public.cdcs c
        WHERE c.name ILIKE '%St.%Joseph%'
           OR c.name ILIKE '%Poblacion Tankulan%'
        ORDER BY (c.name ILIKE '%St.%Joseph%') DESC
        LIMIT 1;

        IF v_resolved_cdc_id IS NULL THEN
          SELECT id INTO v_resolved_cdc_id
          FROM public.barangays
          WHERE name ILIKE '%Tankulan%'
          LIMIT 1;
          IF v_resolved_cdc_id IS NOT NULL THEN
            INSERT INTO public.cdcs (barangay_id, name, center_type, status)
            VALUES (v_resolved_cdc_id, 'St. Joseph Child Development Center', 'CDC', 'active')
            RETURNING id INTO v_resolved_cdc_id;
          END IF;
        END IF;
      END IF;
      v_legacy_code := NULL;
    END IF;

    IF v_resolved_cdc_id IS NOT NULL THEN
      UPDATE public.teachers
      SET cdc_id = v_resolved_cdc_id,
          updated_at = now()
      WHERE id = r.id;
    END IF;
  END LOOP;

  FOR r IN
    SELECT
      t.id,
      t.cdc_id,
      c.name AS cdc_name,
      coalesce(to_jsonb(t) ->> 'contact_number', '') AS raw_contact
    FROM public.teachers t
    LEFT JOIN public.cdcs c ON c.id = t.cdc_id
    WHERE coalesce(trim(t.registration_code), '') = ''
      AND t.status = 'approved'
  LOOP
    v_legacy_code := NULL;
    IF r.raw_contact LIKE '%||CODE:%' THEN
      v_legacy_code := public.normalize_registration_code(
        split_part(split_part(r.raw_contact, '||CODE:', 2), '||', 1)
      );
      IF v_legacy_code = '' OR EXISTS (
        SELECT 1 FROM public.teachers WHERE registration_code = v_legacy_code AND id <> r.id
      ) THEN
        v_legacy_code := NULL;
      END IF;
    END IF;

    v_final_code := coalesce(v_legacy_code, public.generate_teacher_reg_code(r.cdc_name));

    UPDATE public.teachers
    SET registration_code = v_final_code,
        updated_at = now()
    WHERE id = r.id;
  END LOOP;

  -- Ensure every approved teacher with a CDC has at least one active class
  FOR r IN
    SELECT t.id, t.cdc_id
    FROM public.teachers t
    WHERE t.status = 'approved'
      AND t.cdc_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.classes cl
        WHERE cl.teacher_id = t.id AND cl.is_active = true
      )
  LOOP
    INSERT INTO public.classes (cdc_id, teacher_id, name, level, school_year, is_active)
    VALUES (r.cdc_id, r.id, 'Pre-K1 (' || left(r.id::text, 6) || ')', 'Pre-K1', '2026-2027', true)
    ON CONFLICT (cdc_id, name, school_year) DO NOTHING;
  END LOOP;
END $$;

-- ============================================================
-- 3. Hardened Anon-Safe Verify RPC (Rate Limited + Logged)
-- ============================================================
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT oid::regprocedure AS fn_sig
    FROM pg_proc
    WHERE proname = 'verify_teacher_registration_code'
      AND pronamespace = 'public'::regnamespace
  LOOP
    EXECUTE 'DROP FUNCTION IF EXISTS ' || r.fn_sig || ' CASCADE';
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.verify_teacher_registration_code(
  p_code text,
  p_client_key text DEFAULT 'web'
)
RETURNS TABLE (
  valid boolean,
  reason text,
  message text,
  code text,
  id uuid,
  full_name text,
  barangay text,
  cdc_id uuid,
  cdc_name text,
  class_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean text := public.normalize_registration_code(p_code);
  v_client text := left(coalesce(NULLIF(trim(p_client_key), ''), 'web'), 120);
  v_recent_count integer := 0;
  v_teacher record;
  v_first_name text;
BEGIN
  IF v_clean = '' THEN
    RETURN QUERY SELECT false, 'blank'::text, 'Please enter a registration code.'::text,
      NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  -- Rate limit: max 15 verification attempts per 10 minutes per client key
  SELECT count(*) INTO v_recent_count
  FROM public.registration_code_attempts
  WHERE client_key = v_client
    AND created_at >= now() - interval '10 minutes';

  IF v_recent_count >= 15 THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome)
    VALUES (v_client, right(v_clean, 4), 'rate_limited');
    RETURN QUERY SELECT false, 'rate_limited'::text,
      'Too many code verification attempts. Please wait a few minutes and try again.'::text,
      NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  SELECT
    t.id,
    p.full_name,
    coalesce(t.registration_code, t.teacher_code) AS matched_code,
    t.status,
    t.is_active,
    b.name AS barangay_name,
    c.id AS cdc_id,
    c.name AS cdc_name,
    (
      SELECT cl.id
      FROM public.classes cl
      WHERE cl.teacher_id = t.id AND cl.is_active = true
      ORDER BY cl.created_at DESC
      LIMIT 1
    ) AS class_id
  INTO v_teacher
  FROM public.teachers t
  JOIN public.profiles p ON p.id = t.id
  LEFT JOIN public.cdcs c ON c.id = t.cdc_id
  LEFT JOIN public.barangays b ON b.id = coalesce(t.barangay_id, c.barangay_id)
  WHERE public.normalize_registration_code(t.registration_code) = v_clean
     OR public.normalize_registration_code(t.teacher_code) = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome)
    VALUES (v_client, right(v_clean, 4), 'not_found');
    RETURN QUERY SELECT false, 'invalid'::text,
      'This code isn''t active. Please ask your teacher for the current code, or contact MSWDO.'::text,
      NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_teacher.status IS DISTINCT FROM 'approved' OR coalesce(v_teacher.is_active, false) = false THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome, teacher_id)
    VALUES (v_client, right(v_clean, 4), 'teacher_' || coalesce(v_teacher.status, 'inactive'), v_teacher.id);
    RETURN QUERY SELECT false, 'inactive'::text,
      'This code isn''t active. Please ask your teacher for the current code, or contact MSWDO.'::text,
      NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_teacher.cdc_id IS NULL OR v_teacher.class_id IS NULL THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome, teacher_id)
    VALUES (v_client, right(v_clean, 4), 'no_class', v_teacher.id);
    RETURN QUERY SELECT false, 'no_class'::text,
      'This code isn''t active. Please ask your teacher for the current code, or contact MSWDO.'::text,
      NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome, teacher_id)
  VALUES (v_client, right(v_clean, 4), 'ok', v_teacher.id);

  -- Minimal PII: teacher first name, CDC, and barangay only
  v_first_name := split_part(trim(coalesce(v_teacher.full_name, 'Teacher')), ' ', 1);

  RETURN QUERY SELECT true, 'ok'::text, 'Registration code verified.'::text,
    v_teacher.matched_code, v_teacher.id, v_first_name, v_teacher.barangay_name,
    v_teacher.cdc_id, v_teacher.cdc_name, v_teacher.class_id;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_teacher_registration_code(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_teacher_registration_code(text, text) TO anon, authenticated;
