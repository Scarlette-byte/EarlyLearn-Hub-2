-- Migration 049 (EXPAND 1): Baseline Cloud-Present Objects & Align Materials Schema
-- Idempotent, non-destructive. Keeps all existing behavior unchanged.
-- Note: Ensure migrations 001-048 (especially 048) have already been applied.

-- 1. Version-control pre-001 public.categories table (present on cloud, 6 rows)
CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  icon text NOT NULL DEFAULT 'book' CHECK (icon ~ '^[a-z0-9_-]+$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can manage categories" ON public.categories;
DROP POLICY IF EXISTS "Anyone logged in can view categories" ON public.categories;
DROP POLICY IF EXISTS "categories_auth_select" ON public.categories;
CREATE POLICY "categories_auth_select" ON public.categories
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "categories_admin_all" ON public.categories;
CREATE POLICY "categories_admin_all" ON public.categories
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

GRANT SELECT ON public.categories TO authenticated;

-- 2. Capture lookup_teacher_login_email(p_identifier text) only if absent
--    Preserves live cloud definition untouched when already present.
DO $$
BEGIN
  IF to_regprocedure('public.lookup_teacher_login_email(text)') IS NULL THEN
    EXECUTE $fn$
      CREATE FUNCTION public.lookup_teacher_login_email(p_identifier text)
      RETURNS TABLE (email text)
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = ''
      AS $body$
      DECLARE
        v_raw text := trim(coalesce(p_identifier, ''));
        v_lower text := lower(v_raw);
        v_digits text := regexp_replace(v_raw, '\D', '', 'g');
      BEGIN
        IF v_raw = '' THEN
          RETURN;
        END IF;

        RETURN QUERY
        SELECT t.email
        FROM public.teachers t
        JOIN public.profiles p ON p.id = t.id
        WHERE coalesce(p.is_active, true) = true
          AND coalesce(t.is_active, true) = true
          AND coalesce(t.email, '') <> ''
          AND (
            lower(t.email) = v_lower
            OR split_part(lower(t.email), '@', 1) = v_lower
            OR lower(coalesce(t.teacher_code, '')) = v_lower
            OR upper(regexp_replace(coalesce(t.registration_code, ''), '\s+', '', 'g')) =
               upper(regexp_replace(v_raw, '\s+', '', 'g'))
            OR lower(trim(coalesce(t.full_name, ''))) = v_lower
            OR (
              length(v_digits) >= 7
              AND right(regexp_replace(coalesce(t.contact_number, p.phone_number, ''), '\D', '', 'g'), 10) =
                  right(v_digits, 10)
            )
          )
        LIMIT 1;
      END;
      $body$;
    $fn$;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.lookup_teacher_login_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_teacher_login_email(text) TO anon, authenticated, service_role;

-- 3. Align public.materials across pre-001 cloud and clean 003+ schemas (additive only)
ALTER TABLE public.materials
  ADD COLUMN IF NOT EXISTS category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS file_url text,
  ADD COLUMN IF NOT EXISTS mime_type text,
  ADD COLUMN IF NOT EXISTS file_size_bytes bigint,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_materials_category_id
  ON public.materials(category_id) WHERE category_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_materials_active_published
  ON public.materials(class_id, created_at DESC) WHERE deleted_at IS NULL AND is_published = true;

NOTIFY pgrst, 'reload schema';
