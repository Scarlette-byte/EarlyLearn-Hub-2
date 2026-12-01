-- Migration 020: Fix RLS Infinite Recursion (Cycle-Free SECURITY DEFINER Helpers)
-- Root cause:
--   1. classes_parent_enrolled queried public.enrollments, while enrollments_teacher_cdc queried public.classes (classes <-> enrollments).
--   2. students_parent_own queried public.student_parents, while student_parents_teacher_cdc queried public.students (students <-> student_parents).
--   3. teachers_update_own_class_students on public.students queried enrollments + classes, hitting classes <-> enrollments.
--   4. curricula_teacher_assigned_select -> curriculum_guide_assignments (cga_teacher_select_own) -> classes -> enrollments -> classes.
-- Fix:
--   Move all cross-table RLS membership checks into STABLE SECURITY DEFINER helpers with
--   SET search_path = '' and explicit schema-qualified table names, using (select auth.uid()),
--   with EXECUTE revoked from PUBLIC/anon and granted only to authenticated.

-- ============================================================
-- 1. Cycle-Free SECURITY DEFINER Helper Functions
-- ============================================================
CREATE OR REPLACE FUNCTION public.current_app_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT lower(coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', ''));
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.current_app_role() IN ('admin', 'superadmin')
      OR coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_superadmin')::boolean, false)
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = (select auth.uid())
          AND p.role = 'admin'
          AND p.is_active = true
      );
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_superadmin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_admin();
$$;

