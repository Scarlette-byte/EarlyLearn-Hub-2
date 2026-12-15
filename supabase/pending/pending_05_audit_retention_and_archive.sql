-- =============================================================================
-- OPTIONAL PENDING CONTRACT 05: Audit Log Retention, Archive & Partitioning Proposal
-- =============================================================================
-- NOT applied automatically (outside supabase/migrations/).
-- Recommended retention: retain 365 days hot in audit.logs; archive older rows
-- into audit.logs_archive (or adopt yearly/monthly RANGE partitioning by occurred_at
-- if row count exceeds 500,000).
-- =============================================================================

-- Step 1 (Additive setting proposal — run when ready to formalize retention):
INSERT INTO public.app_settings (key, value, description)
VALUES (
  'audit_retention_days',
  '365',
  'Number of days audit.logs entries remain in the active hot table before optional archive.'
)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS audit.logs_archive (
  LIKE audit.logs INCLUDING DEFAULTS INCLUDING CONSTRAINTS
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_archive_occurred
  ON audit.logs_archive(occurred_at DESC, id DESC);

ALTER TABLE audit.logs_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE audit.logs_archive FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE audit.logs_archive TO authenticated, service_role, postgres;

DROP POLICY IF EXISTS "audit_logs_archive_admin_select" ON audit.logs_archive;
CREATE POLICY "audit_logs_archive_admin_select" ON audit.logs_archive
  FOR SELECT TO authenticated USING (public.is_admin_or_superadmin());

-- Step 2 (Scheduled / manual archive function — NOT scheduled by pg_cron unless you enable it):
CREATE OR REPLACE FUNCTION audit.archive_old_audit_logs(p_days integer DEFAULT 365)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_moved integer := 0;
  v_cutoff timestamptz := now() - make_interval(days => greatest(coalesce(p_days, 365), 30));
BEGIN
  PERFORM set_config('audit.allow_retention_purge', 'on', true);

  WITH moved AS (
    DELETE FROM audit.logs
    WHERE occurred_at < v_cutoff
    RETURNING *
  )
  INSERT INTO audit.logs_archive
  SELECT * FROM moved
  ON CONFLICT (id) DO NOTHING;

  GET DIAGNOSTICS v_moved = ROW_COUNT;
  PERFORM set_config('audit.allow_retention_purge', 'off', true);
  RETURN v_moved;
END;
$$;

REVOKE ALL ON FUNCTION audit.archive_old_audit_logs(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION audit.archive_old_audit_logs(integer) TO service_role, postgres;

-- OPTIONAL MONTHLY PARTITIONING ADVICE (when rows > 500k):
-- 1. Create audit.logs_partitioned (...) PARTITION BY RANGE (occurred_at);
-- 2. Create yearly or monthly partitions (`audit.logs_2026_12`, etc.) or install pg_partman.
-- 3. Backfill historical rows in batched 50k transactions and swap views/table atomically.
