-- Migration 052 (EXPAND 4): Fix Broken Functions/Triggers, Deduplicate Notification Triggers,
-- Harden RLS / Storage Shadowing Bugs & Revoke Unintended PUBLIC/anon RPC Grants.
-- Preserves 100% legitimate Admin, Teacher, Parent, and Anon auth functionality.

-- 1. Drop lingering pre-005 permissive policies observed in live cloud (Section 9B)
--    and install scoped equivalents so zero working workflows break.
DROP POLICY IF EXISTS "Admins and teachers can manage teacher records" ON public.teachers;
DROP POLICY IF EXISTS "Allow authenticated insert teachers" ON public.teachers;
DROP POLICY IF EXISTS "Allow public read teachers" ON public.teachers;
DROP POLICY IF EXISTS "Teachers readable for registration code verification" ON public.teachers;
DROP POLICY IF EXISTS "teachers_self_select" ON public.teachers;
DROP POLICY IF EXISTS "Allow authenticated update teachers" ON public.teachers;

-- Allow self-insert only for own pending teacher row (e.g., if auth fallback creates row)
DROP POLICY IF EXISTS "teachers_self_insert" ON public.teachers;
CREATE POLICY "teachers_self_insert" ON public.teachers
  FOR INSERT TO authenticated
  WITH CHECK (id = (select auth.uid()) AND status = 'pending');

-- Trigger guard preventing teachers from self-approving / changing admin-only status fields
CREATE OR REPLACE FUNCTION public.guard_teacher_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF coalesce(current_user, '') IN ('postgres', 'service_role', 'supabase_admin')
     OR auth.role() = 'service_role'
     OR public.is_admin_or_superadmin() THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
     OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
     OR NEW.suspension_reason IS DISTINCT FROM OLD.suspension_reason THEN
    RAISE EXCEPTION 'Forbidden: Only administrators can modify teacher approval or suspension status.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_teacher_sensitive_columns ON public.teachers;
CREATE TRIGGER trg_guard_teacher_sensitive_columns
  BEFORE UPDATE ON public.teachers
  FOR EACH ROW EXECUTE FUNCTION public.guard_teacher_sensitive_columns();

DROP POLICY IF EXISTS "teachers_self_update" ON public.teachers;
CREATE POLICY "teachers_self_update" ON public.teachers
  FOR UPDATE TO authenticated
  USING (id = (select auth.uid()))
  WITH CHECK (id = (select auth.uid()));

-- Profiles: drop permissive pre-005 policies, keep 005/037/045 policies + safe self-insert fallback
DROP POLICY IF EXISTS "Admins manage all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins and teachers insert profiles" ON public.profiles;
DROP POLICY IF EXISTS "Self insert student profile only" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Allow authenticated read profiles" ON public.profiles;
DROP POLICY IF EXISTS "Profiles readable by authenticated users" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
DROP POLICY IF EXISTS "Admins can update all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users update own non-role profile fields" ON public.profiles;

DROP POLICY IF EXISTS "profiles_self_insert" ON public.profiles;
CREATE POLICY "profiles_self_insert" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = (select auth.uid()) AND role = 'student');

-- Materials: drop permissive pre-005 policies; add global school-wide parent read policy
-- so published/approved materials with class_id IS NULL remain visible in StudentDashboard
DROP POLICY IF EXISTS "Admins and teachers can manage materials" ON public.materials;
DROP POLICY IF EXISTS "Teachers and admins can manage materials" ON public.materials;
DROP POLICY IF EXISTS "Anyone logged in can view materials" ON public.materials;
DROP POLICY IF EXISTS "Materials readable by authenticated users" ON public.materials;

DROP POLICY IF EXISTS "materials_parent_global_select" ON public.materials;
CREATE POLICY "materials_parent_global_select" ON public.materials
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND is_published = true
    AND coalesce(to_jsonb(materials)->>'status', 'approved') = 'approved'
    AND NOT public.is_legacy_material_hack_title(title)
    AND class_id IS NULL
  );

-- Announcements: drop wide-open pre-005 policies (keep 046 announcements_admin_all / teacher_own / parent_select)
DROP POLICY IF EXISTS "Teachers and admins can manage announcements" ON public.announcements;
DROP POLICY IF EXISTS "Anyone logged in can view announcements" ON public.announcements;

-- Child Development Centers: drop stale pre-005 policies (keep cdcs_auth_select / cdcs_admin_all; anon uses list_public_cdcs())
DROP POLICY IF EXISTS "cdcs_admin_write" ON public.child_development_centers;
DROP POLICY IF EXISTS "CDCs readable by all" ON public.child_development_centers;
DROP POLICY IF EXISTS "cdcs_select_authenticated" ON public.child_development_centers;

