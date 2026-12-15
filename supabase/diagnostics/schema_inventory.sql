-- =============================================================================
-- EarlyLearn Hub — Read-Only Cloud Database Inventory & Data Quality Diagnostics
-- =============================================================================
-- Purpose : Capture the REAL live schema, usage stats, repo-vs-cloud drift,
--           null/duplicate/orphan anomalies, and packed/overloaded columns.
-- Safety  : READ-ONLY (SELECT / WITH ... SELECT only). No DDL, DML, or locks.
-- Target  : Supabase PostgreSQL SQL Editor (run sections individually or all).
-- Date    : 2026-12-15
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. TABLES, VIEWS, ROW ESTIMATES & STORAGE SIZE (public, audit)
-- -----------------------------------------------------------------------------
SELECT
  t.table_schema,
  t.table_name,
  t.table_type,
  coalesce(s.n_live_tup, c.reltuples::bigint, 0) AS est_live_rows,
  coalesce(s.n_dead_tup, 0) AS dead_rows,
  pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size,
  pg_total_relation_size(c.oid) AS total_bytes,
  coalesce(s.seq_scan, 0) AS seq_scan,
  coalesce(s.idx_scan, 0) AS idx_scan,
  coalesce(s.n_tup_ins, 0) AS inserts,
  coalesce(s.n_tup_upd, 0) AS updates,
  coalesce(s.n_tup_del, 0) AS deletes,
  s.last_vacuum,
  s.last_autovacuum,
  s.last_analyze,
  s.last_autoanalyze
FROM information_schema.tables t
JOIN pg_namespace n ON n.nspname = t.table_schema
JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = t.table_name
LEFT JOIN pg_stat_user_tables s
  ON s.schemaname = t.table_schema AND s.relname = t.table_name
WHERE t.table_schema IN ('public', 'audit')
ORDER BY t.table_schema, t.table_type, pg_total_relation_size(c.oid) DESC, t.table_name;


-- -----------------------------------------------------------------------------
-- 2. COLUMNS, DATA TYPES, NULLABILITY, DEFAULTS & GENERATED EXPRESSIONS
-- -----------------------------------------------------------------------------
SELECT
  c.table_schema,
  c.table_name,
  c.ordinal_position,
  c.column_name,
  c.data_type,
  c.udt_name,
  c.is_nullable,
  c.column_default,
  c.is_generated,
  c.generation_expression,
  CASE
    WHEN c.data_type = 'timestamp without time zone' THEN 'WARN: timestamp without time zone'
    WHEN c.column_name LIKE '%legacy%' THEN 'LEGACY_COL'
    ELSE 'OK'
  END AS type_audit_flag
FROM information_schema.columns c
JOIN information_schema.tables t
  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
WHERE c.table_schema IN ('public', 'audit')
  AND t.table_type = 'BASE TABLE'
ORDER BY c.table_schema, c.table_name, c.ordinal_position;


