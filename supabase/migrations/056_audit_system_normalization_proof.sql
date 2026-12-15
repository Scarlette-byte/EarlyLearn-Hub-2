-- Migration 056 (IDEMPOTENT): Normalization-Proof Append-Only Audit System
-- Extends existing audit.logs (009), adds sensitive-column & exclusion config tables,
-- diff-only record_change(), dynamic enable_all_tables(), hardened log_event(), and admin keyset query RPCs.

CREATE SCHEMA IF NOT EXISTS audit;

-- 1. Extend existing audit.logs table in place (preserve 009 columns for Edge Function backward compatibility)
ALTER TABLE audit.logs
  ADD COLUMN IF NOT EXISTS occurred_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS actor_id uuid,
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'database',
  ADD COLUMN IF NOT EXISTS action text,
  ADD COLUMN IF NOT EXISTS record_id text,
  ADD COLUMN IF NOT EXISTS entity_label text,
  ADD COLUMN IF NOT EXISTS changed_fields jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS request_context jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'success';

ALTER TABLE audit.logs DROP CONSTRAINT IF EXISTS audit_logs_source_chk;
ALTER TABLE audit.logs ADD CONSTRAINT audit_logs_source_chk
  CHECK (source IN ('database', 'app'));

ALTER TABLE audit.logs DROP CONSTRAINT IF EXISTS audit_logs_status_chk;
ALTER TABLE audit.logs ADD CONSTRAINT audit_logs_status_chk
  CHECK (status IN ('success', 'failed', 'blocked', 'denied'));

