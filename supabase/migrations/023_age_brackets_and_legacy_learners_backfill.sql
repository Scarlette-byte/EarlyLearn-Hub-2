-- Migration 023: Shared ECCD Age-Bracket Function, Legacy Learner Backfill, Summary Views & Signup Normalization (Idempotent, Zero Deletes)

-- ============================================================
-- 1. Canonical ECCD Age-Bracket Helper (Used by Views & Queries)
-- ============================================================
CREATE OR REPLACE FUNCTION public.compute_eccd_age_bracket(
  p_birthdate date,
  p_fallback_level text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_months integer;
  v_lvl text := lower(trim(coalesce(p_fallback_level, '')));
BEGIN
  IF p_birthdate IS NOT NULL THEN
    v_months := (extract(year FROM age(current_date, p_birthdate))::int * 12)
              + extract(month FROM age(current_date, p_birthdate))::int;
    IF v_months < 36 THEN
      RETURN 'ITED (0-2 y/o)';
    ELSIF v_months BETWEEN 36 AND 47 THEN
      RETURN 'Pre-K1 (3-3.11 y/o)';
    ELSIF v_months BETWEEN 48 AND 59 THEN
      RETURN 'Pre-K2 (4-4.11 y/o)';
    ELSE
      RETURN 'Kindergarten (5+ y/o)';
    END IF;
  END IF;

  IF v_lvl LIKE '%ited%' OR v_lvl LIKE '%0-2%' THEN
    RETURN 'ITED (0-2 y/o)';
  ELSIF v_lvl LIKE '%pre-k2%' OR v_lvl LIKE '%pre-k 2%' OR v_lvl LIKE '%4-4.11%' OR v_lvl = '4' THEN
    RETURN 'Pre-K2 (4-4.11 y/o)';
  ELSIF v_lvl LIKE '%kinder%' OR v_lvl LIKE '%5%' THEN
    RETURN 'Kindergarten (5+ y/o)';
  END IF;

  RETURN 'Pre-K1 (3-3.11 y/o)';
END;
$$;

REVOKE ALL ON FUNCTION public.compute_eccd_age_bracket(date, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.compute_eccd_age_bracket(date, text) TO anon, authenticated;

-- ============================================================
-- 2. Idempotent Backfill from Legacy `public.learners` & Packed Profiles
--    into Normalized `parents`, `students`, `student_parents`, `enrollments`
--    (No deletes; preserves all existing rows)
-- ============================================================
DO $$
DECLARE
  r record;
  v_meta jsonb;
  v_raw_contact text;
  v_clean_phone text;
  v_child_name text;
  v_first_name text;
  v_last_name text;
  v_parts text[];
  v_cdc_id uuid;
  v_barangay_id uuid;
  v_class_id uuid;
  v_student_id uuid;
  v_parent_id uuid;
  v_approval text;
  v_bdate date;
  v_age_hint text;
BEGIN
  -- 2a. Backfill from `public.learners` if legacy table exists
  IF to_regclass('public.learners') IS NOT NULL THEN
    FOR r IN EXECUTE 'SELECT to_jsonb(l) AS j FROM public.learners l'
    LOOP
      v_child_name := trim(coalesce(r.j ->> 'full_name', ''));
      IF v_child_name = '' OR lower(v_child_name) LIKE '%test%' OR lower(v_child_name) LIKE '%sample%' THEN
        CONTINUE;
      END IF;

      v_raw_contact := coalesce(r.j ->> 'parent_contact', '');
      v_meta := '{}'::jsonb;
      v_clean_phone := trim(split_part(v_raw_contact, '||META:', 1));
      IF position('||META:' IN v_raw_contact) > 0 THEN
        BEGIN
          v_meta := split_part(v_raw_contact, '||META:', 2)::jsonb;
        EXCEPTION WHEN others THEN
          v_meta := '{}'::jsonb;
        END;
      END IF;

      v_parts := regexp_split_to_array(v_child_name, '\s+');
      v_first_name := coalesce(v_parts[1], v_child_name);
      v_last_name := CASE
        WHEN array_length(v_parts, 1) > 1 THEN array_to_string(v_parts[2:array_length(v_parts, 1)], ' ')
        ELSE v_first_name
      END;

      v_cdc_id := NULL;
      IF coalesce(r.j ->> 'cdc_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_cdc_id := (r.j ->> 'cdc_id')::uuid;
      END IF;
      IF v_cdc_id IS NULL AND coalesce(v_meta ->> 'cdc_name', r.j ->> 'cdc_name', '') <> '' THEN
        SELECT c.id INTO v_cdc_id
        FROM public.cdcs c
        WHERE lower(trim(c.name)) = lower(trim(coalesce(v_meta ->> 'cdc_name', r.j ->> 'cdc_name')))
        LIMIT 1;
      END IF;

      v_barangay_id := NULL;
      IF v_cdc_id IS NOT NULL THEN
        SELECT c.barangay_id INTO v_barangay_id FROM public.cdcs c WHERE c.id = v_cdc_id;
      END IF;
      IF v_barangay_id IS NULL AND coalesce(r.j ->> 'barangay', '') <> '' THEN
        SELECT b.id INTO v_barangay_id
        FROM public.barangays b
        WHERE lower(trim(b.name)) = lower(trim(r.j ->> 'barangay'))
        LIMIT 1;
      END IF;

      v_bdate := NULL;
      IF coalesce(r.j ->> 'birthdate', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN
        v_bdate := (r.j ->> 'birthdate')::date;
      ELSE
        v_age_hint := lower(coalesce(v_meta ->> 'child_age', r.j ->> 'birthdate', '3-3.11'));
        IF v_age_hint LIKE '%4-4.11%' OR v_age_hint LIKE '%pre-k2%' THEN
          v_bdate := (current_date - interval '52 months')::date;
        ELSE
          v_bdate := (current_date - interval '40 months')::date;
        END IF;
      END IF;

      v_approval := lower(coalesce(v_meta ->> 'approval_status', r.j ->> 'approval_status', 'approved'));
      IF v_approval NOT IN ('pending', 'approved', 'rejected') THEN
        v_approval := 'approved';
      END IF;

      -- Check if legacy `id` matches a `profiles.id` (when SignUp used createdUserId as learner.id)
      v_parent_id := NULL;
      IF coalesce(r.j ->> 'id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        SELECT p.id INTO v_parent_id
        FROM public.profiles p
        WHERE p.id = (r.j ->> 'id')::uuid
          AND p.role IN ('student', 'parent');
      END IF;

      -- Find existing student match by parent link or exact name + CDC
      v_student_id := NULL;
      IF v_parent_id IS NOT NULL THEN
        SELECT sp.student_id INTO v_student_id
        FROM public.student_parents sp
        WHERE sp.parent_id = v_parent_id
        LIMIT 1;
      END IF;
      IF v_student_id IS NULL THEN
        SELECT s.id INTO v_student_id
        FROM public.students s
        WHERE lower(trim(s.first_name)) = lower(v_first_name)
          AND lower(trim(s.last_name)) = lower(v_last_name)
          AND (v_cdc_id IS NULL OR s.cdc_id = v_cdc_id)
        LIMIT 1;
      END IF;

      IF v_student_id IS NULL THEN
        INSERT INTO public.students (
          first_name, last_name, birthdate, barangay_id, cdc_id, approval_status
        )
        VALUES (
          v_first_name, v_last_name, v_bdate, v_barangay_id, v_cdc_id, v_approval
        )
        RETURNING id INTO v_student_id;
      END IF;

      IF v_parent_id IS NOT NULL THEN
        INSERT INTO public.parents (id)
        VALUES (v_parent_id)
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.student_parents (student_id, parent_id, relationship, is_primary_contact)
        VALUES (v_student_id, v_parent_id, 'Parent', true)
        ON CONFLICT (student_id, parent_id) DO NOTHING;

        IF coalesce(r.j ->> 'parent_name', '') <> '' THEN
          UPDATE public.profiles
          SET full_name = trim(r.j ->> 'parent_name'),
              contact_number = coalesce(contact_number, NULLIF(v_clean_phone, ''))
          WHERE id = v_parent_id;
        END IF;
      END IF;

      -- Link to active class if teacher_id or cdc_id matches a class
      v_class_id := NULL;
      IF coalesce(v_meta ->> 'teacher_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        SELECT cl.id INTO v_class_id
        FROM public.classes cl
        WHERE cl.teacher_id = (v_meta ->> 'teacher_id')::uuid
          AND cl.is_active = true
        ORDER BY cl.created_at DESC
        LIMIT 1;
      END IF;
      IF v_class_id IS NULL AND v_cdc_id IS NOT NULL THEN
        SELECT cl.id INTO v_class_id
        FROM public.classes cl
        WHERE cl.cdc_id = v_cdc_id AND cl.is_active = true
        ORDER BY cl.created_at DESC
        LIMIT 1;
      END IF;

      IF v_class_id IS NOT NULL THEN
        INSERT INTO public.enrollments (student_id, class_id, status)
        VALUES (v_student_id, v_class_id, 'active')
        ON CONFLICT (student_id, class_id) DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  -- 2b. Also backfill any `profiles` (role IN ('student', 'parent')) that still have no `student_parents` link
  FOR r IN
    SELECT p.id, p.full_name, coalesce(to_jsonb(p) ->> 'contact_number', '') AS raw_contact
    FROM public.profiles p
    WHERE p.role IN ('student', 'parent')
      AND NOT EXISTS (SELECT 1 FROM public.student_parents sp WHERE sp.parent_id = p.id)
  LOOP
    v_meta := '{}'::jsonb;
    IF position('||META:' IN r.raw_contact) > 0 THEN
      BEGIN
        v_meta := split_part(r.raw_contact, '||META:', 2)::jsonb;
      EXCEPTION WHEN others THEN
        v_meta := '{}'::jsonb;
      END;
    END IF;

    v_child_name := trim(coalesce(v_meta ->> 'child_name', r.full_name, ''));
    IF v_child_name = '' THEN CONTINUE; END IF;

    v_parts := regexp_split_to_array(v_child_name, '\s+');
    v_first_name := coalesce(v_parts[1], v_child_name);
    v_last_name := CASE
      WHEN array_length(v_parts, 1) > 1 THEN array_to_string(v_parts[2:array_length(v_parts, 1)], ' ')
      ELSE v_first_name
    END;

    v_cdc_id := NULL;
    IF coalesce(v_meta ->> 'cdc_name', '') <> '' THEN
      SELECT c.id INTO v_cdc_id
      FROM public.cdcs c
      WHERE lower(trim(c.name)) = lower(trim(v_meta ->> 'cdc_name'))
      LIMIT 1;
    END IF;

    v_barangay_id := NULL;
    IF v_cdc_id IS NOT NULL THEN
      SELECT c.barangay_id INTO v_barangay_id FROM public.cdcs c WHERE c.id = v_cdc_id;
    END IF;

    v_age_hint := lower(coalesce(v_meta ->> 'child_age', '3-3.11'));
    IF v_age_hint LIKE '%4-4.11%' OR v_age_hint LIKE '%pre-k2%' THEN
      v_bdate := (current_date - interval '52 months')::date;
    ELSE
      v_bdate := (current_date - interval '40 months')::date;
    END IF;

    v_approval := lower(coalesce(v_meta ->> 'approval_status', 'pending'));
    IF v_approval NOT IN ('pending', 'approved', 'rejected') THEN
      v_approval := 'pending';
    END IF;

    INSERT INTO public.students (first_name, last_name, birthdate, barangay_id, cdc_id, approval_status)
    VALUES (v_first_name, v_last_name, v_bdate, v_barangay_id, v_cdc_id, v_approval)
    RETURNING id INTO v_student_id;

    INSERT INTO public.parents (id) VALUES (r.id) ON CONFLICT (id) DO NOTHING;
    INSERT INTO public.student_parents (student_id, parent_id, relationship, is_primary_contact)
    VALUES (v_student_id, r.id, 'Parent', true)
    ON CONFLICT (student_id, parent_id) DO NOTHING;

    v_class_id := NULL;
    IF coalesce(v_meta ->> 'teacher_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT cl.id INTO v_class_id
      FROM public.classes cl
      WHERE cl.teacher_id = (v_meta ->> 'teacher_id')::uuid AND cl.is_active = true
      LIMIT 1;
    END IF;
    IF v_class_id IS NOT NULL THEN
      INSERT INTO public.enrollments (student_id, class_id, status)
      VALUES (v_student_id, v_class_id, 'active')
      ON CONFLICT (student_id, class_id) DO NOTHING;
    END IF;
  END LOOP;
END $$;

-- ============================================================
-- 3. Normalized Signup Sync RPC (Ensures New Parent Sign-Ups Write to `students`)
-- ============================================================
CREATE OR REPLACE FUNCTION public.sync_parent_signup_to_normalized(
  p_parent_id uuid,
  p_parent_name text,
  p_parent_phone text,
  p_child_name text,
  p_child_age text DEFAULT '3-3.11',
  p_cdc_id uuid DEFAULT NULL,
  p_class_id uuid DEFAULT NULL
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
  v_barangay_id uuid;
  v_student_id uuid;
BEGIN
  IF v_caller IS NULL OR v_caller <> p_parent_id THEN
    RAISE EXCEPTION 'Unauthorized signup sync.';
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

  IF p_cdc_id IS NOT NULL THEN
    SELECT c.barangay_id INTO v_barangay_id FROM public.cdcs c WHERE c.id = p_cdc_id;
  END IF;

  UPDATE public.profiles
  SET full_name = coalesce(NULLIF(trim(p_parent_name), ''), full_name),
      contact_number = coalesce(NULLIF(trim(p_parent_phone), ''), contact_number)
  WHERE id = p_parent_id;

  INSERT INTO public.parents (id) VALUES (p_parent_id) ON CONFLICT (id) DO NOTHING;

  SELECT sp.student_id INTO v_student_id
  FROM public.student_parents sp
  WHERE sp.parent_id = p_parent_id
  LIMIT 1;

  IF v_student_id IS NULL THEN
    INSERT INTO public.students (first_name, last_name, birthdate, barangay_id, cdc_id, approval_status)
    VALUES (v_first, v_last, v_bdate, v_barangay_id, p_cdc_id, 'pending')
    RETURNING id INTO v_student_id;

    INSERT INTO public.student_parents (student_id, parent_id, relationship, is_primary_contact)
    VALUES (v_student_id, p_parent_id, 'Parent', true)
    ON CONFLICT (student_id, parent_id) DO NOTHING;
  END IF;

  IF p_class_id IS NOT NULL THEN
    INSERT INTO public.enrollments (student_id, class_id, status)
    VALUES (v_student_id, p_class_id, 'active')
    ON CONFLICT (student_id, class_id) DO NOTHING;
  END IF;

  RETURN v_student_id;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_parent_signup_to_normalized(uuid, text, text, text, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_parent_signup_to_normalized(uuid, text, text, text, text, uuid, uuid) TO authenticated;

-- ============================================================
-- 4. Accurate Dashboard Aggregate Views (`security_invoker = true`)
-- ============================================================
DROP VIEW IF EXISTS public.v_admin_dashboard_summary;
CREATE VIEW public.v_admin_dashboard_summary
WITH (security_invoker = true) AS
SELECT
  (SELECT count(*) FROM public.students WHERE approval_status <> 'rejected')::bigint AS total_students,
  (SELECT count(*) FROM public.students WHERE approval_status = 'approved')::bigint AS approved_students,
  (SELECT count(*) FROM public.students WHERE approval_status = 'pending')::bigint AS pending_students,
  (
    SELECT count(*)
    FROM public.students s
    WHERE s.approval_status <> 'rejected'
      AND public.compute_eccd_age_bracket(s.birthdate, NULL) IN ('Pre-K1 (3-3.11 y/o)', 'Pre-K2 (4-4.11 y/o)')
  )::bigint AS prek_3_to_4_students,
  (
    SELECT count(DISTINCT e.student_id)
    FROM public.enrollments e
    JOIN public.students s ON s.id = e.student_id
    WHERE e.status = 'active' AND s.approval_status = 'approved'
  )::bigint AS enrolled_students,
  (SELECT count(*) FROM public.cdcs WHERE deleted_at IS NULL)::bigint AS total_cdcs,
  (SELECT count(*) FROM public.teachers WHERE status = 'approved' AND is_active = true)::bigint AS total_teachers,
  (SELECT count(*) FROM public.teachers WHERE status = 'pending')::bigint AS pending_teachers,
  (SELECT count(*) FROM public.materials WHERE is_published = false AND title NOT LIKE '[%')::bigint AS pending_materials,
  (SELECT count(*) FROM public.materials WHERE is_published = true AND title NOT LIKE '[%')::bigint AS approved_materials,
  (SELECT count(*) FROM public.eccd_assessments)::bigint AS total_assessments,
  (SELECT count(*) FROM public.students WHERE approval_status = 'pending')::bigint AS pending_enrollments;

DROP VIEW IF EXISTS public.v_teacher_dashboard_summary;
CREATE VIEW public.v_teacher_dashboard_summary
WITH (security_invoker = true) AS
SELECT
  t.id AS teacher_id,
  (SELECT count(*) FROM public.assignments a WHERE a.teacher_id = t.id)::bigint AS assigned_topics_total,
  (SELECT count(*) FROM public.assignments a WHERE a.teacher_id = t.id AND (a.due_at IS NULL OR a.due_at > now()))::bigint AS assigned_topics_pending,
  (SELECT count(*) FROM public.materials m WHERE m.teacher_id = t.id AND m.is_published = false AND m.title NOT LIKE '[%')::bigint AS materials_pending,
  (SELECT count(*) FROM public.materials m WHERE m.teacher_id = t.id AND m.is_published = true AND m.title NOT LIKE '[%')::bigint AS materials_approved,
  (SELECT count(*) FROM public.materials m WHERE m.teacher_id = t.id AND m.is_published = true AND m.title NOT LIKE '[%')::bigint AS materials_posted,
  (
    SELECT count(DISTINCT e.student_id)
    FROM public.enrollments e
    JOIN public.classes c ON c.id = e.class_id
    JOIN public.students s ON s.id = e.student_id
    WHERE c.teacher_id = t.id AND e.status = 'active' AND s.approval_status = 'approved'
  )::bigint AS enrolled_students_count,
  (
    SELECT count(*)
    FROM public.students s
    WHERE s.cdc_id = t.cdc_id AND s.approval_status = 'pending'
  )::bigint AS pending_parent_approvals,
  (
    SELECT count(*)
    FROM public.submissions sub
    JOIN public.assignments a ON a.id = sub.assignment_id
    WHERE a.teacher_id = t.id AND sub.status = 'submitted'
  )::bigint AS pending_submissions
FROM public.teachers t;

GRANT SELECT ON public.v_admin_dashboard_summary TO authenticated;
GRANT SELECT ON public.v_teacher_dashboard_summary TO authenticated;

-- ============================================================
-- 5. Update Notification & Email Outbox Links to New Nested Routes
-- ============================================================
UPDATE public.notifications
SET link = CASE
  WHEN type = 'submission_received' THEN '/teacher/submissions'
  WHEN type = 'parent_pending_approval' THEN '/teacher/learners'
  WHEN type = 'curriculum_assigned' THEN '/teacher/assigned-topics'
  WHEN type = 'announcement_posted' AND link LIKE '%teacher%' THEN '/teacher/announcements'
  WHEN type = 'announcement_posted' THEN '/parent/messages'
  WHEN type IN ('assignment_created', 'submission_reviewed', 'submission_returned') THEN '/parent/activities'
  WHEN type = 'material_uploaded' THEN '/parent/resources'
  WHEN type = 'eccd_published' THEN '/parent/my-child'
  WHEN type = 'teacher_application' THEN '/admin/users/teachers'
  WHEN type LIKE 'admin_invite%' OR type = 'admin_created' THEN '/admin/users/admins'
  WHEN link = '/admin-dashboard' THEN '/admin/overview'
  WHEN link = '/teacher-dashboard' THEN '/teacher/overview'
  WHEN link = '/student-dashboard' THEN '/parent/home'
  ELSE link
END
WHERE link IN ('/admin-dashboard', '/teacher-dashboard', '/student-dashboard');

DO $$
BEGIN
  IF to_regclass('public.email_outbox') IS NOT NULL THEN
    UPDATE public.email_outbox
    SET action_link = CASE
      WHEN event_type = 'parent_pending_approval' THEN '/teacher/learners'
      WHEN event_type = 'announcement_posted' AND action_link LIKE '%teacher%' THEN '/teacher/announcements'
      WHEN event_type = 'announcement_posted' THEN '/parent/messages'
      WHEN event_type IN ('assignment_created', 'submission_reviewed', 'submission_returned') THEN '/parent/activities'
      WHEN event_type = 'material_uploaded' THEN '/parent/resources'
      WHEN event_type = 'teacher_application' THEN '/admin/users/teachers'
      WHEN action_link = '/admin-dashboard' THEN '/admin/overview'
      WHEN action_link = '/teacher-dashboard' THEN '/teacher/overview'
      WHEN action_link = '/student-dashboard' THEN '/parent/home'
      ELSE action_link
    END
    WHERE action_link IN ('/admin-dashboard', '/teacher-dashboard', '/student-dashboard');
  END IF;
END $$;

