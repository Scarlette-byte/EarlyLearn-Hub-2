-- Rollback for Migration 027: Rename public.child_development_centers -> public.cdcs

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'child_development_centers'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'cdcs'
  ) THEN
    ALTER TABLE public.child_development_centers RENAME TO cdcs;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'child_development_centers_pkey'
      AND conrelid = 'public.cdcs'::regclass
  ) THEN
    ALTER TABLE public.cdcs
      RENAME CONSTRAINT child_development_centers_pkey TO cdcs_pkey;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'idx_child_development_centers_barangay'
  ) THEN
    ALTER INDEX public.idx_child_development_centers_barangay RENAME TO idx_cdcs_barangay;
  END IF;
END $$;