-- -----------------------------------------------------------------------------
-- 3A. REPO vs. CLOUD DIFF — TABLES (Base Tables in public & audit)
-- -----------------------------------------------------------------------------
WITH expected_repo_tables(table_schema, table_name, origin) AS (
  VALUES
    ('public', 'barangays', 'repo_001_048'),
    ('public', 'child_development_centers', 'repo_001_048'),
    ('public', 'profiles', 'repo_001_048'),
    ('public', 'teachers', 'repo_001_048'),
    ('public', 'parents', 'repo_001_048'),
    ('public', 'students', 'repo_001_048'),
    ('public', 'student_parents', 'repo_001_048'),
    ('public', 'classes', 'repo_001_048'),
    ('public', 'enrollments', 'repo_001_048'),
    ('public', 'curricula', 'repo_001_048'),
    ('public', 'curriculum_guide_assignments', 'repo_001_048'),
    ('public', 'topics', 'repo_001_048'),
    ('public', 'topic_skills', 'repo_001_048'),
    ('public', 'assignments', 'repo_001_048'),
    ('public', 'materials', 'repo_001_048'),
    ('public', 'submissions', 'repo_001_048'),
    ('public', 'submission_files', 'repo_001_048'),
    ('public', 'submission_feedback', 'repo_001_048'),
    ('public', 'submission_teacher_feedback', 'repo_001_048'),
    ('public', 'topic_skill_ratings', 'repo_001_048'),
    ('public', 'badge_definitions', 'repo_001_048'),
    ('public', 'student_badges', 'repo_001_048'),
    ('public', 'announcements', 'repo_001_048'),
    ('public', 'eccd_assessments', 'repo_001_048'),
    ('public', 'consents', 'repo_001_048'),
    ('public', 'notifications', 'repo_001_048'),
    ('public', 'notifications_archive', 'repo_001_048'),
    ('public', 'admin_invites', 'repo_001_048'),
    ('public', 'cdc_monitoring_reports', 'repo_001_048'),
    ('public', 'user_notification_settings', 'repo_001_048'),
    ('public', 'email_outbox', 'repo_001_048'),
    ('public', 'registration_code_attempts', 'repo_001_048'),
    ('public', 'generated_reports', 'repo_001_048'),
    ('audit',  'logs', 'repo_001_048'),
    ('public', 'categories', 'known_pre001_legacy'),
    ('public', 'learners', 'known_pre001_legacy'),
    ('public', 'curriculum_guide', 'known_pre001_legacy'),
    ('public', 'curriculum_assignments', 'known_pre001_legacy')
),
cloud_tables AS (
  SELECT table_schema, table_name
  FROM information_schema.tables
  WHERE table_schema IN ('public', 'audit')
    AND table_type = 'BASE TABLE'
)
SELECT
  coalesce(e.table_schema, c.table_schema) AS table_schema,
  coalesce(e.table_name, c.table_name) AS table_name,
  CASE
    WHEN e.table_name IS NULL THEN 'CLOUD_ONLY_UNEXPECTED'
    WHEN c.table_name IS NULL AND e.origin = 'repo_001_048' THEN 'REPO_ONLY_MISSING_IN_CLOUD'
    WHEN c.table_name IS NULL THEN 'LEGACY_ALREADY_DROPPED'
    WHEN e.origin = 'known_pre001_legacy' THEN 'CLOUD_PRE001_LEGACY_PRESENT'
    ELSE 'MATCH'
  END AS diff_status
FROM expected_repo_tables e
FULL OUTER JOIN cloud_tables c
  ON c.table_schema = e.table_schema AND c.table_name = e.table_name
ORDER BY diff_status, table_schema, table_name;


-- -----------------------------------------------------------------------------
-- 3B. REPO vs. CLOUD DIFF — KNOWN COLUMN DRIFT HOTSPOTS
-- -----------------------------------------------------------------------------
-- Inspects tables known to suffer from pre-001 CREATE TABLE IF NOT EXISTS drift.
WITH expected_001_048_cols(table_name, column_name) AS (
  VALUES
    ('materials', 'id'), ('materials', 'class_id'), ('materials', 'topic_id'),
    ('materials', 'teacher_id'), ('materials', 'title'), ('materials', 'description'),
    ('materials', 'file_url'), ('materials', 'mime_type'),
    ('materials', 'is_published'), ('materials', 'created_at'),
    ('child_development_centers', 'id'), ('child_development_centers', 'barangay_id'),
    ('child_development_centers', 'name'), ('child_development_centers', 'center_type'),
    ('child_development_centers', 'status'), ('child_development_centers', 'deleted_at'),
    ('profiles', 'id'), ('profiles', 'email'), ('profiles', 'full_name'),
    ('profiles', 'phone_number'), ('profiles', 'contact_number'),
    ('profiles', 'role'), ('profiles', 'must_change_password'), ('profiles', 'is_active'),
    ('announcements', 'id'), ('announcements', 'cdc_id'), ('announcements', 'class_id'),
    ('announcements', 'author_id'), ('announcements', 'title'), ('announcements', 'body'),
    ('announcements', 'published_at'), ('announcements', 'target_type'), ('announcements', 'target_student_id')
),
cloud_cols AS (
  SELECT table_name, column_name, data_type, is_nullable
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name IN ('materials', 'child_development_centers', 'profiles', 'announcements', 'teachers', 'submissions')
)
SELECT
  coalesce(e.table_name, c.table_name) AS table_name,
  coalesce(e.column_name, c.column_name) AS column_name,
  c.data_type,
  c.is_nullable,
  CASE
    WHEN e.column_name IS NULL THEN 'CLOUD_EXTRA_OR_LEGACY_COL'
    WHEN c.column_name IS NULL THEN 'REPO_COL_MISSING_IN_CLOUD'
    ELSE 'MATCH'
  END AS column_diff_status
