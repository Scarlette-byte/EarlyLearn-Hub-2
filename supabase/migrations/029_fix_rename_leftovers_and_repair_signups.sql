-- Migration 029: Fix remaining `cdcs` references after table rename to `child_development_centers`,
-- drop stale function overloads, and idempotently repair incomplete parent sign-ups.

-- ============================================================
-- 1. list_public_cdcs() -> child_development_centers
-- ============================================================
CREATE OR REPLACE FUNCTION public.list_public_cdcs()
RETURNS TABLE (
  id uuid,
  name text,
  center_type text,
  barangay_id uuid,
  barangay_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id, c.name, c.center_type, c.barangay_id, b.name AS barangay_name
  FROM public.child_development_centers c
  JOIN public.barangays b ON b.id = c.barangay_id
  WHERE c.status = 'active'
  ORDER BY b.name ASC, c.name ASC;
$$;

REVOKE ALL ON FUNCTION public.list_public_cdcs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_public_cdcs() TO anon, authenticated;

-- ============================================================
-- 2. verify_teacher_registration_code(text, text) -> child_development_centers
--    Drop all overloads first so only the 2-arg signature remains.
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
  LEFT JOIN public.child_development_centers c ON c.id = t.cdc_id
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

-- ============================================================
-- 3. sync_parent_signup_to_normalized(...) -> child_development_centers
--    Drop all overloads (removes stale 7-arg overload from 023) and keep only 8-arg.
-- ============================================================
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT oid::regprocedure AS fn_sig
    FROM pg_proc
    WHERE proname = 'sync_parent_signup_to_normalized'
      AND pronamespace = 'public'::regnamespace
  LOOP
    EXECUTE 'DROP FUNCTION IF EXISTS ' || r.fn_sig || ' CASCADE';
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.sync_parent_signup_to_normalized(
  p_parent_id uuid,
  p_parent_name text,
  p_parent_phone text,
  p_child_name text,
  p_child_age text DEFAULT '3-3.11',
  p_cdc_id uuid DEFAULT NULL,
  p_class_id uuid DEFAULT NULL,
  p_registration_code text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid := (select auth.uid());
  v_parts text[];
  v_first text;
  v_last text;
  v_bdate date;
  v_teacher_id uuid;
  v_cdc_id uuid := p_cdc_id;
  v_barangay_id uuid;
  v_class_id uuid := p_class_id;
  v_student_id uuid;
  v_clean_code text;
BEGIN
  IF v_caller IS NOT NULL AND v_caller <> p_parent_id THEN
    RAISE EXCEPTION 'Unauthorized signup sync.';
  END IF;

  -- Verify p_parent_id exists in auth.users (handles pre-session email-confirm signups)
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_parent_id) THEN
    RAISE EXCEPTION 'Account not found.';
  END IF;

  -- Resolve teacher, CDC, barangay, and active class server-side from registration code
  IF coalesce(trim(p_registration_code), '') <> '' THEN
    v_clean_code := public.normalize_registration_code(p_registration_code);
    SELECT t.id, t.cdc_id, t.barangay_id
    INTO v_teacher_id, v_cdc_id, v_barangay_id
    FROM public.teachers t
    WHERE (public.normalize_registration_code(t.registration_code) = v_clean_code
       OR public.normalize_registration_code(t.teacher_code) = v_clean_code)
      AND t.status = 'approved'
      AND coalesce(t.is_active, false) = true
    LIMIT 1;

    IF v_teacher_id IS NOT NULL THEN
      SELECT cl.id INTO v_class_id
      FROM public.classes cl
      WHERE cl.teacher_id = v_teacher_id AND cl.is_active = true
      ORDER BY cl.created_at DESC
      LIMIT 1;
    END IF;
  END IF;

  IF v_barangay_id IS NULL AND v_cdc_id IS NOT NULL THEN
    SELECT c.barangay_id INTO v_barangay_id
    FROM public.child_development_centers c
    WHERE c.id = v_cdc_id;
  END IF;

  v_parts := regexp_split_to_array(trim(coalesce(p_child_name, '')), '\s+');
  v_first := coalesce(NULLIF(v_parts[1], ''), 'Learner');
  v_last := CASE
    WHEN array_length(v_parts, 1) > 1 THEN array_to_string(v_parts[2:array_length(v_parts, 1)], ' ')
    ELSE v_first
  END;

  IF lower(coalesce(p_child_age, '')) LIKE '%4-4.11%' OR lower(coalesce(p_child_age, '')) LIKE '%2%' THEN
    v_bdate := (current_date - interval '52 months')::date;
  ELSE
    v_bdate := (current_date - interval '40 months')::date;
  END IF;

  INSERT INTO public.profiles (id, full_name, role, contact_number)
  VALUES (
    p_parent_id,
    coalesce(NULLIF(trim(p_parent_name), ''), 'Parent'),
    'student',
    NULLIF(trim(p_parent_phone), '')
  )
  ON CONFLICT (id) DO UPDATE
  SET full_name = coalesce(NULLIF(trim(p_parent_name), ''), public.profiles.full_name),
      contact_number = coalesce(NULLIF(trim(p_parent_phone), ''), public.profiles.contact_number);

  INSERT INTO public.parents (id) VALUES (p_parent_id) ON CONFLICT (id) DO NOTHING;

  SELECT sp.student_id INTO v_student_id
  FROM public.student_parents sp
  WHERE sp.parent_id = p_parent_id
  LIMIT 1;

  IF v_student_id IS NULL THEN
    INSERT INTO public.students (first_name, last_name, birthdate, barangay_id, cdc_id, approval_status)
    VALUES (v_first, v_last, v_bdate, v_barangay_id, v_cdc_id, 'pending')
    RETURNING id INTO v_student_id;

    INSERT INTO public.student_parents (student_id, parent_id, relationship, is_primary_contact)
    VALUES (v_student_id, p_parent_id, 'Parent', true)
    ON CONFLICT (student_id, parent_id) DO NOTHING;
  ELSE
    -- If student already exists without cdc_id/barangay_id, backfill them
    UPDATE public.students
    SET cdc_id = coalesce(cdc_id, v_cdc_id),
        barangay_id = coalesce(barangay_id, v_barangay_id)
    WHERE id = v_student_id
      AND (cdc_id IS NULL OR barangay_id IS NULL);
  END IF;

  IF v_class_id IS NOT NULL THEN
    INSERT INTO public.enrollments (student_id, class_id, status)
    VALUES (v_student_id, v_class_id, 'active')
    ON CONFLICT (student_id, class_id) DO NOTHING;
  END IF;

  RETURN v_student_id;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_parent_signup_to_normalized(uuid, text, text, text, text, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_parent_signup_to_normalized(uuid, text, text, text, text, uuid, uuid, text) TO anon, authenticated;

-- ============================================================
-- 4. Idempotent Repair of Incomplete Parent Sign-Ups (no deletes)
-- ============================================================
DO $$
DECLARE
  r record;
  v_repaired_student_id uuid;
BEGIN
  FOR r IN
    SELECT
      u.id AS user_id,
      coalesce(u.raw_user_meta_data ->> 'full_name', pr.full_name, 'Parent') AS full_name,
      coalesce(u.raw_user_meta_data ->> 'contact_number', pr.contact_number, u.phone) AS contact_number,
      coalesce(u.raw_user_meta_data ->> 'child_name', 'Learner') AS child_name,
      coalesce(u.raw_user_meta_data ->> 'child_age', '3-3.11') AS child_age,
      u.raw_user_meta_data ->> 'registration_code' AS registration_code
    FROM auth.users u
    LEFT JOIN public.profiles pr ON pr.id = u.id
    LEFT JOIN public.parents pa ON pa.id = u.id
    LEFT JOIN public.student_parents sp ON sp.parent_id = u.id
    LEFT JOIN public.students st ON st.id = sp.student_id
    LEFT JOIN public.enrollments en ON en.student_id = st.id AND en.status = 'active'
    WHERE coalesce(u.raw_user_meta_data ->> 'role', pr.role, 'student') IN ('student', 'parent')
      AND (
        pr.id IS NULL
        OR pa.id IS NULL
        OR sp.student_id IS NULL
        OR st.id IS NULL
        OR st.cdc_id IS NULL
        OR en.id IS NULL
      )
  LOOP
    IF coalesce(trim(r.registration_code), '') = '' THEN
      RAISE NOTICE 'MANUAL_FOLLOWUP: user_id=% has no registration_code in metadata', r.user_id;
      CONTINUE;
    END IF;

    BEGIN
      v_repaired_student_id := public.sync_parent_signup_to_normalized(
        r.user_id,
        r.full_name,
        r.contact_number,
        r.child_name,
        r.child_age,
        NULL,
        NULL,
        r.registration_code
      );
      RAISE NOTICE 'REPAIRED: user_id=% -> student_id=%', r.user_id, v_repaired_student_id;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'MANUAL_FOLLOWUP: user_id=% failed repair: %', r.user_id, SQLERRM;
    END;
  END LOOP;
END $$;
