-- Migration 015: Scrub Plaintext Credentials & Force Password Change on Affected Accounts (Idempotent)
-- Do NOT apply automatically; run manually via Supabase SQL Editor or `supabase db push`.

-- 0. Ensure `email`, `updated_at`, and `must_change_password` exist on `public.profiles` and `public.teachers`
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.profiles p
SET email = u.email
FROM auth.users u
WHERE p.id = u.id
  AND p.email IS NULL
  AND u.email IS NOT NULL;

ALTER TABLE public.teachers
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- 1. Identify any accounts whose credentials were stored in plaintext in `public.materials`
--    or `public.teachers.contact_number` (`||PASS:` / `||META:`) and force password change.
DO $$
DECLARE
  v_affected_ids uuid[];
BEGIN
  SELECT array_agg(DISTINCT uid) INTO v_affected_ids
  FROM (
    -- Accounts referenced in [PARENT_CREDENTIAL_SYNC] or [TEACHER_CREDENTIAL_SYNC] materials
    SELECT u.id AS uid
    FROM public.materials m
    JOIN auth.users u
      ON m.content_text ~ '^\s*\{'
     AND lower(u.email) = lower(coalesce((m.content_text::jsonb ->> 'email'), ''))
    WHERE m.title ILIKE '[PARENT_CREDENTIAL_SYNC]%'
       OR m.title ILIKE '[TEACHER_CREDENTIAL_SYNC]%'
    UNION
    -- Teachers with legacy ||PASS: or ||META: password markers in contact_number
    SELECT t.id AS uid
    FROM public.teachers t
    WHERE coalesce(to_jsonb(t) ->> 'contact_number', '') LIKE '%||PASS:%'
       OR coalesce(to_jsonb(t) ->> 'contact_number', '') LIKE '%||META:%'
  ) sub
  WHERE uid IS NOT NULL;

  IF v_affected_ids IS NOT NULL AND array_length(v_affected_ids, 1) > 0 THEN
    UPDATE auth.users
    SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
      || jsonb_build_object('must_change_password', true)
    WHERE id = ANY(v_affected_ids);

    UPDATE public.profiles
    SET must_change_password = true,
        updated_at = now()
    WHERE id = ANY(v_affected_ids);

    UPDATE public.teachers
    SET updated_at = now()
    WHERE id = ANY(v_affected_ids);
  END IF;
END $$;

-- 2. Scrub plaintext credential sync rows from `public.materials`
DELETE FROM public.materials
WHERE title ILIKE '[PARENT_CREDENTIAL_SYNC]%'
   OR title ILIKE '[TEACHER_CREDENTIAL_SYNC]%';

-- 3. Scrub legacy `||PASS:` / `||META:` password markers from `public.teachers.contact_number` if column exists
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'teachers' AND column_name = 'contact_number'
  ) THEN
    UPDATE public.teachers
    SET contact_number = trim(split_part(contact_number, '||PASS:', 1))
    WHERE contact_number LIKE '%||PASS:%';

    UPDATE public.teachers
    SET contact_number = trim(split_part(contact_number, '||META:', 1))
    WHERE contact_number LIKE '%||META:%';
  END IF;
END $$;

-- 4. Index `audit.logs` on `event_type, created_at` for fast rate-limit lookups in Edge Functions
CREATE INDEX IF NOT EXISTS idx_audit_logs_event_created
  ON audit.logs(event_type, created_at DESC);