-- Learners (legacy table): drop anonymous INSERT & global authenticated SELECT; keep scoped teacher/admin policies
DROP POLICY IF EXISTS "Parents and teachers can insert learner registrations" ON public.learners;
DROP POLICY IF EXISTS "Learners readable by authenticated users" ON public.learners;
DROP POLICY IF EXISTS "Teachers, admins, and owners can update learners" ON public.learners;

DROP POLICY IF EXISTS "learners_teacher_select_own_cdc" ON public.learners;
CREATE POLICY "learners_teacher_select_own_cdc" ON public.learners
  FOR SELECT TO authenticated
  USING (
    public.is_admin_or_superadmin()
    OR parent_user_id = (select auth.uid())
    OR (public.is_approved_teacher() AND cdc_id = public.current_teacher_cdc_id())
  );

DROP POLICY IF EXISTS "Teachers manage learners in their own CDC" ON public.learners;
CREATE POLICY "Teachers manage learners in their own CDC" ON public.learners
  FOR ALL TO authenticated
  USING (public.is_approved_teacher() AND cdc_id = public.current_teacher_cdc_id())
  WITH CHECK (public.is_approved_teacher() AND cdc_id = public.current_teacher_cdc_id());

DROP POLICY IF EXISTS "learners_admin_all" ON public.learners;
CREATE POLICY "learners_admin_all" ON public.learners
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

-- Tighten submission_feedback_insert (012:141) so only submission participants/teachers/admins can insert
DROP POLICY IF EXISTS "submission_feedback_insert" ON public.submission_feedback;
CREATE POLICY "submission_feedback_insert" ON public.submission_feedback
  FOR INSERT TO authenticated
  WITH CHECK (
    author_id = (select auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.submissions s
      WHERE s.id = submission_feedback.submission_id
        AND (
          public.is_admin_or_superadmin()
          OR s.submitted_by = (select auth.uid())
          OR public.is_confirmed_parent_of_student(s.student_id)
          OR EXISTS (
            SELECT 1 FROM public.assignments a
            WHERE a.id = s.assignment_id AND a.teacher_id = (select auth.uid())
          )
        )
    )
  );

