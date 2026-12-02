-- Migration 033: Fix triggers that referenced non-existent `profiles.approval_status`,
-- and make `complete_google_signup` idempotent for retries.

-- ============================================================
-- 1. Fix `trg_notify_profile_status_change` on `public.profiles`
--    (`profiles` has `is_active`, NOT `approval_status`).
-- ============================================================
DROP TRIGGER IF EXISTS trg_notify_profile_status_change ON public.profiles;

CREATE OR REPLACE FUNCTION public.trg_notify_profile_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.is_active IS DISTINCT FROM NEW.is_active AND NEW.is_active = false THEN
    PERFORM public.create_notification(
      NEW.id,
      'account_suspended',
      'Account Suspended',
      'Your account access has been paused. Please contact your administrator.',
      '/'
    );
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_notify_profile_status_change
  AFTER UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_profile_status_change();

-- ============================================================
-- 2. Move `trg_notify_teacher_application` from `profiles` to `teachers`
--    (`teachers` uses `status`, NOT `approval_status`).
-- ============================================================
DROP TRIGGER IF EXISTS trg_notify_teacher_application ON public.profiles;
DROP TRIGGER IF EXISTS trg_notify_teacher_application ON public.teachers;

CREATE OR REPLACE FUNCTION public.trg_notify_teacher_application()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid;
  v_name text;
BEGIN
  IF coalesce(NEW.status, 'pending') = 'pending' THEN
    SELECT coalesce(nullif(trim(p.full_name), ''), 'A teacher')
    INTO v_name
    FROM public.profiles p
    WHERE p.id = NEW.id;

    v_name := coalesce(v_name, 'A teacher');

    FOR v_admin_id IN
      SELECT id FROM public.profiles WHERE role = 'admin' AND coalesce(is_active, true) = true
    LOOP
      PERFORM public.create_notification(
        v_admin_id,
        'teacher_application',
        'New Teacher Application',
        v_name || ' applied for a teacher account.',
        '/admin/users/teachers'
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_notify_teacher_application
  AFTER INSERT ON public.teachers
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_teacher_application();

-- ============================================================
-- 3. Make `complete_google_signup` idempotent on retries
-- ============================================================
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
    -- Ensure app_metadata is synced if a previous retry failed midway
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

  SELECT barangay_id INTO v_barangay_id
  FROM public.child_development_centers
  WHERE id = p_cdc_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected Child Development Center not found.';
  END IF;

  INSERT INTO public.profiles (id, full_name, role, contact_number)
  VALUES (v_user_id, v_name, 'teacher', NULLIF(trim(p_contact_number), ''))
  ON CONFLICT (id) DO UPDATE
  SET full_name = EXCLUDED.full_name,
      contact_number = coalesce(EXCLUDED.contact_number, public.profiles.contact_number);

  INSERT INTO public.teachers (
    id, cdc_id, barangay_id, status, is_active, must_change_password
  )
  VALUES (
    v_user_id, p_cdc_id, v_barangay_id, 'pending', false, false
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
