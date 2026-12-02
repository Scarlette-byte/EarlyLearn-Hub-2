-- Migration 025: Cross-Dashboard Sync Views, Generated Report History & Realtime Publication (Idempotent)

-- ============================================================
-- 1. Shared Live Enrollment Counts View (Admin, Teacher & Reports Agree)
-- ============================================================
CREATE OR REPLACE VIEW public.v_cdc_enrollment_counts
WITH (security_invoker = true) AS
SELECT
  c.id AS cdc_id,
  c.name AS cdc_name,
  b.id AS barangay_id,
  b.name AS barangay_name,
  cl.id AS class_id,
  cl.name AS class_name,
  cl.level AS class_level,
  cl.school_year,
  cl.teacher_id,
  count(DISTINCT s.id) FILTER (WHERE s.approval_status <> 'rejected')::bigint AS total_students,
  count(DISTINCT s.id) FILTER (WHERE s.approval_status = 'approved' AND coalesce(e.status, 'active') = 'active')::bigint AS active_approved_students,
  count(DISTINCT s.id) FILTER (WHERE s.approval_status = 'pending')::bigint AS pending_students,
  count(DISTINCT s.id) FILTER (
    WHERE s.approval_status <> 'rejected'
      AND public.compute_eccd_age_bracket(s.birthdate, cl.level) = 'Pre-K1 (3-3.11 y/o)'
  )::bigint AS prek1_count,
  count(DISTINCT s.id) FILTER (
    WHERE s.approval_status <> 'rejected'
      AND public.compute_eccd_age_bracket(s.birthdate, cl.level) = 'Pre-K2 (4-4.11 y/o)'
  )::bigint AS prek2_count
FROM public.cdcs c
LEFT JOIN public.barangays b ON b.id = c.barangay_id
LEFT JOIN public.classes cl ON cl.cdc_id = c.id AND cl.is_active = true
LEFT JOIN public.enrollments e ON e.class_id = cl.id AND e.status = 'active'
LEFT JOIN public.students s ON s.id = e.student_id
WHERE c.deleted_at IS NULL
GROUP BY c.id, c.name, b.id, b.name, cl.id, cl.name, cl.level, cl.school_year, cl.teacher_id;

GRANT SELECT ON public.v_cdc_enrollment_counts TO authenticated;

-- ============================================================
-- 2. Generated Reports History Table (Admin sees all; Teacher sees own)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.generated_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_type text NOT NULL,
  title text NOT NULL,
  format text NOT NULL CHECK (format IN ('pdf', 'csv', 'docx')),
  cdc_id uuid REFERENCES public.cdcs(id) ON DELETE SET NULL,
  class_id uuid REFERENCES public.classes(id) ON DELETE SET NULL,
  school_year text,
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  row_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'failed')),
  file_path text,
  generated_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_generated_reports_by_user ON public.generated_reports(generated_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_generated_reports_created ON public.generated_reports(created_at DESC);

ALTER TABLE public.generated_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "generated_reports_admin_all" ON public.generated_reports;
CREATE POLICY "generated_reports_admin_all" ON public.generated_reports
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "generated_reports_own_select" ON public.generated_reports;
CREATE POLICY "generated_reports_own_select" ON public.generated_reports
  FOR SELECT TO authenticated
  USING (generated_by = (select auth.uid()));

DROP POLICY IF EXISTS "generated_reports_own_insert" ON public.generated_reports;
CREATE POLICY "generated_reports_own_insert" ON public.generated_reports
  FOR INSERT TO authenticated
  WITH CHECK (generated_by = (select auth.uid()));

-- ============================================================
-- 3. Enable Supabase Realtime on Key Shared Tables
-- ============================================================
DO $$
DECLARE
  t text;
  tables_to_publish text[] := ARRAY[
    'teachers',
    'students',
    'enrollments',
    'classes',
    'cdcs',
    'curricula',
    'curriculum_guide_assignments',
    'assignments',
    'materials',
    'submissions',
    'submission_feedback',
    'announcements',
    'notifications',
    'generated_reports'
  ];
BEGIN
  FOREACH t IN ARRAY tables_to_publish
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END LOOP;
END $$;