CREATE OR REPLACE FUNCTION public.current_teacher_cdc_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT t.cdc_id
  FROM public.teachers t
  WHERE t.id = (select auth.uid())
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_approved_teacher()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.teachers t
    WHERE t.id = (select auth.uid())
      AND t.status = 'approved'
      AND t.is_active = true
      AND coalesce((select auth.jwt()) -> 'app_metadata' ->> 'teacher_status', 'approved') = 'approved'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_teacher_of_class(p_class_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.classes c
    LEFT JOIN public.teachers t ON t.id = (select auth.uid())
    WHERE c.id = p_class_id
      AND (
        c.teacher_id = (select auth.uid())
        OR (t.id IS NOT NULL AND c.cdc_id = t.cdc_id)
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.class_ids_for_teacher()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id
  FROM public.classes c
  LEFT JOIN public.teachers t ON t.id = (select auth.uid())
  WHERE c.teacher_id = (select auth.uid())
     OR (t.id IS NOT NULL AND c.cdc_id = t.cdc_id);
$$;

CREATE OR REPLACE FUNCTION public.student_ids_for_parent()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sp.student_id
  FROM public.student_parents sp
  WHERE sp.parent_id = (select auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.class_ids_for_parent()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT e.class_id
  FROM public.enrollments e
  JOIN public.student_parents sp ON sp.student_id = e.student_id
  WHERE sp.parent_id = (select auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.is_parent_of_student(p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.student_parents sp
    WHERE sp.student_id = p_student_id
      AND sp.parent_id = (select auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.is_teacher_of_student(p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.students s
    JOIN public.teachers t ON t.id = (select auth.uid())
    WHERE s.id = p_student_id
      AND s.cdc_id = t.cdc_id
  ) OR EXISTS (
    SELECT 1
    FROM public.enrollments e
    JOIN public.classes c ON c.id = e.class_id
    WHERE e.student_id = p_student_id
      AND c.teacher_id = (select auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.is_parent_of_cdc(p_cdc_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.students s
    JOIN public.student_parents sp ON sp.student_id = s.id
    WHERE sp.parent_id = (select auth.uid())
      AND (p_cdc_id IS NULL OR s.cdc_id = p_cdc_id)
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
    FROM public.curriculum_guide_assignments cga
    LEFT JOIN public.classes c ON c.id = cga.class_id
    LEFT JOIN public.teachers t ON t.id = (select auth.uid())
    WHERE cga.curriculum_id = p_curriculum_id
      AND (
        cga.teacher_id = (select auth.uid())
        OR (t.id IS NOT NULL AND cga.cdc_id = t.cdc_id)
        OR c.teacher_id = (select auth.uid())
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_teacher_read_curriculum_file(p_file_path text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.curricula cur
    WHERE cur.deleted_at IS NULL
      AND cur.file_path = p_file_path
      AND public.is_teacher_assigned_curriculum(cur.id)
  );
$$;

REVOKE ALL ON FUNCTION public.current_app_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin_or_superadmin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_teacher_cdc_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_approved_teacher() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_teacher_of_class(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.class_ids_for_teacher() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.student_ids_for_parent() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.class_ids_for_parent() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_parent_of_student(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_teacher_of_student(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_parent_of_cdc(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_teacher_assigned_curriculum(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_teacher_read_curriculum_file(text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.current_app_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_or_superadmin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_teacher_cdc_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_approved_teacher() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_teacher_of_class(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.class_ids_for_teacher() TO authenticated;
GRANT EXECUTE ON FUNCTION public.student_ids_for_parent() TO authenticated;
GRANT EXECUTE ON FUNCTION public.class_ids_for_parent() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_parent_of_student(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_teacher_of_student(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_parent_of_cdc(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_teacher_assigned_curriculum(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_teacher_read_curriculum_file(text) TO authenticated;

-- ============================================================
-- 2. Rewrite Looping / Cross-Table Policies Using Helpers
-- ============================================================

-- 2a. students & student_parents (breaks students <-> student_parents & students -> enrollments -> classes cycles)
DROP POLICY IF EXISTS "students_parent_own" ON public.students;
CREATE POLICY "students_parent_own" ON public.students
  FOR SELECT TO authenticated
  USING (public.is_parent_of_student(id));

DROP POLICY IF EXISTS "teachers_update_own_class_students" ON public.students;
CREATE POLICY "teachers_update_own_class_students" ON public.students
  FOR UPDATE TO authenticated
  USING (public.is_teacher_of_student(id) OR public.is_admin())
  WITH CHECK (public.is_teacher_of_student(id) OR public.is_admin());

DROP POLICY IF EXISTS "student_parents_parent_own" ON public.student_parents;
CREATE POLICY "student_parents_parent_own" ON public.student_parents
  FOR SELECT TO authenticated
  USING (parent_id = (select auth.uid()));

DROP POLICY IF EXISTS "student_parents_teacher_cdc" ON public.student_parents;
CREATE POLICY "student_parents_teacher_cdc" ON public.student_parents
  FOR SELECT TO authenticated
  USING (public.is_teacher_of_student(student_id));

-- 2b. classes & enrollments (breaks classes <-> enrollments cycle)
DROP POLICY IF EXISTS "classes_parent_enrolled" ON public.classes;
CREATE POLICY "classes_parent_enrolled" ON public.classes
  FOR SELECT TO authenticated
  USING (id IN (SELECT public.class_ids_for_parent()));

DROP POLICY IF EXISTS "enrollments_teacher_cdc" ON public.enrollments;
CREATE POLICY "enrollments_teacher_cdc" ON public.enrollments
  FOR ALL TO authenticated
  USING (class_id IN (SELECT public.class_ids_for_teacher()))
  WITH CHECK (class_id IN (SELECT public.class_ids_for_teacher()));

DROP POLICY IF EXISTS "enrollments_parent_own" ON public.enrollments;
CREATE POLICY "enrollments_parent_own" ON public.enrollments
  FOR SELECT TO authenticated
  USING (student_id IN (SELECT public.student_ids_for_parent()));

-- 2c. curricula, topics, curriculum_guide_assignments & storage.objects
DROP POLICY IF EXISTS "cga_teacher_select_own" ON public.curriculum_guide_assignments;
CREATE POLICY "cga_teacher_select_own" ON public.curriculum_guide_assignments
  FOR SELECT TO authenticated
  USING (
    teacher_id = (select auth.uid())
    OR cdc_id = public.current_teacher_cdc_id()
    OR (class_id IS NOT NULL AND public.is_teacher_of_class(class_id))
  );

DROP POLICY IF EXISTS "curricula_teacher_assigned_select" ON public.curricula;
CREATE POLICY "curricula_teacher_assigned_select" ON public.curricula
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      public.is_admin()
      OR public.is_teacher_assigned_curriculum(id)
    )
  );

DROP POLICY IF EXISTS "topics_teacher_assigned_select" ON public.topics;
CREATE POLICY "topics_teacher_assigned_select" ON public.topics
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_teacher_assigned_curriculum(curriculum_id)
  );

DROP POLICY IF EXISTS "teacher_materials_curriculum_guides_read" ON storage.objects;
CREATE POLICY "teacher_materials_curriculum_guides_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'teacher-materials'
    AND name LIKE 'curriculum-guides/%'
    AND public.can_teacher_read_curriculum_file(name)
  );

-- 2d. assignments & materials (avoid querying classes/enrollments/student_parents directly)
DROP POLICY IF EXISTS "assignments_teacher_cdc" ON public.assignments;
CREATE POLICY "assignments_teacher_cdc" ON public.assignments
  FOR ALL TO authenticated
  USING (public.is_teacher_of_class(class_id))
  WITH CHECK (public.is_teacher_of_class(class_id));

DROP POLICY IF EXISTS "assignments_parent_select" ON public.assignments;
CREATE POLICY "assignments_parent_select" ON public.assignments
  FOR SELECT TO authenticated
  USING (class_id IN (SELECT public.class_ids_for_parent()));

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

-- 2e. submissions & submission_files
DROP POLICY IF EXISTS "submissions_teacher_cdc" ON public.submissions;
DROP POLICY IF EXISTS "submissions_teacher_cdc_select" ON public.submissions;
CREATE POLICY "submissions_teacher_cdc_select" ON public.submissions
  FOR SELECT TO authenticated
  USING (
    public.is_approved_teacher()
    AND public.is_teacher_of_student(student_id)
  );

DROP POLICY IF EXISTS "submissions_teacher_cdc_update" ON public.submissions;
CREATE POLICY "submissions_teacher_cdc_update" ON public.submissions
  FOR UPDATE TO authenticated
  USING (
    public.is_approved_teacher()
    AND public.is_teacher_of_student(student_id)
  )
  WITH CHECK (
    public.is_approved_teacher()
    AND public.is_teacher_of_student(student_id)
  );

DROP POLICY IF EXISTS "submissions_parent_own_select" ON public.submissions;
CREATE POLICY "submissions_parent_own_select" ON public.submissions
  FOR SELECT TO authenticated
  USING (public.is_parent_of_student(student_id));

DROP POLICY IF EXISTS "submissions_parent_own_insert" ON public.submissions;
CREATE POLICY "submissions_parent_own_insert" ON public.submissions
  FOR INSERT TO authenticated
  WITH CHECK (public.is_parent_of_student(student_id));

DROP POLICY IF EXISTS "submissions_parent_own_update_editable" ON public.submissions;
CREATE POLICY "submissions_parent_own_update_editable" ON public.submissions
  FOR UPDATE TO authenticated
  USING (
    status IN ('draft', 'needs_revision', 'returned')
    AND public.is_parent_of_student(student_id)
  )
  WITH CHECK (
    status IN ('draft', 'submitted', 'needs_revision', 'returned')
    AND public.is_parent_of_student(student_id)
  );

-- 2f. announcements, eccd_assessments, consents
DROP POLICY IF EXISTS "announcements_parent_select" ON public.announcements;
CREATE POLICY "announcements_parent_select" ON public.announcements
  FOR SELECT TO authenticated
  USING (
    (class_id IS NOT NULL AND class_id IN (SELECT public.class_ids_for_parent()))
    OR (class_id IS NULL AND public.is_parent_of_cdc(cdc_id))
  );

DROP POLICY IF EXISTS "eccd_teacher_cdc" ON public.eccd_assessments;
CREATE POLICY "eccd_teacher_cdc" ON public.eccd_assessments
  FOR ALL TO authenticated
  USING (public.is_teacher_of_student(student_id))
  WITH CHECK (public.is_teacher_of_student(student_id));

DROP POLICY IF EXISTS "eccd_parent_own" ON public.eccd_assessments;
CREATE POLICY "eccd_parent_own" ON public.eccd_assessments
  FOR SELECT TO authenticated
  USING (public.is_parent_of_student(student_id));

DROP POLICY IF EXISTS "consents_teacher_cdc" ON public.consents;
CREATE POLICY "consents_teacher_cdc" ON public.consents
  FOR SELECT TO authenticated
  USING (public.is_teacher_of_student(student_id));
