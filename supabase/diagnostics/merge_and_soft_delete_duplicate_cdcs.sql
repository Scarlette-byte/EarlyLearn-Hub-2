-- REVIEWABLE CLEANUP SCRIPT: Merge Duplicate 2026-11-25 Abbreviated CDCs into Canonical 2026-09-08 Full-Name CDCs
-- DO NOT RUN AUTOMATICALLY. Review first, then run in Supabase SQL Editor to deduplicate 125 -> 62 CDCs safely (zero hard deletes).

BEGIN;

-- ============================================================
-- 1. Re-point all foreign-key references from the 6 referenced
--    2026-11-25 ALL-CAPS duplicate rows -> 2026-09-08 full-name rows
-- ============================================================
WITH merge_map(old_id, keep_id) AS (
  VALUES
    -- BLISS CHILD -> Bliss Child Development Center
    ('95bbd2f0-9e89-4928-a279-ce7f6ab762e9'::uuid, '0dd1021b-0f90-4fe9-9246-f0bd631d318c'::uuid),
    -- DAHILAYAN CHILD -> Dahilayan Child Development Center
    ('27e81410-a900-4b64-b5e8-dc528c03bf8c'::uuid, '1dd4ec65-82ba-4f1b-b8c7-df9915c68038'::uuid),
    -- DALIRIG CHILD -> Dalirig Child Development Center
    ('b1610b63-2113-4a57-8ccd-af5b105de833'::uuid, '7adbc2d1-4a88-4d85-80f3-6cfae6647b72'::uuid),
    -- FAIR CHILD -> Fair Child Development Center
    ('0906b818-5d47-453b-b423-66b64d002ff7'::uuid, 'd42d1ffb-8ec3-4bba-bfa5-7f06c681cc86'::uuid),
    -- POBLACION LINGION -> Poblacion Lingion Child Development Center
    ('0e53fe1e-f1a9-4107-a6c5-453572f4d454'::uuid, '9c7e34dc-1ea2-4fa3-93b4-961632563a91'::uuid),
    -- SAN MIGUEL CHILD -> San Miguel Child Development
    ('c4dbecee-2675-4873-9585-27c8d9c0802d'::uuid, 'ecadcf77-9dcf-4eee-82ef-e656081f5102'::uuid)
)
UPDATE public.teachers t
SET cdc_id = m.keep_id
FROM merge_map m
WHERE t.cdc_id = m.old_id;

WITH merge_map(old_id, keep_id) AS (
  VALUES
    ('95bbd2f0-9e89-4928-a279-ce7f6ab762e9'::uuid, '0dd1021b-0f90-4fe9-9246-f0bd631d318c'::uuid),
    ('27e81410-a900-4b64-b5e8-dc528c03bf8c'::uuid, '1dd4ec65-82ba-4f1b-b8c7-df9915c68038'::uuid),
    ('b1610b63-2113-4a57-8ccd-af5b105de833'::uuid, '7adbc2d1-4a88-4d85-80f3-6cfae6647b72'::uuid),
    ('0906b818-5d47-453b-b423-66b64d002ff7'::uuid, 'd42d1ffb-8ec3-4bba-bfa5-7f06c681cc86'::uuid),
    ('0e53fe1e-f1a9-4107-a6c5-453572f4d454'::uuid, '9c7e34dc-1ea2-4fa3-93b4-961632563a91'::uuid),
    ('c4dbecee-2675-4873-9585-27c8d9c0802d'::uuid, 'ecadcf77-9dcf-4eee-82ef-e656081f5102'::uuid)
)
UPDATE public.classes c
SET cdc_id = m.keep_id
FROM merge_map m
WHERE c.cdc_id = m.old_id;

WITH merge_map(old_id, keep_id) AS (
  VALUES
    ('95bbd2f0-9e89-4928-a279-ce7f6ab762e9'::uuid, '0dd1021b-0f90-4fe9-9246-f0bd631d318c'::uuid),
    ('27e81410-a900-4b64-b5e8-dc528c03bf8c'::uuid, '1dd4ec65-82ba-4f1b-b8c7-df9915c68038'::uuid),
    ('b1610b63-2113-4a57-8ccd-af5b105de833'::uuid, '7adbc2d1-4a88-4d85-80f3-6cfae6647b72'::uuid),
    ('0906b818-5d47-453b-b423-66b64d002ff7'::uuid, 'd42d1ffb-8ec3-4bba-bfa5-7f06c681cc86'::uuid),
    ('0e53fe1e-f1a9-4107-a6c5-453572f4d454'::uuid, '9c7e34dc-1ea2-4fa3-93b4-961632563a91'::uuid),
    ('c4dbecee-2675-4873-9585-27c8d9c0802d'::uuid, 'ecadcf77-9dcf-4eee-82ef-e656081f5102'::uuid)
)
UPDATE public.students s
SET cdc_id = m.keep_id
FROM merge_map m
WHERE s.cdc_id = m.old_id;

WITH merge_map(old_id, keep_id) AS (
  VALUES
    ('95bbd2f0-9e89-4928-a279-ce7f6ab762e9'::uuid, '0dd1021b-0f90-4fe9-9246-f0bd631d318c'::uuid),
    ('27e81410-a900-4b64-b5e8-dc528c03bf8c'::uuid, '1dd4ec65-82ba-4f1b-b8c7-df9915c68038'::uuid),
    ('b1610b63-2113-4a57-8ccd-af5b105de833'::uuid, '7adbc2d1-4a88-4d85-80f3-6cfae6647b72'::uuid),
    ('0906b818-5d47-453b-b423-66b64d002ff7'::uuid, 'd42d1ffb-8ec3-4bba-bfa5-7f06c681cc86'::uuid),
    ('0e53fe1e-f1a9-4107-a6c5-453572f4d454'::uuid, '9c7e34dc-1ea2-4fa3-93b4-961632563a91'::uuid),
    ('c4dbecee-2675-4873-9585-27c8d9c0802d'::uuid, 'ecadcf77-9dcf-4eee-82ef-e656081f5102'::uuid)
)
UPDATE public.curriculum_guide_assignments cga
SET cdc_id = m.keep_id
FROM merge_map m
WHERE cga.cdc_id = m.old_id;

-- ============================================================
-- 2. Soft-delete all 63 duplicate ALL-CAPS rows seeded on 2026-11-25 16:27:06
--    (Guarded: only rows with 0 remaining teacher/class/student references)
-- ============================================================
UPDATE public.child_development_centers c
SET deleted_at = now()
WHERE c.deleted_at IS NULL
  AND c.created_at = '2026-11-25 16:27:06.058613+00'::timestamptz
  AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.cdc_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM public.classes cl WHERE cl.cdc_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM public.students s WHERE s.cdc_id = c.id);

COMMIT;

-- Verification query (run after COMMIT):
-- SELECT count(*) AS active_cdcs FROM public.child_development_centers WHERE deleted_at IS NULL;
-- Expected: 62
