-- Migration 046: Client Fixes Batch
--   1. Enforce read-only teacher RLS on curriculum guides & trigger multi-target in-app + opt-in email notifications
--   2. Student- & class-targeted announcements (`target_type`, `target_student_id`), strict RLS, & targeted notifications/emails
--   3. Safe, idempotent `||META:` / `||CODE:` data migration into clean structured columns with backup columns
--   4. Birthdate server validation (`compute_child_age_months`, bounds check) + `link_parent_children_with_code` + `parent_update_child_birthdate`
-- Idempotent. Do NOT apply automatically; back up before applying the data migration, then run after 044 and 045.

-- ============================================================
-- 1. Curriculum Guide Read-Only Enforcement & Multi-Target Notifications
-- ============================================================
-- Guard against legacy pre-003 tables missing newer columns before referencing them in policies
ALTER TABLE public.curricula
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS level text,
  ADD COLUMN IF NOT EXISTS school_year text,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS file_path text,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.topics
  ADD COLUMN IF NOT EXISTS curriculum_id uuid REFERENCES public.curricula(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS quarter integer,
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS theme text,
  ADD COLUMN IF NOT EXISTS week_label text,
  ADD COLUMN IF NOT EXISTS suggested_activities text,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

DROP POLICY IF EXISTS "curricula_teacher_insert" ON public.curricula;
DROP POLICY IF EXISTS "curricula_teacher_update" ON public.curricula;
DROP POLICY IF EXISTS "curricula_teacher_delete" ON public.curricula;
DROP POLICY IF EXISTS "curricula_teacher_all" ON public.curricula;
DROP POLICY IF EXISTS "cga_teacher_insert" ON public.curriculum_guide_assignments;
DROP POLICY IF EXISTS "cga_teacher_update" ON public.curriculum_guide_assignments;
DROP POLICY IF EXISTS "cga_teacher_delete" ON public.curriculum_guide_assignments;
DROP POLICY IF EXISTS "topics_teacher_insert" ON public.topics;
DROP POLICY IF EXISTS "topics_teacher_update" ON public.topics;
DROP POLICY IF EXISTS "topics_teacher_delete" ON public.topics;
DROP POLICY IF EXISTS "topic_skills_teacher_insert" ON public.topic_skills;
DROP POLICY IF EXISTS "topic_skills_teacher_update" ON public.topic_skills;
DROP POLICY IF EXISTS "topic_skills_teacher_delete" ON public.topic_skills;

-- Reassert admin write & teacher read-only policies cleanly
DROP POLICY IF EXISTS "cga_admin_all" ON public.curriculum_guide_assignments;
CREATE POLICY "cga_admin_all" ON public.curriculum_guide_assignments
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

DROP POLICY IF EXISTS "cga_teacher_select_own" ON public.curriculum_guide_assignments;
CREATE POLICY "cga_teacher_select_own" ON public.curriculum_guide_assignments
  FOR SELECT TO authenticated
  USING (
    public.is_approved_teacher()
    AND (
      teacher_id = (select auth.uid())
      OR cdc_id = public.current_teacher_cdc_id()
      OR (class_id IS NOT NULL AND public.is_class_teacher_owner(class_id))
    )
  );

DROP POLICY IF EXISTS "curricula_teacher_assigned_select" ON public.curricula;
CREATE POLICY "curricula_teacher_assigned_select" ON public.curricula
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      public.is_admin_or_superadmin()
      OR (
        public.is_approved_teacher()
        AND public.is_teacher_assigned_curriculum(id)
      )
    )
  );

-- Notify assigned teachers in-app AND via opt-in email regardless of target (teacher_id, cdc_id, or class_id)
CREATE OR REPLACE FUNCTION public.trg_notify_curriculum_assigned()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_title text;
  v_level text;
  v_teacher_id uuid;
  v_cdc_name text;
