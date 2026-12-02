-- Migration 031: Unified Sign-Up, Parent Onboarding RPCs, Revoke Anon Code Verification,
-- and Pending-Approval Enrollment Enforcement.

-- ============================================================
-- 1. Revoke anon EXECUTE on verify_teacher_registration_code
--    (Only authenticated parents in onboarding may verify codes.)
-- ============================================================
REVOKE EXECUTE ON FUNCTION public.verify_teacher_registration_code(text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.verify_teacher_registration_code(text, text) TO authenticated;

-- Drop unused sync_parent_signup_to_normalized (replaced by link_parent_children_with_code)
DROP FUNCTION IF EXISTS public.sync_parent_signup_to_normalized(uuid, text, text, text, text, uuid, uuid, text) CASCADE;

-- ============================================================
-- 2. Authenticated RPC: link_parent_children_with_code
--    Resolves teacher/CDC/barangay/class strictly server-side from p_registration_code,
--    creates students (approval_status = 'pending'), student_parents, and enrollments ('pending'),
--    and notifies the teacher.
-- ============================================================
CREATE OR REPLACE FUNCTION public.link_parent_children_with_code(
  p_registration_code text,
  p_children jsonb
)
RETURNS TABLE (
  student_id uuid,
  child_name text,
  teacher_id uuid,
  cdc_id uuid,
  class_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_parent_id uuid := (select auth.uid());
  v_clean_code text := public.normalize_registration_code(p_registration_code);
  v_recent_count integer := 0;
  v_teacher record;
  v_child jsonb;
  v_parts text[];
  v_first text;
  v_last text;
  v_bdate date;
  v_student_id uuid;
  v_child_name text;
BEGIN
  IF v_parent_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF v_clean_code = '' THEN
    RAISE EXCEPTION 'Please enter a teacher registration code.';
  END IF;

  IF p_children IS NULL OR jsonb_typeof(p_children) <> 'array' OR jsonb_array_length(p_children) = 0 THEN
    RAISE EXCEPTION 'Please add at least one child.';
  END IF;

  -- Per-user rate limit: max 15 attempts per 10 minutes
  SELECT count(*) INTO v_recent_count
  FROM public.registration_code_attempts
  WHERE client_key = 'user:' || v_parent_id::text
    AND created_at >= now() - interval '10 minutes';

  IF v_recent_count >= 15 THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome)
    VALUES ('user:' || v_parent_id::text, right(v_clean_code, 4), 'rate_limited');
    RAISE EXCEPTION 'Too many attempts. Please wait a few minutes and try again.';
  END IF;

  SELECT
    t.id,
    t.cdc_id,
    coalesce(t.barangay_id, c.barangay_id) AS barangay_id,
    (
      SELECT cl.id
      FROM public.classes cl
      WHERE cl.teacher_id = t.id AND cl.is_active = true
      ORDER BY cl.created_at DESC
      LIMIT 1
    ) AS class_id
  INTO v_teacher
  FROM public.teachers t
  LEFT JOIN public.child_development_centers c ON c.id = t.cdc_id
  WHERE (public.normalize_registration_code(t.registration_code) = v_clean_code
     OR public.normalize_registration_code(t.teacher_code) = v_clean_code)
    AND t.status = 'approved'
    AND coalesce(t.is_active, false) = true
  LIMIT 1;

  IF NOT FOUND OR v_teacher.class_id IS NULL THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome)
    VALUES ('user:' || v_parent_id::text, right(v_clean_code, 4), 'invalid_or_no_class');
    RAISE EXCEPTION 'This code isn''t active. Please ask your teacher for the current code, or contact MSWDO.';
  END IF;

  INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome, teacher_id)
  VALUES ('user:' || v_parent_id::text, right(v_clean_code, 4), 'ok_link', v_teacher.id);

  INSERT INTO public.parents (id) VALUES (v_parent_id) ON CONFLICT (id) DO NOTHING;

  FOR v_child IN SELECT * FROM jsonb_array_elements(p_children)
  LOOP
    v_child_name := trim(coalesce(v_child ->> 'full_name', ''));
    IF v_child_name = '' THEN
      CONTINUE;
    END IF;

    v_parts := regexp_split_to_array(v_child_name, '\s+');
    v_first := coalesce(NULLIF(v_parts[1], ''), 'Learner');
    v_last := CASE
      WHEN array_length(v_parts, 1) > 1 THEN array_to_string(v_parts[2:array_length(v_parts, 1)], ' ')
      ELSE v_first
    END;

    IF NULLIF(trim(coalesce(v_child ->> 'birth_date', '')), '') IS NOT NULL THEN
      v_bdate := (v_child ->> 'birth_date')::date;
    ELSIF lower(coalesce(v_child ->> 'child_age', '')) LIKE '%4-4.11%' THEN
      v_bdate := (current_date - interval '52 months')::date;
    ELSE
      v_bdate := (current_date - interval '40 months')::date;
    END IF;

    INSERT INTO public.students (first_name, last_name, birthdate, barangay_id, cdc_id, approval_status)
    VALUES (v_first, v_last, v_bdate, v_teacher.barangay_id, v_teacher.cdc_id, 'pending')
    RETURNING id INTO v_student_id;

    INSERT INTO public.student_parents (student_id, parent_id, relationship, is_primary_contact)
    VALUES (v_student_id, v_parent_id, 'Parent', true)
    ON CONFLICT (student_id, parent_id) DO NOTHING;

    INSERT INTO public.enrollments (student_id, class_id, status)
    VALUES (v_student_id, v_teacher.class_id, 'pending')
    ON CONFLICT (student_id, class_id) DO NOTHING;

    RETURN QUERY SELECT v_student_id, v_child_name, v_teacher.id, v_teacher.cdc_id, v_teacher.class_id;
  END LOOP;

  -- Notify teacher of new pending link request
  INSERT INTO public.notifications (user_id, title, message, type)
  VALUES (
    v_teacher.id,
    'New Parent Link Request',
    'A parent has submitted a child link request for your approval in My Learners.',
    'enrollment_pending'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.link_parent_children_with_code(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.link_parent_children_with_code(text, jsonb) TO authenticated;

-- ============================================================
-- 3. Parent Pending Request Helpers (edit child name / cancel)
-- ============================================================
CREATE OR REPLACE FUNCTION public.update_pending_child_name(
  p_student_id uuid,
  p_full_name text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_parent_id uuid := (select auth.uid());
  v_parts text[];
  v_first text;
  v_last text;
BEGIN
  IF v_parent_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.student_parents sp
    JOIN public.students st ON st.id = sp.student_id
    WHERE sp.parent_id = v_parent_id
      AND sp.student_id = p_student_id
      AND st.approval_status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Pending child record not found.';
  END IF;

  v_parts := regexp_split_to_array(trim(coalesce(p_full_name, '')), '\s+');
  v_first := coalesce(NULLIF(v_parts[1], ''), 'Learner');
  v_last := CASE
    WHEN array_length(v_parts, 1) > 1 THEN array_to_string(v_parts[2:array_length(v_parts, 1)], ' ')
    ELSE v_first
  END;

  UPDATE public.students
  SET first_name = v_first,
      last_name = v_last
  WHERE id = p_student_id;
END;
$$;

REVOKE ALL ON FUNCTION public.update_pending_child_name(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_pending_child_name(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_pending_child_link(p_student_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_parent_id uuid := (select auth.uid());
BEGIN
  IF v_parent_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.student_parents sp
    JOIN public.students st ON st.id = sp.student_id
    WHERE sp.parent_id = v_parent_id
      AND sp.student_id = p_student_id
      AND st.approval_status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Pending child record not found.';
  END IF;

  UPDATE public.enrollments
  SET status = 'cancelled'
  WHERE student_id = p_student_id AND status = 'pending';

  UPDATE public.students
  SET approval_status = 'cancelled'
  WHERE id = p_student_id AND approval_status = 'pending';
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_pending_child_link(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_pending_child_link(uuid) TO authenticated;
