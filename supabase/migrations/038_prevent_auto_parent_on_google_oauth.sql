-- Migration 038: Ensure no `auth.users` trigger auto-assigns a `student`/`parent` role
-- to brand-new Google OAuth users before they choose Parent or Teacher on `/auth/setup`.

DO $$
DECLARE
  r record;
BEGIN
  -- If a legacy `handle_new_user` / `on_auth_user_created` trigger exists on `auth.users`
  -- in the cloud database, drop it so OAuth users are not auto-assigned a parent role.
  FOR r IN
    SELECT tgname
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'auth'
      AND c.relname = 'users'
      AND NOT t.tgisinternal
      AND t.tgname IN ('on_auth_user_created', 'handle_new_user_trigger', 'trg_create_profile_on_signup')
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON auth.users', r.tgname);
  END LOOP;
END $$;
