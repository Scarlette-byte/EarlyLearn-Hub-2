-- Migration 051 (EXPAND 3): Normalized ECCD Domain Scores, MSWD Matrix Assignments & Clean Compatibility Views
-- Idempotent, additive. Replaces [MSWD_ASSIGNMENT] / [ECCD_ASSESSMENT] materials overload cleanly.

-- 1. Normalized 3NF child table for ECCD domain scores
CREATE TABLE IF NOT EXISTS public.eccd_domain_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL REFERENCES public.eccd_assessments(id) ON DELETE CASCADE,
  domain_code text NOT NULL CHECK (
    domain_code IN (
      'gross_motor', 'fine_motor', 'self_help',
      'receptive_language', 'expressive_language', 'cognitive', 'socio_emotional',
      'physical_status', 'language_status', 'social_status', 'overall_status'
    )
  ),
  status_label text,
  raw_score numeric(6, 2),
  scaled_score integer,
  remarks text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assessment_id, domain_code)
);

CREATE INDEX IF NOT EXISTS idx_eccd_domain_scores_assessment_id
  ON public.eccd_domain_scores(assessment_id);

ALTER TABLE public.eccd_domain_scores ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "eccd_domain_scores_admin_all" ON public.eccd_domain_scores;
CREATE POLICY "eccd_domain_scores_admin_all" ON public.eccd_domain_scores
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

DROP POLICY IF EXISTS "eccd_domain_scores_teacher_cdc" ON public.eccd_domain_scores;
CREATE POLICY "eccd_domain_scores_teacher_cdc" ON public.eccd_domain_scores
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.eccd_assessments ea
      WHERE ea.id = eccd_domain_scores.assessment_id
        AND public.is_teacher_of_student(ea.student_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.eccd_assessments ea
      WHERE ea.id = eccd_domain_scores.assessment_id
        AND public.is_teacher_of_student(ea.student_id)
    )
  );

DROP POLICY IF EXISTS "eccd_domain_scores_parent_own" ON public.eccd_domain_scores;
CREATE POLICY "eccd_domain_scores_parent_own" ON public.eccd_domain_scores
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.eccd_assessments ea
      WHERE ea.id = eccd_domain_scores.assessment_id
        AND public.is_parent_of_student(ea.student_id)
    )
  );

DROP TRIGGER IF EXISTS trg_audit_eccd_domain_scores ON public.eccd_domain_scores;
CREATE TRIGGER trg_audit_eccd_domain_scores
  AFTER INSERT OR UPDATE OR DELETE ON public.eccd_domain_scores
  FOR EACH ROW EXECUTE FUNCTION audit.record_change();

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.eccd_domain_scores;
CREATE TRIGGER trg_set_updated_at
  BEFORE UPDATE ON public.eccd_domain_scores
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. Normalized 3NF tables for MSWD Matrix Topic Assignments (replaces [MSWD_ASSIGNMENT] rows in materials)
--    Separate from curriculum_guide_assignments (which restricts 1 row per curriculum+teacher).
CREATE TABLE IF NOT EXISTS public.mswd_topic_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_ref text UNIQUE,
  target_type text NOT NULL DEFAULT 'teacher' CHECK (target_type IN ('all', 'teacher', 'barangay', 'cdc')),
  curriculum_id uuid REFERENCES public.curricula(id) ON DELETE SET NULL,
  teacher_id uuid REFERENCES public.teachers(id) ON DELETE SET NULL,
  cdc_id uuid REFERENCES public.child_development_centers(id) ON DELETE SET NULL,
  barangay_id uuid REFERENCES public.barangays(id) ON DELETE SET NULL,
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  level text NOT NULL CHECK (level IN ('Pre-K1', 'Pre-K2', 'Kindergarten')),
  quarter smallint CHECK (quarter BETWEEN 1 AND 4),
  quarters smallint[] DEFAULT '{}'::smallint[],
  week_label text,
  weeks text[] DEFAULT '{}'::text[],
  topic_title text NOT NULL,
  sub_theme text,
  theme text,
  suggested_content text,
  suggested_activities text,
  due_date date,
  notes text,
  school_year text,
  compliance_status text NOT NULL DEFAULT 'pending' CHECK (compliance_status IN ('pending', 'complied', 'overdue')),
  assigned_date date DEFAULT CURRENT_DATE,
  legacy_material_id uuid UNIQUE,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.mswd_topic_assignment_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES public.mswd_topic_assignments(id) ON DELETE CASCADE,
  quarter smallint CHECK (quarter BETWEEN 1 AND 4),
  week_label text,
  topic_title text NOT NULL,
  sub_theme text,
  theme text,
  suggested_content text,
  suggested_activities text,
  sort_order integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_mswd_ta_teacher_id ON public.mswd_topic_assignments(teacher_id) WHERE teacher_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mswd_ta_cdc_id ON public.mswd_topic_assignments(cdc_id) WHERE cdc_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mswd_ta_barangay_id ON public.mswd_topic_assignments(barangay_id) WHERE barangay_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mswd_ta_curriculum_id ON public.mswd_topic_assignments(curriculum_id) WHERE curriculum_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mswd_ta_assigned_by ON public.mswd_topic_assignments(assigned_by) WHERE assigned_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mswd_ta_items_asg_id ON public.mswd_topic_assignment_items(assignment_id, sort_order);

