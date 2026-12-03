-- Migration 045: Invite Flow Hardening, Registration Code Lifecycle, Strict Link/Profile Guards & Class-Scoped Learners RLS
-- Idempotent. Do NOT apply automatically; run manually via Supabase SQL Editor or `supabase db push` after 044.

-- ============================================================
-- 1. Schema Extensions: Teacher Code Enable/Disable & Student Rejection Reason
-- ============================================================
ALTER TABLE public.teachers
  ADD COLUMN IF NOT EXISTS registration_code_active boolean NOT NULL DEFAULT true;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS contact_number text,
  ADD COLUMN IF NOT EXISTS phone_number text;

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS rejection_reason text;

-- Guarantee each normalized teacher registration code belongs to at most one teacher
CREATE UNIQUE INDEX IF NOT EXISTS idx_teachers_registration_code_norm_unique
  ON public.teachers (public.normalize_registration_code(registration_code))
  WHERE coalesce(trim(registration_code), '') <> '';

-- ============================================================
-- 2. Prevent Client-Side Privilege Escalation on Profiles
--    Authenticated client calls cannot alter `role`, `is_active`, or `must_change_password`.
--    Allowed when executed by service_role / postgres (Edge Functions, SQL Editor) or inside SECURITY DEFINER triggers/RPCs.
-- ============================================================
CREATE OR REPLACE FUNCTION public.guard_profile_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF pg_trigger_depth() <= 1
     AND current_user = 'authenticated'
     AND NOT public.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password THEN
      RAISE EXCEPTION 'Forbidden: You cannot modify account role or activation flags directly.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_sensitive_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_sensitive_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_sensitive_columns();

-- Restrict self profile updates cleanly (cannot update role/status even if policy permits row access)
DROP POLICY IF EXISTS "profiles_self_update" ON public.profiles;
CREATE POLICY "profiles_self_update" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (select auth.uid()))
  WITH CHECK (id = (select auth.uid()));