-- Indexes required for keyset pagination & filtering
CREATE INDEX IF NOT EXISTS idx_audit_logs_occurred_at_desc ON audit.logs(occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_id ON audit.logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_table_name ON audit.logs(table_name);
CREATE INDEX IF NOT EXISTS idx_audit_logs_record_id ON audit.logs(record_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit.logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_source_occurred ON audit.logs(source, occurred_at DESC);

-- 2. Config Table: Sensitive Columns Always Redacted from Clear-Text Logs
CREATE TABLE IF NOT EXISTS audit.sensitive_columns (
  column_name text PRIMARY KEY,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO audit.sensitive_columns (column_name, reason) VALUES
  ('password', 'Authentication secret'),
  ('encrypted_password', 'Authentication secret'),
  ('temp_password', 'Temporary password credential'),
  ('token', 'Auth/verification token'),
  ('access_token', 'OAuth/JWT token'),
  ('refresh_token', 'OAuth/JWT refresh token'),
  ('id_token', 'OIDC token'),
  ('secret', 'Secret key'),
  ('code_hash', 'Hashed admin invite code'),
  ('verification_token_hash', 'Hashed email verification token'),
  ('raw_app_meta_data', 'Internal auth metadata'),
  ('raw_user_meta_data', 'Internal auth user metadata'),
  ('phone_number', 'Personal contact number (PII)'),
  ('contact_number', 'Personal contact number (PII)'),
  ('parent_contact', 'Parent contact details (PII)'),
  ('legacy_contact_backup', 'Legacy packed contact/credential backup'),
  ('email', 'Personal email address (PII)'),
  ('notification_email', 'Personal notification email (PII)'),
  ('parent_login_email', 'Parent login email (PII)'),
  ('birthdate', 'Child birth date (PII)'),
  ('address', 'Home/household address (PII)'),
  ('parent_name', 'Guardian name duplicate field'),
  ('lrn', 'Learner Reference Number (child ID PII)'),
  ('weight_kg', 'Child health/nutrition measurement'),
  ('height_cm', 'Child health/nutrition measurement'),
  ('nutritional_status', 'Child health/nutrition status'),
  ('ip_address', 'Client network identifier')
ON CONFLICT (column_name) DO NOTHING;

-- 3. Config Table: Explicit Table Exclusions for audit.enable_all_tables()
CREATE TABLE IF NOT EXISTS audit.table_exclusions (
  table_name text PRIMARY KEY,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO audit.table_exclusions (table_name, reason) VALUES
  ('notifications', 'High-volume per-recipient notification fan-out & read_at updates'),
  ('notifications_archive', 'Bulk 90-day notification retention archive movement'),
  ('email_outbox', 'High-churn outbound email delivery retry queue (delivery events logged via log_event)'),
  ('registration_code_attempts', 'High-volume brute-force rate-limit counter table'),
  ('curriculum_assignments', 'Superseded empty pre-001 table slated for pending contract drop'),
  ('submission_feedback', 'Superseded empty pre-001 table slated for pending contract drop'),
  ('curriculum_guide', 'Superseded pre-001 table slated for archive/drop'),
  ('learners', 'Superseded pre-001 table reconciled to students and slated for pending drop')
ON CONFLICT (table_name) DO NOTHING;

ALTER TABLE audit.sensitive_columns ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.table_exclusions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE audit.sensitive_columns FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE audit.table_exclusions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE audit.sensitive_columns, audit.table_exclusions TO authenticated, service_role;

DROP POLICY IF EXISTS "audit_sensitive_cols_admin_select" ON audit.sensitive_columns;
CREATE POLICY "audit_sensitive_cols_admin_select" ON audit.sensitive_columns
  FOR SELECT TO authenticated USING (public.is_admin_or_superadmin());

DROP POLICY IF EXISTS "audit_table_exclusions_admin_select" ON audit.table_exclusions;
CREATE POLICY "audit_table_exclusions_admin_select" ON audit.table_exclusions
  FOR SELECT TO authenticated USING (public.is_admin_or_superadmin());

-- 4. Entity Label Resolver (single canonical DB mapping, resilient across renames)
CREATE OR REPLACE FUNCTION audit.resolve_entity_label(p_table text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE lower(coalesce(p_table, ''))
    WHEN 'child_development_centers' THEN 'center'
    WHEN 'cdcs' THEN 'center'
    WHEN 'students' THEN 'learner'
    WHEN 'learners' THEN 'learner'
    WHEN 'teachers' THEN 'teacher'
    WHEN 'parents' THEN 'parent'
    WHEN 'profiles' THEN 'profile'
    WHEN 'student_parents' THEN 'guardian_link'
    WHEN 'classes' THEN 'class'
    WHEN 'enrollments' THEN 'enrollment'
    WHEN 'barangays' THEN 'barangay'
    WHEN 'categories' THEN 'category'
    WHEN 'curricula' THEN 'curriculum'
    WHEN 'curriculum_guide_assignments' THEN 'guide_assignment'
    WHEN 'mswd_topic_assignments' THEN 'mswd_task'
    WHEN 'mswd_topic_assignment_items' THEN 'mswd_task_item'
    WHEN 'topics' THEN 'topic'
    WHEN 'topic_skills' THEN 'topic_skill'
    WHEN 'assignments' THEN 'assignment'
    WHEN 'materials' THEN 'material'
    WHEN 'submissions' THEN 'submission'
    WHEN 'submission_files' THEN 'submission_file'
    WHEN 'submission_teacher_feedback' THEN 'feedback'
    WHEN 'topic_skill_ratings' THEN 'skill_rating'
    WHEN 'badge_definitions' THEN 'badge_definition'
    WHEN 'student_badges' THEN 'badge'
    WHEN 'eccd_assessments' THEN 'eccd_assessment'
    WHEN 'eccd_domain_scores' THEN 'eccd_domain'
    WHEN 'announcements' THEN 'announcement'
    WHEN 'consents' THEN 'consent'
    WHEN 'cdc_monitoring_reports' THEN 'monitoring_report'
    WHEN 'generated_reports' THEN 'report'
    WHEN 'admin_invites' THEN 'admin_invite'
    WHEN 'user_notification_settings' THEN 'email_settings'
    WHEN 'app_settings' THEN 'setting'
    WHEN 'auth.users' THEN 'auth'
    WHEN 'app_event' THEN 'system'
    ELSE coalesce(nullif(trim(p_table), ''), 'system')
  END;
$$;

-- 5. Recursive Config-Driven Redaction & Long-Blob Truncation
CREATE OR REPLACE FUNCTION audit.mask_sensitive(p_row jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_out jsonb := '{}'::jsonb;
  kv record;
  v_key_low text;
  v_is_sensitive boolean;
BEGIN
  IF p_row IS NULL THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(p_row) <> 'object' THEN
    RETURN p_row;
  END IF;

  FOR kv IN SELECT key, value FROM jsonb_each(p_row)
  LOOP
    v_key_low := lower(kv.key);
    SELECT EXISTS (
      SELECT 1 FROM audit.sensitive_columns sc WHERE lower(sc.column_name) = v_key_low
    )
    OR v_key_low ~ '(password|secret|token|hash|credential)'
    INTO v_is_sensitive;

    IF v_is_sensitive THEN
      IF jsonb_typeof(kv.value) = 'null' THEN
        v_out := v_out || jsonb_build_object(kv.key, 'null'::jsonb);
      ELSE
        v_out := v_out || jsonb_build_object(kv.key, to_jsonb('[REDACTED]'::text));
      END IF;
    ELSIF jsonb_typeof(kv.value) = 'object' THEN
      v_out := v_out || jsonb_build_object(kv.key, audit.mask_sensitive(kv.value));
    ELSIF jsonb_typeof(kv.value) = 'string' AND char_length(kv.value #>> '{}') > 250 THEN
      v_out := v_out || jsonb_build_object(
        kv.key,
        to_jsonb(left(kv.value #>> '{}', 240) || '... [truncated]')
      );
    ELSE
      v_out := v_out || jsonb_build_object(kv.key, kv.value);
    END IF;
  END LOOP;

  RETURN v_out;
END;
$$;

-- 6. Strict Append-Only Immutability Lock on audit.logs
REVOKE ALL ON TABLE audit.logs FROM PUBLIC, authenticated, anon;
GRANT SELECT ON TABLE audit.logs TO authenticated, service_role, postgres;
GRANT INSERT ON TABLE audit.logs TO service_role, postgres;

CREATE OR REPLACE FUNCTION audit.prevent_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('audit.allow_retention_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit.logs is append-only; UPDATE and DELETE are prohibited.' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit.logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit.logs
  FOR EACH ROW EXECUTE FUNCTION audit.prevent_mutation();

-- 7. Before-Insert Normalizer & Defense-in-Depth Redactor
CREATE OR REPLACE FUNCTION audit.normalize_log_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_meta jsonb := coalesce(NEW.metadata, '{}'::jsonb);
BEGIN
  NEW.created_at := coalesce(NEW.created_at, NEW.occurred_at, now());
  NEW.occurred_at := coalesce(NEW.occurred_at, NEW.created_at, now());
  NEW.actor_uid := coalesce(NEW.actor_uid, NEW.actor_id);
  NEW.actor_id := coalesce(NEW.actor_id, NEW.actor_uid);
  NEW.actor_role := coalesce(nullif(trim(NEW.actor_role), ''), 'system');
  NEW.source := CASE
    WHEN NEW.source IN ('database', 'app') THEN NEW.source
    WHEN NEW.op = 'EVENT' THEN 'app'
    ELSE 'database'
  END;
  NEW.action := coalesce(nullif(trim(NEW.action), ''), nullif(trim(NEW.event_type), ''), NEW.op, 'EVENT');
  NEW.status := CASE
    WHEN NEW.status IN ('success', 'failed', 'blocked', 'denied') THEN NEW.status
    WHEN NEW.action ~* '(fail|error|reject|denied|block|expired)' THEN 'failed'
    ELSE 'success'
  END;
  NEW.record_id := coalesce(
    nullif(trim(NEW.record_id), ''),
    nullif(trim(v_meta->>'record_id'), ''),
    nullif(trim(v_meta->>'student_id'), ''),
    nullif(trim(v_meta->>'teacher_id'), ''),
    nullif(trim(v_meta->>'cdc_id'), ''),
    nullif(trim(v_meta->>'curriculum_id'), ''),
    nullif(trim(v_meta->>'report_id'), ''),
    nullif(trim(v_meta->>'submission_id'), ''),
    nullif(trim(v_meta->>'target_user_id'), '')
  );
  NEW.entity_label := coalesce(
    nullif(trim(NEW.entity_label), ''),
    audit.resolve_entity_label(NEW.table_name)
  );
  NEW.metadata := audit.mask_sensitive(v_meta);
  IF NEW.changed_fields IS NOT NULL AND NEW.changed_fields <> '{}'::jsonb THEN
    NEW.changed_fields := audit.mask_sensitive(NEW.changed_fields);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_normalize ON audit.logs;
CREATE TRIGGER trg_audit_logs_normalize
  BEFORE INSERT ON audit.logs
  FOR EACH ROW EXECUTE FUNCTION audit.normalize_log_row();

-- Backfill newly added columns on existing audit.logs rows (temporarily bypassed immutable lock NOT needed since backfill runs ONCE below cleanly via ALTER/disable/enable or we can keep existing columns untouched? Wait: trg_audit_logs_immutable prevents UPDATE!).
-- Drop and re-attach immutable trigger cleanly around one-time non-destructive backfill of the new additive columns only.
ALTER TABLE audit.logs DISABLE TRIGGER trg_audit_logs_immutable;

UPDATE audit.logs
SET
  occurred_at = coalesce(created_at, occurred_at, now()),
  actor_id = coalesce(actor_id, actor_uid),
  source = CASE WHEN op = 'EVENT' THEN 'app' ELSE 'database' END,
  action = coalesce(nullif(trim(action), ''), nullif(trim(event_type), ''), op, 'EVENT'),
  entity_label = coalesce(nullif(trim(entity_label), ''), audit.resolve_entity_label(table_name)),
  record_id = coalesce(
    record_id,
    old_data->>'id',
    new_data->>'id',
    metadata->>'record_id',
    metadata->>'student_id',
    metadata->>'teacher_id',
    metadata->>'cdc_id',
    metadata->>'curriculum_id'
  ),
  status = CASE
    WHEN coalesce(event_type, op, '') ~* '(fail|error|blocked|denied|expired)' THEN 'failed'
    ELSE 'success'
  END
WHERE action IS NULL
   OR entity_label IS NULL
   OR (actor_id IS NULL AND actor_uid IS NOT NULL)
   OR (created_at IS NOT NULL AND occurred_at IS DISTINCT FROM created_at);

ALTER TABLE audit.logs ENABLE TRIGGER trg_audit_logs_immutable;

-- 8. Generic Changed-Columns-Only DB Trigger Function (lightweight, masked, normalization-proof)
CREATE OR REPLACE FUNCTION audit.record_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_old jsonb;
  v_new jsonb;
  v_changed jsonb := '{}'::jsonb;
  v_col text;
  v_rec_id text;
  v_actor_id uuid := (SELECT auth.uid());
  v_actor_role text := coalesce(nullif(trim(public.current_app_role()), ''), 'system');
  v_only_updated_at boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_new := audit.mask_sensitive(to_jsonb(NEW));
    FOR v_col IN SELECT key FROM jsonb_each(v_new)
    LOOP
      v_changed := v_changed || jsonb_build_object(
        v_col, jsonb_build_object('old', 'null'::jsonb, 'new', v_new->v_col)
      );
    END LOOP;
    v_rec_id := coalesce(
      v_new->>'id',
      CASE WHEN v_new ? 'student_id' AND v_new ? 'parent_id' THEN (v_new->>'student_id') || ':' || (v_new->>'parent_id') ELSE NULL END,
      v_new->>'key',
      v_new->>'code'
    );
  ELSIF TG_OP = 'UPDATE' THEN
    v_old := audit.mask_sensitive(to_jsonb(OLD));
    v_new := audit.mask_sensitive(to_jsonb(NEW));
    FOR v_col IN SELECT key FROM jsonb_each(v_new)
    LOOP
      IF (v_old->v_col) IS DISTINCT FROM (v_new->v_col) THEN
        v_changed := v_changed || jsonb_build_object(
          v_col, jsonb_build_object('old', v_old->v_col, 'new', v_new->v_col)
        );
      END IF;
    END LOOP;

    -- Skip pure no-op updates (or timestamps-only touch) cleanly
    IF v_changed = '{}'::jsonb THEN
      RETURN NEW;
    END IF;
    v_only_updated_at := (v_changed ? 'updated_at') AND ((v_changed - 'updated_at') = '{}'::jsonb);
    IF v_only_updated_at THEN
      RETURN NEW;
    END IF;
    v_changed := v_changed - 'updated_at';
    v_rec_id := coalesce(
      v_new->>'id',
      v_old->>'id',
      CASE WHEN v_new ? 'student_id' AND v_new ? 'parent_id' THEN (v_new->>'student_id') || ':' || (v_new->>'parent_id') ELSE NULL END,
      v_new->>'key',
      v_new->>'code'
    );
  ELSIF TG_OP = 'DELETE' THEN
    v_old := audit.mask_sensitive(to_jsonb(OLD));
    FOR v_col IN SELECT key FROM jsonb_each(v_old)
    LOOP
      v_changed := v_changed || jsonb_build_object(
        v_col, jsonb_build_object('old', v_old->v_col, 'new', 'null'::jsonb)
      );
    END LOOP;
    v_rec_id := coalesce(
      v_old->>'id',
      CASE WHEN v_old ? 'student_id' AND v_old ? 'parent_id' THEN (v_old->>'student_id') || ':' || (v_old->>'parent_id') ELSE NULL END,
      v_old->>'key',
      v_old->>'code'
    );
  END IF;

  INSERT INTO audit.logs (
    occurred_at,
    actor_uid,
    actor_id,
    actor_role,
    source,
    action,
    table_name,
    record_id,
    entity_label,
    op,
    old_data,
    new_data,
    changed_fields,
    status
  )
  VALUES (
    now(),
    v_actor_id,
    v_actor_id,
    v_actor_role,
    'database',
    TG_OP,
    TG_TABLE_NAME,
    v_rec_id,
    audit.resolve_entity_label(TG_TABLE_NAME),
    TG_OP,
    NULL,
    NULL,
    v_changed,
    'success'
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

-- 9. Re-runnable Coverage Attacher for All public Base Tables Except Exclusions
CREATE OR REPLACE FUNCTION audit.enable_all_tables()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tbl text;
  v_attached text[] := ARRAY[]::text[];
BEGIN
  -- Clean up legacy pre-027 trigger name on child_development_centers if present
  IF to_regclass('public.child_development_centers') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_audit_cdcs ON public.child_development_centers';
  END IF;

  FOR v_tbl IN
    SELECT c.relname::text
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND NOT EXISTS (
        SELECT 1 FROM audit.table_exclusions ex WHERE ex.table_name = c.relname::text
      )
    ORDER BY c.relname
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON public.%I', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_audit_%I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION audit.record_change()',
      v_tbl, v_tbl
    );
    v_attached := array_append(v_attached, v_tbl);
  END LOOP;

  RETURN jsonb_build_object(
    'attached_count', coalesce(array_length(v_attached, 1), 0),
    'tables', to_jsonb(v_attached)
  );
END;
$$;

REVOKE ALL ON FUNCTION audit.enable_all_tables() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION audit.enable_all_tables() TO service_role, postgres;

-- 10. Hardened App-Level Event RPC (drops old 2-arg signature cleanly to prevent PostgREST ambiguity)
DROP FUNCTION IF EXISTS public.log_event(text, jsonb);
DROP FUNCTION IF EXISTS public.log_event(text, jsonb, jsonb);

CREATE OR REPLACE FUNCTION public.log_event(
  p_event_type text,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_context jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event text := lower(nullif(trim(coalesce(p_event_type, '')), ''));
  v_meta jsonb := coalesce(p_metadata, '{}'::jsonb);
  v_ctx jsonb := coalesce(p_context, '{}'::jsonb);
  v_actor_id uuid := (SELECT auth.uid());
  v_actor_role text := coalesce(nullif(trim(public.current_app_role()), ''), 'system');
  v_table text;
  v_rec_id text;
  v_status text;
  v_safe_ctx jsonb;
BEGIN
  IF v_event IS NULL OR char_length(v_event) > 120 THEN
    RAISE EXCEPTION 'Invalid audit event_type.' USING ERRCODE = '22023';
  END IF;

  IF v_actor_id IS NULL AND current_setting('role', true) NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'Authentication required to record app audit events.' USING ERRCODE = '42501';
  END IF;

  -- Never trust caller-supplied actor fields inside metadata/context
  v_meta := audit.mask_sensitive(v_meta - 'actor_id' - 'actor_uid' - 'actor_role');
  v_safe_ctx := jsonb_strip_nulls(jsonb_build_object(
    'route', left(nullif(trim(v_ctx->>'route'), ''), 200),
    'user_agent', left(nullif(trim(v_ctx->>'user_agent'), ''), 240),
    'method', left(nullif(trim(v_ctx->>'method'), ''), 16)
  ));

  v_table := coalesce(nullif(trim(v_meta->>'table_name'), ''), 'app_event');
  v_rec_id := coalesce(
    nullif(trim(v_meta->>'record_id'), ''),
    nullif(trim(v_meta->>'student_id'), ''),
    nullif(trim(v_meta->>'teacher_id'), ''),
    nullif(trim(v_meta->>'cdc_id'), ''),
    nullif(trim(v_meta->>'curriculum_id'), ''),
    nullif(trim(v_meta->>'report_id'), ''),
    nullif(trim(v_meta->>'submission_id'), ''),
    nullif(trim(v_meta->>'target_user_id'), '')
  );
  v_status := CASE
    WHEN v_meta->>'status' IN ('success', 'failed', 'blocked', 'denied') THEN v_meta->>'status'
    WHEN v_event ~ '(fail|error|reject|denied|block|expired)' THEN 'failed'
    ELSE 'success'
  END;

  INSERT INTO audit.logs (
    occurred_at,
    actor_uid,
    actor_id,
    actor_role,
    source,
    action,
    table_name,
    record_id,
    entity_label,
    op,
    event_type,
    metadata,
    request_context,
    status
  )
  VALUES (
    now(),
    v_actor_id,
    v_actor_id,
    v_actor_role,
    'app',
    v_event,
    v_table,
    v_rec_id,
    audit.resolve_entity_label(v_table),
    'EVENT',
    v_event,
    v_meta,
    coalesce(v_safe_ctx, '{}'::jsonb),
    v_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.log_event(text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_event(text, jsonb, jsonb) TO authenticated, service_role;

-- 11. Admin-Only Keyset Paginated Audit Log Query RPCs (never readable by anon, teachers, or parents)
CREATE OR REPLACE FUNCTION public.get_audit_logs(
  p_limit integer DEFAULT 30,
  p_before_occurred_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_date_from timestamptz DEFAULT NULL,
  p_date_to timestamptz DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL,
  p_actor_role text DEFAULT NULL,
  p_action text DEFAULT NULL,
  p_table_name text DEFAULT NULL,
  p_record_id text DEFAULT NULL,
  p_source text DEFAULT NULL,
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  occurred_at timestamptz,
  actor_id uuid,
  actor_role text,
  actor_name text,
  source text,
  action text,
  table_name text,
  record_id text,
  entity_label text,
  changed_fields jsonb,
  metadata jsonb,
  request_context jsonb,
  status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 500);
  v_search text := nullif(trim(coalesce(p_search, '')), '');
  v_role text := nullif(lower(trim(coalesce(p_actor_role, ''))), '');
  v_action text := nullif(lower(trim(coalesce(p_action, ''))), '');
  v_tbl text := nullif(lower(trim(coalesce(p_table_name, ''))), '');
  v_rec text := nullif(trim(coalesce(p_record_id, '')), '');
  v_src text := nullif(lower(trim(coalesce(p_source, ''))), '');
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin_or_superadmin() THEN
    RAISE EXCEPTION 'Only MSWDO administrators can view audit logs.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    l.id,
    l.occurred_at,
    l.actor_id,
    l.actor_role,
    CASE
      WHEN p.full_name IS NOT NULL AND trim(p.full_name) <> '' THEN trim(p.full_name)
      WHEN l.actor_role = 'system' THEN 'System'
      ELSE NULL
    END AS actor_name,
    l.source,
    l.action,
    l.table_name,
    l.record_id,
    l.entity_label,
    coalesce(l.changed_fields, '{}'::jsonb) AS changed_fields,
    coalesce(l.metadata, '{}'::jsonb) AS metadata,
    coalesce(l.request_context, '{}'::jsonb) AS request_context,
    l.status
  FROM audit.logs l
  LEFT JOIN public.profiles p ON p.id = l.actor_id
  WHERE (p_before_occurred_at IS NULL OR (l.occurred_at, l.id) < (p_before_occurred_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
    AND (p_date_from IS NULL OR l.occurred_at >= p_date_from)
    AND (p_date_to IS NULL OR l.occurred_at <= p_date_to)
    AND (p_actor_id IS NULL OR l.actor_id = p_actor_id)
    AND (v_role IS NULL OR lower(coalesce(l.actor_role, '')) = v_role)
    AND (v_action IS NULL OR lower(coalesce(l.action, '')) = v_action)
    AND (v_tbl IS NULL OR lower(coalesce(l.table_name, '')) = v_tbl)
    AND (v_rec IS NULL OR coalesce(l.record_id, '') ILIKE '%' || v_rec || '%')
    AND (v_src IS NULL OR lower(coalesce(l.source, '')) = v_src)
    AND (
      v_search IS NULL
      OR coalesce(l.action, '') ILIKE '%' || v_search || '%'
      OR coalesce(l.table_name, '') ILIKE '%' || v_search || '%'
      OR coalesce(l.entity_label, '') ILIKE '%' || v_search || '%'
      OR coalesce(l.record_id, '') ILIKE '%' || v_search || '%'
      OR coalesce(l.actor_role, '') ILIKE '%' || v_search || '%'
      OR coalesce(p.full_name, '') ILIKE '%' || v_search || '%'
      OR l.metadata::text ILIKE '%' || v_search || '%'
    )
  ORDER BY l.occurred_at DESC, l.id DESC
  LIMIT v_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_audit_filter_options()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin_or_superadmin() THEN
    RAISE EXCEPTION 'Only MSWDO administrators can view audit filter options.' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'actors', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'actor_id', x.actor_id,
        'actor_name', coalesce(nullif(trim(p.full_name), ''), x.actor_role),
        'actor_role', x.actor_role
      ) ORDER BY coalesce(nullif(trim(p.full_name), ''), x.actor_role))
      FROM (
        SELECT DISTINCT l.actor_id, max(l.actor_role) AS actor_role
        FROM audit.logs l
        WHERE l.actor_id IS NOT NULL
        GROUP BY l.actor_id
      ) x
      LEFT JOIN public.profiles p ON p.id = x.actor_id
    ), '[]'::jsonb),
    'actions', coalesce((
      SELECT jsonb_agg(DISTINCT l.action ORDER BY l.action)
      FROM audit.logs l
      WHERE l.action IS NOT NULL AND l.action <> ''
    ), '[]'::jsonb),
    'tables', coalesce((
      SELECT jsonb_agg(DISTINCT l.table_name ORDER BY l.table_name)
      FROM audit.logs l
      WHERE l.table_name IS NOT NULL AND l.table_name <> ''
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.check_audit_new_events(p_since timestamptz)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cnt integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin_or_superadmin() THEN
    RAISE EXCEPTION 'Only MSWDO administrators can check audit updates.' USING ERRCODE = '42501';
  END IF;
  IF p_since IS NULL THEN
    RETURN 0;
  END IF;
  SELECT least(count(*)::integer, 999) INTO v_cnt
  FROM audit.logs l
  WHERE l.occurred_at > p_since;
  RETURN v_cnt;
END;
$$;

REVOKE ALL ON FUNCTION public.get_audit_logs(integer, timestamptz, uuid, timestamptz, timestamptz, uuid, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_audit_logs(integer, timestamptz, uuid, timestamptz, timestamptz, uuid, text, text, text, text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.get_audit_filter_options() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_audit_filter_options() TO authenticated;

REVOKE ALL ON FUNCTION public.check_audit_new_events(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_audit_new_events(timestamptz) TO authenticated;

-- 12. Attach audit triggers across all current non-excluded public tables immediately
SELECT audit.enable_all_tables();

NOTIFY pgrst, 'reload schema';