ALTER TABLE public.mswd_topic_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mswd_topic_assignment_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mswd_ta_admin_all" ON public.mswd_topic_assignments;
CREATE POLICY "mswd_ta_admin_all" ON public.mswd_topic_assignments
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

DROP POLICY IF EXISTS "mswd_ta_teacher_select" ON public.mswd_topic_assignments;
CREATE POLICY "mswd_ta_teacher_select" ON public.mswd_topic_assignments
  FOR SELECT TO authenticated
  USING (
    public.is_approved_teacher()
    AND (
      target_type = 'all'
      OR teacher_id = (select auth.uid())
      OR (cdc_id IS NOT NULL AND cdc_id = public.current_teacher_cdc_id())
      OR (
        barangay_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.teachers t
          WHERE t.id = (select auth.uid()) AND t.barangay_id = mswd_topic_assignments.barangay_id
        )
      )
    )
  );

DROP POLICY IF EXISTS "mswd_ta_teacher_update_own" ON public.mswd_topic_assignments;
CREATE POLICY "mswd_ta_teacher_update_own" ON public.mswd_topic_assignments
  FOR UPDATE TO authenticated
  USING (
    public.is_approved_teacher()
    AND (
      target_type = 'all'
      OR teacher_id = (select auth.uid())
      OR (cdc_id IS NOT NULL AND cdc_id = public.current_teacher_cdc_id())
    )
  )
  WITH CHECK (
    public.is_approved_teacher()
    AND (
      target_type = 'all'
      OR teacher_id = (select auth.uid())
      OR (cdc_id IS NOT NULL AND cdc_id = public.current_teacher_cdc_id())
    )
  );

DROP POLICY IF EXISTS "mswd_ta_items_admin_all" ON public.mswd_topic_assignment_items;
CREATE POLICY "mswd_ta_items_admin_all" ON public.mswd_topic_assignment_items
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

DROP POLICY IF EXISTS "mswd_ta_items_teacher_select" ON public.mswd_topic_assignment_items;
CREATE POLICY "mswd_ta_items_teacher_select" ON public.mswd_topic_assignment_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.mswd_topic_assignments a
      WHERE a.id = mswd_topic_assignment_items.assignment_id
    )
  );

