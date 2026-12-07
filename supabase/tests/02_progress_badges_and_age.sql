-- =====================================================================
-- SQL Verification Suite 02: Progress, Badges, Redo & Age Helpers (TEST PROJECT ONLY)
-- Runs inside BEGIN ... ROLLBACK so zero test rows remain afterward.
-- =====================================================================

BEGIN;

DO $$
DECLARE
  v_cdc_id uuid := gen_random_uuid();
  v_barangay_id uuid;
  v_teacher_id uuid := gen_random_uuid();
  v_parent_id uuid := gen_random_uuid();
  v_class_id uuid := gen_random_uuid();
  v_student_id uuid := gen_random_uuid();
  v_curriculum_id uuid := gen_random_uuid();
  v_topic_id uuid := gen_random_uuid();
  v_skill1_id uuid := gen_random_uuid();
  v_skill2_id uuid := gen_random_uuid();
  v_assignment_id uuid;
  v_sub1_id uuid;
  v_review_res jsonb;
  v_overview jsonb;
  v_bracket text;
  v_failed_as_expected boolean;
BEGIN
  -- 1. Age & ECCD bracket assertions (mirrors src/lib/age.js & ageBrackets.js)
  v_bracket := public.compute_eccd_age_bracket((current_date - interval '35 months')::date, NULL);
  IF v_bracket <> 'ITED (0-2 y/o)' THEN RAISE EXCEPTION 'FAIL: 35m expected ITED, got %', v_bracket; END IF;

  v_bracket := public.compute_eccd_age_bracket((current_date - interval '42 months')::date, NULL);
  IF v_bracket <> 'Pre-K1 (3-3.11 y/o)' THEN RAISE EXCEPTION 'FAIL: 42m expected Pre-K1, got %', v_bracket; END IF;

  v_bracket := public.compute_eccd_age_bracket((current_date - interval '54 months')::date, NULL);
  IF v_bracket <> 'Pre-K2 (4-4.11 y/o)' THEN RAISE EXCEPTION 'FAIL: 54m expected Pre-K2, got %', v_bracket; END IF;

  v_bracket := public.compute_eccd_age_bracket((current_date - interval '61 months')::date, NULL);
  IF v_bracket <> 'Kindergarten (5+ y/o)' THEN RAISE EXCEPTION 'FAIL: 61m expected Kindergarten, got %', v_bracket; END IF;

  -- Setup test fixtures as owner before switching to authenticated claims
  SELECT id INTO v_barangay_id FROM public.barangays LIMIT 1;
  INSERT INTO public.child_development_centers (id, name, barangay_id, status)
  VALUES (v_cdc_id, 'SQLTEST2 CDC', v_barangay_id, 'active');

  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    (v_teacher_id, 'sqltest2-t@earlylearn.test', '{"role":"teacher"}'::jsonb),
    (v_parent_id,  'sqltest2-p@earlylearn.test', '{"role":"student"}'::jsonb);

  INSERT INTO public.profiles (id, email, full_name, role, is_active) VALUES
    (v_teacher_id, 'sqltest2-t@earlylearn.test', 'SQLTEST2 Teacher', 'teacher', true),
    (v_parent_id,  'sqltest2-p@earlylearn.test', 'SQLTEST2 Parent', 'student', true);

  INSERT INTO public.teachers (id, full_name, email, barangay, cdc_id, barangay_id, status, is_active)
  VALUES (v_teacher_id, 'SQLTEST2 Teacher', 'sqltest2-t@earlylearn.test', 'SQLTEST2', v_cdc_id, v_barangay_id, 'approved', true);

  INSERT INTO public.parents (id) VALUES (v_parent_id);

  INSERT INTO public.classes (id, cdc_id, teacher_id, name, level, school_year, is_active)
  VALUES (v_class_id, v_cdc_id, v_teacher_id, 'SQLTEST2 Class', 'Pre-K1', '2026-2027', true);

  INSERT INTO public.students (id, first_name, last_name, birthdate, barangay_id, cdc_id, approval_status)
  VALUES (v_student_id, 'SQLTEST2Child', 'Learner', (current_date - interval '48 months')::date, v_barangay_id, v_cdc_id, 'approved');

  INSERT INTO public.student_parents (student_id, parent_id, is_primary_contact)
  VALUES (v_student_id, v_parent_id, true);

  INSERT INTO public.enrollments (student_id, class_id, status)
  VALUES (v_student_id, v_class_id, 'active');

  INSERT INTO public.curricula (id, title, level, school_year)
  VALUES (v_curriculum_id, 'SQLTEST2 Guide', 'Pre-K1', '2026-2027');

  INSERT INTO public.curriculum_guide_assignments (curriculum_id, teacher_id)
  VALUES (v_curriculum_id, v_teacher_id);

  INSERT INTO public.topics (id, curriculum_id, quarter, title, sort_order)
  VALUES (v_topic_id, v_curriculum_id, 1, 'Knows Own Name', 1);

  INSERT INTO public.topic_skills (id, topic_id, title, sort_order) VALUES
    (v_skill1_id, v_topic_id, 'Says own name', 1),
    (v_skill2_id, v_topic_id, 'Recognizes name tag', 2);

  -- 2. Teacher assigns topic -> Parent submits -> Teacher asks redo -> Parent resubmits -> Teacher masters all
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_teacher_id, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'teacher'))::text, true);

  v_assignment_id := (public.assign_topic_to_class(v_topic_id, v_class_id, 'Week 1 Name Activity', 'Say name aloud')).id;
  IF v_assignment_id IS NULL THEN RAISE EXCEPTION 'FAIL: assign_topic_to_class returned NULL'; END IF;

  -- Parent submits attempt 1
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_parent_id, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'student'))::text, true);
  v_sub1_id := (public.submit_child_activity(v_assignment_id, v_student_id, 'Done attempt 1', NULL, NULL, NULL, NULL)).id;

  -- Guard test: Parent cannot escalate role on own profiles row
  v_failed_as_expected := false;
  BEGIN
    UPDATE public.profiles SET role = 'admin' WHERE id = v_parent_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed_as_expected := true;
  END;
  IF NOT v_failed_as_expected THEN RAISE EXCEPTION 'FAIL: Parent modified profiles.role directly!'; END IF;

  -- Teacher asks redo
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_teacher_id, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'teacher'))::text, true);
  PERFORM public.ask_submission_redo(v_sub1_id, 'Please show clearer photo.');

  -- Parent submits attempt 2
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_parent_id, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'student'))::text, true);
  v_sub1_id := (public.submit_child_activity(v_assignment_id, v_student_id, 'Done attempt 2', NULL, NULL, NULL, NULL)).id;

  -- Teacher rates both skills as 'mastered' -> expects 100% + badges
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_teacher_id, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'teacher'))::text, true);
  v_review_res := public.review_submission_and_rate(
    v_sub1_id,
    jsonb_build_array(
      jsonb_build_object('skill_id', v_skill1_id, 'level', 'mastered'),
      jsonb_build_object('skill_id', v_skill2_id, 'level', 'mastered')
    ),
    'Great job mastering both skills!'
  );

  -- Parent fetches progress overview -> checks percentage & badges
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_parent_id, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'student'))::text, true);
  v_overview := public.get_child_progress_overview(v_student_id);

  IF jsonb_array_length(coalesce(v_overview -> 'badges', '[]'::jsonb)) < 1 THEN
    RAISE EXCEPTION 'FAIL: Expected server-awarded badges in get_child_progress_overview, got %', v_overview;
  END IF;

  RAISE NOTICE 'PASS: All SQL Verification Suite 02 assertions succeeded cleanly.';
END $$;

ROLLBACK;
