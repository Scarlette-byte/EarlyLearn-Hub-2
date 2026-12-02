-- Migration 041: Include `barangay` text (from `barangays.name`) when inserting into `public.teachers`
-- in `complete_google_signup` (fixes `null value in column "barangay" of relation "teachers" violates not-null constraint`).

CREATE OR REPLACE FUNCTION public.complete_google_signup(
  p_account_type text,
  p_full_name text,
  p_contact_number text DEFAULT NULL,
  p_cdc_id uuid DEFAULT NULL,
  p_position_title text DEFAULT 'Child Development Worker',
  p_privacy_accepted_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (select auth.uid());
  v_type text := lower(trim(coalesce(p_account_type, '')));
  v_name text := trim(coalesce(p_full_name, ''));
  v_existing_role text;
  v_barangay_id uuid;
  v_barangay_name text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF v_type NOT IN ('parent', 'teacher') THEN
    RAISE EXCEPTION 'Invalid account type. Only parent or teacher registration is permitted.';
  END IF;

  IF v_name = '' THEN
    RAISE EXCEPTION 'Full name is required.';
  END IF;

  IF p_privacy_accepted_at IS NULL THEN
    RAISE EXCEPTION 'Data Privacy Notice acceptance is required.';
  END IF;

  SELECT role INTO v_existing_role FROM public.profiles WHERE id = v_user_id;
  IF v_existing_role IS NOT NULL THEN
    UPDATE auth.users
    SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
      'role', v_existing_role,
      'privacy_accepted_at', p_privacy_accepted_at
    )
    WHERE id = v_user_id
      AND coalesce(raw_app_meta_data ->> 'role', '') = '';

    RETURN jsonb_build_object('status', 'already_setup', 'role', v_existing_role);
  END IF;

  IF v_type = 'parent' THEN
    INSERT INTO public.profiles (id, full_name, role, contact_number)
    VALUES (v_user_id, v_name, 'student', NULLIF(trim(p_contact_number), ''))
    ON CONFLICT (id) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        contact_number = coalesce(EXCLUDED.contact_number, public.profiles.contact_number);

    INSERT INTO public.parents (id) VALUES (v_user_id) ON CONFLICT (id) DO NOTHING;

    UPDATE auth.users
    SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
      'role', 'student',
      'privacy_accepted_at', p_privacy_accepted_at
    )
    WHERE id = v_user_id;

    RETURN jsonb_build_object('status', 'ok', 'role', 'student', 'next', '/parent/onboarding');
  END IF;

  IF p_cdc_id IS NULL THEN
    RAISE EXCEPTION 'Please select your assigned Child Development Center.';
  END IF;

  SELECT c.barangay_id, b.name
  INTO v_barangay_id, v_barangay_name
  FROM public.child_development_centers c
  LEFT JOIN public.barangays b ON b.id = c.barangay_id
  WHERE c.id = p_cdc_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected Child Development Center not found.';
  END IF;

  INSERT INTO public.profiles (id, full_name, role, contact_number)
  VALUES (v_user_id, v_name, 'teacher', NULLIF(trim(p_contact_number), ''))
  ON CONFLICT (id) DO UPDATE
  SET full_name = EXCLUDED.full_name,
      contact_number = coalesce(EXCLUDED.contact_number, public.profiles.contact_number);

  INSERT INTO public.teachers (
    id, full_name, barangay, cdc_id, barangay_id, position_title, status, is_active, must_change_password
  )
  VALUES (
    v_user_id,
    v_name,
    coalesce(NULLIF(trim(v_barangay_name), ''), 'Manolo Fortich'),
    p_cdc_id,
    v_barangay_id,
    coalesce(NULLIF(trim(p_position_title), ''), 'Child Development Worker'),
    'pending',
    false,
    false
  )
  ON CONFLICT (id) DO NOTHING;

  UPDATE auth.users
  SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
    'role', 'teacher',
    'teacher_status', 'pending',
    'privacy_accepted_at', p_privacy_accepted_at
  )
  WHERE id = v_user_id;

  RETURN jsonb_build_object('status', 'ok', 'role', 'teacher', 'teacher_status', 'pending');
END;
$$;

REVOKE ALL ON FUNCTION public.complete_google_signup(text, text, text, uuid, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_google_signup(text, text, text, uuid, text, timestamptz) TO authenticated;
