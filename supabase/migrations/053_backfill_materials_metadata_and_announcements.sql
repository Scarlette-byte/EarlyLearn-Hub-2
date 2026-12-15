-- Migration 053 (BACKFILL 1): Backfill Materials Metadata, [MSWD_ASSIGNMENT] -> mswd_topic_assignments,
-- and any [TEACHER_ANNOUNCEMENT] -> public.announcements (idempotent, non-destructive).
-- Keeps legacy rows intact in public.materials during Switch; deletion goes to supabase/pending/.

-- 1. Backfill file_url & structured JSON metadata on non-hack materials without erasing content_text
UPDATE public.materials
SET
  file_url = coalesce(
    file_url,
    NULLIF(to_jsonb(materials)->>'content_url', '')
  ),
  updated_at = now()
WHERE NOT public.is_legacy_material_hack_title(title)
  AND file_url IS NULL
  AND NULLIF(to_jsonb(materials)->>'content_url', '') IS NOT NULL;

UPDATE public.materials m
SET
  description = coalesce(
    m.description,
    NULLIF(
      trim(regexp_replace(to_jsonb(m)->>'content_text', E'\n*__metadata:\\{.*\\}\\s*$', '')),
      ''
    )
  ),
  metadata = coalesce(m.metadata, '{}'::jsonb) || coalesce(
    (
      substring((to_jsonb(m)->>'content_text') FROM '__metadata:(\{.*\})\s*$')::jsonb
    ),
    '{}'::jsonb
  ),
  updated_at = now()
WHERE NOT public.is_legacy_material_hack_title(m.title)
  AND (to_jsonb(m)->>'content_text') ~ '__metadata:\{.*\}\s*$'
  AND (m.metadata = '{}'::jsonb OR m.description IS NULL);

-- 2. Backfill [MSWD_ASSIGNMENT] rows (12 on cloud) into normalized mswd_topic_assignments & items
DO $$
DECLARE
  r record;
  v_payload jsonb;
  v_asg jsonb;
  v_new_id uuid;
  v_teacher_id uuid;
  v_cdc_id uuid;
  v_brgy_id uuid;
  v_level text;
  v_target_type text;
  v_quarter smallint;
  v_due date;
  v_item jsonb;
  v_idx integer;
