-- Migration 016: Teacher Self-Registration, Approval Workflow & Strict Status RLS (Idempotent)
-- Do NOT apply automatically; run manually via Supabase SQL Editor or `supabase db push`.

-- 1. Add approval & status columns to `public.teachers`
ALTER TABLE public.teachers
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS suspension_reason text,
  ADD COLUMN IF NOT EXISTS proof_path text,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.teachers'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.teachers DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE public.teachers DROP CONSTRAINT IF EXISTS teachers_status_check;
  ALTER TABLE public.teachers
    ADD CONSTRAINT teachers_status_check CHECK (status IN ('pending', 'approved', 'rejected', 'suspended'));
END $$;

-- 2. Mark all currently active teachers as `approved` and sync `app_metadata.teacher_status`
UPDATE public.teachers
SET status = CASE WHEN is_active THEN 'approved' ELSE 'suspended' END,
    approved_at = coalesce(approved_at, now())
WHERE status = 'pending';

UPDATE auth.users u
SET raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb)
  || jsonb_build_object('teacher_status', t.status)
FROM public.teachers t
WHERE u.id = t.id
  AND lower(coalesce(u.raw_app_meta_data ->> 'role', '')) = 'teacher';

-- 3. Report any active/approved teacher without a CDC or class link
DO $$
DECLARE
  v_missing_cdc integer;
  v_missing_class integer;
BEGIN
  SELECT count(*) INTO v_missing_cdc
  FROM public.teachers
  WHERE status = 'approved' AND cdc_id IS NULL;

  SELECT count(*) INTO v_missing_class
  FROM public.teachers t
  WHERE t.status = 'approved'
    AND NOT EXISTS (SELECT 1 FROM public.classes c WHERE c.teacher_id = t.id);

  IF v_missing_cdc > 0 OR v_missing_class > 0 THEN
    RAISE NOTICE 'Teacher link audit: % approved teacher(s) missing cdc_id, % missing classes row.', v_missing_cdc, v_missing_class;
  END IF;
END $$;

-- 4. Strict RLS helper: only `approved` and `is_active` teachers have a CDC scope
CREATE OR REPLACE FUNCTION public.is_approved_teacher()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_role() = 'teacher'
     AND coalesce(auth.jwt() -> 'app_metadata' ->> 'teacher_status', '') = 'approved'
     AND EXISTS (
       SELECT 1 FROM public.teachers t
       WHERE t.id = auth.uid()
         AND t.status = 'approved'
         AND t.is_active = true
     );
$$;

CREATE OR REPLACE FUNCTION public.current_teacher_cdc_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT t.cdc_id
  FROM public.teachers t
  WHERE t.id = auth.uid()
    AND t.status = 'approved'
    AND t.is_active = true
    AND coalesce(auth.jwt() -> 'app_metadata' ->> 'teacher_status', '') = 'approved'
  LIMIT 1;
$$;

-- Tighten `public.teachers` SELECT policy:
--   - Admins see all teachers
--   - Approved teachers see same-CDC teachers
--   - Non-approved teachers see ONLY their own row (to display status/reason)
DROP POLICY IF EXISTS "teachers_cdc_or_admin_select" ON public.teachers;
CREATE POLICY "teachers_cdc_or_admin_select" ON public.teachers
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR id = auth.uid()
    OR (public.is_approved_teacher() AND cdc_id = public.current_teacher_cdc_id())
  );

-- 5. Private storage bucket `teacher-proofs` (admin-only read; teacher can upload own proof)
INSERT INTO storage.buckets (id, name, public)
VALUES ('teacher-proofs', 'teacher-proofs', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "teacher_proofs_admin_select" ON storage.objects;
CREATE POLICY "teacher_proofs_admin_select" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'teacher-proofs' AND public.is_admin());

DROP POLICY IF EXISTS "teacher_proofs_owner_insert" ON storage.objects;
CREATE POLICY "teacher_proofs_owner_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'teacher-proofs'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- 6. Anon-safe RPC to list active CDCs + barangays on /teacher-signup
CREATE OR REPLACE FUNCTION public.list_public_cdcs()
RETURNS TABLE (
  id uuid,
  name text,
  center_type text,
  barangay_id uuid,
  barangay_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id, c.name, c.center_type, c.barangay_id, b.name AS barangay_name
  FROM public.cdcs c
  JOIN public.barangays b ON b.id = c.barangay_id
  WHERE c.status = 'active'
  ORDER BY b.name ASC, c.name ASC;
$$;

REVOKE ALL ON FUNCTION public.list_public_cdcs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_public_cdcs() TO anon, authenticated;