DROP TRIGGER IF EXISTS trg_audit_mswd_topic_assignments ON public.mswd_topic_assignments;
CREATE TRIGGER trg_audit_mswd_topic_assignments
  AFTER INSERT OR UPDATE OR DELETE ON public.mswd_topic_assignments
  FOR EACH ROW EXECUTE FUNCTION audit.record_change();

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.mswd_topic_assignments;
CREATE TRIGGER trg_set_updated_at
  BEFORE UPDATE ON public.mswd_topic_assignments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Add normalized & live tables cleanly to supabase_realtime publication
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['eccd_assessments', 'eccd_domain_scores', 'mswd_topic_assignments']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;

-- 3. Fix summary & CDC views (preserve exact columns; do NOT exclude legitimate [PRE-K...] titles!)
CREATE OR REPLACE FUNCTION public.is_legacy_material_hack_title(p_title text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT coalesce(p_title, '') LIKE '[TEACHER_PROFILE_SYNC]%'
      OR coalesce(p_title, '') LIKE '[TEACHER_ANNOUNCEMENT]%'
      OR coalesce(p_title, '') LIKE '[PARENT_CREDENTIAL_SYNC]%'
      OR coalesce(p_title, '') LIKE '[TEACHER_CREDENTIAL_SYNC]%'
      OR coalesce(p_title, '') LIKE '[MSWD_ASSIGNMENT]%'
      OR coalesce(p_title, '') LIKE '[ECCD_ASSESSMENT]%'
      OR coalesce(p_title, '') LIKE '[MEDIA_CHUNK]%';
$$;

DROP VIEW IF EXISTS public.v_admin_dashboard_summary;
CREATE VIEW public.v_admin_dashboard_summary
WITH (security_invoker = true) AS
SELECT
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.approval_status <> 'rejected'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
  )::bigint AS total_students,
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.approval_status = 'approved'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
  )::bigint AS approved_students,
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.approval_status = 'pending'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
  )::bigint AS pending_students,
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.approval_status <> 'rejected'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
      AND public.compute_eccd_age_bracket(s.birthdate, NULL) IN ('Pre-K1 (3-3.11 y/o)', 'Pre-K2 (4-4.11 y/o)')
  )::bigint AS prek_3_to_4_students,
  (
    SELECT count(DISTINCT e.student_id)
    FROM public.enrollments e
    JOIN public.students s ON s.id = e.student_id
    WHERE e.status = 'active'
      AND s.approval_status = 'approved'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
  )::bigint AS enrolled_students,
  (SELECT count(*) FROM public.child_development_centers WHERE deleted_at IS NULL)::bigint AS total_cdcs,
  (SELECT count(*) FROM public.teachers WHERE status = 'approved' AND is_active = true)::bigint AS total_teachers,
  (SELECT count(*) FROM public.teachers WHERE status = 'pending')::bigint AS pending_teachers,
  (
    SELECT count(*) FROM public.materials m
    WHERE coalesce(m.deleted_at IS NULL, true)
      AND NOT public.is_legacy_material_hack_title(m.title)
      AND (m.is_published = false OR coalesce(to_jsonb(m)->>'status', 'approved') = 'pending')
  )::bigint AS pending_materials,
  (
    SELECT count(*) FROM public.materials m
    WHERE coalesce(m.deleted_at IS NULL, true)
      AND NOT public.is_legacy_material_hack_title(m.title)
      AND m.is_published = true
      AND coalesce(to_jsonb(m)->>'status', 'approved') = 'approved'
  )::bigint AS approved_materials,
  (SELECT count(*) FROM public.eccd_assessments)::bigint AS total_assessments,
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.approval_status = 'pending'
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
  )::bigint AS pending_enrollments;

