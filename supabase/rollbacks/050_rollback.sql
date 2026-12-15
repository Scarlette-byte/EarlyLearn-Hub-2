-- Rollback for Migration 050 (drops added triggers, constraints, and FK indexes)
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
    EXECUTE format('DROP TRIGGER IF EXISTS trg_set_updated_at ON public.%I', t);
  END LOOP;
END $$;

ALTER TABLE public.topic_skill_ratings DROP CONSTRAINT IF EXISTS topic_skill_ratings_skill_topic_fkey;
ALTER TABLE public.topic_skills DROP CONSTRAINT IF EXISTS topic_skills_id_topic_id_key;
ALTER TABLE public.notifications_archive DROP CONSTRAINT IF EXISTS notifications_archive_user_id_fkey;

DROP INDEX IF EXISTS public.idx_skill_ratings_one_latest_per_sub;
DROP INDEX IF EXISTS public.idx_eccd_assessments_null_class_unique;
DROP INDEX IF EXISTS public.idx_admin_invites_issued_by;
DROP INDEX IF EXISTS public.idx_admin_invites_used_by;
DROP INDEX IF EXISTS public.idx_announcements_author_id;
DROP INDEX IF EXISTS public.idx_announcements_created_by;
DROP INDEX IF EXISTS public.idx_assignments_material_id;
DROP INDEX IF EXISTS public.idx_cdc_monitoring_reports_created_by;
DROP INDEX IF EXISTS public.idx_curricula_created_by;
DROP INDEX IF EXISTS public.idx_cga_assigned_by;
DROP INDEX IF EXISTS public.idx_eccd_assessments_class_id;
DROP INDEX IF EXISTS public.idx_enrollments_withdrawn_by;
DROP INDEX IF EXISTS public.idx_generated_reports_cdc_id;
DROP INDEX IF EXISTS public.idx_generated_reports_class_id;
DROP INDEX IF EXISTS public.idx_materials_topic_id;
DROP INDEX IF EXISTS public.idx_materials_created_by;
DROP INDEX IF EXISTS public.idx_materials_curriculum_guide_id;
DROP INDEX IF EXISTS public.idx_registration_code_attempts_teacher_id;
DROP INDEX IF EXISTS public.idx_student_badges_submission_id;
DROP INDEX IF EXISTS public.idx_student_badges_topic_id;
DROP INDEX IF EXISTS public.idx_students_approved_by;
DROP INDEX IF EXISTS public.idx_submission_feedback_author_id;
DROP INDEX IF EXISTS public.idx_stf_assignment_id;
DROP INDEX IF EXISTS public.idx_stf_teacher_id;
DROP INDEX IF EXISTS public.idx_submissions_checked_by;
DROP INDEX IF EXISTS public.idx_submissions_material_id;
DROP INDEX IF EXISTS public.idx_submissions_reviewed_by;
DROP INDEX IF EXISTS public.idx_submissions_submitted_by;
DROP INDEX IF EXISTS public.idx_submissions_superseded_by;
DROP INDEX IF EXISTS public.idx_teachers_approved_by;
DROP INDEX IF EXISTS public.idx_topic_skill_ratings_rated_by;
DROP INDEX IF EXISTS public.idx_topic_skill_ratings_skill_id;
DROP INDEX IF EXISTS public.idx_topic_skill_ratings_topic_id;

NOTIFY pgrst, 'reload schema';