FROM expected_001_048_cols e
FULL OUTER JOIN cloud_cols c
  ON c.table_name = e.table_name AND c.column_name = e.column_name
ORDER BY table_name, column_diff_status, column_name;


-- -----------------------------------------------------------------------------
-- 4. CONSTRAINTS (PK, UNIQUE, FK, CHECK + NOT VALID FLAGS)
-- -----------------------------------------------------------------------------
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  con.conname AS constraint_name,
  CASE con.contype
    WHEN 'p' THEN 'PRIMARY KEY'
    WHEN 'u' THEN 'UNIQUE'
    WHEN 'f' THEN 'FOREIGN KEY'
    WHEN 'c' THEN 'CHECK'
    WHEN 'x' THEN 'EXCLUDE'
    ELSE con.contype::text
  END AS constraint_type,
  con.convalidated AS is_validated,
  pg_get_constraintdef(con.oid, true) AS definition
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'audit')
ORDER BY n.nspname, c.relname, con.contype, con.conname;


-- -----------------------------------------------------------------------------
-- 5. ENUMS & CUSTOM TYPES
-- -----------------------------------------------------------------------------
SELECT
  n.nspname AS schema_name,
  t.typname AS type_name,
  t.typtype,
  e.enumlabel,
  e.enumsortorder
FROM pg_type t
JOIN pg_namespace n ON n.oid = t.typnamespace
LEFT JOIN pg_enum e ON e.enumtypid = t.oid
WHERE n.nspname IN ('public', 'audit')
  AND t.typtype IN ('e', 'd', 'c')
  AND NOT EXISTS (
    SELECT 1 FROM pg_class c WHERE c.reltype = t.oid
  )
ORDER BY n.nspname, t.typname, e.enumsortorder;


-- -----------------------------------------------------------------------------
-- 6. VIEWS & SECURITY OPTIONS
-- -----------------------------------------------------------------------------
SELECT
  v.schemaname,
  v.viewname,
  v.viewowner,
  c.reloptions,
  v.definition
FROM pg_views v
JOIN pg_namespace n ON n.nspname = v.schemaname
JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = v.viewname
WHERE v.schemaname IN ('public', 'audit')
ORDER BY v.schemaname, v.viewname;


-- -----------------------------------------------------------------------------
-- 7A. FUNCTIONS / RPCs, SECURITY DEFINER, SEARCH_PATH & GRANTS
-- -----------------------------------------------------------------------------
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  pg_get_function_result(p.oid) AS return_type,
  CASE p.prosecdef WHEN true THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END AS security_mode,
  p.proconfig AS function_config,
  CASE p.provolatile
    WHEN 'i' THEN 'IMMUTABLE'
    WHEN 's' THEN 'STABLE'
    ELSE 'VOLATILE'
  END AS volatility,
  array_to_string(
    ARRAY(
      SELECT grantee || ':' || string_agg(privilege_type, ',')
      FROM information_schema.routine_privileges rp
      WHERE rp.specific_schema = n.nspname
        AND rp.routine_name = p.proname
      GROUP BY grantee
      ORDER BY grantee
    ),
    ' | '
  ) AS grants_summary
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'audit')
ORDER BY n.nspname, p.proname, args;


-- -----------------------------------------------------------------------------
-- 7B. FUNCTION EXECUTION STATS (if track_functions is enabled)
-- -----------------------------------------------------------------------------
SELECT
  schemaname,
  funcname,
  calls,
  total_time,
  self_time
FROM pg_stat_user_functions
WHERE schemaname IN ('public', 'audit')
ORDER BY calls DESC, funcname;


