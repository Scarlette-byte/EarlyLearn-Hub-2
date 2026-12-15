-- Migration 050 (EXPAND 2): Timestamps, Updated-At Triggers, Structural FKs & Missing FK Indexes
-- Idempotent, non-destructive. Keeps legacy columns intact for expand-migrate-contract compatibility.

-- 1. Normalize timestamp without time zone columns on cloud -> timestamptz (UTC)
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('profiles', 'categories', 'materials', 'announcements', 'submissions')
      AND column_name = 'created_at'
      AND data_type = 'timestamp without time zone'
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN %I TYPE timestamptz USING %I AT TIME ZONE ''UTC'', ALTER COLUMN %I SET DEFAULT now()',
      r.table_name, r.column_name, r.column_name, r.column_name
    );
  END LOOP;
END $$;

-- 2. Add updated_at columns where missing on mutable tables + shared BEFORE UPDATE trigger
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.curricula ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.topics ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.assignments ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.announcements ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.enrollments ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.child_development_centers ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'child_development_centers', 'profiles', 'teachers', 'parents', 'students',
    'classes', 'enrollments', 'categories', 'curricula', 'topics', 'topic_skills',
    'assignments', 'materials', 'submissions', 'announcements',
    'eccd_assessments', 'cdc_monitoring_reports', 'user_notification_settings'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = t AND column_name = 'updated_at'
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_set_updated_at ON public.%I', t);
      EXECUTE format(
        'CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',
        t
      );
    END IF;
  END LOOP;
END $$;

-- 3. Strengthen 3NF integrity with composite FK, archive FK, and partial unique indexes
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'topic_skills_id_topic_id_key'
  ) THEN
    ALTER TABLE public.topic_skills
      ADD CONSTRAINT topic_skills_id_topic_id_key UNIQUE (id, topic_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'topic_skill_ratings_skill_topic_fkey'
  ) THEN
    ALTER TABLE public.topic_skill_ratings
      ADD CONSTRAINT topic_skill_ratings_skill_topic_fkey
      FOREIGN KEY (skill_id, topic_id)
      REFERENCES public.topic_skills(id, topic_id)
      ON DELETE CASCADE NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'notifications_archive_user_id_fkey'
  ) THEN
    ALTER TABLE public.notifications_archive
      ADD CONSTRAINT notifications_archive_user_id_fkey
      FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE NOT VALID;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_ratings_one_latest_per_sub
  ON public.topic_skill_ratings(submission_id, skill_id)
  WHERE is_latest_for_submission = true;

CREATE UNIQUE INDEX IF NOT EXISTS idx_eccd_assessments_null_class_unique
  ON public.eccd_assessments(student_id, assessment_period)
  WHERE class_id IS NULL;

-- 4. Add all missing foreign-key indexes identified in schema_inventory Section 10B
CREATE INDEX IF NOT EXISTS idx_admin_invites_issued_by ON public.admin_invites(issued_by);
CREATE INDEX IF NOT EXISTS idx_admin_invites_used_by ON public.admin_invites(used_by) WHERE used_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_announcements_author_id ON public.announcements(author_id) WHERE author_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_assignments_material_id ON public.assignments(material_id) WHERE material_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cdc_monitoring_reports_created_by ON public.cdc_monitoring_reports(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_curricula_created_by ON public.curricula(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cga_assigned_by ON public.curriculum_guide_assignments(assigned_by) WHERE assigned_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_eccd_assessments_class_id ON public.eccd_assessments(class_id) WHERE class_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_enrollments_withdrawn_by ON public.enrollments(withdrawn_by) WHERE withdrawn_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_generated_reports_cdc_id ON public.generated_reports(cdc_id) WHERE cdc_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_generated_reports_class_id ON public.generated_reports(class_id) WHERE class_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_materials_topic_id ON public.materials(topic_id) WHERE topic_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_registration_code_attempts_teacher_id ON public.registration_code_attempts(teacher_id) WHERE teacher_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_student_badges_submission_id ON public.student_badges(submission_id) WHERE submission_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_student_badges_topic_id ON public.student_badges(topic_id) WHERE topic_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_students_approved_by ON public.students(approved_by) WHERE approved_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_submission_feedback_author_id ON public.submission_feedback(author_id);
CREATE INDEX IF NOT EXISTS idx_stf_assignment_id ON public.submission_teacher_feedback(assignment_id);
CREATE INDEX IF NOT EXISTS idx_stf_teacher_id ON public.submission_teacher_feedback(teacher_id);
CREATE INDEX IF NOT EXISTS idx_submissions_checked_by ON public.submissions(checked_by) WHERE checked_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_submissions_reviewed_by ON public.submissions(reviewed_by) WHERE reviewed_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_submissions_submitted_by ON public.submissions(submitted_by) WHERE submitted_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_submissions_superseded_by ON public.submissions(superseded_by) WHERE superseded_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_teachers_approved_by ON public.teachers(approved_by) WHERE approved_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_topic_skill_ratings_rated_by ON public.topic_skill_ratings(rated_by);
CREATE INDEX IF NOT EXISTS idx_topic_skill_ratings_skill_id ON public.topic_skill_ratings(skill_id);
CREATE INDEX IF NOT EXISTS idx_topic_skill_ratings_topic_id ON public.topic_skill_ratings(topic_id);

-- Optional legacy FK columns (created only when present on cloud)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'announcements' AND column_name = 'created_by') THEN
    CREATE INDEX IF NOT EXISTS idx_announcements_created_by ON public.announcements(created_by) WHERE created_by IS NOT NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'materials' AND column_name = 'created_by') THEN
    CREATE INDEX IF NOT EXISTS idx_materials_created_by ON public.materials(created_by) WHERE created_by IS NOT NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'materials' AND column_name = 'curriculum_guide_id') THEN
    CREATE INDEX IF NOT EXISTS idx_materials_curriculum_guide_id ON public.materials(curriculum_guide_id) WHERE curriculum_guide_id IS NOT NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'submissions' AND column_name = 'material_id') THEN
    CREATE INDEX IF NOT EXISTS idx_submissions_material_id ON public.submissions(material_id) WHERE material_id IS NOT NULL;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
