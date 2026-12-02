-- Migration 037: Ensure teachers can read/update pending & enrolled students in their CDC/classes,
-- read linked parent profiles, and ensure `materials` + `categories` RLS is cycle-free.

-- 1. Helper: check if current teacher owns the student's CDC or has them in a class
CREATE OR REPLACE FUNCTION public.is_teacher_of_student_or_cdc(p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_teacher_of_student(p_student_id)
      OR EXISTS (
        SELECT 1
        FROM public.students s
        JOIN public.teachers t ON t.id = (select auth.uid())
        WHERE s.id = p_student_id
          AND t.cdc_id IS NOT NULL
          AND s.cdc_id = t.cdc_id
          AND t.status = 'approved'
          AND coalesce(t.is_active, false) = true
      );
$$;

REVOKE ALL ON FUNCTION public.is_teacher_of_student_or_cdc(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_teacher_of_student_or_cdc(uuid) TO authenticated;

-- 2. Students: teacher can SELECT & UPDATE students in their class or CDC
DROP POLICY IF EXISTS "students_teacher_cdc" ON public.students;
CREATE POLICY "students_teacher_cdc" ON public.students
  FOR SELECT TO authenticated
  USING (public.is_teacher_of_student_or_cdc(id) OR public.is_admin());

DROP POLICY IF EXISTS "teachers_update_own_class_students" ON public.students;
CREATE POLICY "teachers_update_own_class_students" ON public.students
  FOR UPDATE TO authenticated
  USING (public.is_teacher_of_student_or_cdc(id) OR public.is_admin())
  WITH CHECK (public.is_teacher_of_student_or_cdc(id) OR public.is_admin());

-- 3. Student_parents: teacher can SELECT links for students in their class or CDC
DROP POLICY IF EXISTS "student_parents_teacher_cdc" ON public.student_parents;
CREATE POLICY "student_parents_teacher_cdc" ON public.student_parents
  FOR SELECT TO authenticated
  USING (public.is_teacher_of_student_or_cdc(student_id) OR public.is_admin());

-- 4. Profiles: teacher can SELECT parent profiles linked to their students
DROP POLICY IF EXISTS "profiles_teacher_linked_parents" ON public.profiles;
CREATE POLICY "profiles_teacher_linked_parents" ON public.profiles
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.student_parents sp
      WHERE sp.parent_id = profiles.id
        AND public.is_teacher_of_student_or_cdc(sp.student_id)
    )
  );

-- 5. Materials & Categories: ensure cycle-free RLS (fixes HTTP 500 on GET /rest/v1/materials)
DROP POLICY IF EXISTS "materials_admin_all" ON public.materials;
CREATE POLICY "materials_admin_all" ON public.materials
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

DROP POLICY IF EXISTS "materials_teacher_cdc" ON public.materials;
CREATE POLICY "materials_teacher_cdc" ON public.materials
  FOR ALL TO authenticated
  USING (
    teacher_id = (select auth.uid())
    OR (class_id IS NOT NULL AND public.is_teacher_of_class(class_id))
  )
  WITH CHECK (
    teacher_id = (select auth.uid())
    OR (class_id IS NOT NULL AND public.is_teacher_of_class(class_id))
  );

DROP POLICY IF EXISTS "materials_parent_select" ON public.materials;
CREATE POLICY "materials_parent_select" ON public.materials
  FOR SELECT TO authenticated
  USING (
    is_published = true
    AND class_id IN (SELECT public.class_ids_for_parent())
  );