-- 2. Fix storage.objects c.name shadowing bugs (007:88 & ensure 048 fix is present) + teacher-proofs limits
DROP POLICY IF EXISTS "teacher_materials_auth_read" ON storage.objects;
CREATE POLICY "teacher_materials_auth_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'teacher-materials'
    AND (
      (storage.foldername(objects.name))[1] = (select auth.uid())::text
      OR EXISTS (
        SELECT 1 FROM public.teachers t
        WHERE t.id::text = (storage.foldername(objects.name))[1]
          AND t.cdc_id = public.current_teacher_cdc_id()
      )
      OR EXISTS (
        SELECT 1 FROM public.classes c
        JOIN public.enrollments e ON e.class_id = c.id
        JOIN public.student_parents sp ON sp.student_id = e.student_id
        WHERE c.teacher_id::text = (storage.foldername(objects.name))[1]
          AND sp.parent_id = (select auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "student_submissions_teacher_read" ON storage.objects;
CREATE POLICY "student_submissions_teacher_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'student-submissions'
    AND (
      EXISTS (
        SELECT 1 FROM public.student_parents sp
        JOIN public.enrollments e ON e.student_id = sp.student_id
        JOIN public.classes c ON c.id = e.class_id
        WHERE sp.parent_id::text = (storage.foldername(objects.name))[1]
          AND c.teacher_id = (select auth.uid())
          AND e.status = 'active'
      )
      OR EXISTS (
        SELECT 1 FROM public.enrollments e
        JOIN public.classes c ON c.id = e.class_id
        WHERE e.student_id::text = (storage.foldername(objects.name))[1]
          AND c.teacher_id = (select auth.uid())
          AND e.status = 'active'
      )
      OR EXISTS (
        SELECT 1 FROM public.submissions s
        JOIN public.assignments a ON a.id = s.assignment_id
        WHERE s.submitted_by::text = (storage.foldername(objects.name))[1]
          AND a.teacher_id = (select auth.uid())
      )
    )
  );

UPDATE storage.buckets
SET
  file_size_limit = coalesce(file_size_limit, 10485760),
  allowed_mime_types = coalesce(
    allowed_mime_types,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
  )
WHERE id = 'teacher-proofs';

-- 3. Fix broken SQL functions (018:235,253 & 026:497 & 043:154) and deduplicate triggers
CREATE OR REPLACE FUNCTION public.update_learner_and_guardian(
  p_student_id uuid,
  p_first_name text,
  p_middle_name text DEFAULT NULL,
  p_last_name text DEFAULT NULL,
  p_sex text DEFAULT NULL,
  p_birthdate date DEFAULT NULL,
  p_barangay_id uuid DEFAULT NULL,
  p_cdc_id uuid DEFAULT NULL,
  p_approval_status text DEFAULT NULL,
  p_enrollment_id uuid DEFAULT NULL,
  p_enrollment_status text DEFAULT NULL,
  p_parent_id uuid DEFAULT NULL,
  p_parent_name text DEFAULT NULL,
  p_parent_phone text DEFAULT NULL,
  p_parent_address text DEFAULT NULL,
  p_parent_relationship text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, audit
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_is_admin boolean := public.is_admin_or_superadmin();
  v_is_class_teacher boolean := false;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF NOT v_is_admin THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.enrollments e
      JOIN public.classes c ON c.id = e.class_id
      WHERE e.student_id = p_student_id
        AND c.teacher_id = v_caller
    ) INTO v_is_class_teacher;

    IF NOT v_is_class_teacher THEN
      RAISE EXCEPTION 'Forbidden: Only administrators or the learner''s class teacher can update these details.';
    END IF;
  END IF;

  IF coalesce(trim(p_first_name), '') = '' OR coalesce(trim(p_last_name), '') = '' THEN
    RAISE EXCEPTION 'Learner first name and last name are required.';
  END IF;

  IF p_sex IS NOT NULL AND p_sex NOT IN ('M', 'F') THEN
    RAISE EXCEPTION 'Learner sex must be M or F.';
  END IF;

  IF p_approval_status IS NOT NULL AND p_approval_status NOT IN ('pending', 'approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid learner approval status.';
  END IF;

  UPDATE public.students
  SET
    first_name = trim(p_first_name),
    middle_name = NULLIF(trim(coalesce(p_middle_name, '')), ''),
    last_name = trim(p_last_name),
    sex = coalesce(p_sex, sex),
    birthdate = coalesce(p_birthdate, birthdate),
    barangay_id = coalesce(p_barangay_id, barangay_id),
    cdc_id = coalesce(p_cdc_id, cdc_id),
    approval_status = coalesce(p_approval_status, approval_status),
    updated_at = now()
  WHERE id = p_student_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Learner record not found.';
  END IF;

  IF p_enrollment_id IS NOT NULL AND p_enrollment_status IS NOT NULL THEN
    IF p_enrollment_status NOT IN ('active', 'transferred', 'completed', 'dropped') THEN
      RAISE EXCEPTION 'Invalid enrollment status.';
    END IF;
    UPDATE public.enrollments
    SET status = p_enrollment_status
    WHERE id = p_enrollment_id
      AND student_id = p_student_id;
  END IF;

  IF p_parent_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.student_parents
      WHERE student_id = p_student_id AND parent_id = p_parent_id
    ) THEN
      RAISE EXCEPTION 'Guardian is not linked to this learner.';
    END IF;

    IF coalesce(trim(p_parent_name), '') <> '' OR p_parent_phone IS NOT NULL THEN
      UPDATE public.profiles
      SET
        full_name = CASE WHEN coalesce(trim(p_parent_name), '') <> '' THEN trim(p_parent_name) ELSE full_name END,
        phone_number = CASE WHEN p_parent_phone IS NOT NULL THEN NULLIF(trim(p_parent_phone), '') ELSE phone_number END,
        contact_number = CASE WHEN p_parent_phone IS NOT NULL THEN NULLIF(trim(p_parent_phone), '') ELSE contact_number END,
        updated_at = now()
      WHERE id = p_parent_id
        AND role IN ('student', 'parent');
    END IF;

    INSERT INTO public.parents (id, address, updated_at)
    VALUES (p_parent_id, NULLIF(trim(coalesce(p_parent_address, '')), ''), now())
    ON CONFLICT (id) DO UPDATE
    SET
      address = NULLIF(trim(coalesce(p_parent_address, '')), ''),
      updated_at = now();

    IF coalesce(trim(p_parent_relationship), '') <> '' THEN
      UPDATE public.student_parents
      SET relationship = trim(p_parent_relationship)
      WHERE student_id = p_student_id
        AND parent_id = p_parent_id;
    END IF;
  END IF;

  INSERT INTO audit.logs (actor_uid, actor_role, table_name, op, event_type, metadata)
  VALUES (
    v_caller,
    CASE WHEN v_is_admin THEN 'admin' ELSE 'teacher' END,
    'students',
    'UPDATE',
    'learner_profile_updated',
    jsonb_build_object(
      'record_id', p_student_id,
      'student_id', p_student_id,
      'parent_id', p_parent_id,
      'cdc_id', p_cdc_id,
      'enrollment_status', p_enrollment_status
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_report_generated()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid;
BEGIN
  FOR v_admin_id IN
    SELECT id FROM public.profiles WHERE role = 'admin' AND coalesce(is_active, true) = true
  LOOP
    PERFORM public.create_notification(
      v_admin_id,
      'report_generated',
      'Report Generated: ' || coalesce(NEW.title, NEW.report_type, 'Report'),
      'A ' || upper(coalesce(NEW.format, 'PDF')) || ' report is ready in Reports.',
      '/admin/reports'
    );
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_material_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_id uuid;
  v_teacher_name text;
  v_class_name text;
BEGIN
  IF NEW.class_id IS NULL
     OR coalesce(NEW.is_published, true) = false
     OR public.is_legacy_material_hack_title(NEW.title) THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(p.full_name, 'Your teacher') INTO v_teacher_name
  FROM public.profiles p WHERE p.id = coalesce(NEW.teacher_id, NEW.created_by);

  SELECT coalesce(c.name, 'Class') INTO v_class_name
  FROM public.classes c WHERE c.id = NEW.class_id;

  FOR v_parent_id IN
    SELECT parent_id FROM public.get_active_class_parent_ids(NEW.class_id)
  LOOP
    PERFORM public.create_notification(
      v_parent_id,
      'material_uploaded',
      'New Learning Material: ' || coalesce(NEW.title, 'Resource'),
      v_teacher_name || ' shared a resource in ' || v_class_name || '.',
      '/parent/resources'
    );
    PERFORM public.enqueue_notification_email(
      v_parent_id,
      'material_uploaded',
      'class_updates',
      NEW.class_id,
      v_class_name,
      v_teacher_name,
      coalesce(NEW.title, 'Learning Material'),
      '/parent/resources',
      'material:' || NEW.id::text || ':' || v_parent_id::text
    );
  END LOOP;
  RETURN NEW;
END;
$$;

-- Deduplicate legacy triggers superseded by 026 / 043 / 046
DROP TRIGGER IF EXISTS trg_notify_student_approval ON public.students;
DROP TRIGGER IF EXISTS trg_notify_material_published ON public.materials;
DROP TRIGGER IF EXISTS trg_notify_announcement_posted ON public.announcements;

-- 4. Revoke unintended PUBLIC / anon EXECUTE grants caused by Supabase default schema privileges
REVOKE ALL ON FUNCTION public.admin_remove_or_archive_topic_skill(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_remove_or_archive_topic_skill(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.assign_topic_to_class(uuid, uuid, text, text, text, timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_topic_to_class(uuid, uuid, text, text, text, timestamptz, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.submit_child_activity(uuid, uuid, text, text, text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_child_activity(uuid, uuid, text, text, text, text, bigint) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.review_submission_and_rate(uuid, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_submission_and_rate(uuid, jsonb, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.ask_submission_redo(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ask_submission_redo(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_child_progress_overview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_child_progress_overview(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_teacher_class_progress_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_teacher_class_progress_summary() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_admin_progress_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_progress_summary() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.cancel_pending_child_link(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_pending_child_link(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.update_pending_child_name(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_pending_child_name(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.update_learner_and_guardian(uuid, text, text, text, text, date, uuid, uuid, text, uuid, text, uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_learner_and_guardian(uuid, text, text, text, text, date, uuid, uuid, text, uuid, text, uuid, text, text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.confirmed_student_ids_for_parent() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirmed_student_ids_for_parent() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.confirmed_class_ids_for_parent() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirmed_class_ids_for_parent() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_confirmed_parent_of_student(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_confirmed_parent_of_student(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_class_teacher_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_class_teacher_owner(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_teacher_assigned_curriculum(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_teacher_assigned_curriculum(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_teacher_of_student_or_cdc(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_teacher_of_student_or_cdc(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_notification(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_notification(uuid, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.archive_old_notifications(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_old_notifications(integer) TO service_role;

REVOKE ALL ON FUNCTION public.get_active_class_parent_ids(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_active_class_parent_ids(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.generate_teacher_reg_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_teacher_reg_code(text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