BEGIN
  FOR r IN
    SELECT
      m.id,
      m.created_at,
      NULLIF(to_jsonb(m)->>'created_by', '')::uuid AS created_by,
      to_jsonb(m)->>'content_text' AS content_text
    FROM public.materials m
    WHERE m.title LIKE '[MSWD_ASSIGNMENT]%'
      AND left(ltrim(coalesce(to_jsonb(m)->>'content_text', '')), 1) = '{'
  LOOP
    BEGIN
      v_payload := r.content_text::jsonb;
    EXCEPTION WHEN OTHERS THEN
      CONTINUE;
    END;

    v_asg := v_payload->'assignment';
    IF v_asg IS NULL THEN
      CONTINUE;
    END IF;

    v_teacher_id := NULL;
    IF coalesce(v_asg->>'teacherAuthId', '') ~* '^[0-9a-f-]{36}$' THEN
      SELECT id INTO v_teacher_id FROM public.teachers WHERE id = (v_asg->>'teacherAuthId')::uuid;
    ELSIF coalesce(v_asg->>'teacherId', '') ~* '^[0-9a-f-]{36}$' THEN
      SELECT id INTO v_teacher_id FROM public.teachers WHERE id = (v_asg->>'teacherId')::uuid;
    ELSIF coalesce(v_asg->>'teacherName', '') <> '' AND v_asg->>'teacherName' <> 'All Teachers' THEN
      SELECT id INTO v_teacher_id
      FROM public.teachers
      WHERE lower(trim(full_name)) = lower(trim(v_asg->>'teacherName'))
      LIMIT 1;
    END IF;

    v_cdc_id := NULL;
    IF coalesce(v_asg->>'cdcId', '') ~* '^[0-9a-f-]{36}$' THEN
      SELECT id INTO v_cdc_id FROM public.child_development_centers WHERE id = (v_asg->>'cdcId')::uuid;
    ELSIF coalesce(v_asg->>'cdcName', '') <> '' AND v_asg->>'cdcName' <> 'All Child Development Centers' THEN
      SELECT id INTO v_cdc_id
      FROM public.child_development_centers
      WHERE deleted_at IS NULL AND lower(trim(name)) = lower(trim(v_asg->>'cdcName'))
      LIMIT 1;
    END IF;

    v_brgy_id := NULL;
    IF coalesce(v_asg->>'barangay', '') <> '' AND v_asg->>'barangay' <> 'all' THEN
      SELECT id INTO v_brgy_id
      FROM public.barangays
      WHERE lower(trim(name)) = lower(trim(v_asg->>'barangay'))
      LIMIT 1;
    END IF;

    v_level := CASE
      WHEN v_asg->>'level' IN ('Pre-K1', 'Pre-K2', 'Kindergarten') THEN v_asg->>'level'
      ELSE 'Pre-K1'
    END;

    v_target_type := CASE
      WHEN v_asg->>'targetType' IN ('all', 'teacher', 'barangay', 'cdc') THEN v_asg->>'targetType'
      WHEN v_teacher_id IS NOT NULL THEN 'teacher'
      ELSE 'all'
    END;

    v_quarter := CASE
      WHEN coalesce(v_asg->>'quarter', '') ~ '^[1-4]$' THEN (v_asg->>'quarter')::smallint
      ELSE 1
    END;

    BEGIN
      v_due := NULLIF(trim(coalesce(v_asg->>'deadline', '')), '')::date;
    EXCEPTION WHEN OTHERS THEN
      v_due := NULL;
    END;

    INSERT INTO public.mswd_topic_assignments (
      client_ref,
      target_type,
      teacher_id,
      cdc_id,
      barangay_id,
      assigned_by,
      level,
      quarter,
      quarters,
      week_label,
      weeks,
      topic_title,
      sub_theme,
      theme,
      suggested_content,
      suggested_activities,
      due_date,
      notes,
      school_year,
      compliance_status,
      assigned_date,
      legacy_material_id,
      deleted_at,
      created_at
    )
    VALUES (
      coalesce(NULLIF(v_asg->>'id', ''), 'legacy-mat-' || r.id::text),
      v_target_type,
      v_teacher_id,
      v_cdc_id,
      v_brgy_id,
      r.created_by,
      v_level,
      v_quarter,
      ARRAY(
        SELECT q::text::smallint
        FROM jsonb_array_elements_text(coalesce(v_asg->'quarters', '[]'::jsonb)) q
        WHERE q ~ '^[1-4]$'
      ),
      v_asg->>'week',
      ARRAY(
        SELECT w
        FROM jsonb_array_elements_text(coalesce(v_asg->'weeks', '[]'::jsonb)) w
      ),
      coalesce(NULLIF(v_asg->>'topicTitle', ''), NULLIF(v_asg->>'subTheme', ''), 'Assigned Topic'),
      v_asg->>'subTheme',
      v_asg->>'theme',
      v_asg->>'suggestedContent',
      v_asg->>'suggestedActivities',
      v_due,
      v_asg->>'notes',
      v_asg->>'schoolYear',
      CASE lower(coalesce(v_asg->>'status', 'pending'))
        WHEN 'complied' THEN 'complied'
        WHEN 'overdue' THEN 'overdue'
        ELSE 'pending'
      END,
      coalesce(
        NULLIF(v_asg->>'assignedDate', '')::date,
        r.created_at::date
      ),
      r.id,
      CASE WHEN coalesce((v_asg->>'is_deleted')::boolean, false) THEN now() ELSE NULL END,
      coalesce(r.created_at, now())
    )
    ON CONFLICT (legacy_material_id) DO NOTHING
    RETURNING id INTO v_new_id;

    IF v_new_id IS NOT NULL AND jsonb_typeof(v_asg->'assignedTopics') = 'array' THEN
      v_idx := 0;
      FOR v_item IN SELECT * FROM jsonb_array_elements(v_asg->'assignedTopics')
      LOOP
        v_idx := v_idx + 1;
        INSERT INTO public.mswd_topic_assignment_items (
          assignment_id, quarter, week_label, topic_title, sub_theme, theme,
          suggested_content, suggested_activities, sort_order
        )
        VALUES (
          v_new_id,
          CASE WHEN coalesce(v_item->>'quarter', '') ~ '^[1-4]$' THEN (v_item->>'quarter')::smallint ELSE v_quarter END,
          v_item->>'week',
          coalesce(NULLIF(v_item->>'subTheme', ''), NULLIF(v_item->>'topicTitle', ''), 'Topic ' || v_idx),
          v_item->>'subTheme',
          v_item->>'theme',
          v_item->>'suggestedContent',
          v_item->>'suggestedActivities',
          v_idx
        );
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- 3. Backfill any [TEACHER_ANNOUNCEMENT] rows (idempotent; currently 0 on cloud)
DO $$
DECLARE
  r record;
  v_payload jsonb;
  v_ann jsonb;
  v_author uuid;
  v_class_id uuid;
  v_cdc_id uuid;
BEGIN
  FOR r IN
    SELECT
      m.id,
      m.title,
      m.created_at,
      m.teacher_id,
      NULLIF(to_jsonb(m)->>'created_by', '')::uuid AS created_by,
      to_jsonb(m)->>'content_text' AS content_text
    FROM public.materials m
    WHERE m.title LIKE '[TEACHER_ANNOUNCEMENT]%'
      AND left(ltrim(coalesce(to_jsonb(m)->>'content_text', '')), 1) = '{'
  LOOP
    BEGIN
      v_payload := r.content_text::jsonb;
    EXCEPTION WHEN OTHERS THEN
      CONTINUE;
    END;

    v_ann := coalesce(v_payload->'announcement', v_payload);
    v_author := coalesce(r.teacher_id, r.created_by);
    IF v_author IS NULL THEN
      CONTINUE;
    END IF;

    SELECT id, cdc_id INTO v_class_id, v_cdc_id
    FROM public.classes
    WHERE teacher_id = v_author AND is_active = true
    ORDER BY created_at DESC LIMIT 1;

    IF NOT EXISTS (
      SELECT 1 FROM public.announcements a
      WHERE a.author_id = v_author
        AND a.title = coalesce(NULLIF(v_ann->>'title', ''), replace(r.title, '[TEACHER_ANNOUNCEMENT] ', ''))
        AND a.created_at = r.created_at
    ) THEN
      INSERT INTO public.announcements (
        title, body, author_id, cdc_id, class_id, target_type, published_at, created_at
      )
      VALUES (
        coalesce(NULLIF(v_ann->>'title', ''), 'Announcement'),
        coalesce(v_ann->>'body', v_ann->>'message', ''),
        v_author,
        v_cdc_id,
        v_class_id,
        CASE WHEN v_class_id IS NOT NULL THEN 'class' WHEN v_cdc_id IS NOT NULL THEN 'cdc' ELSE 'all' END,
        coalesce(r.created_at, now()),
        coalesce(r.created_at, now())
      );
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
