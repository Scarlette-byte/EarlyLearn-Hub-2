-- Migration 030: Idempotently repair student names that were overwritten with the parent's name
-- using `auth.users.raw_user_meta_data ->> 'child_name'` when available (no deletes).

DO $$
DECLARE
  r record;
  v_parts text[];
  v_first text;
  v_last text;
BEGIN
  FOR r IN
    SELECT
      pr.id AS parent_id,
      pr.full_name AS parent_name,
      st.id AS student_id,
      trim(concat_ws(' ', st.first_name, st.last_name)) AS student_name,
      trim(coalesce(u.raw_user_meta_data ->> 'child_name', '')) AS meta_child_name
    FROM public.profiles pr
    JOIN auth.users u ON u.id = pr.id
    JOIN public.student_parents sp ON sp.parent_id = pr.id
    JOIN public.students st ON st.id = sp.student_id
    WHERE lower(trim(pr.full_name)) = lower(trim(concat_ws(' ', st.first_name, st.last_name)))
       OR lower(trim(pr.full_name)) = lower(trim(concat_ws(' ', st.first_name, st.middle_name, st.last_name)))
  LOOP
    IF r.meta_child_name = '' OR lower(r.meta_child_name) = lower(trim(r.parent_name)) THEN
      RAISE NOTICE 'MANUAL_FOLLOWUP: parent_id=% student_id=% has no distinct child_name in metadata', r.parent_id, r.student_id;
      CONTINUE;
    END IF;

    v_parts := regexp_split_to_array(r.meta_child_name, '\s+');
    v_first := coalesce(NULLIF(v_parts[1], ''), 'Learner');
    v_last := CASE
      WHEN array_length(v_parts, 1) > 1 THEN array_to_string(v_parts[2:array_length(v_parts, 1)], ' ')
      ELSE v_first
    END;

    UPDATE public.students
    SET first_name = v_first,
        last_name = v_last
    WHERE id = r.student_id;

    RAISE NOTICE 'REPAIRED: student_id=% updated to "% %"', r.student_id, v_first, v_last;
  END LOOP;
END $$;