-- -----------------------------------------------------------------------------
-- 8. TRIGGERS (public, audit, plus auth.users custom triggers)
-- -----------------------------------------------------------------------------
SELECT
  n.nspname AS table_schema,
  c.relname AS table_name,
  t.tgname AS trigger_name,
  CASE t.tgenabled
    WHEN 'O' THEN 'ENABLED'
    WHEN 'D' THEN 'DISABLED'
    WHEN 'R' THEN 'REPLICA'
    WHEN 'A' THEN 'ALWAYS'
    ELSE t.tgenabled::text
  END AS status,
  pn.nspname || '.' || p.proname AS trigger_function,
  pg_get_triggerdef(t.oid, true) AS definition
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_proc p ON p.oid = t.tgfoid
JOIN pg_namespace pn ON pn.oid = p.pronamespace
WHERE NOT t.tgisinternal
  AND (
    n.nspname IN ('public', 'audit')
    OR (n.nspname = 'auth' AND c.relname = 'users' AND pn.nspname IN ('public', 'audit'))
  )
ORDER BY n.nspname, c.relname, t.tgname;


-- -----------------------------------------------------------------------------
-- 9A. TABLE RLS ENABLED FLAGS
-- -----------------------------------------------------------------------------
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'audit')
  AND c.relkind = 'r'
ORDER BY n.nspname, c.relname;


-- -----------------------------------------------------------------------------
-- 9B. RLS POLICIES (public, audit, storage)
-- -----------------------------------------------------------------------------
SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual AS using_expr,
  with_check AS with_check_expr
FROM pg_policies
WHERE schemaname IN ('public', 'audit', 'storage')
ORDER BY schemaname, tablename, cmd, policyname;


-- -----------------------------------------------------------------------------
-- 10A. INDEX INVENTORY & SCAN USAGE (idx_scan = 0 flags unused candidates)
-- -----------------------------------------------------------------------------
SELECT
  s.schemaname,
  s.relname AS table_name,
  s.indexrelname AS index_name,
  i.indisprimary AS is_pk,
  i.indisunique AS is_unique,
  i.indisvalid AS is_valid,
  s.idx_scan,
  s.idx_tup_read,
  s.idx_tup_fetch,
  pg_size_pretty(pg_relation_size(s.indexrelid)) AS index_size,
  pg_get_indexdef(s.indexrelid) AS index_def
FROM pg_stat_user_indexes s
JOIN pg_index i ON i.indexrelid = s.indexrelid
WHERE s.schemaname IN ('public', 'audit')
ORDER BY s.schemaname, s.relname, s.idx_scan ASC, s.indexrelname;


-- -----------------------------------------------------------------------------
-- 10B. MISSING INDEXES ON FOREIGN KEYS (unindexed referencing FK columns)
-- -----------------------------------------------------------------------------
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  con.conname AS fk_name,
  array_to_string(
    ARRAY(
      SELECT a.attname
      FROM unnest(con.conkey) WITH ORDINALITY AS u(attnum, ord)
      JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = u.attnum
      ORDER BY u.ord
    ),
    ', '
  ) AS fk_columns,
  refc.relname AS referenced_table
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_class refc ON refc.oid = con.confrelid
WHERE con.contype = 'f'
  AND n.nspname IN ('public', 'audit')
  AND NOT EXISTS (
    SELECT 1
    FROM pg_index idx
    WHERE idx.indrelid = con.conrelid
      AND idx.indisvalid
      AND (string_to_array(idx.indkey::text, ' ')::smallint[])[1:array_length(con.conkey, 1)] = con.conkey
  )
ORDER BY n.nspname, c.relname, con.conname;


