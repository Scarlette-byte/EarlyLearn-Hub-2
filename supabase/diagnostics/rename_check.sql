-- Read-only Diagnostic: Check cdcs -> child_development_centers rename state, columns, FKs, and policies

-- 1. Which table name(s) exist
SELECT table_schema, table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('cdcs', 'child_development_centers');

-- 2. Columns on whichever table exists (including deleted_at)
SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('cdcs', 'child_development_centers')
ORDER BY table_name, ordinal_position;

-- 3. Foreign keys pointing to cdcs or child_development_centers
SELECT
  tc.table_name AS referencing_table,
  kcu.column_name AS referencing_column,
  ccu.table_name AS referenced_table,
  tc.constraint_name
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage ccu
  ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema = 'public'
  AND ccu.table_name IN ('cdcs', 'child_development_centers')
ORDER BY tc.table_name;

-- 4. RLS policies on cdcs or child_development_centers
SELECT tablename, policyname, cmd, roles, qual
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('cdcs', 'child_development_centers')
ORDER BY tablename, policyname;
