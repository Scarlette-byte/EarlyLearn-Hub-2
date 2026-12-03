-- Migration 043: Restore non-blocking `enqueue_notification_email` calls across all key
-- notification triggers (which were overwritten without email enqueueing in Migration 026),
-- and make `enqueue_notification_email` strictly fail-safe so primary actions never fail.

-- 1. Make `enqueue_notification_email` fail-safe (best-effort)
CREATE OR REPLACE FUNCTION public.enqueue_notification_email(
  p_user_id uuid,
  p_event_type text,
  p_category text,
  p_class_id uuid DEFAULT NULL,
  p_class_name text DEFAULT NULL,
  p_teacher_name text DEFAULT NULL,
  p_item_title text DEFAULT NULL,
  p_action_link text DEFAULT '/parent/home',
  p_idempotency_key text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings record;
  v_pref_enabled boolean;
  v_bucket bigint;
  v_digest_key text;
  v_idem text;
  v_priority integer;
BEGIN
  IF p_user_id IS NULL THEN RETURN; END IF;

  SELECT notification_email, email_verified_at, prefs, unsubscribed_all_at, delivery_status
  INTO v_settings
  FROM public.user_notification_settings
  WHERE user_id = p_user_id;

  IF NOT FOUND THEN RETURN; END IF;
  IF v_settings.notification_email IS NULL OR v_settings.email_verified_at IS NULL THEN RETURN; END IF;
  IF lower(v_settings.notification_email) LIKE '%@earlylearn.ph' THEN RETURN; END IF;
  IF v_settings.unsubscribed_all_at IS NOT NULL THEN RETURN; END IF;
  IF coalesce(v_settings.delivery_status, 'active') <> 'active' THEN RETURN; END IF;

  v_pref_enabled := coalesce((v_settings.prefs ->> p_category)::boolean, true);
  IF NOT v_pref_enabled THEN RETURN; END IF;

  v_priority := CASE
    WHEN p_category = 'announcements' THEN 10
    WHEN p_category = 'submissions_and_approvals' THEN 20
    ELSE 50
  END;

  v_bucket := floor(extract(epoch FROM now()) / 900)::bigint;
  v_digest_key := p_user_id::text || ':' || coalesce(p_class_id::text, 'general') || ':' || p_category || ':' || v_bucket::text;
  v_idem := coalesce(
    p_idempotency_key,
    p_event_type || ':' || p_user_id::text || ':' || coalesce(p_class_id::text, 'none') || ':' || md5(coalesce(p_item_title, '')) || ':' || v_bucket::text
  );

  INSERT INTO public.email_outbox (
    user_id,
    recipient_email_masked,
    event_type,
    category,
    class_id,
    class_name,
    teacher_name,
    item_title,
    action_link,
    digest_window_key,
    idempotency_key,
    priority,
    status
  )
  VALUES (
    p_user_id,
    public.mask_email(v_settings.notification_email),
    p_event_type,
    p_category,
    p_class_id,
    p_class_name,
    p_teacher_name,
    p_item_title,
    p_action_link,
    v_digest_key,
    v_idem,
    v_priority,
    'queued'
  )
  ON CONFLICT (idempotency_key) DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  -- Best-effort only: never block in-app notifications or primary writes
  NULL;
END;
$$;

-- 2. Assignment created -> in-app + email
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
      'assignment_created',
      'New Activity: ' || coalesce(NEW.title, 'Activity'),
      v_teacher_name || ' posted an activity in ' || v_class_name || '.',
      '/parent/activities'
    );
    PERFORM public.enqueue_notification_email(
      v_parent_id,
      'assignment_created',
      'class_updates',
      NEW.class_id,
      v_class_name,
      v_teacher_name,
      coalesce(NEW.title, 'New Activity'),
      '/parent/activities',
      'assignment:' || NEW.id::text || ':' || v_parent_id::text
    );
  END LOOP;
  RETURN NEW;
END;
$$;

-- 3. Material uploaded -> in-app + email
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

-- 4. Announcement posted -> in-app + email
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
    PERFORM public.enqueue_notification_email(
      v_parent_id,
      'announcement_posted',
      'announcements',
      NEW.class_id,
      NULL,
      v_author_name,
      coalesce(NEW.title, 'Announcement'),
      '/parent/messages',
      'announcement:' || NEW.id::text || ':' || v_parent_id::text
    );
  END LOOP;
  RETURN NEW;
END;
$$;

-- 5. Child link confirmed / rejected (students UPDATE) -> in-app + privacy-safe email
CREATE OR REPLACE FUNCTION public.trg_notify_student_link_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_id uuid;
BEGIN
  IF OLD.approval_status IS DISTINCT FROM NEW.approval_status
     AND NEW.approval_status IN ('approved', 'rejected') THEN
    FOR v_parent_id IN
      SELECT sp.parent_id FROM public.student_parents sp WHERE sp.student_id = NEW.id
    LOOP
      PERFORM public.create_notification(
        v_parent_id,
        'enrollment_' || NEW.approval_status,
        CASE WHEN NEW.approval_status = 'approved' THEN 'Child Link Confirmed' ELSE 'Child Link Not Confirmed' END,
        CASE WHEN NEW.approval_status = 'approved'
          THEN 'Your teacher confirmed your child link request. Your child''s dashboard is now unlocked.'
          ELSE 'Your child link request was not confirmed. Please open your dashboard to review or try another code.'
        END,
        '/parent/home'
      );
      -- Privacy-safe: omit child's full name from email
      PERFORM public.enqueue_notification_email(
        v_parent_id,
        'enrollment_' || NEW.approval_status,
        'submissions_and_approvals',
        NULL,
        NULL,
        NULL,
        'Child Link Status Update',
        '/parent/home',
        'student_approval:' || NEW.id::text || ':' || NEW.approval_status || ':' || v_parent_id::text
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_student_link_decision ON public.students;
CREATE TRIGGER trg_notify_student_link_decision
  AFTER UPDATE ON public.students
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_student_link_decision();

-- 6. New teacher application -> in-app + email to active admins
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
      PERFORM public.enqueue_notification_email(
        v_admin_id,
        'teacher_application',
        'submissions_and_approvals',
        NULL,
        NULL,
        v_name,
        'New Teacher Application',
        '/admin/users/teachers',
        'teacher_app:' || NEW.id::text || ':' || v_admin_id::text
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;
