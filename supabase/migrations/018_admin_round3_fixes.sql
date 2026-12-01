-- Migration 018: Admin Round 3 Fixes (Idempotent)
-- 1. Curriculum guide assignments (teacher / CDC / class) + strict teacher RLS + private storage read RLS
-- 2. Atomic learner + linked parent/guardian update RPC (admin all; teachers own class only; no login/password edits)

-- ============================================================
-- 1. Curriculum Guide Assignments Table & RLS
-- ============================================================
CREATE TABLE IF NOT EXISTS public.curriculum_guide_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  curriculum_id uuid NOT NULL REFERENCES public.curricula(id) ON DELETE CASCADE,
  teacher_id uuid REFERENCES public.teachers(id) ON DELETE CASCADE,
  cdc_id uuid REFERENCES public.cdcs(id) ON DELETE CASCADE,
  class_id uuid REFERENCES public.classes(id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT curriculum_guide_assignments_single_target_chk
    CHECK (num_nonnulls(teacher_id, cdc_id, class_id) = 1)
);

CREATE INDEX IF NOT EXISTS idx_cga_curriculum_id ON public.curriculum_guide_assignments(curriculum_id);
CREATE INDEX IF NOT EXISTS idx_cga_teacher_id ON public.curriculum_guide_assignments(teacher_id) WHERE teacher_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cga_cdc_id ON public.curriculum_guide_assignments(cdc_id) WHERE cdc_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cga_class_id ON public.curriculum_guide_assignments(class_id) WHERE class_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_cga_unique_teacher
  ON public.curriculum_guide_assignments(curriculum_id, teacher_id)
  WHERE teacher_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_cga_unique_cdc
  ON public.curriculum_guide_assignments(curriculum_id, cdc_id)
  WHERE cdc_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_cga_unique_class
  ON public.curriculum_guide_assignments(curriculum_id, class_id)
  WHERE class_id IS NOT NULL;

ALTER TABLE public.curriculum_guide_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cga_admin_all" ON public.curriculum_guide_assignments;
CREATE POLICY "cga_admin_all" ON public.curriculum_guide_assignments
  FOR ALL TO authenticated
  USING (public.is_admin_or_superadmin())
  WITH CHECK (public.is_admin_or_superadmin());

DROP POLICY IF EXISTS "cga_teacher_select_own" ON public.curriculum_guide_assignments;
CREATE POLICY "cga_teacher_select_own" ON public.curriculum_guide_assignments
  FOR SELECT TO authenticated
  USING (
    teacher_id = auth.uid()
    OR cdc_id = public.current_teacher_cdc_id()
    OR EXISTS (
      SELECT 1 FROM public.classes c
      WHERE c.id = curriculum_guide_assignments.class_id
        AND c.teacher_id = auth.uid()
    )
  );

-- Restrict curricula & topics SELECT so teachers only see guides assigned to them
DROP POLICY IF EXISTS "curricula_auth_select" ON public.curricula;
DROP POLICY IF EXISTS "curricula_teacher_assigned_select" ON public.curricula;
CREATE POLICY "curricula_teacher_assigned_select" ON public.curricula
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      public.is_admin_or_superadmin()
      OR EXISTS (
        SELECT 1 FROM public.curriculum_guide_assignments cga
        WHERE cga.curriculum_id = curricula.id
          AND (
            cga.teacher_id = auth.uid()
            OR cga.cdc_id = public.current_teacher_cdc_id()
            OR EXISTS (
              SELECT 1 FROM public.classes c
              WHERE c.id = cga.class_id
                AND c.teacher_id = auth.uid()
            )
          )
      )
    )
  );

DROP POLICY IF EXISTS "topics_auth_select" ON public.topics;
DROP POLICY IF EXISTS "topics_teacher_assigned_select" ON public.topics;
CREATE POLICY "topics_teacher_assigned_select" ON public.topics
  FOR SELECT TO authenticated
  USING (
    public.is_admin_or_superadmin()
    OR EXISTS (
      SELECT 1
      FROM public.curricula cur
      JOIN public.curriculum_guide_assignments cga ON cga.curriculum_id = cur.id
      WHERE cur.id = topics.curriculum_id
        AND cur.deleted_at IS NULL
        AND (
          cga.teacher_id = auth.uid()
          OR cga.cdc_id = public.current_teacher_cdc_id()
          OR EXISTS (
            SELECT 1 FROM public.classes c
            WHERE c.id = cga.class_id
              AND c.teacher_id = auth.uid()
          )
        )
    )
  );

-- Allow assigned teachers to read private Storage files for assigned curriculum guides
DROP POLICY IF EXISTS "teacher_materials_curriculum_guides_read" ON storage.objects;
CREATE POLICY "teacher_materials_curriculum_guides_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'teacher-materials'
    AND name LIKE 'curriculum-guides/%'
    AND EXISTS (
      SELECT 1
      FROM public.curricula cur
      JOIN public.curriculum_guide_assignments cga ON cga.curriculum_id = cur.id
      WHERE cur.deleted_at IS NULL
        AND cur.file_path = storage.objects.name
        AND (
          cga.teacher_id = auth.uid()
          OR cga.cdc_id = public.current_teacher_cdc_id()
          OR EXISTS (
            SELECT 1 FROM public.classes c
            WHERE c.id = cga.class_id
              AND c.teacher_id = auth.uid()
          )
        )
    )
  );

