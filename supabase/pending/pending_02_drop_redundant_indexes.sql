-- =============================================================================
-- PENDING CONTRACT 02: Drop Prefix-Redundant & Superseded Indexes
-- =============================================================================
-- Reason   : schema_inventory.sql Section 10C proved 5 single-column indexes are exact
--            leading prefixes of existing composite UNIQUE/sort indexes, plus idx_email_outbox_due
--            is covered by idx_email_outbox_priority_due. Dropping them reduces write amplification.
-- Evidence : Cloud pg_index inspection (Section 10C).
-- =============================================================================

-- STEP 1 (READ-ONLY PRE-CHECK — verify covering indexes exist and are valid)
SELECT c.relname AS index_name, i.indisvalid
FROM pg_index i
JOIN pg_class c ON c.oid = i.indexrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'classes_cdc_id_name_school_year_key',
    'consents_student_id_parent_id_consent_type_key',
    'eccd_assessments_student_id_class_id_assessment_period_key',
    'enrollments_student_id_class_id_key',
    'idx_topics_quarter_sort',
    'idx_email_outbox_priority_due'
  );

-- STEP 2 (DESTRUCTIVE CONTRACT)
/*
DROP INDEX IF EXISTS public.idx_classes_cdc_id;
DROP INDEX IF EXISTS public.idx_consents_student_id;
DROP INDEX IF EXISTS public.idx_eccd_assessments_student_id;
DROP INDEX IF EXISTS public.idx_enrollments_student_id;
DROP INDEX IF EXISTS public.idx_topics_curriculum_id;
DROP INDEX IF EXISTS public.idx_email_outbox_due;
*/

-- ROLLBACK SCRIPT
/*
CREATE INDEX IF NOT EXISTS idx_classes_cdc_id ON public.classes(cdc_id);
CREATE INDEX IF NOT EXISTS idx_consents_student_id ON public.consents(student_id);
CREATE INDEX IF NOT EXISTS idx_eccd_assessments_student_id ON public.eccd_assessments(student_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_student_id ON public.enrollments(student_id);
CREATE INDEX IF NOT EXISTS idx_topics_curriculum_id ON public.topics(curriculum_id);
CREATE INDEX IF NOT EXISTS idx_email_outbox_due ON public.email_outbox(status, next_retry_at);
*/
