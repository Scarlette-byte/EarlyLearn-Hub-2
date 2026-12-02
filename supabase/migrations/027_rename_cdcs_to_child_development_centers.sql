-- Migration 027: Rename public.cdcs -> public.child_development_centers (Idempotent)
-- Note: Column names such as cdc_id on referencing tables (teachers, classes, students, etc.)
-- are intentionally preserved to avoid unnecessary breaking changes to FK columns.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'cdcs'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'child_development_centers'
  ) THEN
    ALTER TABLE public.cdcs RENAME TO child_development_centers;
  END IF;
END $$;

-- Rename primary key & indexes if they still carry the old name
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'cdcs_pkey'
      AND conrelid = 'public.child_development_centers'::regclass
  ) THEN
    ALTER TABLE public.child_development_centers
      RENAME CONSTRAINT cdcs_pkey TO child_development_centers_pkey;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'idx_cdcs_barangay'
  ) THEN
    ALTER INDEX public.idx_cdcs_barangay RENAME TO idx_child_development_centers_barangay;
  END IF;
END $$;

-- Ensure RLS is enabled on child_development_centers
ALTER TABLE public.child_development_centers ENABLE ROW LEVEL SECURITY;

-- Ensure Realtime publication includes child_development_centers
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.child_development_centers;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

-- Refresh view v_cdc_enrollment_counts to reference public.child_development_centers explicitly
DROP VIEW IF EXISTS public.v_cdc_enrollment_counts;
CREATE VIEW public.v_cdc_enrollment_counts
WITH (security_invoker = true) AS
SELECT
  c.id AS cdc_id,
  c.name AS cdc_name,
  c.barangay,
  count(DISTINCT e.student_id) FILTER (
    WHERE e.status = 'active' AND coalesce(s.approval_status, 'approved') = 'approved'
  ) AS active_learners,
  count(DISTINCT e.student_id) FILTER (
    WHERE s.approval_status = 'pending'
  ) AS pending_learners
FROM public.child_development_centers c
LEFT JOIN public.classes cl ON cl.cdc_id = c.id
LEFT JOIN public.enrollments e ON e.class_id = cl.id
LEFT JOIN public.students s ON s.id = e.student_id
GROUP BY c.id, c.name, c.barangay;
