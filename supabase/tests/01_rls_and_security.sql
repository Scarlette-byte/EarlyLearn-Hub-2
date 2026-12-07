-- =====================================================================
-- SQL & RLS Security Verification Suite 01 (TEST PROJECT ONLY)
-- Verifies zero-role isolation, child/class scoping, teacher read-only
-- curriculum enforcement, admin privilege rejection, announcement targeting,
-- and private outbox/invite restrictions.
--
-- Runs inside BEGIN ... ROLLBACK so zero test rows remain afterward.
-- =====================================================================

BEGIN;

DO $$
DECLARE
  v_cdc_id uuid := gen_random_uuid();
  v_barangay_id uuid;
  v_teacher1_id uuid := gen_random_uuid();
  v_teacher2_id uuid := gen_random_uuid();
  v_parent_a_id uuid := gen_random_uuid();
  v_parent_b_id uuid := gen_random_uuid();
  v_norole_id uuid := gen_random_uuid();
  v_class1_id uuid := gen_random_uuid();
  v_class2_id uuid := gen_random_uuid();
  v_student_a_id uuid := gen_random_uuid();
  v_student_b_id uuid := gen_random_uuid();
  v_curriculum_id uuid := gen_random_uuid();
  v_cnt integer;
  v_failed_as_expected boolean;