-- -----------------------------------------------------------------------------
-- 10C. DUPLICATE OR PREFIX-REDUNDANT INDEXES
-- -----------------------------------------------------------------------------
WITH idx_cols AS (
  SELECT
    n.nspname AS schema_name,
    c.relname AS table_name,
    ic.relname AS index_name,
    idx.indisunique,
    idx.indisprimary,
    string_to_array(idx.indkey::text, ' ')::int[] AS key_cols,
    pg_get_expr(idx.indpred, idx.indrelid) AS predicate
  FROM pg_index idx
  JOIN pg_class c ON c.oid = idx.indrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_class ic ON ic.oid = idx.indexrelid
  WHERE n.nspname IN ('public', 'audit')
    AND idx.indisvalid
)
SELECT
  a.schema_name,
  a.table_name,
  a.index_name AS candidate_redundant_index,
  b.index_name AS covered_by_index,
  a.key_cols AS candidate_cols,
  b.key_cols AS covering_cols,
  a.predicate AS candidate_pred,
  b.predicate AS covering_pred
FROM idx_cols a
JOIN idx_cols b
  ON a.schema_name = b.schema_name
 AND a.table_name = b.table_name
 AND a.index_name <> b.index_name
 AND NOT a.indisprimary
 AND coalesce(a.predicate, '') = coalesce(b.predicate, '')
 AND array_length(a.key_cols, 1) <= array_length(b.key_cols, 1)
 AND b.key_cols[1:array_length(a.key_cols, 1)] = a.key_cols
 AND (NOT a.indisunique OR b.indisunique)
ORDER BY a.schema_name, a.table_name, a.index_name;


-- -----------------------------------------------------------------------------
-- 11. REALTIME PUBLICATION & STORAGE BUCKETS
-- -----------------------------------------------------------------------------
SELECT
  pubname,
  schemaname,
  tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime'
ORDER BY schemaname, tablename;

SELECT
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types,
  created_at,
  updated_at
FROM storage.buckets
ORDER BY id;

SELECT
  bucket_id,
  count(*) AS object_count,
  pg_size_pretty(sum(coalesce((metadata->>'size')::bigint, 0))) AS total_size
FROM storage.objects
GROUP BY bucket_id
ORDER BY bucket_id;


-- -----------------------------------------------------------------------------
-- 12A. DATA QUALITY — ALL-NULL / CONSTANT COLUMNS (from pg_stats)
-- -----------------------------------------------------------------------------
SELECT
  schemaname,
  tablename,
  attname AS column_name,
  null_frac,
  n_distinct,
  avg_width,
  CASE
    WHEN null_frac = 1 THEN 'ALL_NULL'
    WHEN n_distinct = 1 AND null_frac = 0 THEN 'SINGLE_CONSTANT_VALUE'
    ELSE 'LOW_VARIANCE'
  END AS anomaly
FROM pg_stats
WHERE schemaname IN ('public', 'audit')
  AND (null_frac = 1 OR null_frac >= 0.99 OR n_distinct = 1)
ORDER BY schemaname, tablename, attname;


