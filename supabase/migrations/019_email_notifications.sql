-- Migration 019: Email Notifications, Outbox Queue, Preferences & Missing In-App Triggers (Idempotent)

-- ============================================================
-- 1. User Notification Email & Preferences (Private: own row & admin SELECT)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.user_notification_settings (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  notification_email text,
  email_verified_at timestamptz,
  verification_token_hash text,
  verification_expires_at timestamptz,
  prefs jsonb NOT NULL DEFAULT '{"class_updates": true, "announcements": true, "submissions_and_approvals": true}'::jsonb,
  unsubscribed_all_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uns_no_synthetic_email_chk
    CHECK (notification_email IS NULL OR lower(notification_email) NOT LIKE '%@earlylearn.ph')
);

ALTER TABLE public.user_notification_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "uns_own_select" ON public.user_notification_settings;
CREATE POLICY "uns_own_select" ON public.user_notification_settings
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "uns_own_insert" ON public.user_notification_settings;
CREATE POLICY "uns_own_insert" ON public.user_notification_settings
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "uns_own_update" ON public.user_notification_settings;
CREATE POLICY "uns_own_update" ON public.user_notification_settings
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "uns_admin_select" ON public.user_notification_settings;
CREATE POLICY "uns_admin_select" ON public.user_notification_settings
  FOR SELECT TO authenticated
  USING (public.is_admin_or_superadmin());

-- Guard: prevent client-side self-verification if notification_email changes
CREATE OR REPLACE FUNCTION public.guard_notification_settings_verification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin_or_superadmin() THEN
    IF TG_OP = 'INSERT' THEN
      NEW.email_verified_at := NULL;
    ELSIF TG_OP = 'UPDATE' AND NEW.notification_email IS DISTINCT FROM OLD.notification_email THEN
      NEW.email_verified_at := NULL;
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_notification_settings ON public.user_notification_settings;
CREATE TRIGGER trg_guard_notification_settings
  BEFORE INSERT OR UPDATE ON public.user_notification_settings
  FOR EACH ROW EXECUTE FUNCTION public.guard_notification_settings_verification();

