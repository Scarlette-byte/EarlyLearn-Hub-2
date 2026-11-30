-- Migration 014: Single Admin Role (Remove Superadmin) & Admin Safeguards (Idempotent)
-- Do NOT apply automatically; run manually via Supabase SQL Editor or `supabase db push`.

-- 1. Ensure `is_active` and `updated_at` exist on `public.profiles`
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- 2. Convert any existing `superadmin` accounts to `admin` in `auth.users` and `public.profiles`
UPDATE auth.users
SET raw_app_meta_data = (
  (coalesce(raw_app_meta_data, '{}'::jsonb) - 'is_superadmin')
  || jsonb_build_object('role', 'admin')
)
WHERE lower(coalesce(raw_app_meta_data ->> 'role', '')) = 'superadmin'
   OR coalesce((raw_app_meta_data ->> 'is_superadmin')::boolean, false) = true;

UPDATE public.profiles
SET role = 'admin',
    updated_at = now()
WHERE lower(coalesce(role, '')) = 'superadmin';

-- 3. Remove `superadmin` from CHECK constraints on `public.profiles` and `public.announcements`
DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%superadmin%'
  LOOP
    EXECUTE format('ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
  ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_role_check CHECK (role IN ('admin', 'teacher', 'student'));

  IF to_regclass('public.announcements') IS NOT NULL THEN
    FOR c_name IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.announcements'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) ILIKE '%superadmin%'
    LOOP
      EXECUTE format('ALTER TABLE public.announcements DROP CONSTRAINT IF EXISTS %I', c_name);
    END LOOP;

    ALTER TABLE public.announcements DROP CONSTRAINT IF EXISTS announcements_author_role_check;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'announcements' AND column_name = 'author_role'
    ) THEN
      ALTER TABLE public.announcements
        ADD CONSTRAINT announcements_author_role_check CHECK (author_role IN ('teacher', 'student', 'parent', 'admin'));
    END IF;
  END IF;
END $$;

-- 4. Update role helper functions to single `admin` role (require active profile)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_role() = 'admin'
     AND EXISTS (
       SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.role = 'admin'
         AND p.is_active = true
     );
$$;

-- Keep legacy helper name as a thin wrapper so existing RLS policies immediately drop `superadmin`
CREATE OR REPLACE FUNCTION public.is_admin_or_superadmin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_admin();
$$;

-- 5. Update policies in 012 & 013 that referenced `superadmin` directly
DROP POLICY IF EXISTS "superadmin_manage_admin_invites" ON public.admin_invites;
DROP POLICY IF EXISTS "admin_manage_admin_invites" ON public.admin_invites;
CREATE POLICY "admin_manage_admin_invites" ON public.admin_invites
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

ALTER TABLE public.admin_invites
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz;

-- Refresh announcements & nutritional/mapping policies without `superadmin`
DO $$
BEGIN
  IF to_regclass('public.announcements') IS NOT NULL THEN
    DROP POLICY IF EXISTS "announcements_admin_or_cdc_insert" ON public.announcements;
    DROP POLICY IF EXISTS "announcements_insert_policy" ON public.announcements;
  END IF;
END $$;

-- 6. DB-level safeguards for equal `admin` accounts:
--    a) An admin cannot change their own `role` or deactivate themselves (`is_active = false`)
--    b) The last active `admin` cannot be deactivated, demoted, or deleted
CREATE OR REPLACE FUNCTION public.guard_admin_self_and_last_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_other_active_admins integer;
  v_actor uuid := auth.uid();
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Prevent an authenticated user from changing their own role or deactivating themselves
    IF v_actor IS NOT NULL AND v_actor = OLD.id THEN
      IF NEW.role IS DISTINCT FROM OLD.role THEN
        RAISE EXCEPTION 'Administrators cannot change their own role.';
      END IF;
      IF OLD.role = 'admin' AND OLD.is_active = true AND NEW.is_active = false THEN
        RAISE EXCEPTION 'Administrators cannot deactivate their own account.';
      END IF;
    END IF;

    -- Prevent demoting or deactivating the last active admin
    IF OLD.role = 'admin' AND OLD.is_active = true AND (NEW.role <> 'admin' OR NEW.is_active = false) THEN
      SELECT count(*) INTO v_other_active_admins
      FROM public.profiles
      WHERE role = 'admin'
        AND is_active = true
        AND id <> OLD.id;

      IF v_other_active_admins = 0 THEN
        RAISE EXCEPTION 'Cannot deactivate or demote the last active administrator.';
      END IF;
    END IF;

    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.role = 'admin' AND OLD.is_active = true THEN
      SELECT count(*) INTO v_other_active_admins
      FROM public.profiles
      WHERE role = 'admin'
        AND is_active = true
        AND id <> OLD.id;

      IF v_other_active_admins = 0 THEN
        RAISE EXCEPTION 'Cannot delete the last active administrator.';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_admin_self_and_last_admin ON public.profiles;
CREATE TRIGGER trg_guard_admin_self_and_last_admin
  BEFORE UPDATE OR DELETE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_admin_self_and_last_admin();
