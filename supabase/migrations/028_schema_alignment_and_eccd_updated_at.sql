-- Migration 028: Schema Alignment (deleted_at on child_development_centers, updated_at on eccd_assessments, PostgREST reload)

-- 1. Ensure deleted_at exists on child_development_centers
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'child_development_centers'
  ) THEN
    ALTER TABLE public.child_development_centers
      ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
  END IF;
END $$;

-- 2. Add updated_at to eccd_assessments + trigger to maintain it
ALTER TABLE public.eccd_assessments
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.set_eccd_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_eccd_assessments_updated_at ON public.eccd_assessments;
CREATE TRIGGER trg_eccd_assessments_updated_at
  BEFORE UPDATE ON public.eccd_assessments
  FOR EACH ROW EXECUTE FUNCTION public.set_eccd_updated_at();

-- 3. Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
