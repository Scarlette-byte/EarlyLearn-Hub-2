-- Rollback for 055_app_settings_and_report_overview.sql
REVOKE ALL ON FUNCTION public.get_report_overview_counts(text, text, uuid, uuid, date, date) FROM authenticated;
DROP FUNCTION IF EXISTS public.get_report_overview_counts(text, text, uuid, uuid, date, date);

REVOKE ALL ON FUNCTION public.set_report_signatory(text) FROM authenticated;
DROP FUNCTION IF EXISTS public.set_report_signatory(text);

REVOKE ALL ON FUNCTION public.get_report_signatories() FROM authenticated, service_role;
DROP FUNCTION IF EXISTS public.get_report_signatories();

DROP TABLE IF EXISTS public.app_settings;
NOTIFY pgrst, 'reload schema';
