-- Rollback for 056_audit_system_normalization_proof.sql
-- Restores 009 public.log_event(text, jsonb) + basic audit.mask_sensitive + audit.record_change
-- and removes newly attached triggers cleanly. Keeps historical rows in audit.logs intact.

REVOKE ALL ON FUNCTION public.check_audit_new_events(timestamptz) FROM authenticated;
DROP FUNCTION IF EXISTS public.check_audit_new_events(timestamptz);

REVOKE ALL ON FUNCTION public.get_audit_filter_options() FROM authenticated;
DROP FUNCTION IF EXISTS public.get_audit_filter_options();

REVOKE ALL ON FUNCTION public.get_audit_logs(integer, timestamptz, uuid, timestamptz, timestamptz, uuid, text, text, text, text, text, text) FROM authenticated;
DROP FUNCTION IF EXISTS public.get_audit_logs(integer, timestamptz, uuid, timestamptz, timestamptz, uuid, text, text, text, text, text, text);

-- Drop audit triggers from non-core tables added by enable_all_tables()
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT event_object_table AS tbl, trigger_name AS trg
    FROM information_schema.triggers
    WHERE event_object_schema = 'public'
      AND trigger_name LIKE 'trg_audit\_%' ESCAPE '\'
      AND event_object_table NOT IN (
        'profiles', 'teachers', 'students', 'enrollments', 'submissions',
        'eccd_assessments', 'child_development_centers', 'cdc_monitoring_reports',
        'topic_skills', 'topic_skill_ratings', 'student_badges',
        'eccd_domain_scores', 'mswd_topic_assignments'
      )
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', r.trg, r.tbl);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS trg_audit_logs_normalize ON audit.logs;
DROP FUNCTION IF EXISTS audit.normalize_log_row();

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit.logs;
DROP FUNCTION IF EXISTS audit.prevent_mutation();

DROP FUNCTION IF EXISTS audit.enable_all_tables();
DROP FUNCTION IF EXISTS audit.resolve_entity_label(text);

DROP FUNCTION IF EXISTS public.log_event(text, jsonb, jsonb);
CREATE OR REPLACE FUNCTION public.log_event(
  p_event_type text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = audit, public
AS $$
BEGIN
  INSERT INTO audit.logs (actor_uid, actor_role, table_name, op, event_type, metadata)
  VALUES (
    auth.uid(),
    public.current_app_role(),
    'app_event',
    'EVENT',
    p_event_type,
    coalesce(p_metadata, '{}'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.log_event(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.log_event(text, jsonb) TO authenticated, anon;

NOTIFY pgrst, 'reload schema';
