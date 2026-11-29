-- Migration 013: Nutritional Status & Community Mapping Columns + Child Health RLS
-- Do not apply automatically; review and run in Supabase SQL Editor.

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS weight_kg numeric(5, 2),
  ADD COLUMN IF NOT EXISTS height_cm numeric(5, 2),
  ADD COLUMN IF NOT EXISTS measurement_date date,
  ADD COLUMN IF NOT EXISTS nutritional_status text;

-- Ensure teacher update for child health/nutritional data is strictly scoped to her own class/CDC
DROP POLICY IF EXISTS "teachers_update_own_class_students" ON public.students;
CREATE POLICY "teachers_update_own_class_students" ON public.students
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.enrollments e
      JOIN public.classes cl ON cl.id = e.class_id
      WHERE e.student_id = students.id
        AND cl.teacher_id = auth.uid()
    )
    OR (auth.jwt() -> 'app_metadata' ->> 'role') IN ('admin', 'superadmin')
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.enrollments e
      JOIN public.classes cl ON cl.id = e.class_id
      WHERE e.student_id = students.id
        AND cl.teacher_id = auth.uid()
    )
    OR (auth.jwt() -> 'app_metadata' ->> 'role') IN ('admin', 'superadmin')
  );