-- ============================================================
-- 2. Atomic Learner & Linked Parent/Guardian Update RPC
-- ============================================================
CREATE OR REPLACE FUNCTION public.update_learner_and_guardian(
  p_student_id uuid,
  p_first_name text,
  p_middle_name text DEFAULT NULL,
  p_last_name text DEFAULT NULL,
  p_sex text DEFAULT NULL,
  p_birthdate date DEFAULT NULL,
  p_barangay_id uuid DEFAULT NULL,
  p_cdc_id uuid DEFAULT NULL,
  p_approval_status text DEFAULT NULL,
  p_enrollment_id uuid DEFAULT NULL,
  p_enrollment_status text DEFAULT NULL,
  p_parent_id uuid DEFAULT NULL,
  p_parent_name text DEFAULT NULL,
  p_parent_phone text DEFAULT NULL,
  p_parent_address text DEFAULT NULL,
  p_parent_relationship text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, audit
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_is_admin boolean := public.is_admin_or_superadmin();
  v_is_class_teacher boolean := false;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF NOT v_is_admin THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.enrollments e
      JOIN public.classes c ON c.id = e.class_id
      WHERE e.student_id = p_student_id
        AND c.teacher_id = v_caller
    ) INTO v_is_class_teacher;

    IF NOT v_is_class_teacher THEN
      RAISE EXCEPTION 'Forbidden: Only administrators or the learner''s class teacher can update these details.';
    END IF;
  END IF;

  IF coalesce(trim(p_first_name), '') = '' OR coalesce(trim(p_last_name), '') = '' THEN
    RAISE EXCEPTION 'Learner first name and last name are required.';
  END IF;

  IF p_sex IS NOT NULL AND p_sex NOT IN ('M', 'F') THEN
    RAISE EXCEPTION 'Learner sex must be M or F.';
  END IF;

  IF p_approval_status IS NOT NULL AND p_approval_status NOT IN ('pending', 'approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid learner approval status.';
  END IF;

  UPDATE public.students
  SET
    first_name = trim(p_first_name),
    middle_name = NULLIF(trim(coalesce(p_middle_name, '')), ''),
    last_name = trim(p_last_name),
    sex = coalesce(p_sex, sex),
    birthdate = coalesce(p_birthdate, birthdate),
    barangay_id = coalesce(p_barangay_id, barangay_id),
    cdc_id = coalesce(p_cdc_id, cdc_id),
    approval_status = coalesce(p_approval_status, approval_status),
    updated_at = now()
  WHERE id = p_student_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Learner record not found.';
  END IF;

  IF p_enrollment_id IS NOT NULL AND p_enrollment_status IS NOT NULL THEN
    IF p_enrollment_status NOT IN ('active', 'transferred', 'completed', 'dropped') THEN
      RAISE EXCEPTION 'Invalid enrollment status.';
    END IF;
    UPDATE public.enrollments
    SET status = p_enrollment_status
    WHERE id = p_enrollment_id
      AND student_id = p_student_id;
  END IF;

  -- Update linked parent/guardian details (never login email, role, or password)
  IF p_parent_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.student_parents
      WHERE student_id = p_student_id AND parent_id = p_parent_id
    ) THEN
      RAISE EXCEPTION 'Guardian is not linked to this learner.';
    END IF;

    IF coalesce(trim(p_parent_name), '') <> '' OR p_parent_phone IS NOT NULL THEN
      UPDATE public.profiles
      SET
        full_name = CASE WHEN coalesce(trim(p_parent_name), '') <> '' THEN trim(p_parent_name) ELSE full_name END,
        phone_number = CASE WHEN p_parent_phone IS NOT NULL THEN NULLIF(trim(p_parent_phone), '') ELSE phone_number END,
        updated_at = now()
      WHERE id = p_parent_id
        AND role = 'parent';
    END IF;

    INSERT INTO public.parents (id, address, updated_at)
    VALUES (p_parent_id, NULLIF(trim(coalesce(p_parent_address, '')), ''), now())
    ON CONFLICT (id) DO UPDATE
    SET
      address = NULLIF(trim(coalesce(p_parent_address, '')), ''),
      updated_at = now();

    IF coalesce(trim(p_parent_relationship), '') <> '' THEN
      UPDATE public.student_parents
      SET relationship = trim(p_parent_relationship)
      WHERE student_id = p_student_id
        AND parent_id = p_parent_id;
    END IF;
  END IF;

  INSERT INTO audit.logs (actor_uid, actor_role, table_name, record_id, op, event_type, metadata)
  VALUES (
    v_caller,
    CASE WHEN v_is_admin THEN 'admin' ELSE 'teacher' END,
    'students',
    p_student_id,
    'UPDATE',
    'learner_profile_updated',
    jsonb_build_object(
      'student_id', p_student_id,
      'parent_id', p_parent_id,
      'cdc_id', p_cdc_id,
      'enrollment_status', p_enrollment_status
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_learner_and_guardian(
  uuid, text, text, text, text, date, uuid, uuid, text, uuid, text, uuid, text, text, text, text
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_learner_and_guardian(
  uuid, text, text, text, text, date, uuid, uuid, text, uuid, text, uuid, text, text, text, text
) TO authenticated;
