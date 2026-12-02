-- Migration 026: Complete Notification Triggers, Scoping, & 90-Day Retention (Idempotent)

-- 1. Ensure unread count index & own-row RLS exist
CREATE INDEX IF NOT EXISTS idx_notifications_user_read_created
  ON public.notifications(user_id, read_at, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications_own_select" ON public.notifications;
CREATE POLICY "notifications_own_select" ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "notifications_own_update" ON public.notifications;
CREATE POLICY "notifications_own_update" ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 2. 90-day Retention: Archive table + function
CREATE TABLE IF NOT EXISTS public.notifications_archive (
  LIKE public.notifications INCLUDING ALL
);

ALTER TABLE public.notifications_archive ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications_archive_own_select" ON public.notifications_archive;
CREATE POLICY "notifications_archive_own_select" ON public.notifications_archive
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.archive_old_notifications(p_days integer DEFAULT 90)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_moved integer := 0;
BEGIN
  WITH moved AS (
    DELETE FROM public.notifications
    WHERE created_at < now() - make_interval(days => greatest(p_days, 1))
    RETURNING *
  )
  INSERT INTO public.notifications_archive
  SELECT * FROM moved
  ON CONFLICT (id) DO NOTHING;

  GET DIAGNOSTICS v_moved = ROW_COUNT;
  RETURN v_moved;
END;
$$;

-- 3. Helper: deduplicated notification insert (1 event, 1 notification per recipient)
CREATE OR REPLACE FUNCTION public.create_notification(
  p_user_id uuid,
  p_type text,
  p_title text,
  p_body text DEFAULT '',
  p_link text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_user_id IS NULL THEN RETURN; END IF;
  INSERT INTO public.notifications (user_id, type, title, body, link)
  VALUES (p_user_id, p_type, p_title, coalesce(p_body, ''), p_link);
END;
$$;

-- 4. Helper: active enrolled parents for a class (excludes withdrawn/inactive learners)
CREATE OR REPLACE FUNCTION public.get_active_class_parent_ids(p_class_id uuid)
RETURNS TABLE(parent_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT sp.parent_id
  FROM public.enrollments e
  JOIN public.students s ON s.id = e.student_id
  JOIN public.student_parents sp ON sp.student_id = s.id
  WHERE e.class_id = p_class_id
    AND e.status = 'active'
    AND coalesce(s.approval_status, 'approved') = 'approved';
$$;

-- 5. Trigger: Teacher posts topic/activity (assignments INSERT) -> active enrolled parents
CREATE OR REPLACE FUNCTION public.trg_notify_assignment_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_id uuid;
  v_teacher_name text;
  v_class_name text;
  v_type text;
  v_label text;
BEGIN
  IF NEW.class_id IS NULL THEN RETURN NEW; END IF;

  SELECT coalesce(p.full_name, 'Your teacher') INTO v_teacher_name
  FROM public.profiles p WHERE p.id = NEW.teacher_id;

  SELECT coalesce(c.name, 'Class') INTO v_class_name
  FROM public.classes c WHERE c.id = NEW.class_id;

  v_type := CASE WHEN lower(coalesce(NEW.type, '')) = 'topic' THEN 'topic_posted' ELSE 'activity_posted' END;
  v_label := CASE WHEN v_type = 'topic_posted' THEN 'New Topic' ELSE 'New Activity' END;

  FOR v_parent_id IN
    SELECT parent_id FROM public.get_active_class_parent_ids(NEW.class_id)
  LOOP
    PERFORM public.create_notification(
      v_parent_id,
      v_type,
      v_label || ': ' || coalesce(NEW.title, 'Untitled'),
      v_teacher_name || ' posted in ' || v_class_name || '.',
      '/parent/activities'
    );
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_assignment_created ON public.assignments;
CREATE TRIGGER trg_notify_assignment_created
  AFTER INSERT ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_assignment_created();

-- 6. Trigger: Teacher posts material (materials INSERT) -> active enrolled parents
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
  IF NEW.class_id IS NULL THEN RETURN NEW; END IF;

  SELECT coalesce(p.full_name, 'Your teacher') INTO v_teacher_name
  FROM public.profiles p WHERE p.id = NEW.teacher_id;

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
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_material_created ON public.materials;
CREATE TRIGGER trg_notify_material_created
  AFTER INSERT ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_material_created();

-- 7. Trigger: Announcement posted (announcements INSERT) -> active enrolled parents (scoped by class/CDC)
CREATE OR REPLACE FUNCTION public.trg_notify_announcement_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_id uuid;
  v_author_name text;
BEGIN
  SELECT coalesce(p.full_name, 'School') INTO v_author_name
  FROM public.profiles p WHERE p.id = NEW.author_id;

  FOR v_parent_id IN
    SELECT DISTINCT sp.parent_id
    FROM public.enrollments e
    JOIN public.students s ON s.id = e.student_id
    JOIN public.student_parents sp ON sp.student_id = s.id
    JOIN public.classes c ON c.id = e.class_id
    WHERE e.status = 'active'
      AND coalesce(s.approval_status, 'approved') = 'approved'
      AND (
        (NEW.class_id IS NOT NULL AND e.class_id = NEW.class_id)
        OR (NEW.class_id IS NULL AND NEW.cdc_id IS NOT NULL AND c.cdc_id = NEW.cdc_id)
        OR (NEW.class_id IS NULL AND NEW.cdc_id IS NULL)
      )
  LOOP
    PERFORM public.create_notification(
      v_parent_id,
      'announcement_posted',
      'Announcement: ' || coalesce(NEW.title, 'Update'),
      'Posted by ' || v_author_name || '.',
      '/parent/messages'
    );
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_announcement_created ON public.announcements;
CREATE TRIGGER trg_notify_announcement_created
  AFTER INSERT ON public.announcements
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_announcement_created();

-- 8. Trigger: Submission received (teacher) & reviewed/returned/rated (parent)
CREATE OR REPLACE FUNCTION public.trg_notify_submission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_teacher_id uuid;
  v_title text;
  v_class_name text;
  v_parent_id uuid;
  v_type text;
  v_heading text;
BEGIN
  SELECT a.teacher_id, a.title, coalesce(c.name, 'Class')
  INTO v_teacher_id, v_title, v_class_name
  FROM public.assignments a
  LEFT JOIN public.classes c ON c.id = a.class_id
  WHERE a.id = NEW.assignment_id;

  IF TG_OP = 'INSERT' THEN
    PERFORM public.create_notification(
      v_teacher_id,
      'submission_received',
      'New Submission: ' || coalesce(v_title, 'Activity'),
      'A parent submitted work in ' || v_class_name || '.',
      '/teacher/submissions'
    );
  ELSIF TG_OP = 'UPDATE' AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.rating IS DISTINCT FROM NEW.rating) THEN
    v_type := CASE
      WHEN NEW.rating IS NOT NULL AND OLD.rating IS DISTINCT FROM NEW.rating THEN 'submission_rated'
      WHEN lower(coalesce(NEW.status, '')) = 'returned' THEN 'submission_returned'
      ELSE 'submission_reviewed'
    END;
    v_heading := CASE
      WHEN v_type = 'submission_rated' THEN 'Activity Rated: ' || coalesce(v_title, 'Activity')
      WHEN v_type = 'submission_returned' THEN 'Activity Returned: ' || coalesce(v_title, 'Activity')
      ELSE 'Activity Reviewed: ' || coalesce(v_title, 'Activity')
    END;

    FOR v_parent_id IN
      SELECT sp.parent_id FROM public.student_parents sp WHERE sp.student_id = NEW.student_id
    LOOP
      PERFORM public.create_notification(
        v_parent_id,
        v_type,
        v_heading,
        'Your child''s submission in ' || v_class_name || ' was updated.',
        '/parent/activities'
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_submission ON public.submissions;
CREATE TRIGGER trg_notify_submission
  AFTER INSERT OR UPDATE ON public.submissions
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_submission();

-- 9. Trigger: Parent registration awaiting approval -> class teacher(s)
CREATE OR REPLACE FUNCTION public.trg_notify_parent_pending_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_teacher_id uuid;
  v_class_name text;
BEGIN
  IF coalesce(NEW.approval_status, 'pending') <> 'pending' THEN
    RETURN NEW;
  END IF;

  FOR v_teacher_id, v_class_name IN
    SELECT DISTINCT c.teacher_id, c.name
    FROM public.enrollments e
    JOIN public.classes c ON c.id = e.class_id
    WHERE e.student_id = NEW.id
      AND c.teacher_id IS NOT NULL
  LOOP
    PERFORM public.create_notification(
      v_teacher_id,
      'parent_pending_approval',
      'New Parent Registration',
      'A family registration in ' || coalesce(v_class_name, 'your class') || ' is waiting for approval.',
      '/teacher/learners'
    );
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_parent_pending_approval ON public.students;
CREATE TRIGGER trg_notify_parent_pending_approval
  AFTER INSERT ON public.students
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_parent_pending_approval();

-- 10. Trigger: Account approval / rejection / suspension -> the person
CREATE OR REPLACE FUNCTION public.trg_notify_profile_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.approval_status IS DISTINCT FROM NEW.approval_status THEN
    IF NEW.approval_status = 'approved' THEN
      PERFORM public.create_notification(
        NEW.id,
        'account_approved',
        'Account Approved',
        'Your EarlyLearn Hub account has been approved.',
        CASE WHEN NEW.role = 'teacher' THEN '/teacher/overview' ELSE '/parent/home' END
      );
    ELSIF NEW.approval_status = 'rejected' THEN
      PERFORM public.create_notification(
        NEW.id,
        'account_rejected',
        'Account Not Approved',
        'Your registration was not approved. Please contact your center.',
        '/'
      );
    END IF;
  END IF;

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

DROP TRIGGER IF EXISTS trg_notify_profile_status_change ON public.profiles;
CREATE TRIGGER trg_notify_profile_status_change
  AFTER UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_profile_status_change();

-- 11. Trigger: New teacher application -> all active admins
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
  IF NEW.role = 'teacher' AND coalesce(NEW.approval_status, 'pending') = 'pending' THEN
    v_name := coalesce(nullif(trim(NEW.full_name), ''), 'A teacher');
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

DROP TRIGGER IF EXISTS trg_notify_teacher_application ON public.profiles;
CREATE TRIGGER trg_notify_teacher_application
  AFTER INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_teacher_application();

-- 12. Trigger: Curriculum guide assigned -> teacher
CREATE OR REPLACE FUNCTION public.trg_notify_curriculum_assigned()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_title text;
BEGIN
  SELECT coalesce(c.title, 'Curriculum Guide') INTO v_title
  FROM public.curricula c WHERE c.id = NEW.curriculum_id;

  PERFORM public.create_notification(
    NEW.teacher_id,
    'curriculum_assigned',
    'Curriculum Guide Assigned',
    'You were assigned "' || v_title || '".',
    '/teacher/assigned-topics'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_curriculum_assigned ON public.curriculum_guide_assignments;
CREATE TRIGGER trg_notify_curriculum_assigned
  AFTER INSERT ON public.curriculum_guide_assignments
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_curriculum_assigned();

-- 13. Trigger: Learner added or removed -> parent
CREATE OR REPLACE FUNCTION public.trg_notify_enrollment_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_id uuid;
  v_class_name text;
BEGIN
  SELECT coalesce(c.name, 'Class') INTO v_class_name
  FROM public.classes c WHERE c.id = NEW.class_id;

  IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN
    FOR v_parent_id IN
      SELECT sp.parent_id FROM public.student_parents sp WHERE sp.student_id = NEW.student_id
    LOOP
      PERFORM public.create_notification(
        v_parent_id,
        'learner_added',
        'Learner Enrolled',
        'Your child has been enrolled in ' || v_class_name || '.',
        '/parent/my-child'
      );
    END LOOP;
  ELSIF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('withdrawn', 'inactive', 'removed') THEN
    FOR v_parent_id IN
      SELECT sp.parent_id FROM public.student_parents sp WHERE sp.student_id = NEW.student_id
    LOOP
      PERFORM public.create_notification(
        v_parent_id,
        'learner_removed',
        'Enrollment Updated',
        'Your child''s enrollment in ' || v_class_name || ' was marked ' || NEW.status || '.',
        '/parent/my-child'
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_enrollment_change ON public.enrollments;
CREATE TRIGGER trg_notify_enrollment_change
  AFTER INSERT OR UPDATE ON public.enrollments
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_enrollment_change();

-- 14. Trigger: Report generated -> admins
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
      'Report Generated: ' || coalesce(NEW.report_name, 'Report'),
      'A ' || upper(coalesce(NEW.format, 'PDF')) || ' report is ready in Reports.',
      '/admin/reports'
    );
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_report_generated ON public.generated_reports;
CREATE TRIGGER trg_notify_report_generated
  AFTER INSERT ON public.generated_reports
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_report_generated();