BEGIN
  SELECT coalesce(c.title, 'Curriculum Guide'), coalesce(c.level, 'Pre-K')
  INTO v_title, v_level
  FROM public.curricula c
  WHERE c.id = NEW.curriculum_id;

  IF NEW.cdc_id IS NOT NULL THEN
    SELECT name INTO v_cdc_name FROM public.child_development_centers WHERE id = NEW.cdc_id;
  END IF;

  FOR v_teacher_id IN
    SELECT DISTINCT uid FROM (
      SELECT NEW.teacher_id AS uid WHERE NEW.teacher_id IS NOT NULL
      UNION
      SELECT t.id AS uid
      FROM public.teachers t
      WHERE NEW.cdc_id IS NOT NULL
        AND t.cdc_id = NEW.cdc_id
        AND t.status = 'approved'
        AND coalesce(t.is_active, false) = true
      UNION
      SELECT cl.teacher_id AS uid
      FROM public.classes cl
      JOIN public.teachers t ON t.id = cl.teacher_id
      WHERE NEW.class_id IS NOT NULL
        AND cl.id = NEW.class_id
        AND t.status = 'approved'
        AND coalesce(t.is_active, false) = true
    ) targets
    WHERE uid IS NOT NULL
  LOOP
    PERFORM public.create_notification(
      v_teacher_id,
      'curriculum_assigned',
      'New Curriculum Guide Assigned',
      'MSWDO assigned the curriculum guide "' || v_title || '" (' || v_level || ') to you.',
      '/teacher/assigned-topics'
    );

    PERFORM public.enqueue_notification_email(
      v_teacher_id,
      'curriculum_assigned',
      'class_updates',
      NEW.class_id,
      v_cdc_name,
      'MSWD Administrator',
      v_title || ' (' || v_level || ')',
      '/teacher/assigned-topics',
      'cga:' || NEW.id::text || ':' || v_teacher_id::text
    );
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_curriculum_assigned ON public.curriculum_guide_assignments;
CREATE TRIGGER trg_notify_curriculum_assigned
  AFTER INSERT ON public.curriculum_guide_assignments
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_curriculum_assigned();