-- -----------------------------------------------------------------------------
-- 12B. EXACT TABLE ROW COUNTS (REPO TABLES 001-048)
-- -----------------------------------------------------------------------------
SELECT 'public.barangays' AS table_name, count(*) AS row_count FROM public.barangays
UNION ALL SELECT 'public.child_development_centers', count(*) FROM public.child_development_centers
UNION ALL SELECT 'public.profiles', count(*) FROM public.profiles
UNION ALL SELECT 'public.teachers', count(*) FROM public.teachers
UNION ALL SELECT 'public.parents', count(*) FROM public.parents
UNION ALL SELECT 'public.students', count(*) FROM public.students
UNION ALL SELECT 'public.student_parents', count(*) FROM public.student_parents
UNION ALL SELECT 'public.classes', count(*) FROM public.classes
UNION ALL SELECT 'public.enrollments', count(*) FROM public.enrollments
UNION ALL SELECT 'public.curricula', count(*) FROM public.curricula
UNION ALL SELECT 'public.curriculum_guide_assignments', count(*) FROM public.curriculum_guide_assignments
UNION ALL SELECT 'public.topics', count(*) FROM public.topics
UNION ALL SELECT 'public.topic_skills', count(*) FROM public.topic_skills
UNION ALL SELECT 'public.assignments', count(*) FROM public.assignments
UNION ALL SELECT 'public.materials', count(*) FROM public.materials
UNION ALL SELECT 'public.submissions', count(*) FROM public.submissions
UNION ALL SELECT 'public.submission_files', count(*) FROM public.submission_files
UNION ALL SELECT 'public.submission_feedback', count(*) FROM public.submission_feedback
UNION ALL SELECT 'public.submission_teacher_feedback', count(*) FROM public.submission_teacher_feedback
UNION ALL SELECT 'public.topic_skill_ratings', count(*) FROM public.topic_skill_ratings
UNION ALL SELECT 'public.badge_definitions', count(*) FROM public.badge_definitions
UNION ALL SELECT 'public.student_badges', count(*) FROM public.student_badges
UNION ALL SELECT 'public.announcements', count(*) FROM public.announcements
UNION ALL SELECT 'public.eccd_assessments', count(*) FROM public.eccd_assessments
UNION ALL SELECT 'public.consents', count(*) FROM public.consents
UNION ALL SELECT 'public.notifications', count(*) FROM public.notifications
UNION ALL SELECT 'public.notifications_archive', count(*) FROM public.notifications_archive
UNION ALL SELECT 'public.admin_invites', count(*) FROM public.admin_invites
UNION ALL SELECT 'public.cdc_monitoring_reports', count(*) FROM public.cdc_monitoring_reports
UNION ALL SELECT 'public.user_notification_settings', count(*) FROM public.user_notification_settings
UNION ALL SELECT 'public.email_outbox', count(*) FROM public.email_outbox
UNION ALL SELECT 'public.registration_code_attempts', count(*) FROM public.registration_code_attempts
UNION ALL SELECT 'public.generated_reports', count(*) FROM public.generated_reports
UNION ALL SELECT 'audit.logs', count(*) FROM audit.logs
ORDER BY table_name;


-- -----------------------------------------------------------------------------
-- 12C. DUPLICATE ROW CHECKS (Core Entities)
-- -----------------------------------------------------------------------------
-- Duplicate CDCs (same normalized name + barangay_id)
SELECT 'dup_cdcs_by_name_barangay' AS check_name,
       lower(trim(name)) AS key_a,
       coalesce(barangay_id::text, to_jsonb(c)->>'barangay') AS key_b,
       count(*) AS dup_count,
       array_agg(id ORDER BY created_at) AS ids
FROM public.child_development_centers c
WHERE deleted_at IS NULL
GROUP BY 2, 3
HAVING count(*) > 1;

-- Duplicate Students (same normalized full name + birthdate)
SELECT 'dup_students_by_name_birthdate' AS check_name,
       lower(trim(concat_ws(' ', first_name, middle_name, last_name))) AS full_name_norm,
       birthdate::text AS birthdate,
       count(*) AS dup_count,
       array_agg(id ORDER BY created_at) AS ids
FROM public.students
GROUP BY 2, 3
HAVING count(*) > 1;

-- Duplicate Profiles (same lower(email))
SELECT 'dup_profiles_by_email' AS check_name,
       lower(trim(email)) AS email_norm,
       NULL::text AS key_b,
       count(*) AS dup_count,
       array_agg(id ORDER BY created_at) AS ids
FROM public.profiles
WHERE coalesce(trim(email), '') <> ''
GROUP BY 2
HAVING count(*) > 1;

-- Duplicate ECCD assessments when class_id IS NULL (NULL bypasses UNIQUE)
SELECT 'dup_eccd_null_class' AS check_name,
       student_id::text AS key_a,
       assessment_period AS key_b,
       count(*) AS dup_count,
       array_agg(id ORDER BY created_at) AS ids
FROM public.eccd_assessments
WHERE class_id IS NULL
GROUP BY 2, 3
HAVING count(*) > 1;


