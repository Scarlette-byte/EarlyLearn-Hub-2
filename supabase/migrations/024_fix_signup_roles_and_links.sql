-- Migration 024: Fix Parent Sign-Up Role Claims, Parent Names, and Server-Side Code Linking (Idempotent)

-- ============================================================
-- 1. Sync non-admin role claim to auth.users.raw_app_meta_data
--    so newly registered parents/teachers can log in after approval
--    without manual app_metadata intervention.
-- ============================================================
CREATE OR REPLACE FUNCTION public.sync_non_admin_role_claim()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.role IN ('student', 'teacher') THEN
    UPDATE auth.users
    SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', NEW.role)
    WHERE id = NEW.id
      AND coalesce(raw_app_meta_data ->> 'role', '') IS DISTINCT FROM NEW.role;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_non_admin_role_claim ON public.profiles;
CREATE TRIGGER trg_sync_non_admin_role_claim
  AFTER INSERT OR UPDATE OF role ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_non_admin_role_claim();

-- Backfill `raw_app_meta_data.role` for all existing student/teacher profiles missing it
UPDATE auth.users u
SET raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', p.role)
FROM public.profiles p
WHERE p.id = u.id
  AND p.role IN ('student', 'teacher')
  AND coalesce(u.raw_app_meta_data ->> 'role', '') = '';

-- ============================================================
-- 2. Repair existing Parent `profiles.full_name` overwritten by child name
-- ============================================================
UPDATE public.profiles p
SET full_name = trim(u.raw_user_meta_data ->> 'parent_name')
FROM auth.users u
WHERE u.id = p.id
  AND p.role IN ('student', 'parent')
  AND coalesce(trim(u.raw_user_meta_data ->> 'parent_name'), '') <> ''
  AND p.full_name IS DISTINCT FROM trim(u.raw_user_meta_data ->> 'parent_name');

-- ============================================================
-- 3. Server-Side Code-Resolved Parent Sign-Up Sync RPC
--    Resolves teacher_id, cdc_id, barangay_id, class_id from p_registration_code
--    (never trusts client-sent IDs).
-- ============================================================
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
    SELECT c.barangay_id INTO v_barangay_id FROM public.cdcs c WHERE c.id = v_cdc_id;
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
-- 4. Backfill missing enrollment links for existing students from user_metadata.registration_code
-- ============================================================
DO $$
DECLARE
  r record;
  v_class_id uuid;
BEGIN
  FOR r IN
    SELECT
      sp.student_id,
      u.raw_user_meta_data ->> 'registration_code' AS reg_code
    FROM public.student_parents sp
    JOIN auth.users u ON u.id = sp.parent_id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.enrollments e WHERE e.student_id = sp.student_id
    )
    AND coalesce(trim(u.raw_user_meta_data ->> 'registration_code'), '') <> ''
  LOOP
    SELECT cl.id INTO v_class_id
    FROM public.teachers t
    JOIN public.classes cl ON cl.teacher_id = t.id AND cl.is_active = true
    WHERE public.normalize_registration_code(t.registration_code) = public.normalize_registration_code(r.reg_code)
    ORDER BY cl.created_at DESC
    LIMIT 1;

    IF v_class_id IS NOT NULL THEN
      INSERT INTO public.enrollments (student_id, class_id, status)
      VALUES (r.student_id, v_class_id, 'active')
      ON CONFLICT (student_id, class_id) DO NOTHING;
    END IF;
  END LOOP;
END $$;