DROP VIEW IF EXISTS public.v_teacher_dashboard_summary;
CREATE VIEW public.v_teacher_dashboard_summary
WITH (security_invoker = true) AS
SELECT
  t.id AS teacher_id,
  (SELECT count(*) FROM public.assignments a WHERE a.teacher_id = t.id AND a.archived_at IS NULL)::bigint AS assigned_topics_total,
  (SELECT count(*) FROM public.assignments a WHERE a.teacher_id = t.id AND a.archived_at IS NULL AND (a.due_at IS NULL OR a.due_at > now()))::bigint AS assigned_topics_pending,
  (
    SELECT count(*) FROM public.materials m
    WHERE (m.teacher_id = t.id OR (to_jsonb(m)->>'created_by')::uuid = t.id)
      AND m.deleted_at IS NULL
      AND NOT public.is_legacy_material_hack_title(m.title)
      AND (m.is_published = false OR coalesce(to_jsonb(m)->>'status', 'approved') = 'pending')
  )::bigint AS materials_pending,
  (
    SELECT count(*) FROM public.materials m
    WHERE (m.teacher_id = t.id OR (to_jsonb(m)->>'created_by')::uuid = t.id)
      AND m.deleted_at IS NULL
      AND NOT public.is_legacy_material_hack_title(m.title)
      AND m.is_published = true
      AND coalesce(to_jsonb(m)->>'status', 'approved') = 'approved'
  )::bigint AS materials_approved,
  (
    SELECT count(*) FROM public.materials m
    WHERE (m.teacher_id = t.id OR (to_jsonb(m)->>'created_by')::uuid = t.id)
      AND m.deleted_at IS NULL
      AND NOT public.is_legacy_material_hack_title(m.title)
      AND m.is_published = true
  )::bigint AS materials_posted,
  (
    SELECT count(DISTINCT e.student_id)
    FROM public.enrollments e
    JOIN public.classes c ON c.id = e.class_id
    JOIN public.students s ON s.id = e.student_id
    WHERE c.teacher_id = t.id
      AND e.status = 'active'
      AND s.approval_status = 'approved'
      AND trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.teachers t2 WHERE t2.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
  )::bigint AS enrolled_students_count,
  (
    SELECT count(DISTINCT s.id)
    FROM public.students s
    WHERE s.cdc_id = t.cdc_id
      AND s.approval_status = 'pending'
      AND NOT EXISTS (SELECT 1 FROM public.teachers t2 WHERE t2.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
  )::bigint AS pending_parent_approvals,
  (
    SELECT count(*)
    FROM public.submissions sub
    JOIN public.assignments a ON a.id = sub.assignment_id
    WHERE a.teacher_id = t.id
      AND sub.status = 'submitted'
      AND coalesce(sub.is_current, true) = true
  )::bigint AS pending_submissions
FROM public.teachers t;

DROP VIEW IF EXISTS public.v_student_dashboard_summary;
CREATE VIEW public.v_student_dashboard_summary
WITH (security_invoker = true) AS
SELECT
  s.id AS student_id,
  (
    SELECT count(*)
    FROM public.materials m
    WHERE m.deleted_at IS NULL
      AND NOT public.is_legacy_material_hack_title(m.title)
      AND m.is_published = true
      AND coalesce(to_jsonb(m)->>'status', 'approved') = 'approved'
  )::bigint AS total_posted_activities,
  (
    SELECT count(*)
    FROM public.submissions sub
    WHERE sub.student_id = s.id
      AND coalesce(sub.is_current, true) = true
  )::bigint AS submissions_count,
  (
    SELECT count(*)
    FROM public.submissions sub
    WHERE sub.student_id = s.id
      AND coalesce(sub.is_current, true) = true
      AND sub.status IN ('checked', 'approved')
  )::bigint AS completed_activities,
  (SELECT count(*) FROM public.announcements a WHERE a.cdc_id = s.cdc_id OR a.cdc_id IS NULL)::bigint AS announcements_count,
  (SELECT max(ea.assessed_at) FROM public.eccd_assessments ea WHERE ea.student_id = s.id) AS latest_assessment_at
FROM public.students s;

DROP VIEW IF EXISTS public.v_cdc_enrollment_counts;
CREATE VIEW public.v_cdc_enrollment_counts
WITH (security_invoker = true) AS
SELECT
  c.id AS cdc_id,
  c.name AS cdc_name,
  coalesce(b.name, to_jsonb(c)->>'barangay') AS barangay,
  count(DISTINCT e.student_id) FILTER (
    WHERE e.status = 'active'
      AND coalesce(s.approval_status, 'approved') = 'approved'
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
  ) AS active_learners,
  count(DISTINCT e.student_id) FILTER (
    WHERE s.approval_status = 'pending'
      AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id AND p.role IN ('teacher', 'admin'))
  ) AS pending_learners