-- -----------------------------------------------------------------------------
-- 13. ORPHANED FOREIGN KEYS & REFERENTIAL INTEGRITY CHECKS
-- -----------------------------------------------------------------------------
SELECT 'submissions.student_id missing in students' AS integrity_check, count(*) AS bad_rows
FROM public.submissions s
WHERE s.student_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.students st WHERE st.id = s.student_id)
UNION ALL
SELECT 'submissions with NULL assignment_id (legacy)', count(*)
FROM public.submissions
WHERE (to_jsonb(submissions)->>'assignment_id') IS NULL
UNION ALL
SELECT 'submissions multiple is_current=true per (assignment_id, student_id)', count(*)
FROM (
  SELECT assignment_id, student_id
  FROM public.submissions
  WHERE is_current = true AND assignment_id IS NOT NULL
  GROUP BY assignment_id, student_id
  HAVING count(*) > 1
) x
UNION ALL
SELECT 'students.birthdate out of bounds (2010..today)', count(*)
FROM public.students
WHERE birthdate IS NOT NULL AND (birthdate < DATE '2010-01-01' OR birthdate > current_date)
UNION ALL
SELECT 'students matching teachers/admin profiles', count(*)
FROM public.students st
JOIN public.profiles p ON p.id = st.id
WHERE p.role IN ('teacher', 'admin')
UNION ALL
SELECT 'teachers.barangay_id differs from cdc.barangay_id', count(*)
FROM public.teachers t
JOIN public.child_development_centers c ON c.id = t.cdc_id
WHERE t.barangay_id IS DISTINCT FROM c.barangay_id
UNION ALL
SELECT 'enrollments.class.cdc_id differs from student.cdc_id', count(*)
FROM public.enrollments e
JOIN public.students s ON s.id = e.student_id
JOIN public.classes cl ON cl.id = e.class_id
WHERE s.cdc_id IS NOT NULL AND s.cdc_id <> cl.cdc_id
UNION ALL
SELECT 'student_badges missing matching badge_definitions', count(*)
FROM public.student_badges sb
WHERE NOT EXISTS (SELECT 1 FROM public.badge_definitions bd WHERE bd.code = sb.badge_code)
UNION ALL
SELECT 'topic_skill_ratings topic_id differs from topic_skills.topic_id', count(*)
FROM public.topic_skill_ratings r
JOIN public.topic_skills ts ON ts.id = r.skill_id
WHERE r.topic_id <> ts.topic_id
UNION ALL
SELECT 'submission_teacher_feedback student/assignment mismatch vs submission', count(*)
FROM public.submission_teacher_feedback stf
JOIN public.submissions sub ON sub.id = stf.submission_id
WHERE stf.student_id IS DISTINCT FROM sub.student_id
   OR stf.assignment_id IS DISTINCT FROM sub.assignment_id
UNION ALL
SELECT 'user_notification_settings with synthetic @earlylearn.ph email', count(*)
FROM public.user_notification_settings
WHERE lower(coalesce(notification_email, '')) LIKE '%@earlylearn.ph'
UNION ALL
SELECT 'unlinked approved parents (role=student without student_parents)', count(*)
FROM public.profiles p
WHERE p.role = 'student'
  AND NOT EXISTS (SELECT 1 FROM public.student_parents sp WHERE sp.parent_id = p.id);


-- -----------------------------------------------------------------------------
-- 14. PACKED / OVERLOADED COLUMN & LEGACY HACK AUDIT
-- -----------------------------------------------------------------------------
-- 14A. Packed contact strings (||META:, ||CODE:, ||PASS:) in profiles & teachers
SELECT 'profiles' AS source_table,
       count(*) FILTER (WHERE coalesce(to_jsonb(p)->>'contact_number', '') ~ '\|\|(META|CODE|PASS):') AS contact_number_packed,
       count(*) FILTER (WHERE coalesce(to_jsonb(p)->>'phone_number', '') ~ '\|\|(META|CODE|PASS):') AS phone_number_packed,
       count(*) FILTER (WHERE coalesce(to_jsonb(p)->>'legacy_contact_backup', '') <> '') AS has_legacy_backup
FROM public.profiles p
UNION ALL
SELECT 'teachers',
       count(*) FILTER (WHERE coalesce(to_jsonb(t)->>'contact_number', '') ~ '\|\|(META|CODE|PASS):'),
       0,
       count(*) FILTER (WHERE coalesce(to_jsonb(t)->>'legacy_contact_backup', '') <> '')
FROM public.teachers t;

