-- =============================================================================
-- READ-ONLY DIAGNOSTIC: Audit Trigger Coverage & Append-Only Verification
-- Run this in the Supabase SQL Editor before & after migrations/normalizations.
-- =============================================================================

-- 1. public base tables WITHOUT an active audit trigger (and NOT in audit.table_exclusions)
-- Expected after running `SELECT audit.enable_all_tables();`: 0 rows
SELECT
  t.table_name AS uncovered_table,
  'MISSING_AUDIT_TRIGGER' AS status
FROM information_schema.tables t
WHERE t.table_schema = 'public'
  AND t.table_type = 'BASE TABLE'
  AND NOT EXISTS (
    SELECT 1 FROM audit.table_exclusions ex WHERE ex.table_name = t.table_name
  )
  AND NOT EXISTS (
    SELECT 1
    FROM information_schema.triggers tr
    WHERE tr.event_object_schema = 'public'
      AND tr.event_object_table = t.table_name
      AND tr.action_statement ILIKE '%audit.record_change%'
  )
ORDER BY t.table_name;

-- 2. Audit triggers pointing to excluded tables or legacy/stale trigger names
-- Expected: 0 rows
SELECT
  tr.event_object_table AS table_name,
  tr.trigger_name,
  CASE
    WHEN EXISTS (SELECT 1 FROM audit.table_exclusions ex WHERE ex.table_name = tr.event_object_table)
      THEN 'TRIGGER_ON_EXCLUDED_TABLE'
    WHEN tr.trigger_name <> ('trg_audit_' || tr.event_object_table)
      THEN 'STALE_TRIGGER_NAME'
    ELSE 'OK'
  END AS finding
FROM information_schema.triggers tr
WHERE tr.event_object_schema = 'public'
  AND tr.action_statement ILIKE '%audit.record_change%'
  AND (
    EXISTS (SELECT 1 FROM audit.table_exclusions ex WHERE ex.table_name = tr.event_object_table)
    OR tr.trigger_name <> ('trg_audit_' || tr.event_object_table)
  )
ORDER BY tr.event_object_table;

-- 3. Exclusion table rows & reasons (confirm every excluded table is intentional)
SELECT
  ex.table_name,
  (to_regclass('public.' || quote_ident(ex.table_name)) IS NOT NULL) AS exists_in_public,
  ex.reason
FROM audit.table_exclusions ex
ORDER BY ex.table_name;

-- 4. Permission & Privilege Check on audit.logs and public.log_event
SELECT
  role_name,
  has_table_privilege(role_name, 'audit.logs', 'SELECT') AS can_select,
  has_table_privilege(role_name, 'audit.logs', 'INSERT') AS can_insert,
  has_table_privilege(role_name, 'audit.logs', 'UPDATE') AS can_update,
  has_table_privilege(role_name, 'audit.logs', 'DELETE') AS can_delete
FROM (VALUES ('anon'), ('authenticated')) AS r(role_name);
-- Expected: anon all false; authenticated: SELECT true (gated by RLS is_admin()), INSERT/UPDATE/DELETE false.
