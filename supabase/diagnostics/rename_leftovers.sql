-- Read-only diagnostic: find any remaining references to the old `cdcs` table
-- across functions, views, triggers, and RLS policies in the public schema,
-- and print the current cloud definitions of the three affected functions.

-- 1. Functions / procedures referencing `cdcs` (excluding `child_development_centers` and `list_public_cdcs` name itself)
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS arguments
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND pg_get_functiondef(p.oid) ~* '\ycdcs\y'
ORDER BY p.proname, arguments;

-- 2. Views referencing `cdcs`
SELECT
  schemaname,
  viewname
FROM pg_views
WHERE schemaname = 'public'
  AND definition ~* '\ycdcs\y'
ORDER BY viewname;

-- 3. Triggers referencing `cdcs`
SELECT
  event_object_schema,
  event_object_table,
  trigger_name,
  action_statement
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND (
    event_object_table = 'cdcs'
    OR action_statement ~* '\ycdcs\y'
  )
ORDER BY event_object_table, trigger_name;

-- 4. RLS policies referencing `cdcs`
SELECT
  schemaname,
  tablename,
  policyname,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND (
    tablename = 'cdcs'
    OR coalesce(qual, '') ~* '\ycdcs\y'
    OR coalesce(with_check, '') ~* '\ycdcs\y'
  )
ORDER BY tablename, policyname;

-- 5. Current cloud definitions of the three affected functions (all overloads)
SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS arguments,
  pg_get_functiondef(p.oid) AS definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'list_public_cdcs',
    'verify_teacher_registration_code',
    'sync_parent_signup_to_normalized'
  )
ORDER BY p.proname, arguments;