-- ============================================================
-- 3. Strict Class-Scoped Learners RLS (Own Class Only; No Cross-Teacher Leak)
-- ============================================================
CREATE OR REPLACE FUNCTION public.is_teacher_of_student_or_cdc(p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_approved_teacher()
     AND (
       EXISTS (
         SELECT 1
         FROM public.enrollments e
         JOIN public.classes c ON c.id = e.class_id
         WHERE e.student_id = p_student_id
           AND c.teacher_id = (select auth.uid())
           AND e.status = 'active'
       )
       OR EXISTS (
         SELECT 1
         FROM public.students s
         JOIN public.teachers t ON t.id = (select auth.uid())
         WHERE s.id = p_student_id
           AND t.cdc_id IS NOT NULL
           AND s.cdc_id = t.cdc_id
           AND NOT EXISTS (
             SELECT 1 FROM public.enrollments e2
             WHERE e2.student_id = s.id AND e2.status = 'active'
           )
       )
     );
$$;

REVOKE ALL ON FUNCTION public.is_teacher_of_student_or_cdc(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_teacher_of_student_or_cdc(uuid) TO authenticated;

-- Re-verify strict RLS on admin_invites (admins only; no anon/teacher/parent read or write)
DROP POLICY IF EXISTS "superadmin_manage_admin_invites" ON public.admin_invites;
DROP POLICY IF EXISTS "admin_manage_admin_invites" ON public.admin_invites;
CREATE POLICY "admin_manage_admin_invites" ON public.admin_invites
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Parents may never directly insert into student_parents or students; must use `link_parent_children_with_code` RPC
DROP POLICY IF EXISTS "student_parents_parent_insert" ON public.student_parents;
DROP POLICY IF EXISTS "students_parent_insert" ON public.students;

-- ============================================================
-- 4. Teacher Registration Code Verification + Linking RPCs
--    - Trimmed, case-insensitive lookup via normalize_registration_code
--    - Checks `registration_code_active = true`
--    - Rate limited per authenticated user AND per client key (15 attempts / 10 min)
--    - Prevents same-parent duplicate pending/approved requests
--    - Notifies teacher in-app + opt-in email
-- ============================================================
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
  v_uid uuid := (select auth.uid());
  v_clean text := public.normalize_registration_code(p_code);
  v_client text := left(coalesce(NULLIF(trim(p_client_key), ''), 'web'), 120);
  v_user_key text := CASE WHEN v_uid IS NOT NULL THEN 'user:' || v_uid::text ELSE v_client END;
  v_recent_client integer := 0;
  v_recent_user integer := 0;
  v_teacher record;
  v_first_name text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF v_clean = '' THEN
    RETURN QUERY SELECT false, 'blank'::text, 'Please enter a registration code.'::text,
      NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  SELECT count(*) INTO v_recent_client
  FROM public.registration_code_attempts
  WHERE client_key = v_client
    AND created_at >= now() - interval '10 minutes';

  SELECT count(*) INTO v_recent_user
  FROM public.registration_code_attempts
  WHERE client_key = v_user_key
    AND created_at >= now() - interval '10 minutes';

  IF greatest(v_recent_client, v_recent_user) >= 15 THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome)
    VALUES (v_user_key, right(v_clean, 4), 'rate_limited');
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
    coalesce(t.registration_code_active, true) AS registration_code_active,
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
  ORDER BY (public.normalize_registration_code(t.registration_code) = v_clean) DESC, t.approved_at DESC NULLS LAST
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome)
    VALUES (v_user_key, right(v_clean, 4), 'not_found');
    RETURN QUERY SELECT false, 'invalid'::text,
      'This code isn''t active. Please ask your teacher for the current code, or contact MSWDO.'::text,
      NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_teacher.registration_code_active IS NOT TRUE THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome, teacher_id)
    VALUES (v_user_key, right(v_clean, 4), 'code_disabled', v_teacher.id);
    RETURN QUERY SELECT false, 'disabled'::text,
      'This registration code is currently disabled by your teacher. Please ask your teacher for an active code.'::text,
      NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_teacher.status IS DISTINCT FROM 'approved' OR coalesce(v_teacher.is_active, false) = false THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome, teacher_id)
    VALUES (v_user_key, right(v_clean, 4), 'teacher_' || coalesce(v_teacher.status, 'inactive'), v_teacher.id);
    RETURN QUERY SELECT false, 'inactive'::text,
      'This code isn''t active. Please ask your teacher for the current code, or contact MSWDO.'::text,
      NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_teacher.cdc_id IS NULL OR v_teacher.class_id IS NULL THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome, teacher_id)
    VALUES (v_user_key, right(v_clean, 4), 'no_class', v_teacher.id);
    RETURN QUERY SELECT false, 'no_class'::text,
      'This code isn''t active. Please ask your teacher for the current code, or contact MSWDO.'::text,
      NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome, teacher_id)
  VALUES (v_user_key, right(v_clean, 4), 'ok', v_teacher.id);

  v_first_name := split_part(trim(coalesce(v_teacher.full_name, 'Teacher')), ' ', 1);

  RETURN QUERY SELECT true, 'ok'::text, 'Registration code verified.'::text,
    v_teacher.matched_code, v_teacher.id, v_first_name, v_teacher.barangay_name,
    v_teacher.cdc_id, v_teacher.cdc_name, v_teacher.class_id;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_teacher_registration_code(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_teacher_registration_code(text, text) TO authenticated;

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
#variable_conflict use_column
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
  v_norm_child_name text;
  v_linked_count integer := 0;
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
    c.name AS cdc_name,
    coalesce(t.barangay_id, c.barangay_id) AS barangay_id,
    coalesce(t.registration_code_active, true) AS registration_code_active,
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
  ORDER BY (public.normalize_registration_code(t.registration_code) = v_clean_code) DESC, t.approved_at DESC NULLS LAST
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome)
    VALUES ('user:' || v_parent_id::text, right(v_clean_code, 4), 'invalid_code');
    RAISE EXCEPTION 'This code isn''t active. Please ask your teacher for the current code, or contact MSWDO.';
  END IF;

  IF v_teacher.registration_code_active IS NOT TRUE THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome, teacher_id)
    VALUES ('user:' || v_parent_id::text, right(v_clean_code, 4), 'code_disabled', v_teacher.id);
    RAISE EXCEPTION 'This registration code is currently disabled by your teacher. Please ask your teacher for an active code.';
  END IF;

  IF v_teacher.class_id IS NULL THEN
    INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome, teacher_id)
    VALUES ('user:' || v_parent_id::text, right(v_clean_code, 4), 'no_class', v_teacher.id);
    RAISE EXCEPTION 'This code isn''t active. Please ask your teacher for the current code, or contact MSWDO.';
  END IF;

  INSERT INTO public.registration_code_attempts (client_key, code_suffix, outcome, teacher_id)
  VALUES ('user:' || v_parent_id::text, right(v_clean_code, 4), 'ok_link', v_teacher.id);

  INSERT INTO public.parents (id) VALUES (v_parent_id) ON CONFLICT (id) DO NOTHING;

  FOR v_child IN SELECT * FROM jsonb_array_elements(p_children)
  LOOP
    v_child_name := trim(regexp_replace(coalesce(v_child ->> 'full_name', ''), '\s+', ' ', 'g'));
    IF v_child_name = '' THEN
      CONTINUE;
    END IF;

    v_norm_child_name := lower(v_child_name);

    -- Prevent duplicate active or pending request for the exact same parent + child name in this CDC
    IF EXISTS (
      SELECT 1
      FROM public.student_parents sp
      JOIN public.students st ON st.id = sp.student_id
      WHERE sp.parent_id = v_parent_id
        AND st.cdc_id = v_teacher.cdc_id
        AND st.approval_status IN ('pending', 'approved')
        AND lower(trim(regexp_replace(coalesce(st.first_name, '') || ' ' || coalesce(st.last_name, ''), '\s+', ' ', 'g'))) = v_norm_child_name
    ) THEN
      RAISE EXCEPTION 'You already have a pending or approved link for "%". Check your status above or contact your teacher.', v_child_name;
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
    VALUES (v_student_id, v_teacher.class_id, 'active')
    ON CONFLICT (student_id, class_id) DO NOTHING;

    v_linked_count := v_linked_count + 1;
    RETURN QUERY SELECT v_student_id, v_child_name, v_teacher.id, v_teacher.cdc_id, v_teacher.class_id;
  END LOOP;

  IF v_linked_count > 0 THEN
    PERFORM public.create_notification(
      v_teacher.id,
      'enrollment_pending',
      'New Parent Link Request',
      'A parent submitted a child link request for your confirmation in My Learners.',
      '/teacher/mylearners'
    );

    PERFORM public.enqueue_notification_email(
      v_teacher.id,
      'enrollment_pending',
      'submissions_and_approvals',
      v_teacher.class_id,
      coalesce(v_teacher.cdc_name, 'Child Development Center'),
      NULL,
      'New Parent Link Request',
      '/teacher/mylearners',
      'link_req:' || v_parent_id::text || ':' || date_trunc('minute', now())::text
    );

    PERFORM public.log_event(
      'parent_link_requested',
      jsonb_build_object(
        'teacher_id', v_teacher.id,
        'class_id', v_teacher.class_id,
        'children_count', v_linked_count
      )
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.link_parent_children_with_code(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_parent_children_with_code(text, jsonb) TO authenticated;

-- ============================================================
-- 5. Teacher Registration Code Management RPC (Enable / Disable / Regenerate)
-- ============================================================
CREATE OR REPLACE FUNCTION public.set_teacher_registration_code_state(
  p_enabled boolean,
  p_new_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, audit
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_code text;
  v_current record;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_teacher() THEN
    RAISE EXCEPTION 'Forbidden: Only approved teachers can manage their class registration code.';
  END IF;

  SELECT id, registration_code, registration_code_active
  INTO v_current
  FROM public.teachers
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Teacher record not found.';
  END IF;

  v_clean_code := NULLIF(public.normalize_registration_code(p_new_code), '');

  IF v_clean_code IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.teachers
      WHERE public.normalize_registration_code(registration_code) = v_clean_code
        AND id <> v_uid
    ) THEN
      RAISE EXCEPTION 'That registration code is already assigned to another teacher. Please generate another one.';
    END IF;
  END IF;

  UPDATE public.teachers
  SET
    registration_code = coalesce(v_clean_code, registration_code),
    registration_code_active = coalesce(p_enabled, registration_code_active),
    updated_at = now()
  WHERE id = v_uid
  RETURNING registration_code, registration_code_active INTO v_current;

  PERFORM public.log_event(
    CASE
      WHEN v_clean_code IS NOT NULL THEN 'teacher_reg_code_regenerated'
      WHEN p_enabled THEN 'teacher_reg_code_enabled'
      ELSE 'teacher_reg_code_disabled'
    END,
    jsonb_build_object('teacher_id', v_uid, 'enabled', v_current.registration_code_active)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'registration_code', v_current.registration_code,
    'registration_code_active', v_current.registration_code_active
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_teacher_registration_code_state(boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_teacher_registration_code_state(boolean, text) TO authenticated;

-- ============================================================
-- 6. Teacher Review Pending Child Link RPC (Approve / Decline with Optional Reason)
-- ============================================================
CREATE OR REPLACE FUNCTION public.teacher_review_child_link(
  p_student_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, audit
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_decision text := lower(trim(coalesce(p_decision, '')));
  v_clean_reason text := nullif(trim(coalesce(p_reason, '')), '');
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_teacher() THEN
    RAISE EXCEPTION 'Forbidden: Approved teacher account required.';
  END IF;

  IF v_clean_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid decision. Must be approved or rejected.';
  END IF;

  IF NOT public.is_teacher_of_student_or_cdc(p_student_id) THEN
    RAISE EXCEPTION 'Forbidden: This child link request does not belong to your class.';
  END IF;

  UPDATE public.students
  SET
    approval_status = v_clean_decision,
    approved_by = CASE WHEN v_clean_decision = 'approved' THEN v_uid ELSE approved_by END,
    approved_at = CASE WHEN v_clean_decision = 'approved' THEN now() ELSE NULL END,
    rejection_reason = CASE WHEN v_clean_decision = 'rejected' THEN v_clean_reason ELSE NULL END
  WHERE id = p_student_id;

  IF v_clean_decision = 'rejected' THEN
    UPDATE public.enrollments e
    SET status = 'dropped'
    FROM public.classes c
    WHERE e.class_id = c.id
      AND e.student_id = p_student_id
      AND c.teacher_id = v_uid
      AND e.status = 'active';
  ELSE
    UPDATE public.enrollments e
    SET status = 'active'
    FROM public.classes c
    WHERE e.class_id = c.id
      AND e.student_id = p_student_id
      AND c.teacher_id = v_uid
      AND e.status <> 'active';
  END IF;

  PERFORM public.log_event(
    CASE WHEN v_clean_decision = 'approved' THEN 'child_link_approved' ELSE 'child_link_declined' END,
    jsonb_build_object('student_id', p_student_id, 'teacher_id', v_uid)
  );

  RETURN jsonb_build_object('ok', true, 'student_id', p_student_id, 'approval_status', v_clean_decision);
END;
$$;

REVOKE ALL ON FUNCTION public.teacher_review_child_link(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.teacher_review_child_link(uuid, text, text) TO authenticated;

-- ============================================================
-- 7. Update complete_google_signup (Preserve 042 Fixes + Support Proof Path + Reject Admin)
-- ============================================================
DROP FUNCTION IF EXISTS public.complete_google_signup(text, text, text, uuid, text, timestamptz);

CREATE OR REPLACE FUNCTION public.complete_google_signup(
  p_account_type text,
  p_full_name text,
  p_contact_number text DEFAULT NULL,
  p_cdc_id uuid DEFAULT NULL,
  p_position_title text DEFAULT 'Child Development Worker',
  p_privacy_accepted_at timestamptz DEFAULT now(),
  p_proof_path text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (select auth.uid());
  v_user_email text;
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

  SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;

  SELECT role INTO v_existing_role FROM public.profiles WHERE id = v_user_id;
  IF v_existing_role IS NOT NULL THEN
    -- Never promote an existing user or switch Google accounts into admin/other roles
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
    INSERT INTO public.profiles (id, email, full_name, role, contact_number, phone_number)
    VALUES (
      v_user_id,
      v_user_email,
      v_name,
      'student',
      NULLIF(trim(p_contact_number), ''),
      NULLIF(trim(p_contact_number), '')
    )
    ON CONFLICT (id) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        contact_number = coalesce(EXCLUDED.contact_number, public.profiles.contact_number),
        phone_number = coalesce(EXCLUDED.phone_number, public.profiles.phone_number);

    INSERT INTO public.parents (id)
    VALUES (v_user_id)
    ON CONFLICT (id) DO NOTHING;

    UPDATE auth.users
    SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
      'role', 'student',
      'privacy_accepted_at', p_privacy_accepted_at
    )
    WHERE id = v_user_id;

    PERFORM public.log_event('parent_registered', jsonb_build_object('user_id', v_user_id));

    RETURN jsonb_build_object('status', 'ok', 'role', 'student', 'next', '/parent/home');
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

  INSERT INTO public.profiles (id, email, full_name, role, contact_number, phone_number)
  VALUES (
    v_user_id,
    v_user_email,
    v_name,
    'teacher',
    NULLIF(trim(p_contact_number), ''),
    NULLIF(trim(p_contact_number), '')
  )
  ON CONFLICT (id) DO UPDATE
  SET full_name = EXCLUDED.full_name,
      contact_number = coalesce(EXCLUDED.contact_number, public.profiles.contact_number),
      phone_number = coalesce(EXCLUDED.phone_number, public.profiles.phone_number);

  INSERT INTO public.teachers (
    id,
    full_name,
    email,
    barangay,
    contact_number,
    cdc_id,
    barangay_id,
    position_title,
    proof_path,
    status,
    is_active,
    must_change_password
  )
  VALUES (
    v_user_id,
    v_name,
    coalesce(NULLIF(trim(v_user_email), ''), v_user_id::text || '@earlylearn.ph'),
    coalesce(NULLIF(trim(v_barangay_name), ''), 'Manolo Fortich'),
    NULLIF(trim(p_contact_number), ''),
    p_cdc_id,
    v_barangay_id,
    coalesce(NULLIF(trim(p_position_title), ''), 'Child Development Worker'),
    NULLIF(trim(p_proof_path), ''),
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

  PERFORM public.log_event('teacher_registered_google', jsonb_build_object('teacher_id', v_user_id, 'cdc_id', p_cdc_id));

  RETURN jsonb_build_object('status', 'ok', 'role', 'teacher', 'teacher_status', 'pending');
END;
$$;

REVOKE ALL ON FUNCTION public.complete_google_signup(text, text, text, uuid, text, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_google_signup(text, text, text, uuid, text, timestamptz, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