-- 14B. Overloaded rows inside public.materials (title prefixes, base64, chunking, legacy columns)
SELECT
  count(*) AS total_materials_rows,
  count(*) FILTER (WHERE title LIKE '[TEACHER_PROFILE_SYNC]%') AS teacher_profile_sync_rows,
  count(*) FILTER (WHERE title LIKE '[TEACHER_ANNOUNCEMENT]%') AS teacher_announcement_rows,
  count(*) FILTER (WHERE title LIKE '[PARENT_CREDENTIAL_SYNC]%') AS parent_cred_sync_rows,
  count(*) FILTER (WHERE title LIKE '[TEACHER_CREDENTIAL_SYNC]%') AS teacher_cred_sync_rows,
  count(*) FILTER (WHERE title LIKE '[MSWD_ASSIGNMENT]%') AS mswd_assignment_rows,
  count(*) FILTER (WHERE title LIKE '[ECCD_ASSESSMENT]%') AS eccd_assessment_rows,
  count(*) FILTER (WHERE title LIKE '[MEDIA_CHUNK]%') AS media_chunk_rows,
  count(*) FILTER (WHERE title LIKE '[%') AS all_bracket_prefixed_rows,
  count(*) FILTER (WHERE coalesce(to_jsonb(m)->>'content_url', '') LIKE 'sbchunk://%') AS sbchunk_url_rows,
  count(*) FILTER (WHERE coalesce(to_jsonb(m)->>'content_url', '') LIKE 'data:%') AS data_uri_content_url_rows,
  coalesce(sum(length(to_jsonb(m)->>'content_text')), 0) AS total_content_text_chars,
  coalesce(sum(length(to_jsonb(m)->>'content_url')), 0) AS total_content_url_chars
FROM public.materials m;

-- 14C. submissions.answer_text overloaded JSON check & announcements legacy column drift
SELECT
  count(*) AS total_submissions,
  count(*) FILTER (WHERE left(ltrim(coalesce(to_jsonb(s)->>'answer_text', '')), 1) = '{') AS answer_text_json_rows,
  count(*) FILTER (WHERE coalesce(to_jsonb(s)->>'material_id', '') <> '') AS legacy_material_id_rows
FROM public.submissions s;

SELECT
  count(*) AS total_announcements,
  count(*) FILTER (WHERE coalesce(to_jsonb(a)->>'message', '') IS DISTINCT FROM coalesce(a.body, '')) AS message_body_mismatch,
  count(*) FILTER (WHERE (to_jsonb(a)->>'created_by') IS DISTINCT FROM a.author_id::text) AS created_by_author_mismatch
FROM public.announcements a;


-- -----------------------------------------------------------------------------
-- 15. OPTIONAL PRE-001 LEGACY TABLES CHECK (present on cloud per schema dump)
--     Skip or comment out any block if a table was already dropped in an env.
-- -----------------------------------------------------------------------------
SELECT 'public.categories' AS legacy_table, count(*) AS row_count FROM public.categories
UNION ALL SELECT 'public.learners', count(*) FROM public.learners
UNION ALL SELECT 'public.curriculum_guide', count(*) FROM public.curriculum_guide
UNION ALL SELECT 'public.curriculum_assignments', count(*) FROM public.curriculum_assignments;

-- Learners vs normalized students reconciliation + packed parent_contact
SELECT
  count(*) AS total_learners_rows,
  count(*) FILTER (WHERE coalesce(parent_contact, '') ~ '\|\|(META|CODE|PASS):') AS packed_parent_contact_rows,
  count(*) FILTER (WHERE coalesce(legacy_contact_backup, '') <> '') AS has_legacy_backup,
  count(*) FILTER (
    WHERE parent_user_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.student_parents sp WHERE sp.parent_id = l.parent_user_id)
  ) AS learners_parent_unlinked_in_student_parents
FROM public.learners l;

-- Legacy curriculum_guide / curriculum_assignments / materials.curriculum_guide_id counts
SELECT
  (SELECT count(*) FROM public.curriculum_guide) AS legacy_curriculum_guide_rows,
  (SELECT count(*) FROM public.curriculum_assignments) AS legacy_curriculum_assignments_rows,
  (SELECT count(*) FROM public.materials WHERE (to_jsonb(materials)->>'curriculum_guide_id') IS NOT NULL) AS materials_with_legacy_cg_id;