-- ============================================================
-- 2. Email Outbox / Queue (No raw message bodies or child PII)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipient_email_masked text,
  event_type text NOT NULL,
  category text NOT NULL CHECK (category IN ('class_updates', 'announcements', 'submissions_and_approvals')),
  class_id uuid REFERENCES public.classes(id) ON DELETE SET NULL,
  class_name text,
  teacher_name text,
  item_title text,
  action_link text,
  digest_window_key text,
  idempotency_key text UNIQUE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'sent', 'failed', 'dead_letter', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  provider text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_email_outbox_due ON public.email_outbox(status, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_email_outbox_created ON public.email_outbox(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_outbox_user_sent ON public.email_outbox(user_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_outbox_class_sent ON public.email_outbox(class_id, sent_at DESC);

ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "email_outbox_admin_select" ON public.email_outbox;
CREATE POLICY "email_outbox_admin_select" ON public.email_outbox
  FOR SELECT TO authenticated
  USING (public.is_admin_or_superadmin());

-- ============================================================
-- 3. Helpers: Mask Email & Enqueue Notification Email
-- ============================================================
CREATE OR REPLACE FUNCTION public.mask_email(p_email text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_parts text[];
  v_local text;
  v_domain text;
BEGIN
  IF p_email IS NULL OR position('@' IN p_email) = 0 THEN
    RETURN NULL;
  END IF;
  v_parts := string_to_array(lower(trim(p_email)), '@');
  v_local := v_parts[1];
  v_domain := v_parts[2];
  IF length(v_local) <= 1 THEN
    RETURN '*@' || v_domain;
  END IF;
  RETURN left(v_local, 1) || '***@' || v_domain;
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_notification_email(
  p_user_id uuid,
  p_event_type text,
  p_category text,
  p_class_id uuid DEFAULT NULL,
  p_class_name text DEFAULT NULL,
  p_teacher_name text DEFAULT NULL,
  p_item_title text DEFAULT NULL,
  p_action_link text DEFAULT '/student-dashboard',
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
BEGIN
  IF p_user_id IS NULL THEN RETURN; END IF;

  SELECT notification_email, email_verified_at, prefs, unsubscribed_all_at
  INTO v_settings
  FROM public.user_notification_settings
  WHERE user_id = p_user_id;

  IF NOT FOUND THEN RETURN; END IF;
  IF v_settings.notification_email IS NULL OR v_settings.email_verified_at IS NULL THEN RETURN; END IF;
  IF lower(v_settings.notification_email) LIKE '%@earlylearn.ph' THEN RETURN; END IF;
  IF v_settings.unsubscribed_all_at IS NOT NULL THEN RETURN; END IF;

  v_pref_enabled := coalesce((v_settings.prefs ->> p_category)::boolean, true);
  IF NOT v_pref_enabled THEN RETURN; END IF;

  -- 15-minute (900s) digest bucket per user + class + category
  v_bucket := floor(extract(epoch FROM now()) / 900)::bigint;
  v_digest_key := p_user_id::text || ':' || coalesce(p_class_id::text, 'general') || ':' || p_category || ':' || v_bucket::text;
  v_idem := coalesce(p_idempotency_key, p_event_type || ':' || p_user_id::text || ':' || coalesce(p_class_id::text, 'none') || ':' || md5(coalesce(p_item_title, '')) || ':' || v_bucket::text);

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
    'queued'
  )
  ON CONFLICT (idempotency_key) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_notification_email(uuid, text, text, uuid, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_notification_email(uuid, text, text, uuid, text, text, text, text, text) TO service_role;

-- ============================================================
-- 4. Fix Missing In-App Triggers + Enqueue Email in Same Tx
-- ============================================================

-- 4a. Assignments (teacher posts topic/lecture/activity -> notify actively enrolled parents)
CREATE OR REPLACE FUNCTION public.trg_notify_assignment_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_class_name text;
  v_teacher_name text;
  v_parent_id uuid;
BEGIN
  SELECT c.name, p.full_name
  INTO v_class_name, v_teacher_name
  FROM public.classes c
  LEFT JOIN public.profiles p ON p.id = NEW.teacher_id
  WHERE c.id = NEW.class_id;

  FOR v_parent_id IN
    SELECT DISTINCT sp.parent_id
    FROM public.enrollments e
    JOIN public.students s ON s.id = e.student_id
    JOIN public.student_parents sp ON sp.student_id = s.id
    WHERE e.class_id = NEW.class_id
      AND e.status = 'active'
      AND s.approval_status = 'approved'
  LOOP
    PERFORM public.create_notification(
      v_parent_id,
      'assignment_created',
      'New Class Activity Posted',
      coalesce(v_teacher_name, 'Your child''s teacher') || ' posted "' || coalesce(NEW.title, 'a new activity') || '".',
      '/student-dashboard'
    );

    PERFORM public.enqueue_notification_email(
      v_parent_id,
      'assignment_created',
      'class_updates',
      NEW.class_id,
      v_class_name,
      v_teacher_name,
      NEW.title,
      '/student-dashboard',
      'assignment:' || NEW.id::text || ':' || v_parent_id::text
    );
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_assignment_created ON public.assignments;
CREATE TRIGGER trg_notify_assignment_created
  AFTER INSERT ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_assignment_created();

-- 4b. Materials (teacher publishes material -> notify actively enrolled parents)
CREATE OR REPLACE FUNCTION public.trg_notify_material_published()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_teacher_name text;
  v_rec record;
BEGIN
  IF NEW.is_published IS DISTINCT FROM true THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.is_published = true THEN
    RETURN NEW;
  END IF;
  -- Skip internal metadata/sync records
  IF coalesce(NEW.title, '') LIKE '[%' THEN
    RETURN NEW;
  END IF;

  SELECT full_name INTO v_teacher_name FROM public.profiles WHERE id = NEW.teacher_id;

  FOR v_rec IN
    SELECT DISTINCT sp.parent_id, c.id AS class_id, c.name AS class_name
    FROM public.classes c
    JOIN public.enrollments e ON e.class_id = c.id AND e.status = 'active'
    JOIN public.students s ON s.id = e.student_id AND s.approval_status = 'approved'
    JOIN public.student_parents sp ON sp.student_id = s.id
    WHERE (NEW.class_id IS NOT NULL AND c.id = NEW.class_id)
       OR (NEW.class_id IS NULL AND c.teacher_id = NEW.teacher_id AND c.is_active = true)
  LOOP
    PERFORM public.create_notification(
      v_rec.parent_id,
      'material_uploaded',
      'New Learning Material Uploaded',
      coalesce(v_teacher_name, 'Your child''s teacher') || ' uploaded "' || coalesce(NEW.title, 'new learning material') || '".',
      '/student-dashboard'
    );

    PERFORM public.enqueue_notification_email(
      v_rec.parent_id,
      'material_uploaded',
      'class_updates',
      v_rec.class_id,
      v_rec.class_name,
      v_teacher_name,
      NEW.title,
      '/student-dashboard',
      'material:' || NEW.id::text || ':' || v_rec.parent_id::text
    );
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_material_published ON public.materials;
CREATE TRIGGER trg_notify_material_published
  AFTER INSERT OR UPDATE ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_material_published();

-- 4c. Announcements (teacher or MSWDO -> notify class parents, and teachers for MSWDO announcements)
CREATE OR REPLACE FUNCTION public.trg_notify_announcement_posted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_author_name text;
  v_author_role text;
  v_class_name text;
  v_rec record;
  v_teacher_id uuid;
BEGIN
  SELECT full_name, role INTO v_author_name, v_author_role
  FROM public.profiles WHERE id = NEW.author_id;

  IF NEW.class_id IS NOT NULL THEN
    SELECT name INTO v_class_name FROM public.classes WHERE id = NEW.class_id;
    FOR v_rec IN
      SELECT DISTINCT sp.parent_id
      FROM public.enrollments e
      JOIN public.students s ON s.id = e.student_id AND s.approval_status = 'approved'
      JOIN public.student_parents sp ON sp.student_id = s.id
      WHERE e.class_id = NEW.class_id AND e.status = 'active'
    LOOP
      PERFORM public.create_notification(
        v_rec.parent_id,
        'announcement_posted',
        'New Class Announcement',
        coalesce(NEW.title, 'New announcement from your child''s teacher'),
        '/student-dashboard'
      );
      PERFORM public.enqueue_notification_email(
        v_rec.parent_id,
        'announcement_posted',
        'announcements',
        NEW.class_id,
        v_class_name,
        v_author_name,
        NEW.title,
        '/student-dashboard',
        'announcement:' || NEW.id::text || ':' || v_rec.parent_id::text
      );
    END LOOP;
  ELSE
    -- CDC-wide or Municipal MSWDO announcement: notify approved teachers + active parents in scope
    FOR v_teacher_id IN
      SELECT t.id FROM public.teachers t
      WHERE t.status = 'approved'
        AND (NEW.cdc_id IS NULL OR t.cdc_id = NEW.cdc_id)
    LOOP
      PERFORM public.create_notification(
        v_teacher_id,
        'announcement_posted',
        'MSWDO Announcement',
        coalesce(NEW.title, 'New MSWDO announcement'),
        '/teacher-dashboard'
      );
      PERFORM public.enqueue_notification_email(
        v_teacher_id,
        'announcement_posted',
        'announcements',
        NULL,
        NULL,
        coalesce(v_author_name, 'MSWDO Manolo Fortich'),
        NEW.title,
        '/teacher-dashboard',
        'announcement:' || NEW.id::text || ':' || v_teacher_id::text
      );
    END LOOP;

    FOR v_rec IN
      SELECT DISTINCT sp.parent_id, c.id AS class_id, c.name AS class_name
      FROM public.enrollments e
      JOIN public.classes c ON c.id = e.class_id
      JOIN public.students s ON s.id = e.student_id AND s.approval_status = 'approved'
      JOIN public.student_parents sp ON sp.student_id = s.id
      WHERE e.status = 'active'
        AND (NEW.cdc_id IS NULL OR c.cdc_id = NEW.cdc_id)
    LOOP
      PERFORM public.create_notification(
        v_rec.parent_id,
        'announcement_posted',
        'MSWDO Announcement',
        coalesce(NEW.title, 'New MSWDO announcement'),
        '/student-dashboard'
      );
      PERFORM public.enqueue_notification_email(
        v_rec.parent_id,
        'announcement_posted',
        'announcements',
        v_rec.class_id,
        v_rec.class_name,
        coalesce(v_author_name, 'MSWDO Manolo Fortich'),
        NEW.title,
        '/student-dashboard',
        'announcement:' || NEW.id::text || ':' || v_rec.parent_id::text
      );
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_announcement_posted ON public.announcements;
CREATE TRIGGER trg_notify_announcement_posted
  AFTER INSERT ON public.announcements
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_announcement_posted();

-- 4d. Submissions (add privacy-safe email enqueue to existing review/return notification)
CREATE OR REPLACE FUNCTION public.trg_notify_submission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_teacher_id uuid;
  v_teacher_name text;
  v_class_id uuid;
  v_class_name text;
  v_title text;
  v_parent_id uuid;
BEGIN
  SELECT a.teacher_id, p.full_name, a.class_id, c.name, a.title
  INTO v_teacher_id, v_teacher_name, v_class_id, v_class_name, v_title
  FROM public.assignments a
  LEFT JOIN public.classes c ON c.id = a.class_id
  LEFT JOIN public.profiles p ON p.id = a.teacher_id
  WHERE a.id = NEW.assignment_id;

  IF TG_OP = 'INSERT' THEN
    PERFORM public.create_notification(
      v_teacher_id,
      'submission_received',
      'New Submission Received',
      'A student submitted work for "' || coalesce(v_title, 'Assignment') || '".',
      '/teacher-dashboard'
    );
  ELSIF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    FOR v_parent_id IN
      SELECT sp.parent_id FROM public.student_parents sp WHERE sp.student_id = NEW.student_id
    LOOP
      PERFORM public.create_notification(
        v_parent_id,
        'submission_' || NEW.status,
        'Submission ' || initcap(NEW.status),
        'Your child''s submission for "' || coalesce(v_title, 'Assignment') || '" was ' || NEW.status || '.',
        '/student-dashboard'
      );

      -- Privacy-safe: never include child full name, score, rating, or feedback text
      PERFORM public.enqueue_notification_email(
        v_parent_id,
        'submission_' || NEW.status,
        'submissions_and_approvals',
        v_class_id,
        v_class_name,
        v_teacher_name,
        v_title,
        '/student-dashboard',
        'submission:' || NEW.id::text || ':' || NEW.status || ':' || v_parent_id::text
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

-- 4e. Student enrollment pending (notify CDC teachers) & approved/rejected (notify parent)
CREATE OR REPLACE FUNCTION public.trg_notify_student_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_id uuid;
  v_teacher_id uuid;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.approval_status = 'pending' AND NEW.cdc_id IS NOT NULL THEN
    FOR v_teacher_id IN
      SELECT id FROM public.teachers WHERE cdc_id = NEW.cdc_id AND status = 'approved'
    LOOP
      PERFORM public.create_notification(
        v_teacher_id,
        'parent_pending_approval',
        'New Parent Awaiting Approval',
        'A new learner enrollment request is awaiting your review.',
        '/teacher-dashboard'
      );
      PERFORM public.enqueue_notification_email(
        v_teacher_id,
        'parent_pending_approval',
        'submissions_and_approvals',
        NULL,
        NULL,
        NULL,
        'New Learner Enrollment Request',
        '/teacher-dashboard',
        'pending_student:' || NEW.id::text || ':' || v_teacher_id::text
      );
    END LOOP;
  ELSIF TG_OP = 'UPDATE'
    AND OLD.approval_status IS DISTINCT FROM NEW.approval_status
    AND NEW.approval_status IN ('approved', 'rejected') THEN
    FOR v_parent_id IN
      SELECT sp.parent_id FROM public.student_parents sp WHERE sp.student_id = NEW.id
    LOOP
      PERFORM public.create_notification(
        v_parent_id,
        'enrollment_' || NEW.approval_status,
        'Enrollment ' || initcap(NEW.approval_status),
        'Enrollment for ' || NEW.first_name || ' ' || NEW.last_name || ' has been ' || NEW.approval_status || '.',
        '/student-dashboard'
      );
      -- Privacy-safe: omit child's full name from email
      PERFORM public.enqueue_notification_email(
        v_parent_id,
        'enrollment_' || NEW.approval_status,
        'submissions_and_approvals',
        NULL,
        NULL,
        NULL,
        'Enrollment Status Update',
        '/student-dashboard',
        'student_approval:' || NEW.id::text || ':' || NEW.approval_status || ':' || v_parent_id::text
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_student_approval ON public.students;
CREATE TRIGGER trg_notify_student_approval
  AFTER INSERT OR UPDATE ON public.students
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_student_approval();
