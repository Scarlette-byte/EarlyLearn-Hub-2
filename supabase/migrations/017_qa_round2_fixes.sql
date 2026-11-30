-- Migration 017: QA Round 2 Fixes (A2, A4, A6, A8, T3, T4, T5, P1) (Idempotent)
-- Do NOT apply automatically; run manually via Supabase SQL Editor or `supabase db push`.

-- ============================================================
-- 1. A2: Allow 'archived' status on public.teachers
-- ============================================================
ALTER TABLE public.teachers DROP CONSTRAINT IF EXISTS teachers_status_check;
ALTER TABLE public.teachers
  ADD CONSTRAINT teachers_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'suspended', 'archived'));

-- ============================================================
-- 2. A4 & A6: CDC soft-delete + CDC Monitoring Reports table
-- ============================================================
ALTER TABLE public.cdcs
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS capacity integer,
  ADD COLUMN IF NOT EXISTS recognition_status text DEFAULT 'Recognized',
  ADD COLUMN IF NOT EXISTS permit_number text;

CREATE TABLE IF NOT EXISTS public.cdc_monitoring_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cdc_id uuid NOT NULL REFERENCES public.cdcs(id) ON DELETE CASCADE,
  barangay text,
  teacher_name text,
  monitoring_date date NOT NULL DEFAULT current_date,
  observations text NOT NULL DEFAULT '',
  areas_for_improvement text NOT NULL DEFAULT '',
  recommendations text NOT NULL DEFAULT '',
  prepared_by text,
  noted_by text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_cdc_monitoring_cdc_date
  ON public.cdc_monitoring_reports(cdc_id, monitoring_date DESC);

ALTER TABLE public.cdc_monitoring_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cdc_monitoring_admin_all" ON public.cdc_monitoring_reports;
CREATE POLICY "cdc_monitoring_admin_all" ON public.cdc_monitoring_reports
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "cdc_monitoring_teacher_select" ON public.cdc_monitoring_reports;
CREATE POLICY "cdc_monitoring_teacher_select" ON public.cdc_monitoring_reports
  FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND cdc_id = public.current_teacher_cdc_id());

DROP TRIGGER IF EXISTS trg_audit_cdc_monitoring_reports ON public.cdc_monitoring_reports;
CREATE TRIGGER trg_audit_cdc_monitoring_reports
  AFTER INSERT OR UPDATE OR DELETE ON public.cdc_monitoring_reports
  FOR EACH ROW EXECUTE FUNCTION audit.record_change();