FROM public.child_development_centers c
LEFT JOIN public.barangays b ON b.id = c.barangay_id
LEFT JOIN public.classes cl ON cl.cdc_id = c.id
LEFT JOIN public.enrollments e ON e.class_id = cl.id
LEFT JOIN public.students s ON s.id = e.student_id
WHERE c.deleted_at IS NULL
GROUP BY c.id, c.name, b.name, (to_jsonb(c)->>'barangay');

-- 4. Compatibility view for ECCD evaluations (bridges normalized 004/051 + flat frontend expectations)
DROP VIEW IF EXISTS public.v_eccd_assessments_compat;
CREATE VIEW public.v_eccd_assessments_compat
WITH (security_invoker = true) AS
SELECT
  ea.id,
  ea.student_id,
  ea.student_id::text AS child_id,
  trim(concat_ws(' ', s.first_name, s.middle_name, s.last_name)) AS child_name,
  s.birthdate,
  cl.level,
  b.name AS barangay,
  c.name AS cdc_name,
  ea.class_id,
  ea.assessor_id,
  ea.assessor_id AS teacher_id,
  tp.full_name AS teacher_name,
  ea.assessment_period,
  ea.assessed_at,
  ea.assessed_at::text AS assessment_date,
  ea.domain_scores,
  coalesce(max(ds.status_label) FILTER (WHERE ds.domain_code = 'cognitive'), ea.domain_scores->>'cognitive_status') AS cognitive_status,
  coalesce(max(ds.status_label) FILTER (WHERE ds.domain_code = 'physical_status'), ea.domain_scores->>'physical_status') AS physical_status,
  coalesce(max(ds.status_label) FILTER (WHERE ds.domain_code = 'social_status'), ea.domain_scores->>'social_status') AS social_status,
  coalesce(max(ds.status_label) FILTER (WHERE ds.domain_code = 'language_status'), ea.domain_scores->>'language_status') AS language_status,
  coalesce(max(ds.status_label) FILTER (WHERE ds.domain_code = 'overall_status'), ea.interpretation, ea.domain_scores->>'overall_status') AS overall_status,
  ea.raw_total,
  ea.scaled_score,
  ea.interpretation,
  ea.remarks,
  ea.created_at,
  ea.updated_at
FROM public.eccd_assessments ea
JOIN public.students s ON s.id = ea.student_id
LEFT JOIN public.classes cl ON cl.id = ea.class_id
LEFT JOIN public.child_development_centers c ON c.id = s.cdc_id
LEFT JOIN public.barangays b ON b.id = coalesce(s.barangay_id, c.barangay_id)
LEFT JOIN public.profiles tp ON tp.id = ea.assessor_id
LEFT JOIN public.eccd_domain_scores ds ON ds.assessment_id = ea.id
GROUP BY ea.id, s.id, cl.id, c.id, b.id, tp.id;

GRANT SELECT ON public.v_admin_dashboard_summary TO authenticated;
GRANT SELECT ON public.v_teacher_dashboard_summary TO authenticated;
GRANT SELECT ON public.v_student_dashboard_summary TO authenticated;
GRANT SELECT ON public.v_cdc_enrollment_counts TO authenticated;
GRANT SELECT ON public.v_eccd_assessments_compat TO authenticated;

NOTIFY pgrst, 'reload schema';