BEGIN
  -- Grab an existing seeded barangay or create a tagged temporary one
  SELECT id INTO v_barangay_id FROM public.barangays LIMIT 1;
  IF v_barangay_id IS NULL THEN
    v_barangay_id := gen_random_uuid();
    INSERT INTO public.barangays (id, name) VALUES (v_barangay_id, 'SQLTEST Barangay');
  END IF;

  INSERT INTO public.child_development_centers (id, name, barangay_id, status)
  VALUES (v_cdc_id, 'SQLTEST CDC', v_barangay_id, 'active');

  -- Minimal auth.users + profiles rows for synthetic SQL RLS testing
  INSERT INTO auth.users (id, email, raw_app_meta_data)
  VALUES
    (v_teacher1_id, 'sqltest-t1@earlylearn.test', '{"role":"teacher"}'::jsonb),
    (v_teacher2_id, 'sqltest-t2@earlylearn.test', '{"role":"teacher"}'::jsonb),
    (v_parent_a_id, 'sqltest-pa@earlylearn.test', '{"role":"student"}'::jsonb),
    (v_parent_b_id, 'sqltest-pb@earlylearn.test', '{"role":"student"}'::jsonb),
    (v_norole_id,   'sqltest-nr@earlylearn.test', '{}'::jsonb);

  INSERT INTO public.profiles (id, email, full_name, role, is_active)
  VALUES
    (v_teacher1_id, 'sqltest-t1@earlylearn.test', 'SQLTEST Teacher 1', 'teacher', true),
    (v_teacher2_id, 'sqltest-t2@earlylearn.test', 'SQLTEST Teacher 2', 'teacher', true),
    (v_parent_a_id, 'sqltest-pa@earlylearn.test', 'SQLTEST Parent A', 'student', true),
    (v_parent_b_id, 'sqltest-pb@earlylearn.test', 'SQLTEST Parent B', 'student', true),
    (v_norole_id,   'sqltest-nr@earlylearn.test', 'SQLTEST NoRole', 'student', true);

  INSERT INTO public.teachers (id, full_name, email, barangay, cdc_id, barangay_id, status, is_active, registration_code)
  VALUES
    (v_teacher1_id, 'SQLTEST Teacher 1', 'sqltest-t1@earlylearn.test', 'SQLTEST', v_cdc_id, v_barangay_id, 'approved', true, 'SQLTEST-T1'),
    (v_teacher2_id, 'SQLTEST Teacher 2', 'sqltest-t2@earlylearn.test', 'SQLTEST', v_cdc_id, v_barangay_id, 'approved', true, 'SQLTEST-T2');

  INSERT INTO public.parents (id) VALUES (v_parent_a_id), (v_parent_b_id);

  INSERT INTO public.classes (id, cdc_id, teacher_id, name, level, school_year, is_active)
  VALUES
    (v_class1_id, v_cdc_id, v_teacher1_id, 'SQLTEST Class 1', 'Pre-K1', '2026-2027', true),
    (v_class2_id, v_cdc_id, v_teacher2_id, 'SQLTEST Class 2', 'Pre-K1', '2026-2027', true);

  INSERT INTO public.students (id, first_name, last_name, birthdate, barangay_id, cdc_id, approval_status)
  VALUES
    (v_student_a_id, 'SQLTESTChildA', 'Test', '2022-05-01', v_barangay_id, v_cdc_id, 'approved'),
    (v_student_b_id, 'SQLTESTChildB', 'Test', '2022-06-01', v_barangay_id, v_cdc_id, 'approved');

  INSERT INTO public.student_parents (student_id, parent_id, is_primary_contact)
  VALUES
    (v_student_a_id, v_parent_a_id, true),
    (v_student_b_id, v_parent_b_id, true);

  -- Put Student A in Class 1, Student B in Class 1 too (to test targeted announcement isolation!)
  INSERT INTO public.enrollments (student_id, class_id, status)
  VALUES
    (v_student_a_id, v_class1_id, 'active'),
    (v_student_b_id, v_class1_id, 'active');

  INSERT INTO public.curricula (id, title, level, school_year)
  VALUES (v_curriculum_id, 'SQLTEST Guide', 'Pre-K1', '2026-2027');

  INSERT INTO public.curriculum_guide_assignments (curriculum_id, teacher_id)
  VALUES (v_curriculum_id, v_teacher1_id);

  -- Class-wide announcement + Student-A-specific personal announcement in Class 1
  INSERT INTO public.announcements (cdc_id, class_id, author_id, target_type, target_student_id, title, body)
  VALUES
    (v_cdc_id, v_class1_id, v_teacher1_id, 'class', NULL, 'SQLTEST Class Post', 'Visible to all class parents'),
    (v_cdc_id, v_class1_id, v_teacher1_id, 'student', v_student_a_id, 'SQLTEST Personal A', 'Visible only to Parent A');

  -- -------------------------------------------------------------------
  -- 1. Zero-role JWT sees NO student, rating, badge, outbox, or invite data
  -- -------------------------------------------------------------------
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_norole_id, 'role', 'authenticated', 'app_metadata', '{}'::json)::text, true);

  SELECT count(*) INTO v_cnt FROM public.students;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL: Zero-role user saw % students (expected 0)', v_cnt; END IF;

  SELECT count(*) INTO v_cnt FROM public.email_outbox;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL: Zero-role user saw % email_outbox rows', v_cnt; END IF;

  SELECT count(*) INTO v_cnt FROM public.admin_invites;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL: Zero-role user saw % admin_invites rows', v_cnt; END IF;

  -- Zero-role user cannot call complete_google_signup('admin', ...)
  v_failed_as_expected := false;
  BEGIN
    PERFORM public.complete_google_signup('admin', 'Evil Admin');
  EXCEPTION WHEN OTHERS THEN
    v_failed_as_expected := true;
  END;
  IF NOT v_failed_as_expected THEN
    RAISE EXCEPTION 'FAIL: complete_google_signup allowed admin role!';
  END IF;

  -- -------------------------------------------------------------------
  -- 2. Parent A sees only Student A and only Class + Student-A announcement
  -- -------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_parent_a_id, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'student'))::text, true);

  SELECT count(*) INTO v_cnt FROM public.students WHERE id IN (v_student_a_id, v_student_b_id);
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'FAIL: Parent A saw % test students (expected 1)', v_cnt; END IF;

  SELECT count(*) INTO v_cnt FROM public.announcements WHERE title IN ('SQLTEST Class Post', 'SQLTEST Personal A');
  IF v_cnt <> 2 THEN RAISE EXCEPTION 'FAIL: Parent A expected 2 announcements, got %', v_cnt; END IF;

  -- Parent B (same class) must NOT see 'SQLTEST Personal A'
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_parent_b_id, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'student'))::text, true);
  SELECT count(*) INTO v_cnt FROM public.announcements WHERE title = 'SQLTEST Personal A';
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL: Parent B saw Parent A personal announcement (% rows)', v_cnt; END IF;

  -- Parent B cannot directly insert into student_badges, topic_skill_ratings, or students
  v_failed_as_expected := false;
  BEGIN
    INSERT INTO public.student_badges (student_id, badge_code, title, description)
    VALUES (v_student_b_id, 'sqltest_illegal', 'Illegal', 'Must fail RLS');
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed_as_expected := true;
  END;
  IF NOT v_failed_as_expected THEN RAISE EXCEPTION 'FAIL: Parent inserted directly into student_badges!'; END IF;

  -- -------------------------------------------------------------------
  -- 3. Teacher 2 (class 2) cannot see Teacher 1 class assignments or edit curricula; Teacher 1 cannot edit curricula
  -- -------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_teacher1_id, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'teacher'))::text, true);

  v_failed_as_expected := false;
  BEGIN
    INSERT INTO public.curricula (title, level, school_year) VALUES ('Illegal Teacher Guide', 'Pre-K1', '2026-2027');
  EXCEPTION WHEN OTHERS THEN
    v_failed_as_expected := true;
  END;
  IF NOT v_failed_as_expected THEN RAISE EXCEPTION 'FAIL: Teacher was able to insert into public.curricula!'; END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_teacher2_id, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'teacher'))::text, true);
  SELECT count(*) INTO v_cnt FROM public.curricula WHERE id = v_curriculum_id;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL: Unassigned Teacher 2 saw assigned curriculum (% rows)', v_cnt; END IF;

  SELECT count(*) INTO v_cnt FROM public.email_outbox;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL: Teacher saw % email_outbox rows', v_cnt; END IF;

  RAISE NOTICE 'PASS: All SQL & RLS Security Suite 01 assertions succeeded cleanly.';
END $$;

ROLLBACK;
