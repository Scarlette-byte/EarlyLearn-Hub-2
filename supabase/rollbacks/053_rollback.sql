-- Rollback for Migration 053
DELETE FROM public.mswd_topic_assignments
WHERE legacy_material_id IS NOT NULL;

UPDATE public.materials
SET metadata = '{}'::jsonb
WHERE metadata <> '{}'::jsonb;

NOTIFY pgrst, 'reload schema';
