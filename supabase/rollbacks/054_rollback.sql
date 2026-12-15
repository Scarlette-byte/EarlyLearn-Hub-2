-- Rollback for Migration 054 (non-destructive; verified backfill remains safe)
-- Cleans up only rows written by 054 if eccd_domain_scores had no prior data.
DELETE FROM public.eccd_domain_scores ds
WHERE EXISTS (
  SELECT 1 FROM public.eccd_assessments ea
  WHERE ea.id = ds.assessment_id
    AND ea.domain_scores ? ds.domain_code
);

NOTIFY pgrst, 'reload schema';