-- ============================================================
-- 2. Announcements: Class vs Specific Student Target + Strict RLS + Targeted Notifications
-- ============================================================
-- Legacy `public.announcements` tables created prior to 003 may have `message`/`created_by`/`author_role`
-- and lack `author_id`, `body`, `published_at`, `created_at` because 003 used `CREATE TABLE IF NOT EXISTS`.
ALTER TABLE public.announcements
  ADD COLUMN IF NOT EXISTS cdc_id uuid REFERENCES public.child_development_centers(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS class_id uuid REFERENCES public.classes(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS body text,
  ADD COLUMN IF NOT EXISTS published_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS target_type text NOT NULL DEFAULT 'class',
  ADD COLUMN IF NOT EXISTS target_student_id uuid REFERENCES public.students(id) ON DELETE CASCADE;

DO $$
DECLARE
  v_has_message boolean := false;
  v_has_created_by boolean := false;
  v_has_author_role boolean := false;
  v_fn_body text;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'announcements' AND column_name = 'message'
  ) INTO v_has_message;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'announcements' AND column_name = 'created_by'
  ) INTO v_has_created_by;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'announcements' AND column_name = 'author_role'
  ) INTO v_has_author_role;

  IF v_has_message THEN
    EXECUTE 'ALTER TABLE public.announcements ALTER COLUMN message DROP NOT NULL';
    EXECUTE 'UPDATE public.announcements SET body = coalesce(body, message) WHERE body IS NULL AND message IS NOT NULL';
  END IF;

  IF v_has_created_by THEN
    EXECUTE 'ALTER TABLE public.announcements ALTER COLUMN created_by DROP NOT NULL';
    EXECUTE '
      UPDATE public.announcements a
      SET author_id = a.created_by
      WHERE a.author_id IS NULL
        AND a.created_by IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = a.created_by)
    ';
  END IF;

  IF v_has_author_role THEN
    EXECUTE 'ALTER TABLE public.announcements ALTER COLUMN author_role DROP NOT NULL';
  END IF;

  -- Keep legacy (`message`, `created_by`, `author_role`) and canonical (`body`, `author_id`) columns synchronized
  v_fn_body := $fn$
    CREATE OR REPLACE FUNCTION public.sync_announcements_legacy_columns()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public
    AS $inner$
    DECLARE
      v_role text;
    BEGIN
      NEW.body := coalesce(NEW.body, NULLIF(to_jsonb(NEW) ->> 'message', ''));
      IF NEW.published_at IS NULL THEN
        NEW.published_at := now();
      END IF;
      IF NEW.created_at IS NULL THEN
        NEW.created_at := now();
      END IF;
  $fn$;

  IF v_has_message THEN
    v_fn_body := v_fn_body || '
      NEW.message := coalesce(NEW.message, NEW.body, '''');';
  END IF;

  IF v_has_created_by THEN
    v_fn_body := v_fn_body || '
      IF NEW.author_id IS NULL AND NEW.created_by IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.created_by) THEN
          NEW.author_id := NEW.created_by;
        END IF;
      END IF;';
  END IF;

  v_fn_body := v_fn_body || '
      IF NEW.author_id IS NULL AND auth.uid() IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid()) THEN
          NEW.author_id := auth.uid();
        END IF;
      END IF;';

  IF v_has_created_by THEN
    v_fn_body := v_fn_body || '
      IF NEW.created_by IS NULL THEN
        NEW.created_by := NEW.author_id;
      END IF;';
  END IF;

  IF v_has_author_role THEN
    v_fn_body := v_fn_body || '
      IF coalesce(trim(NEW.author_role), '''') = '''' AND NEW.author_id IS NOT NULL THEN
        SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = NEW.author_id;
        NEW.author_role := CASE
          WHEN v_role IN (''admin'', ''teacher'', ''student'', ''parent'') THEN v_role
          ELSE ''teacher''
        END;
      END IF;';
  END IF;

  v_fn_body := v_fn_body || $fn$
      RETURN NEW;
    END;
    $inner$;
  $fn$;

  EXECUTE v_fn_body;
END $$;

DROP TRIGGER IF EXISTS trg_sync_announcements_legacy_columns ON public.announcements;
CREATE TRIGGER trg_sync_announcements_legacy_columns
  BEFORE INSERT OR UPDATE ON public.announcements
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_announcements_legacy_columns();

ALTER TABLE public.announcements DROP CONSTRAINT IF EXISTS announcements_target_type_check;

-- Preserve pre-046 municipal / CDC announcements under the new target_type constraint
UPDATE public.announcements
SET target_type = CASE WHEN cdc_id IS NOT NULL THEN 'cdc' ELSE 'all' END
WHERE target_type = 'class'
  AND class_id IS NULL
  AND target_student_id IS NULL;

ALTER TABLE public.announcements
  ADD CONSTRAINT announcements_target_type_check
  CHECK (target_type IN ('class', 'student', 'cdc', 'all'));

-- Drop legacy 019 announcement trigger so personal student announcements never notify/email the whole class
DROP TRIGGER IF EXISTS trg_notify_announcement_posted ON public.announcements;

DROP POLICY IF EXISTS "announcements_admin_all" ON public.announcements;
CREATE POLICY "announcements_admin_all" ON public.announcements
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

CREATE INDEX IF NOT EXISTS idx_announcements_target_student
  ON public.announcements(target_student_id)
  WHERE target_student_id IS NOT NULL;

DROP POLICY IF EXISTS "announcements_teacher_cdc" ON public.announcements;
DROP POLICY IF EXISTS "announcements_teacher_own" ON public.announcements;
CREATE POLICY "announcements_teacher_own" ON public.announcements
  FOR ALL TO authenticated
  USING (
    public.is_approved_teacher()
    AND (
      author_id = (select auth.uid())
      OR (class_id IS NOT NULL AND public.is_class_teacher_owner(class_id))
    )
  )
  WITH CHECK (
    public.is_approved_teacher()
    AND author_id = (select auth.uid())
    AND (
      (
        target_type = 'class'
        AND target_student_id IS NULL
        AND class_id IS NOT NULL
        AND public.is_class_teacher_owner(class_id)
      )
      OR (
        target_type = 'student'
        AND target_student_id IS NOT NULL
        AND class_id IS NOT NULL
        AND public.is_class_teacher_owner(class_id)
        AND EXISTS (
          SELECT 1 FROM public.enrollments e
          JOIN public.students s ON s.id = e.student_id
          WHERE e.student_id = announcements.target_student_id
            AND e.class_id = announcements.class_id
            AND e.status = 'active'
            AND s.approval_status = 'approved'
        )
      )
    )
  );

DROP POLICY IF EXISTS "announcements_parent_select" ON public.announcements;
CREATE POLICY "announcements_parent_select" ON public.announcements
  FOR SELECT TO authenticated
  USING (
    (
      target_type = 'student'
      AND target_student_id IS NOT NULL
      AND public.is_confirmed_parent_of_student(target_student_id)
    )
    OR (
      coalesce(target_type, 'class') = 'class'
      AND class_id IS NOT NULL
      AND class_id IN (SELECT public.confirmed_class_ids_for_parent())
    )
    OR (
      coalesce(target_type, 'cdc') IN ('cdc', 'all')
      AND target_student_id IS NULL
      AND class_id IS NULL
      AND (
        cdc_id IS NULL
        OR cdc_id IN (
          SELECT s.cdc_id
          FROM public.students s
          WHERE s.id IN (SELECT public.confirmed_student_ids_for_parent())
        )
      )
    )
  );

CREATE OR REPLACE FUNCTION public.trg_notify_announcement_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_id uuid;
  v_author_name text;
  v_class_name text;
  v_notif_title text;
  v_notif_body text;
BEGIN
  SELECT coalesce(p.full_name, 'Day Care Teacher') INTO v_author_name
  FROM public.profiles p WHERE p.id = NEW.author_id;

  IF NEW.class_id IS NOT NULL THEN
    SELECT name INTO v_class_name FROM public.classes WHERE id = NEW.class_id;
  END IF;

  v_notif_title := 'Announcement: ' || coalesce(NEW.title, 'Update');
  v_notif_body := 'Posted by ' || coalesce(v_author_name, 'Teacher') || '.';

  IF NEW.target_type = 'student' AND NEW.target_student_id IS NOT NULL THEN
    -- Privacy-safe: resolve ONLY confirmed parents of this specific student
    FOR v_parent_id IN
      SELECT DISTINCT sp.parent_id
      FROM public.student_parents sp
      JOIN public.students s ON s.id = sp.student_id
      WHERE sp.student_id = NEW.target_student_id
        AND s.approval_status = 'approved'
    LOOP
      PERFORM public.create_notification(
        v_parent_id,
        'announcement_posted',
        v_notif_title,
        v_notif_body,
        '/parent/messages'
      );
      PERFORM public.enqueue_notification_email(
        v_parent_id,
        'announcement_posted',
        'announcements',
        NEW.class_id,
        v_class_name,
        v_author_name,
        coalesce(NEW.title, 'Personal Announcement'),
        '/parent/messages',
        'announcement:' || NEW.id::text || ':' || v_parent_id::text
      );
    END LOOP;
  ELSE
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
        v_notif_title,
        v_notif_body,
        '/parent/messages'
      );
      PERFORM public.enqueue_notification_email(
        v_parent_id,
        'announcement_posted',
        'announcements',
        NEW.class_id,
        v_class_name,
        v_author_name,
        coalesce(NEW.title, 'Announcement'),
        '/parent/messages',
        'announcement:' || NEW.id::text || ':' || v_parent_id::text
      );
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_announcement_created ON public.announcements;
CREATE TRIGGER trg_notify_announcement_created
  AFTER INSERT ON public.announcements
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_announcement_created();

-- ============================================================
-- 3. Safe Idempotent Data Migration: Split `||META:` & `||CODE:` into Structured Columns + Backups
-- ============================================================
ALTER TABLE public.teachers
  ADD COLUMN IF NOT EXISTS full_name text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS barangay text,
  ADD COLUMN IF NOT EXISTS contact_number text,
  ADD COLUMN IF NOT EXISTS legacy_contact_backup text;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS contact_number text,
  ADD COLUMN IF NOT EXISTS phone_number text,
  ADD COLUMN IF NOT EXISTS legacy_contact_backup text;

DO $$
DECLARE
  r record;
  v_raw text;
  v_clean_phone text;
  v_meta jsonb;
  v_code text;
  v_teacher_uuid uuid;
  v_has_approval_status boolean;
  v_has_teacher_id boolean;
  v_has_adviser_name boolean;
  v_has_cdc_name boolean;
  v_has_reg_code boolean;
BEGIN
  -- 3a. Clean `public.teachers.contact_number` (`||CODE:` / `||META:`)
  FOR r IN
    SELECT id, contact_number, registration_code, legacy_contact_backup
    FROM public.teachers
    WHERE contact_number LIKE '%||CODE:%'
       OR contact_number LIKE '%||META:%'
  LOOP
    v_raw := r.contact_number;
    v_clean_phone := NULLIF(
      trim(regexp_replace(split_part(split_part(v_raw, '||META:', 1), '||CODE:', 1), '\s+', ' ', 'g')),
      ''
    );

    v_code := NULL;
    IF v_raw LIKE '%||CODE:%' THEN
      v_code := NULLIF(
        public.normalize_registration_code(split_part(split_part(v_raw, '||CODE:', 2), '||', 1)),
        ''
      );
    END IF;

    UPDATE public.teachers
    SET
      legacy_contact_backup = coalesce(legacy_contact_backup, v_raw),
      contact_number = v_clean_phone,
      registration_code = CASE
        WHEN coalesce(trim(registration_code), '') = ''
             AND v_code IS NOT NULL
             AND NOT EXISTS (
               SELECT 1 FROM public.teachers t2
               WHERE t2.id <> r.id
                 AND public.normalize_registration_code(t2.registration_code) = v_code
             )
        THEN v_code
        ELSE registration_code
      END
    WHERE id = r.id;
  END LOOP;

  -- 3b. Clean `public.profiles` (`contact_number` / `phone_number`)
  FOR r IN
    SELECT id, contact_number, phone_number, legacy_contact_backup
    FROM public.profiles
    WHERE contact_number LIKE '%||META:%'
       OR contact_number LIKE '%||CODE:%'
       OR phone_number LIKE '%||META:%'
       OR phone_number LIKE '%||CODE:%'
  LOOP
    UPDATE public.profiles
    SET
      legacy_contact_backup = coalesce(
        legacy_contact_backup,
        coalesce(r.contact_number, r.phone_number)
      ),
      contact_number = CASE
        WHEN contact_number IS NULL THEN NULL
        ELSE NULLIF(trim(split_part(split_part(contact_number, '||META:', 1), '||CODE:', 1)), '')
      END,
      phone_number = CASE
        WHEN phone_number IS NULL THEN NULL
        ELSE NULLIF(trim(split_part(split_part(phone_number, '||META:', 1), '||CODE:', 1)), '')
      END
    WHERE id = r.id;
  END LOOP;

  -- 3c. Clean legacy `public.learners` table if present
  IF to_regclass('public.learners') IS NOT NULL THEN
    ALTER TABLE public.learners
      ADD COLUMN IF NOT EXISTS approval_status text DEFAULT 'approved',
      ADD COLUMN IF NOT EXISTS teacher_id uuid,
      ADD COLUMN IF NOT EXISTS adviser_name text,
      ADD COLUMN IF NOT EXISTS cdc_name text,
      ADD COLUMN IF NOT EXISTS registration_code text,
      ADD COLUMN IF NOT EXISTS legacy_contact_backup text;

    FOR r IN
      EXECUTE 'SELECT id, parent_contact, legacy_contact_backup FROM public.learners WHERE parent_contact LIKE ''%||META:%'''
    LOOP
      v_raw := r.parent_contact;
      v_clean_phone := NULLIF(trim(split_part(v_raw, '||META:', 1)), '');
      v_meta := '{}'::jsonb;
      BEGIN
        v_meta := nullif(trim(split_part(v_raw, '||META:', 2)), '')::jsonb;
      EXCEPTION WHEN OTHERS THEN
        v_meta := '{}'::jsonb;
      END;

      v_teacher_uuid := NULL;
      BEGIN
        IF nullif(trim(coalesce(v_meta ->> 'teacher_id', '')), '') IS NOT NULL THEN
          v_teacher_uuid := (v_meta ->> 'teacher_id')::uuid;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        v_teacher_uuid := NULL;
      END;

      EXECUTE $sql$
        UPDATE public.learners
        SET
          legacy_contact_backup = coalesce(legacy_contact_backup, $1),
          parent_contact = $2,
          approval_status = coalesce(NULLIF(trim($3), ''), approval_status, 'approved'),
          teacher_id = coalesce($4, teacher_id),
          adviser_name = coalesce(NULLIF(trim($5), ''), adviser_name),
          cdc_name = coalesce(NULLIF(trim($6), ''), cdc_name),
          registration_code = coalesce(NULLIF(trim($7), ''), registration_code)
        WHERE id = $8
      $sql$
      USING
        v_raw,
        v_clean_phone,
        coalesce(v_meta ->> 'status', v_meta ->> 'approval_status'),
        v_teacher_uuid,
        v_meta ->> 'adviser_name',
        v_meta ->> 'cdc_name',
        v_meta ->> 'registration_code',
        r.id;
    END LOOP;
  END IF;
END $$;

-- ============================================================
-- 4. Server-Side Birthdate Validation, Age Computation & Parent Birthdate Correction RPC
-- ============================================================
CREATE OR REPLACE FUNCTION public.compute_child_age_months(p_birthdate date)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_birthdate IS NULL
      OR p_birthdate < DATE '2010-01-01'
      OR p_birthdate > current_date
    THEN NULL
    ELSE (
      extract(year FROM age(current_date, p_birthdate))::integer * 12
      + extract(month FROM age(current_date, p_birthdate))::integer
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.compute_child_age_months(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.compute_child_age_months(date) TO authenticated;

ALTER TABLE public.students DROP CONSTRAINT IF EXISTS students_birthdate_bounds_chk;
ALTER TABLE public.students
  ADD CONSTRAINT students_birthdate_bounds_chk
  CHECK (birthdate IS NULL OR (birthdate >= DATE '2010-01-01' AND birthdate <= current_date)) NOT VALID;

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
  v_bdate_raw text;
  v_bdate date;
  v_age_months integer;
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

    -- Server-required birthdate validation
    v_bdate_raw := NULLIF(trim(coalesce(v_child ->> 'birth_date', v_child ->> 'birthdate', '')), '');
    IF v_bdate_raw IS NULL THEN
      RAISE EXCEPTION 'Please enter the birthdate for "%".', v_child_name;
    END IF;

    BEGIN
      v_bdate := v_bdate_raw::date;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Invalid birthdate format for "%". Please choose a valid date.', v_child_name;
    END;

    IF v_bdate > current_date THEN
      RAISE EXCEPTION 'Birthdate for "%" cannot be in the future.', v_child_name;
    END IF;

    IF v_bdate < DATE '2010-01-01' THEN
      RAISE EXCEPTION 'Birthdate for "%" must be on or after January 1, 2010.', v_child_name;
    END IF;

    v_age_months := public.compute_child_age_months(v_bdate);
    IF v_age_months IS NULL OR v_age_months < 36 OR v_age_months > 59 THEN
      RAISE EXCEPTION 'EarlyLearn Hub serves Pre-K learners aged 3 years to 4 years 11 months. Based on this birthdate, please contact your Day Care Center or MSWDO office for placement guidance.';
    END IF;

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
      '/teacher/learners'
    );

    PERFORM public.enqueue_notification_email(
      v_teacher.id,
      'enrollment_pending',
      'submissions_and_approvals',
      v_teacher.class_id,
      coalesce(v_teacher.cdc_name, 'Child Development Center'),
      NULL,
      'New Parent Link Request',
      '/teacher/learners',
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

-- Parent birthdate correction RPC: validates, logs via log_event (IDs + event type only), and notifies teacher
CREATE OR REPLACE FUNCTION public.parent_update_child_birthdate(
  p_student_id uuid,
  p_birthdate date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, audit
AS $$
DECLARE
  v_parent_id uuid := (select auth.uid());
  v_age_months integer;
  v_teacher_id uuid;
  v_class_id uuid;
  v_class_name text;
BEGIN
  IF v_parent_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.student_parents sp
    JOIN public.students s ON s.id = sp.student_id
    WHERE sp.parent_id = v_parent_id
      AND sp.student_id = p_student_id
      AND s.approval_status IN ('pending', 'approved')
  ) THEN
    RAISE EXCEPTION 'Forbidden: You can only update the birthdate for your own linked child.';
  END IF;

  IF p_birthdate IS NULL THEN
    RAISE EXCEPTION 'Birthdate is required.';
  END IF;
  IF p_birthdate > current_date THEN
    RAISE EXCEPTION 'Birthdate cannot be in the future.';
  END IF;
  IF p_birthdate < DATE '2010-01-01' THEN
    RAISE EXCEPTION 'Birthdate must be on or after January 1, 2010.';
  END IF;

  v_age_months := public.compute_child_age_months(p_birthdate);
  IF v_age_months IS NULL OR v_age_months < 36 OR v_age_months > 59 THEN
    RAISE EXCEPTION 'EarlyLearn Hub serves Pre-K learners aged 3 years to 4 years 11 months. If your child is outside this range, please contact your Day Care Center or MSWDO office.';
  END IF;

  UPDATE public.students
  SET birthdate = p_birthdate,
      updated_at = now()
  WHERE id = p_student_id;

  PERFORM public.log_event(
    'child_birthdate_corrected',
    jsonb_build_object(
      'student_id', p_student_id,
      'parent_id', v_parent_id
    )
  );

  FOR v_teacher_id, v_class_id, v_class_name IN
    SELECT DISTINCT c.teacher_id, c.id, c.name
    FROM public.enrollments e
    JOIN public.classes c ON c.id = e.class_id
    WHERE e.student_id = p_student_id
      AND e.status = 'active'
      AND c.teacher_id IS NOT NULL
  LOOP
    PERFORM public.create_notification(
      v_teacher_id,
      'child_record_updated',
      'Learner Birthdate Updated',
      'A parent updated their child''s birthdate record in ' || coalesce(v_class_name, 'your class') || '.',
      '/teacher/learners'
    );

    PERFORM public.enqueue_notification_email(
      v_teacher_id,
      'child_record_updated',
      'submissions_and_approvals',
      v_class_id,
      v_class_name,
      NULL,
      'Learner Birthdate Updated',
      '/teacher/learners',
      'bdate_upd:' || p_student_id::text || ':' || v_teacher_id::text || ':' || date_trunc('minute', now())::text
    );
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'student_id', p_student_id, 'birthdate', p_birthdate);
END;
$$;

REVOKE ALL ON FUNCTION public.parent_update_child_birthdate(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.parent_update_child_birthdate(uuid, date) TO authenticated;

NOTIFY pgrst, 'reload schema';
