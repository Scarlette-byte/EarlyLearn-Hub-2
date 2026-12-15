-- Rollback for Migration 052 (restores grants/policies/triggers without touching user data)
DROP TRIGGER IF EXISTS trg_guard_teacher_sensitive_columns ON public.teachers;
DROP FUNCTION IF EXISTS public.guard_teacher_sensitive_columns();
DROP POLICY IF EXISTS "teachers_self_insert" ON public.teachers;
DROP POLICY IF EXISTS "teachers_self_update" ON public.teachers;
DROP POLICY IF EXISTS "profiles_self_insert" ON public.profiles;
DROP POLICY IF EXISTS "materials_parent_global_select" ON public.materials;

-- Restore prior permissive submission_feedback_insert if needed
DROP POLICY IF EXISTS "submission_feedback_insert" ON public.submission_feedback;
CREATE POLICY "submission_feedback_insert" ON public.submission_feedback
  FOR INSERT TO authenticated
  WITH CHECK (author_id = auth.uid());

-- Re-grant create_notification if an older SQL caller required authenticated
GRANT EXECUTE ON FUNCTION public.create_notification(uuid, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_active_class_parent_ids(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