-- ============================================================
-- 3. A8 & T5: Admin & Teacher Notification Triggers
-- ============================================================
CREATE OR REPLACE FUNCTION public.trg_notify_admin_material()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid;
BEGIN
  IF NEW.title IS NOT NULL
     AND NEW.title NOT ILIKE '[%]%' THEN
    FOR v_admin_id IN
      SELECT id FROM public.profiles WHERE role = 'admin' AND is_active = true
    LOOP
      PERFORM public.create_notification(
        v_admin_id,
        'teacher_activity_submitted',
        'New Teacher Activity Uploaded',
        'A teacher uploaded "' || coalesce(NEW.title, 'Learning Material') || '" for review.',
        '/admin-dashboard'
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_admin_material ON public.materials;
CREATE TRIGGER trg_notify_admin_material
  AFTER INSERT ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_admin_material();

CREATE OR REPLACE FUNCTION public.trg_notify_teachers_announcement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_teacher_id uuid;
BEGIN
  IF coalesce(lower(to_jsonb(NEW) ->> 'author_role'), '') = 'admin' THEN
    FOR v_teacher_id IN
      SELECT id FROM public.teachers WHERE status = 'approved' AND is_active = true
    LOOP
      PERFORM public.create_notification(
        v_teacher_id,
        'mswdo_announcement',
        'New MSWDO Announcement',
        coalesce(NEW.title, 'New municipal announcement posted.'),
        '/teacher-dashboard'
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.announcements') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_notify_teachers_announcement ON public.announcements;
    CREATE TRIGGER trg_notify_teachers_announcement
      AFTER INSERT ON public.announcements
      FOR EACH ROW EXECUTE FUNCTION public.trg_notify_teachers_announcement();
  END IF;
END $$;

-- ============================================================
-- 4. T3: Enrollment withdrawal/transfer metadata (preserve history)
-- ============================================================
ALTER TABLE public.enrollments
  ADD COLUMN IF NOT EXISTS withdrawal_reason text,
  ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz,
  ADD COLUMN IF NOT EXISTS withdrawn_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- ============================================================
-- 5. T4 & P1: Strict Submissions & Submission Files RLS
--    - Teachers CANNOT delete submissions (SELECT + UPDATE review/status only)
--    - Parents CANNOT update/delete submitted submissions unless status IN ('draft', 'needs_revision', 'returned')
-- ============================================================
DROP POLICY IF EXISTS "submissions_teacher_cdc" ON public.submissions;
DROP POLICY IF EXISTS "submissions_parent_own" ON public.submissions;
DROP POLICY IF EXISTS "parents_update_returned_submissions" ON public.submissions;

CREATE POLICY "submissions_teacher_cdc_select" ON public.submissions
  FOR SELECT TO authenticated
  USING (
    public.is_approved_teacher()
    AND EXISTS (
      SELECT 1 FROM public.assignments a
      JOIN public.classes c ON c.id = a.class_id
      WHERE a.id = submissions.assignment_id
        AND c.cdc_id = public.current_teacher_cdc_id()
    )
  );

CREATE POLICY "submissions_teacher_cdc_update" ON public.submissions
  FOR UPDATE TO authenticated
  USING (
    public.is_approved_teacher()
    AND EXISTS (
      SELECT 1 FROM public.assignments a
      JOIN public.classes c ON c.id = a.class_id
      WHERE a.id = submissions.assignment_id
        AND c.cdc_id = public.current_teacher_cdc_id()
    )
  )
  WITH CHECK (
    public.is_approved_teacher()
    AND EXISTS (
      SELECT 1 FROM public.assignments a
      JOIN public.classes c ON c.id = a.class_id
      WHERE a.id = submissions.assignment_id
        AND c.cdc_id = public.current_teacher_cdc_id()
    )
  );

CREATE POLICY "submissions_parent_own_select" ON public.submissions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.student_parents sp
      WHERE sp.student_id = submissions.student_id AND sp.parent_id = auth.uid()
    )
  );

CREATE POLICY "submissions_parent_own_insert" ON public.submissions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.student_parents sp
      WHERE sp.student_id = submissions.student_id AND sp.parent_id = auth.uid()
    )
  );

CREATE POLICY "submissions_parent_own_update_editable" ON public.submissions
  FOR UPDATE TO authenticated
  USING (
    status IN ('draft', 'needs_revision', 'returned')
    AND EXISTS (
      SELECT 1 FROM public.student_parents sp
      WHERE sp.student_id = submissions.student_id AND sp.parent_id = auth.uid()
    )
  )
  WITH CHECK (
    status IN ('draft', 'submitted', 'needs_revision', 'returned')
    AND EXISTS (
      SELECT 1 FROM public.student_parents sp
      WHERE sp.student_id = submissions.student_id AND sp.parent_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "submission_files_parent_own" ON public.submission_files;
CREATE POLICY "submission_files_parent_select" ON public.submission_files
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.submissions s
      JOIN public.student_parents sp ON sp.student_id = s.student_id
      WHERE s.id = submission_files.submission_id AND sp.parent_id = auth.uid()
    )
  );

CREATE POLICY "submission_files_parent_write_editable" ON public.submission_files
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.submissions s
      JOIN public.student_parents sp ON sp.student_id = s.student_id
      WHERE s.id = submission_files.submission_id
        AND sp.parent_id = auth.uid()
        AND s.status IN ('draft', 'needs_revision', 'returned')
    )
  );
