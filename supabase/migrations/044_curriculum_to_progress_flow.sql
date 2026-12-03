-- Migration 044: Curriculum-to-Progress Flow (Admin -> Teacher -> Parent)
-- Extends existing curricula, topics, assignments, submissions, notifications, email outbox, and audit log.
-- Idempotent. Do NOT apply automatically; run manually via Supabase SQL Editor or `supabase db push`.

-- ============================================================
-- 1. Helper Functions (Strict Confirmed-Parent & Class-Owner Checks)
-- ============================================================
CREATE OR REPLACE FUNCTION public.confirmed_student_ids_for_parent()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sp.student_id
  FROM public.student_parents sp
  JOIN public.students s ON s.id = sp.student_id
  WHERE sp.parent_id = (select auth.uid())
    AND s.approval_status = 'approved';
$$;

CREATE OR REPLACE FUNCTION public.confirmed_class_ids_for_parent()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT e.class_id
  FROM public.enrollments e
  JOIN public.students s ON s.id = e.student_id
  JOIN public.student_parents sp ON sp.student_id = s.id
  WHERE sp.parent_id = (select auth.uid())
    AND s.approval_status = 'approved'
    AND e.status = 'active';
$$;

CREATE OR REPLACE FUNCTION public.is_confirmed_parent_of_student(p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.student_parents sp
    JOIN public.students s ON s.id = sp.student_id
    WHERE sp.student_id = p_student_id
      AND sp.parent_id = (select auth.uid())
      AND s.approval_status = 'approved'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_class_teacher_owner(p_class_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.classes c
    WHERE c.id = p_class_id
      AND c.teacher_id = (select auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.is_teacher_assigned_curriculum(p_curriculum_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.curricula cur
    JOIN public.curriculum_guide_assignments cga ON cga.curriculum_id = cur.id
    WHERE cur.id = p_curriculum_id
      AND cur.deleted_at IS NULL
      AND (
        cga.teacher_id = (select auth.uid())
        OR cga.cdc_id = public.current_teacher_cdc_id()
        OR EXISTS (
          SELECT 1 FROM public.classes c
          WHERE c.id = cga.class_id
            AND c.teacher_id = (select auth.uid())
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.confirmed_student_ids_for_parent() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.confirmed_class_ids_for_parent() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_confirmed_parent_of_student(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_class_teacher_owner(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_teacher_assigned_curriculum(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.confirmed_student_ids_for_parent() TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirmed_class_ids_for_parent() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_confirmed_parent_of_student(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_class_teacher_owner(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_teacher_assigned_curriculum(uuid) TO authenticated;

-- ============================================================
-- 2. Extend public.topics & public.assignments columns BEFORE referencing them in policies
-- ============================================================
ALTER TABLE public.topics
  ADD COLUMN IF NOT EXISTS theme text,
  ADD COLUMN IF NOT EXISTS week_label text,
  ADD COLUMN IF NOT EXISTS suggested_activities text,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS topic_id uuid REFERENCES public.topics(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS quarter smallint CHECK (quarter BETWEEN 1 AND 4),
  ADD COLUMN IF NOT EXISTS week_label text,
  ADD COLUMN IF NOT EXISTS material_id uuid REFERENCES public.materials(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_topics_quarter_sort
  ON public.topics(curriculum_id, quarter, sort_order);

-- Teachers see only non-archived topics in assigned non-deleted curricula (read-only)
DROP POLICY IF EXISTS "topics_teacher_assigned_select" ON public.topics;
CREATE POLICY "topics_teacher_assigned_select" ON public.topics
  FOR SELECT TO authenticated
  USING (
    public.is_admin_or_superadmin()
    OR (
      archived_at IS NULL
      AND public.is_teacher_assigned_curriculum(curriculum_id)
    )
    OR EXISTS (
      SELECT 1 FROM public.assignments a
      WHERE a.topic_id = topics.id
        AND a.archived_at IS NULL
        AND a.class_id IN (SELECT public.confirmed_class_ids_for_parent())
    )
  );

CREATE TABLE IF NOT EXISTS public.topic_skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id uuid NOT NULL REFERENCES public.topics(id) ON DELETE CASCADE,
  title text NOT NULL,
  eccd_reference text,
  sort_order integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_topic_skills_topic_sort
  ON public.topic_skills(topic_id, sort_order);

ALTER TABLE public.topic_skills ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "topic_skills_admin_all" ON public.topic_skills;
CREATE POLICY "topic_skills_admin_all" ON public.topic_skills
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

DROP POLICY IF EXISTS "topic_skills_teacher_select" ON public.topic_skills;
CREATE POLICY "topic_skills_teacher_select" ON public.topic_skills
  FOR SELECT TO authenticated
  USING (
    public.is_approved_teacher()
    AND archived_at IS NULL
    AND (
      EXISTS (
        SELECT 1 FROM public.topics t
        WHERE t.id = topic_skills.topic_id
          AND t.archived_at IS NULL
          AND public.is_teacher_assigned_curriculum(t.curriculum_id)
      )
      OR EXISTS (
        SELECT 1 FROM public.assignments a
        WHERE a.topic_id = topic_skills.topic_id
          AND a.teacher_id = (select auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "topic_skills_parent_select" ON public.topic_skills;
CREATE POLICY "topic_skills_parent_select" ON public.topic_skills
  FOR SELECT TO authenticated
  USING (
    archived_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.assignments a
      WHERE a.topic_id = topic_skills.topic_id
        AND a.archived_at IS NULL
        AND a.class_id IN (SELECT public.confirmed_class_ids_for_parent())
    )
  );

-- ============================================================
-- 3. Indexes & RLS Policies on public.assignments (Teacher Topic -> Class Week)
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_assignments_topic_id ON public.assignments(topic_id);
CREATE INDEX IF NOT EXISTS idx_assignments_class_active
  ON public.assignments(class_id, created_at DESC)
  WHERE archived_at IS NULL;

DROP POLICY IF EXISTS "assignments_teacher_cdc" ON public.assignments;
DROP POLICY IF EXISTS "assignments_teacher_own" ON public.assignments;
CREATE POLICY "assignments_teacher_own" ON public.assignments
  FOR ALL TO authenticated
  USING (
    public.is_approved_teacher()
    AND teacher_id = (select auth.uid())
    AND public.is_class_teacher_owner(class_id)
  )
  WITH CHECK (
    public.is_approved_teacher()
    AND teacher_id = (select auth.uid())
    AND public.is_class_teacher_owner(class_id)
    AND (
      topic_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.topics t
        WHERE t.id = assignments.topic_id
          AND t.archived_at IS NULL
          AND public.is_teacher_assigned_curriculum(t.curriculum_id)
      )
    )
  );

DROP POLICY IF EXISTS "assignments_parent_select" ON public.assignments;
CREATE POLICY "assignments_parent_select" ON public.assignments
  FOR SELECT TO authenticated
  USING (
    archived_at IS NULL
    AND class_id IN (SELECT public.confirmed_class_ids_for_parent())
  );

-- ============================================================
-- 4. Extend public.submissions & public.submission_files
-- ============================================================
ALTER TABLE public.submissions
  DROP CONSTRAINT IF EXISTS submissions_assignment_id_student_id_key;

ALTER TABLE public.submissions
  ADD COLUMN IF NOT EXISTS attempt_number integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_current boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS superseded_by uuid REFERENCES public.submissions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS redo_reason text,
  ADD COLUMN IF NOT EXISTS redo_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS checked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.submissions DROP CONSTRAINT IF EXISTS submissions_status_check;
ALTER TABLE public.submissions
  ADD CONSTRAINT submissions_status_check
  CHECK (status IN (
    'submitted', 'checked', 'redo_requested',
    'needs_revision', 'returned', 'approved', 'reviewed', 'pending', 'rejected', 'draft'
  )) NOT VALID;

CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_one_current_per_assignment_student
  ON public.submissions(assignment_id, student_id)
  WHERE is_current = true AND assignment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_submissions_checked_at
  ON public.submissions(student_id, checked_at DESC)
  WHERE status = 'checked' AND is_current = true;

-- Tighten submissions RLS:
--   - Teachers see & update ONLY submissions for assignments in classes they own (teacher_id match).
--   - Parents see ONLY confirmed-linked children's submissions; inserts go via submit_child_activity RPC or strict RLS.
DROP POLICY IF EXISTS "submissions_teacher_cdc_select" ON public.submissions;
DROP POLICY IF EXISTS "submissions_teacher_cdc_update" ON public.submissions;
DROP POLICY IF EXISTS "submissions_teacher_own_select" ON public.submissions;
DROP POLICY IF EXISTS "submissions_teacher_own_update" ON public.submissions;
CREATE POLICY "submissions_teacher_own_select" ON public.submissions
  FOR SELECT TO authenticated
  USING (
    public.is_approved_teacher()
    AND EXISTS (
      SELECT 1 FROM public.assignments a
      JOIN public.classes c ON c.id = a.class_id
      WHERE a.id = submissions.assignment_id
        AND a.teacher_id = (select auth.uid())
        AND c.teacher_id = (select auth.uid())
    )
  );

CREATE POLICY "submissions_teacher_own_update" ON public.submissions
  FOR UPDATE TO authenticated
  USING (
    public.is_approved_teacher()
    AND EXISTS (
      SELECT 1 FROM public.assignments a
      JOIN public.classes c ON c.id = a.class_id
      WHERE a.id = submissions.assignment_id
        AND a.teacher_id = (select auth.uid())
        AND c.teacher_id = (select auth.uid())
    )
  )
  WITH CHECK (
    public.is_approved_teacher()
    AND EXISTS (
      SELECT 1 FROM public.assignments a
      JOIN public.classes c ON c.id = a.class_id
      WHERE a.id = submissions.assignment_id
        AND a.teacher_id = (select auth.uid())
        AND c.teacher_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "submissions_parent_own_select" ON public.submissions;
DROP POLICY IF EXISTS "submissions_parent_own_insert" ON public.submissions;
DROP POLICY IF EXISTS "submissions_parent_own_update_editable" ON public.submissions;

CREATE POLICY "submissions_parent_own_select" ON public.submissions
  FOR SELECT TO authenticated
  USING (public.is_confirmed_parent_of_student(student_id));

CREATE POLICY "submissions_parent_own_insert" ON public.submissions
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_confirmed_parent_of_student(student_id)
    AND EXISTS (
      SELECT 1 FROM public.assignments a
      JOIN public.enrollments e ON e.class_id = a.class_id
      WHERE a.id = submissions.assignment_id
        AND a.archived_at IS NULL
        AND e.student_id = submissions.student_id
        AND e.status = 'active'
    )
  );

CREATE POLICY "submissions_parent_own_update_editable" ON public.submissions
  FOR UPDATE TO authenticated
  USING (
    status IN ('draft', 'needs_revision', 'returned', 'redo_requested')
    AND public.is_confirmed_parent_of_student(student_id)
  )
  WITH CHECK (
    status IN ('draft', 'submitted', 'needs_revision', 'returned', 'redo_requested')
    AND public.is_confirmed_parent_of_student(student_id)
  );

DROP POLICY IF EXISTS "submission_files_teacher_select" ON public.submission_files;
CREATE POLICY "submission_files_teacher_select" ON public.submission_files
  FOR SELECT TO authenticated
  USING (
    public.is_approved_teacher()
    AND EXISTS (
      SELECT 1 FROM public.submissions s
      JOIN public.assignments a ON a.id = s.assignment_id
      JOIN public.classes c ON c.id = a.class_id
      WHERE s.id = submission_files.submission_id
        AND a.teacher_id = (select auth.uid())
        AND c.teacher_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "submission_files_parent_select" ON public.submission_files;
CREATE POLICY "submission_files_parent_select" ON public.submission_files
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.submissions s
      WHERE s.id = submission_files.submission_id
        AND public.is_confirmed_parent_of_student(s.student_id)
    )
  );

DROP POLICY IF EXISTS "submission_files_parent_write_editable" ON public.submission_files;
CREATE POLICY "submission_files_parent_write_editable" ON public.submission_files
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.submissions s
      WHERE s.id = submission_files.submission_id
        AND public.is_confirmed_parent_of_student(s.student_id)
        AND s.status IN ('draft', 'submitted', 'needs_revision', 'returned', 'redo_requested')
    )
  );

-- Ensure student-submissions bucket read policy also covers confirmed student_id folder paths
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
        WHERE sp.parent_id::text = (storage.foldername(name))[1]
          AND c.teacher_id = (select auth.uid())
          AND e.status = 'active'
      )
      OR EXISTS (
        SELECT 1 FROM public.enrollments e
        JOIN public.classes c ON c.id = e.class_id
        WHERE e.student_id::text = (storage.foldername(name))[1]
          AND c.teacher_id = (select auth.uid())
          AND e.status = 'active'
      )
    )
  );

-- ============================================================
-- 5. Skill Ratings, Teacher Feedback & Badges
-- ============================================================
CREATE TABLE IF NOT EXISTS public.topic_skill_ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  topic_id uuid NOT NULL REFERENCES public.topics(id) ON DELETE CASCADE,
  skill_id uuid NOT NULL REFERENCES public.topic_skills(id) ON DELETE CASCADE,
  level text NOT NULL CHECK (level IN ('not_yet', 'emerging', 'developing', 'mastered')),
  score smallint NOT NULL GENERATED ALWAYS AS (
    CASE level
      WHEN 'not_yet' THEN 0
      WHEN 'emerging' THEN 1
      WHEN 'developing' THEN 2
      WHEN 'mastered' THEN 3
    END
  ) STORED,
  rated_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  rated_at timestamptz NOT NULL DEFAULT now(),
  is_latest_for_submission boolean NOT NULL DEFAULT true
);

CREATE INDEX IF NOT EXISTS idx_skill_ratings_student_skill
  ON public.topic_skill_ratings(student_id, skill_id, rated_at DESC);
CREATE INDEX IF NOT EXISTS idx_skill_ratings_submission
  ON public.topic_skill_ratings(submission_id);

ALTER TABLE public.topic_skill_ratings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "topic_skill_ratings_admin_all" ON public.topic_skill_ratings;
CREATE POLICY "topic_skill_ratings_admin_all" ON public.topic_skill_ratings
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

DROP POLICY IF EXISTS "topic_skill_ratings_teacher_select" ON public.topic_skill_ratings;
CREATE POLICY "topic_skill_ratings_teacher_select" ON public.topic_skill_ratings
  FOR SELECT TO authenticated
  USING (
    public.is_approved_teacher()
    AND EXISTS (
      SELECT 1 FROM public.submissions s
      JOIN public.assignments a ON a.id = s.assignment_id
      JOIN public.classes c ON c.id = a.class_id
      WHERE s.id = topic_skill_ratings.submission_id
        AND a.teacher_id = (select auth.uid())
        AND c.teacher_id = (select auth.uid())
    )
  );

-- Teachers write ratings only via the transactional review_submission_and_rate RPC
DROP POLICY IF EXISTS "topic_skill_ratings_parent_select" ON public.topic_skill_ratings;
CREATE POLICY "topic_skill_ratings_parent_select" ON public.topic_skill_ratings
  FOR SELECT TO authenticated
  USING (public.is_confirmed_parent_of_student(student_id));

CREATE TABLE IF NOT EXISTS public.submission_teacher_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  assignment_id uuid NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
  teacher_id uuid NOT NULL REFERENCES public.teachers(id) ON DELETE RESTRICT,
  comment text NOT NULL DEFAULT '',
  kind text NOT NULL DEFAULT 'checked' CHECK (kind IN ('checked', 'redo_requested')),
  idempotency_key text UNIQUE,
  sent_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sub_teacher_feedback_student
  ON public.submission_teacher_feedback(student_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_sub_teacher_feedback_submission
  ON public.submission_teacher_feedback(submission_id, sent_at DESC);

ALTER TABLE public.submission_teacher_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "stf_admin_all" ON public.submission_teacher_feedback;
CREATE POLICY "stf_admin_all" ON public.submission_teacher_feedback
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

DROP POLICY IF EXISTS "stf_teacher_select" ON public.submission_teacher_feedback;
CREATE POLICY "stf_teacher_select" ON public.submission_teacher_feedback
  FOR SELECT TO authenticated
  USING (public.is_approved_teacher() AND teacher_id = (select auth.uid()));

DROP POLICY IF EXISTS "stf_parent_select" ON public.submission_teacher_feedback;
CREATE POLICY "stf_parent_select" ON public.submission_teacher_feedback
  FOR SELECT TO authenticated
  USING (public.is_confirmed_parent_of_student(student_id));

CREATE TABLE IF NOT EXISTS public.badge_definitions (
  code text PRIMARY KEY,
  title text NOT NULL,
  description text NOT NULL,
  icon_key text NOT NULL DEFAULT 'trophy',
  sort_order integer NOT NULL DEFAULT 0
);

INSERT INTO public.badge_definitions (code, title, description, icon_key, sort_order) VALUES
  ('first_activity_done', 'First Activity Done', 'Completed and had your first activity checked by your teacher.', 'star', 1),
  ('three_activities_done', 'Active Learner', 'Completed 3 checked learning activities.', 'trophy', 2),
  ('five_activities_done', 'Super Star Learner', 'Completed 5 checked learning activities.', 'award', 3)
ON CONFLICT (code) DO UPDATE SET
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  icon_key = EXCLUDED.icon_key,
  sort_order = EXCLUDED.sort_order;

ALTER TABLE public.badge_definitions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "badge_definitions_auth_select" ON public.badge_definitions;
CREATE POLICY "badge_definitions_auth_select" ON public.badge_definitions
  FOR SELECT TO authenticated USING (true);

CREATE TABLE IF NOT EXISTS public.student_badges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  badge_code text NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  icon_key text NOT NULL DEFAULT 'trophy',
  topic_id uuid REFERENCES public.topics(id) ON DELETE SET NULL,
  submission_id uuid REFERENCES public.submissions(id) ON DELETE SET NULL,
  earned_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_id, badge_code)
);

CREATE INDEX IF NOT EXISTS idx_student_badges_student
  ON public.student_badges(student_id, earned_at DESC);

ALTER TABLE public.student_badges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "student_badges_admin_all" ON public.student_badges;
CREATE POLICY "student_badges_admin_all" ON public.student_badges
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

DROP POLICY IF EXISTS "student_badges_teacher_select" ON public.student_badges;
CREATE POLICY "student_badges_teacher_select" ON public.student_badges
  FOR SELECT TO authenticated
  USING (public.is_approved_teacher() AND public.is_teacher_of_student(student_id));

DROP POLICY IF EXISTS "student_badges_parent_select" ON public.student_badges;
CREATE POLICY "student_badges_parent_select" ON public.student_badges
  FOR SELECT TO authenticated
  USING (public.is_confirmed_parent_of_student(student_id));

-- ============================================================
-- 6. Server-Computed Progress Views (Thresholds Documented in docs/PROGRESS_FLOW.md)
--    Mapping: not_yet=0, emerging=1, developing=2, mastered=3
--    avg_score < 0.75 -> Not yet | < 1.75 -> Emerging | < 2.50 -> Developing | >= 2.50 -> Mastered
-- ============================================================
CREATE OR REPLACE VIEW public.v_child_skill_latest
WITH (security_invoker = true) AS
SELECT DISTINCT ON (r.student_id, r.skill_id)
  r.id,
  r.student_id,
  r.topic_id,
  r.skill_id,
  r.submission_id,
  r.level,
  r.score,
  r.rated_by,
  r.rated_at
FROM public.topic_skill_ratings r
JOIN public.submissions s ON s.id = r.submission_id
JOIN public.topic_skills ts ON ts.id = r.skill_id
WHERE s.is_current = true
  AND s.status = 'checked'
  AND r.is_latest_for_submission = true
  AND ts.archived_at IS NULL
ORDER BY r.student_id, r.skill_id, r.rated_at DESC, r.id DESC;

CREATE OR REPLACE VIEW public.v_child_topic_progress
WITH (security_invoker = true) AS
SELECT
  l.student_id,
  l.topic_id,
  t.title AS topic_title,
  t.quarter,
  t.week_label,
  t.theme,
  count(l.skill_id)::integer AS rated_skills_count,
  (SELECT count(*)::integer FROM public.topic_skills ts WHERE ts.topic_id = l.topic_id AND ts.archived_at IS NULL) AS total_skills_count,
  round(avg(l.score), 2) AS avg_score,
  round((avg(l.score) / 3.0) * 100)::integer AS progress_pct,
  CASE
    WHEN avg(l.score) < 0.75 THEN 'not_yet'
    WHEN avg(l.score) < 1.75 THEN 'emerging'
    WHEN avg(l.score) < 2.50 THEN 'developing'
    ELSE 'mastered'
  END AS level_code,
  CASE
    WHEN avg(l.score) < 0.75 THEN 'Not yet'
    WHEN avg(l.score) < 1.75 THEN 'Emerging'
    WHEN avg(l.score) < 2.50 THEN 'Developing'
    ELSE 'Mastered'
  END AS level_label,
  max(l.rated_at) AS last_rated_at
FROM public.v_child_skill_latest l
JOIN public.topics t ON t.id = l.topic_id
GROUP BY l.student_id, l.topic_id, t.title, t.quarter, t.week_label, t.theme;

GRANT SELECT ON public.v_child_skill_latest TO authenticated;
GRANT SELECT ON public.v_child_topic_progress TO authenticated;

-- ============================================================
-- 7. Audit Triggers on New Tables (no PII/comment leaks in log_event)
-- ============================================================
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['topic_skills', 'topic_skill_ratings', 'student_badges']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_audit_%I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION audit.record_change()',
      tbl, tbl
    );
  END LOOP;
END $$;

-- ============================================================
-- 8. Update Submission Notification Trigger (Avoid Duplicates with RPCs)
-- ============================================================
CREATE OR REPLACE FUNCTION public.trg_notify_submission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_teacher_id uuid;
  v_title text;
  v_class_id uuid;
  v_class_name text;
  v_teacher_name text;
  v_parent_id uuid;
  v_type text;
  v_heading text;
BEGIN
  IF NEW.assignment_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT a.teacher_id, a.title, a.class_id, coalesce(c.name, 'Class'), coalesce(p.full_name, 'Teacher')
  INTO v_teacher_id, v_title, v_class_id, v_class_name, v_teacher_name
  FROM public.assignments a
  LEFT JOIN public.classes c ON c.id = a.class_id
  LEFT JOIN public.profiles p ON p.id = a.teacher_id
  WHERE a.id = NEW.assignment_id;

  IF TG_OP = 'INSERT' AND NEW.status = 'submitted' THEN
    IF v_teacher_id IS NOT NULL THEN
      PERFORM public.create_notification(
        v_teacher_id,
        'submission_received',
        'New Submission: ' || coalesce(v_title, 'Activity'),
        'A parent submitted work in ' || coalesce(v_class_name, 'your class') || '.',
        '/teacher/submissions'
      );
      PERFORM public.enqueue_notification_email(
        v_teacher_id,
        'submission_received',
        'submissions_and_approvals',
        v_class_id,
        v_class_name,
        v_teacher_name,
        coalesce(v_title, 'Activity Submission'),
        '/teacher/submissions',
        'sub_received:' || NEW.id::text || ':' || v_teacher_id::text
      );
    END IF;
  ELSIF TG_OP = 'UPDATE'
     AND NEW.status IN ('reviewed', 'returned')
     AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.rating IS DISTINCT FROM NEW.rating) THEN
    -- Legacy status updates only; 'checked' and 'redo_requested' notify inside their RPCs.
    v_type := CASE
      WHEN lower(coalesce(NEW.status, '')) = 'returned' THEN 'submission_returned'
      ELSE 'submission_reviewed'
    END;
    v_heading := CASE
      WHEN v_type = 'submission_returned' THEN 'Activity Returned: ' || coalesce(v_title, 'Activity')
      ELSE 'Activity Reviewed: ' || coalesce(v_title, 'Activity')
    END;

    FOR v_parent_id IN
      SELECT sp.parent_id
      FROM public.student_parents sp
      JOIN public.students st ON st.id = sp.student_id
      WHERE sp.student_id = NEW.student_id
        AND st.approval_status = 'approved'
    LOOP
      PERFORM public.create_notification(
        v_parent_id,
        v_type,
        v_heading,
        'Your child''s submission in ' || coalesce(v_class_name, 'Class') || ' was updated.',
        '/parent/activities'
      );
      PERFORM public.enqueue_notification_email(
        v_parent_id,
        v_type,
        'submissions_and_approvals',
        v_class_id,
        v_class_name,
        v_teacher_name,
        coalesce(v_title, 'Activity Update'),
        '/parent/activities',
        'sub_update:' || NEW.id::text || ':' || v_type || ':' || v_parent_id::text
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

-- ============================================================
-- 9. Transactional RPCs (Admin, Teacher, Parent, Progress Summaries)
-- ============================================================

-- 9a. Admin: Remove skill safely (archive if ratings exist, else delete)
CREATE OR REPLACE FUNCTION public.admin_remove_or_archive_topic_skill(p_skill_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, audit
AS $$
DECLARE
  v_has_ratings boolean;
BEGIN
  IF NOT public.is_admin_or_superadmin() THEN
    RAISE EXCEPTION 'Forbidden: Only MSWD Administrators can manage curriculum skills.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.topic_skill_ratings WHERE skill_id = p_skill_id
  ) INTO v_has_ratings;

  IF v_has_ratings THEN
    UPDATE public.topic_skills
    SET archived_at = now(), updated_at = now()
    WHERE id = p_skill_id;

    PERFORM public.log_event('topic_skill_archived', jsonb_build_object('skill_id', p_skill_id));
    RETURN jsonb_build_object('ok', true, 'action', 'archived');
  ELSE
    DELETE FROM public.topic_skills WHERE id = p_skill_id;
    PERFORM public.log_event('topic_skill_deleted', jsonb_build_object('skill_id', p_skill_id));
    RETURN jsonb_build_object('ok', true, 'action', 'deleted');
  END IF;
END;
$$;

-- 9b. Teacher: Assign a topic from an assigned curriculum guide to a week for their own class
CREATE OR REPLACE FUNCTION public.assign_topic_to_class(
  p_topic_id uuid,
  p_class_id uuid,
  p_title text,
  p_instructions text DEFAULT NULL,
  p_week_label text DEFAULT NULL,
  p_due_at timestamptz DEFAULT NULL,
  p_material_id uuid DEFAULT NULL
)
RETURNS public.assignments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, audit
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_topic record;
  v_row public.assignments;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_teacher() THEN
    RAISE EXCEPTION 'Forbidden: Approved teacher account required.';
  END IF;

  IF NOT public.is_class_teacher_owner(p_class_id) THEN
    RAISE EXCEPTION 'Forbidden: You can only assign topics to your own class.';
  END IF;

  SELECT t.id, t.curriculum_id, t.quarter, t.week_label, t.title
  INTO v_topic
  FROM public.topics t
  WHERE t.id = p_topic_id AND t.archived_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Topic not found or archived.';
  END IF;

  IF NOT public.is_teacher_assigned_curriculum(v_topic.curriculum_id) THEN
    RAISE EXCEPTION 'Forbidden: This curriculum guide has not been assigned to you by MSWDO.';
  END IF;

  INSERT INTO public.assignments (
    topic_id,
    class_id,
    teacher_id,
    title,
    instructions,
    quarter,
    week_label,
    due_at,
    material_id
  )
  VALUES (
    v_topic.id,
    p_class_id,
    v_uid,
    coalesce(nullif(trim(p_title), ''), v_topic.title),
    nullif(trim(coalesce(p_instructions, '')), ''),
    v_topic.quarter,
    coalesce(nullif(trim(coalesce(p_week_label, '')), ''), v_topic.week_label),
    p_due_at,
    p_material_id
  )
  RETURNING * INTO v_row;

  PERFORM public.log_event(
    'topic_assigned_to_class',
    jsonb_build_object('assignment_id', v_row.id, 'topic_id', v_topic.id, 'class_id', p_class_id)
  );

  RETURN v_row;
END;
$$;

-- 9c. Parent: Submit or resubmit (after redo_requested) an activity for a confirmed-linked child
CREATE OR REPLACE FUNCTION public.submit_child_activity(
  p_assignment_id uuid,
  p_student_id uuid,
  p_notes text DEFAULT NULL,
  p_file_url text DEFAULT NULL,
  p_file_name text DEFAULT NULL,
  p_mime_type text DEFAULT NULL,
  p_file_size_bytes bigint DEFAULT NULL
)
RETURNS public.submissions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, audit
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_assignment record;
  v_existing record;
  v_next_attempt integer := 1;
  v_new_sub public.submissions;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Your session has expired. Please sign in again.';
  END IF;

  IF NOT public.is_confirmed_parent_of_student(p_student_id) THEN
    RAISE EXCEPTION 'Forbidden: You can only submit work for your own approved child.';
  END IF;

  SELECT a.id, a.class_id, a.archived_at
  INTO v_assignment
  FROM public.assignments a
  WHERE a.id = p_assignment_id;

  IF NOT FOUND OR v_assignment.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This activity assignment is no longer active.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.enrollments e
    WHERE e.student_id = p_student_id
      AND e.class_id = v_assignment.class_id
      AND e.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Forbidden: This activity was not assigned to your child''s class.';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.submissions
  WHERE assignment_id = p_assignment_id
    AND student_id = p_student_id
    AND is_current = true
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.status IN ('redo_requested', 'needs_revision', 'returned') THEN
      v_next_attempt := coalesce(v_existing.attempt_number, 1) + 1;
      UPDATE public.submissions
      SET is_current = false
      WHERE id = v_existing.id;
    ELSE
      RAISE EXCEPTION 'This activity has already been submitted. You can resubmit if your teacher asks for a redo.';
    END IF;
  END IF;

  INSERT INTO public.submissions (
    assignment_id,
    student_id,
    submitted_by,
    notes,
    status,
    attempt_number,
    is_current,
    submitted_at
  )
  VALUES (
    p_assignment_id,
    p_student_id,
    v_uid,
    nullif(trim(coalesce(p_notes, '')), ''),
    'submitted',
    v_next_attempt,
    true,
    now()
  )
  RETURNING * INTO v_new_sub;

  IF v_existing.id IS NOT NULL THEN
    UPDATE public.submissions
    SET superseded_by = v_new_sub.id
    WHERE id = v_existing.id;
  END IF;

  IF nullif(trim(coalesce(p_file_url, '')), '') IS NOT NULL THEN
    INSERT INTO public.submission_files (
      submission_id,
      file_url,
      file_name,
      mime_type,
      file_size_bytes
    )
    VALUES (
      v_new_sub.id,
      trim(p_file_url),
      coalesce(nullif(trim(coalesce(p_file_name, '')), ''), 'submission_file'),
      nullif(trim(coalesce(p_mime_type, '')), ''),
      p_file_size_bytes
    );
  END IF;

  PERFORM public.log_event(
    'activity_submitted',
    jsonb_build_object(
      'submission_id', v_new_sub.id,
      'assignment_id', p_assignment_id,
      'student_id', p_student_id,
      'attempt_number', v_next_attempt
    )
  );

  RETURN v_new_sub;
END;
$$;

-- 9d. Teacher: Save ratings & feedback, mark checked, award badges, notify & enqueue email (atomic & idempotent)
CREATE OR REPLACE FUNCTION public.review_submission_and_rate(
  p_submission_id uuid,
  p_ratings jsonb,
  p_comment text DEFAULT '',
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, audit
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sub record;
  v_teacher_name text;
  v_class_name text;
  v_topic_title text;
  v_active_skill_count integer := 0;
  v_rated_count integer := 0;
  v_item jsonb;
  v_skill_id uuid;
  v_level text;
  v_checked_count integer := 0;
  v_topic_mastered boolean := false;
  v_parent_id uuid;
  v_clean_comment text := coalesce(trim(coalesce(p_comment, '')), '');
  v_existing_fb record;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_teacher() THEN
    RAISE EXCEPTION 'Forbidden: Approved teacher account required.';
  END IF;

  IF p_idempotency_key IS NOT NULL AND trim(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existing_fb
    FROM public.submission_teacher_feedback
    WHERE idempotency_key = trim(p_idempotency_key)
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'ok', true,
        'idempotent_replay', true,
        'submission_id', v_existing_fb.submission_id,
        'status', 'checked'
      );
    END IF;
  END IF;

  SELECT
    s.id,
    s.student_id,
    s.assignment_id,
    s.is_current,
    a.topic_id,
    a.class_id,
    a.teacher_id AS assignment_teacher_id,
    a.title AS assignment_title,
    c.teacher_id AS class_teacher_id,
    c.name AS class_name
  INTO v_sub
  FROM public.submissions s
  JOIN public.assignments a ON a.id = s.assignment_id
  JOIN public.classes c ON c.id = a.class_id
  WHERE s.id = p_submission_id
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found.';
  END IF;

  IF v_sub.assignment_teacher_id <> v_uid OR v_sub.class_teacher_id <> v_uid THEN
    RAISE EXCEPTION 'Forbidden: You can only check and rate submissions for your own class and assignments.';
  END IF;

  IF v_sub.is_current IS NOT TRUE THEN
    RAISE EXCEPTION 'This submission has been superseded by a newer attempt.';
  END IF;

  IF jsonb_typeof(p_ratings) <> 'array' THEN
    RAISE EXCEPTION 'Skill ratings must be provided as an array.';
  END IF;

  IF v_sub.topic_id IS NOT NULL THEN
    SELECT count(*)::integer INTO v_active_skill_count
    FROM public.topic_skills
    WHERE topic_id = v_sub.topic_id AND archived_at IS NULL;

    SELECT title INTO v_topic_title
    FROM public.topics
    WHERE id = v_sub.topic_id;
  END IF;

  -- Mark prior ratings for this submission non-latest (keeps full rating history if re-checked)
  UPDATE public.topic_skill_ratings
  SET is_latest_for_submission = false
  WHERE submission_id = p_submission_id AND is_latest_for_submission = true;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_ratings)
  LOOP
    v_skill_id := (v_item ->> 'skill_id')::uuid;
    v_level := lower(trim(coalesce(v_item ->> 'level', '')));

    IF v_level NOT IN ('not_yet', 'emerging', 'developing', 'mastered') THEN
      RAISE EXCEPTION 'Invalid skill level: %. Must be not_yet, emerging, developing, or mastered.', v_level;
    END IF;

    IF v_sub.topic_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.topic_skills ts
      WHERE ts.id = v_skill_id
        AND ts.topic_id = v_sub.topic_id
        AND ts.archived_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Skill % does not belong to this assignment''s active topic.', v_skill_id;
    END IF;

    INSERT INTO public.topic_skill_ratings (
      submission_id,
      student_id,
      topic_id,
      skill_id,
      level,
      rated_by,
      rated_at,
      is_latest_for_submission
    )
    VALUES (
      p_submission_id,
      v_sub.student_id,
      v_sub.topic_id,
      v_skill_id,
      v_level,
      v_uid,
      now(),
      true
    );
    v_rated_count := v_rated_count + 1;
  END LOOP;

  IF v_active_skill_count > 0 THEN
    SELECT count(DISTINCT skill_id)::integer INTO v_rated_count
    FROM public.topic_skill_ratings
    WHERE submission_id = p_submission_id
      AND is_latest_for_submission = true;

    IF v_rated_count < v_active_skill_count THEN
      RAISE EXCEPTION 'Please select a level for every skill before sending (% of % rated).', v_rated_count, v_active_skill_count;
    END IF;
  END IF;

  UPDATE public.submissions
  SET
    status = 'checked',
    feedback = nullif(v_clean_comment, ''),
    reviewed_by = v_uid,
    reviewed_at = now(),
    checked_by = v_uid,
    checked_at = now()
  WHERE id = p_submission_id;

  INSERT INTO public.submission_teacher_feedback (
    submission_id,
    student_id,
    assignment_id,
    teacher_id,
    comment,
    kind,
    idempotency_key,
    sent_at
  )
  VALUES (
    p_submission_id,
    v_sub.student_id,
    v_sub.assignment_id,
    v_uid,
    v_clean_comment,
    'checked',
    nullif(trim(coalesce(p_idempotency_key, '')), ''),
    now()
  );

  -- Award server-side badges
  SELECT count(*)::integer INTO v_checked_count
  FROM public.submissions
  WHERE student_id = v_sub.student_id
    AND status = 'checked'
    AND is_current = true;

  IF v_checked_count >= 1 THEN
    INSERT INTO public.student_badges (student_id, badge_code, title, description, icon_key, submission_id)
    SELECT v_sub.student_id, bd.code, bd.title, bd.description, bd.icon_key, p_submission_id
    FROM public.badge_definitions bd WHERE bd.code = 'first_activity_done'
    ON CONFLICT (student_id, badge_code) DO NOTHING;
  END IF;

  IF v_checked_count >= 3 THEN
    INSERT INTO public.student_badges (student_id, badge_code, title, description, icon_key, submission_id)
    SELECT v_sub.student_id, bd.code, bd.title, bd.description, bd.icon_key, p_submission_id
    FROM public.badge_definitions bd WHERE bd.code = 'three_activities_done'
    ON CONFLICT (student_id, badge_code) DO NOTHING;
  END IF;

  IF v_checked_count >= 5 THEN
    INSERT INTO public.student_badges (student_id, badge_code, title, description, icon_key, submission_id)
    SELECT v_sub.student_id, bd.code, bd.title, bd.description, bd.icon_key, p_submission_id
    FROM public.badge_definitions bd WHERE bd.code = 'five_activities_done'
    ON CONFLICT (student_id, badge_code) DO NOTHING;
  END IF;

  IF v_sub.topic_id IS NOT NULL AND v_active_skill_count > 0 THEN
    SELECT (
      count(*) = v_active_skill_count
      AND bool_and(l.level = 'mastered')
    )
    INTO v_topic_mastered
    FROM public.v_child_skill_latest l
    WHERE l.student_id = v_sub.student_id
      AND l.topic_id = v_sub.topic_id;

    IF coalesce(v_topic_mastered, false) THEN
      INSERT INTO public.student_badges (
        student_id, badge_code, title, description, icon_key, topic_id, submission_id
      )
      VALUES (
        v_sub.student_id,
        'topic_master:' || v_sub.topic_id::text,
        coalesce(v_topic_title, 'Topic') || ' Master',
        'Mastered every skill in ' || coalesce(v_topic_title, 'this topic') || '.',
        'trophy',
        v_sub.topic_id,
        p_submission_id
      )
      ON CONFLICT (student_id, badge_code) DO NOTHING;
    END IF;
  END IF;

  SELECT coalesce(full_name, 'Your teacher') INTO v_teacher_name
  FROM public.profiles WHERE id = v_uid;
  v_class_name := coalesce(v_sub.class_name, 'Class');

  FOR v_parent_id IN
    SELECT sp.parent_id
    FROM public.student_parents sp
    JOIN public.students st ON st.id = sp.student_id
    WHERE sp.student_id = v_sub.student_id
      AND st.approval_status = 'approved'
  LOOP
    PERFORM public.create_notification(
      v_parent_id,
      'submission_checked',
      'Progress Updated: ' || coalesce(v_topic_title, v_sub.assignment_title, 'Activity'),
      v_teacher_name || ' checked your child''s work and shared skill ratings & feedback.',
      '/parent/progress'
    );
    PERFORM public.enqueue_notification_email(
      v_parent_id,
      'submission_checked',
      'submissions_and_approvals',
      v_sub.class_id,
      v_class_name,
      v_teacher_name,
      coalesce(v_topic_title, v_sub.assignment_title, 'Activity Checked'),
      '/parent/progress',
      'sub_checked:' || p_submission_id::text || ':' || coalesce(nullif(trim(coalesce(p_idempotency_key, '')), ''), 'v1') || ':' || v_parent_id::text
    );
  END LOOP;

  PERFORM public.log_event(
    'submission_checked_and_rated',
    jsonb_build_object(
      'submission_id', p_submission_id,
      'assignment_id', v_sub.assignment_id,
      'student_id', v_sub.student_id,
      'topic_id', v_sub.topic_id,
      'skills_rated', v_rated_count
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'submission_id', p_submission_id,
    'status', 'checked',
    'skills_rated', v_rated_count
  );
END;
$$;

-- 9e. Teacher: Ask Parent to Redo submission
CREATE OR REPLACE FUNCTION public.ask_submission_redo(
  p_submission_id uuid,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, audit
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sub record;
  v_teacher_name text;
  v_parent_id uuid;
  v_clean_reason text := coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Please try again and resubmit.');
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_teacher() THEN
    RAISE EXCEPTION 'Forbidden: Approved teacher account required.';
  END IF;

  SELECT
    s.id,
    s.student_id,
    s.assignment_id,
    s.is_current,
    a.class_id,
    a.teacher_id AS assignment_teacher_id,
    a.title AS assignment_title,
    c.teacher_id AS class_teacher_id,
    c.name AS class_name
  INTO v_sub
  FROM public.submissions s
  JOIN public.assignments a ON a.id = s.assignment_id
  JOIN public.classes c ON c.id = a.class_id
  WHERE s.id = p_submission_id
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found.';
  END IF;

  IF v_sub.assignment_teacher_id <> v_uid OR v_sub.class_teacher_id <> v_uid THEN
    RAISE EXCEPTION 'Forbidden: You can only request a redo for submissions in your own class.';
  END IF;

  IF v_sub.is_current IS NOT TRUE THEN
    RAISE EXCEPTION 'This submission has already been superseded.';
  END IF;

  UPDATE public.submissions
  SET
    status = 'redo_requested',
    redo_reason = v_clean_reason,
    redo_requested_at = now(),
    feedback = v_clean_reason,
    reviewed_by = v_uid,
    reviewed_at = now()
  WHERE id = p_submission_id;

  INSERT INTO public.submission_teacher_feedback (
    submission_id,
    student_id,
    assignment_id,
    teacher_id,
    comment,
    kind,
    sent_at
  )
  VALUES (
    p_submission_id,
    v_sub.student_id,
    v_sub.assignment_id,
    v_uid,
    v_clean_reason,
    'redo_requested',
    now()
  );

  SELECT coalesce(full_name, 'Your teacher') INTO v_teacher_name
  FROM public.profiles WHERE id = v_uid;

  FOR v_parent_id IN
    SELECT sp.parent_id
    FROM public.student_parents sp
    JOIN public.students st ON st.id = sp.student_id
    WHERE sp.student_id = v_sub.student_id
      AND st.approval_status = 'approved'
  LOOP
    PERFORM public.create_notification(
      v_parent_id,
      'submission_redo_requested',
      'Redo Requested: ' || coalesce(v_sub.assignment_title, 'Activity'),
      v_teacher_name || ' asked for another try on this activity.',
      '/parent/activities'
    );
    PERFORM public.enqueue_notification_email(
      v_parent_id,
      'submission_redo_requested',
      'submissions_and_approvals',
      v_sub.class_id,
      coalesce(v_sub.class_name, 'Class'),
      v_teacher_name,
      coalesce(v_sub.assignment_title, 'Activity Redo Requested'),
      '/parent/activities',
      'sub_redo:' || p_submission_id::text || ':' || v_parent_id::text
    );
  END LOOP;

  PERFORM public.log_event(
    'submission_redo_requested',
    jsonb_build_object(
      'submission_id', p_submission_id,
      'assignment_id', v_sub.assignment_id,
      'student_id', v_sub.student_id
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'submission_id', p_submission_id,
    'status', 'redo_requested'
  );
END;
$$;

-- 9f. Server-computed Child Progress Overview (for Parent Progress Tab, Home Card, and Teacher/Admin Inspection)
CREATE OR REPLACE FUNCTION public.get_child_progress_overview(p_student_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_allowed boolean := false;
  v_teacher_name text;
  v_last_updated timestamptz;
  v_topics jsonb;
  v_feedback jsonb;
  v_badges jsonb;
  v_week_finished integer := 0;
  v_strongest text;
  v_practice text;
BEGIN
  IF p_student_id IS NULL THEN
    RAISE EXCEPTION 'Student ID is required.';
  END IF;

  v_allowed := public.is_admin_or_superadmin()
    OR public.is_confirmed_parent_of_student(p_student_id)
    OR (public.is_approved_teacher() AND public.is_teacher_of_student(p_student_id));

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Forbidden: You do not have access to this child''s progress.';
  END IF;

  SELECT coalesce(p.full_name, 'Day Care Teacher')
  INTO v_teacher_name
  FROM public.enrollments e
  JOIN public.classes c ON c.id = e.class_id
  LEFT JOIN public.profiles p ON p.id = c.teacher_id
  WHERE e.student_id = p_student_id
    AND e.status = 'active'
  ORDER BY e.enrolled_at DESC NULLS LAST
  LIMIT 1;

  SELECT max(rated_at) INTO v_last_updated
  FROM public.v_child_skill_latest
  WHERE student_id = p_student_id;

  -- Build per-topic cards for topics assigned to the child's class or already rated
  SELECT coalesce(jsonb_agg(topic_obj ORDER BY quarter NULLS LAST, sort_order, topic_title), '[]'::jsonb)
  INTO v_topics
  FROM (
    WITH relevant_topics AS (
      SELECT DISTINCT t.id, t.title, t.quarter, t.week_label, t.theme, t.sort_order
      FROM public.topics t
      WHERE t.archived_at IS NULL
        AND (
          EXISTS (
            SELECT 1 FROM public.assignments a
            JOIN public.enrollments e ON e.class_id = a.class_id
            WHERE a.topic_id = t.id
              AND a.archived_at IS NULL
              AND e.student_id = p_student_id
              AND e.status = 'active'
          )
          OR EXISTS (
            SELECT 1 FROM public.v_child_skill_latest l
            WHERE l.topic_id = t.id AND l.student_id = p_student_id
          )
        )
    )
    SELECT
      rt.quarter,
      rt.sort_order,
      rt.title AS topic_title,
      jsonb_build_object(
        'topic_id', rt.id,
        'title', rt.title,
        'quarter', rt.quarter,
        'week_label', rt.week_label,
        'theme', rt.theme,
        'rated_skills_count', coalesce(p.rated_skills_count, 0),
        'total_skills_count', (SELECT count(*)::integer FROM public.topic_skills ts WHERE ts.topic_id = rt.id AND ts.archived_at IS NULL),
        'progress_pct', p.progress_pct,
        'level_code', p.level_code,
        'level_label', coalesce(p.level_label, 'Not rated yet'),
        'last_rated_at', p.last_rated_at,
        'skills', (
          SELECT coalesce(jsonb_agg(
            jsonb_build_object(
              'skill_id', ts.id,
              'title', ts.title,
              'eccd_reference', ts.eccd_reference,
              'level_code', l.level,
              'level_label', CASE l.level
                WHEN 'not_yet' THEN 'Not yet'
                WHEN 'emerging' THEN 'Emerging'
                WHEN 'developing' THEN 'Developing'
                WHEN 'mastered' THEN 'Mastered'
                ELSE 'Not rated yet'
              END,
              'rated_at', l.rated_at
            ) ORDER BY ts.sort_order, ts.created_at
          ), '[]'::jsonb)
          FROM public.topic_skills ts
          LEFT JOIN public.v_child_skill_latest l
            ON l.skill_id = ts.id AND l.student_id = p_student_id
          WHERE ts.topic_id = rt.id AND ts.archived_at IS NULL
        )
      ) AS topic_obj
    FROM relevant_topics rt
    LEFT JOIN public.v_child_topic_progress p
      ON p.topic_id = rt.id AND p.student_id = p_student_id
  ) sub;

  SELECT jsonb_build_object(
    'comment', f.comment,
    'teacher_name', coalesce(p.full_name, v_teacher_name, 'Day Care Teacher'),
    'sent_at', f.sent_at,
    'kind', f.kind,
    'assignment_title', a.title,
    'topic_title', t.title
  )
  INTO v_feedback
  FROM public.submission_teacher_feedback f
  JOIN public.assignments a ON a.id = f.assignment_id
  LEFT JOIN public.topics t ON t.id = a.topic_id
  LEFT JOIN public.profiles p ON p.id = f.teacher_id
  WHERE f.student_id = p_student_id
    AND f.kind = 'checked'
  ORDER BY f.sent_at DESC
  LIMIT 1;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', sb.id,
      'badge_code', sb.badge_code,
      'title', sb.title,
      'description', sb.description,
      'icon_key', sb.icon_key,
      'topic_id', sb.topic_id,
      'earned_at', sb.earned_at
    ) ORDER BY sb.earned_at DESC
  ), '[]'::jsonb)
  INTO v_badges
  FROM public.student_badges sb
  WHERE sb.student_id = p_student_id;

  SELECT count(*)::integer INTO v_week_finished
  FROM public.submissions s
  WHERE s.student_id = p_student_id
    AND s.status = 'checked'
    AND s.is_current = true
    AND s.checked_at >= date_trunc('week', now());

  SELECT topic_title INTO v_strongest
  FROM public.v_child_topic_progress
  WHERE student_id = p_student_id
  ORDER BY progress_pct DESC, last_rated_at DESC
  LIMIT 1;

  SELECT topic_title INTO v_practice
  FROM public.v_child_topic_progress
  WHERE student_id = p_student_id
    AND progress_pct < 100
  ORDER BY progress_pct ASC, last_rated_at ASC
  LIMIT 1;

  RETURN jsonb_build_object(
    'student_id', p_student_id,
    'teacher_name', coalesce(v_teacher_name, 'Day Care Teacher'),
    'last_updated_at', v_last_updated,
    'topics', v_topics,
    'latest_feedback', v_feedback,
    'badges', v_badges,
    'weekly_summary', jsonb_build_object(
      'activities_finished_this_week', v_week_finished,
      'strongest_topic', v_strongest,
      'practice_topic', CASE WHEN v_practice IS DISTINCT FROM v_strongest THEN v_practice ELSE NULL END
    )
  );
END;
$$;

-- 9g. Server-computed Teacher Class Progress Summary
CREATE OR REPLACE FUNCTION public.get_teacher_class_progress_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_pending integer := 0;
  v_checked integer := 0;
  v_redo integer := 0;
  v_topics jsonb;
  v_learners jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_teacher() THEN
    RAISE EXCEPTION 'Forbidden: Approved teacher account required.';
  END IF;

  SELECT
    count(*) FILTER (WHERE s.status = 'submitted')::integer,
    count(*) FILTER (WHERE s.status = 'checked')::integer,
    count(*) FILTER (WHERE s.status = 'redo_requested')::integer
  INTO v_pending, v_checked, v_redo
  FROM public.submissions s
  JOIN public.assignments a ON a.id = s.assignment_id
  JOIN public.classes c ON c.id = a.class_id
  WHERE a.teacher_id = v_uid
    AND c.teacher_id = v_uid
    AND s.is_current = true;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'topic_id', sub.topic_id,
      'topic_title', sub.topic_title,
      'quarter', sub.quarter,
      'learners_rated', sub.learners_rated,
      'avg_pct', sub.avg_pct,
      'avg_level_label', CASE
        WHEN sub.avg_score < 0.75 THEN 'Not yet'
        WHEN sub.avg_score < 1.75 THEN 'Emerging'
        WHEN sub.avg_score < 2.50 THEN 'Developing'
        ELSE 'Mastered'
      END
    ) ORDER BY sub.quarter NULLS LAST, sub.topic_title
  ), '[]'::jsonb)
  INTO v_topics
  FROM (
    SELECT
      p.topic_id,
      p.topic_title,
      p.quarter,
      count(DISTINCT p.student_id)::integer AS learners_rated,
      round(avg(p.avg_score), 2) AS avg_score,
      round(avg(p.progress_pct))::integer AS avg_pct
    FROM public.v_child_topic_progress p
    JOIN public.enrollments e ON e.student_id = p.student_id AND e.status = 'active'
    JOIN public.classes c ON c.id = e.class_id AND c.teacher_id = v_uid
    GROUP BY p.topic_id, p.topic_title, p.quarter
  ) sub;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'student_id', l.student_id,
      'topics', l.topics_arr
    )
  ), '[]'::jsonb)
  INTO v_learners
  FROM (
    SELECT
      p.student_id,
      jsonb_agg(
        jsonb_build_object(
          'topic_id', p.topic_id,
          'topic_title', p.topic_title,
          'level_code', p.level_code,
          'level_label', p.level_label,
          'progress_pct', p.progress_pct
        ) ORDER BY p.quarter NULLS LAST, p.topic_title
      ) AS topics_arr
    FROM public.v_child_topic_progress p
    JOIN public.enrollments e ON e.student_id = p.student_id AND e.status = 'active'
    JOIN public.classes c ON c.id = e.class_id AND c.teacher_id = v_uid
    GROUP BY p.student_id
  ) l;

  RETURN jsonb_build_object(
    'pending_check_count', v_pending,
    'checked_count', v_checked,
    'redo_requested_count', v_redo,
    'topic_averages', v_topics,
    'learner_topics', v_learners
  );
END;
$$;

-- 9h. Server-computed Admin Aggregate Progress Summary
CREATE OR REPLACE FUNCTION public.get_admin_progress_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pending integer := 0;
  v_checked integer := 0;
  v_redo integer := 0;
  v_by_center jsonb;
  v_by_topic jsonb;
BEGIN
  IF NOT public.is_admin_or_superadmin() THEN
    RAISE EXCEPTION 'Forbidden: MSWD Administrator access required.';
  END IF;

  SELECT
    count(*) FILTER (WHERE s.status = 'submitted')::integer,
    count(*) FILTER (WHERE s.status = 'checked')::integer,
    count(*) FILTER (WHERE s.status = 'redo_requested')::integer
  INTO v_pending, v_checked, v_redo
  FROM public.submissions s
  WHERE s.is_current = true
    AND s.assignment_id IS NOT NULL;

  SELECT coalesce(jsonb_agg(row_obj ORDER BY pending_count DESC, checked_count DESC, cdc_name), '[]'::jsonb)
  INTO v_by_center
  FROM (
    SELECT
      cdc.name AS cdc_name,
      count(*) FILTER (WHERE s.status = 'submitted')::integer AS pending_count,
      count(*) FILTER (WHERE s.status = 'checked')::integer AS checked_count,
      jsonb_build_object(
        'teacher_id', t.id,
        'teacher_name', coalesce(pr.full_name, 'Day Care Teacher'),
        'cdc_name', coalesce(cdc.name, 'Child Development Center'),
        'pending_count', count(*) FILTER (WHERE s.status = 'submitted')::integer,
        'checked_count', count(*) FILTER (WHERE s.status = 'checked')::integer,
        'redo_count', count(*) FILTER (WHERE s.status = 'redo_requested')::integer
      ) AS row_obj
    FROM public.teachers t
    LEFT JOIN public.profiles pr ON pr.id = t.id
    LEFT JOIN public.child_development_centers cdc ON cdc.id = t.cdc_id
    LEFT JOIN public.assignments a ON a.teacher_id = t.id AND a.archived_at IS NULL
    LEFT JOIN public.submissions s ON s.assignment_id = a.id AND s.is_current = true
    WHERE t.status = 'approved'
    GROUP BY t.id, pr.full_name, cdc.name
  ) sub;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'topic_id', sub.topic_id,
      'topic_title', sub.topic_title,
      'quarter', sub.quarter,
      'learners_rated', sub.learners_rated,
      'avg_pct', sub.avg_pct,
      'avg_level_label', CASE
        WHEN sub.avg_score < 0.75 THEN 'Not yet'
        WHEN sub.avg_score < 1.75 THEN 'Emerging'
        WHEN sub.avg_score < 2.50 THEN 'Developing'
        ELSE 'Mastered'
      END
    ) ORDER BY sub.quarter NULLS LAST, sub.topic_title
  ), '[]'::jsonb)
  INTO v_by_topic
  FROM (
    SELECT
      p.topic_id,
      p.topic_title,
      p.quarter,
      count(DISTINCT p.student_id)::integer AS learners_rated,
      round(avg(p.avg_score), 2) AS avg_score,
      round(avg(p.progress_pct))::integer AS avg_pct
    FROM public.v_child_topic_progress p
    GROUP BY p.topic_id, p.topic_title, p.quarter
  ) sub;

  RETURN jsonb_build_object(
    'pending_check_count', v_pending,
    'checked_count', v_checked,
    'redo_requested_count', v_redo,
    'by_teacher', v_by_center,
    'by_topic', v_by_topic
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_remove_or_archive_topic_skill(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assign_topic_to_class(uuid, uuid, text, text, text, timestamptz, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_child_activity(uuid, uuid, text, text, text, text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.review_submission_and_rate(uuid, jsonb, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ask_submission_redo(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_child_progress_overview(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_teacher_class_progress_summary() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_admin_progress_summary() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.admin_remove_or_archive_topic_skill(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_topic_to_class(uuid, uuid, text, text, text, timestamptz, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_child_activity(uuid, uuid, text, text, text, text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_submission_and_rate(uuid, jsonb, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ask_submission_redo(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_child_progress_overview(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_teacher_class_progress_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_progress_summary() TO authenticated;

-- Add new tables to Supabase Realtime publication if available
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['assignments', 'topic_skills', 'topic_skill_ratings', 'submission_teacher_feedback', 'student_badges']
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    EXCEPTION WHEN duplicate_object OR undefined_object THEN
      NULL;
    END;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
