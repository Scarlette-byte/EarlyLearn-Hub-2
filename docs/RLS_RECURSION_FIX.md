# RLS Infinite Recursion Root-Cause Analysis & Fix

## 1. Root Cause & Dependency Cycles Found

When saving a curriculum guide (`Admin > Curriculum > Add Curriculum Guide`), `createCurriculumInDb` runs `INSERT ... RETURNING *` on `public.curricula`. PostgreSQL evaluates all active `SELECT` policies on `curricula` (`curricula_admin_all` + `curricula_teacher_assigned_select`), which cascaded into a pre-existing RLS recursion cycle:

```text
curricula (curricula_teacher_assigned_select)
  -> curriculum_guide_assignments (cga_teacher_select_own)
    -> classes (classes_parent_enrolled)
      -> enrollments (enrollments_teacher_cdc)
        -> classes   <=== INFINITE RECURSION!
```

Auditing all RLS policies across `005_rls_policies.sql` through `019_email_notifications.sql` uncovered the following cross-table cycles:

| Cycle | Tables & Policies Involved | Impact |
| --- | --- | --- |
| **Cycle 1 (`classes` ↔ `enrollments`)** | `classes_parent_enrolled` queried `public.enrollments`; `enrollments_teacher_cdc` queried `public.classes`. | Broke `curricula` insert/select, `classes`, `enrollments`, `assignments`, `materials`, `submissions`, and parent/teacher dashboards. |
| **Cycle 2 (`students` ↔ `student_parents`)** | `students_parent_own` queried `public.student_parents`; `student_parents_teacher_cdc` queried `public.students`. | Broke parent/teacher queries joining `students` and `student_parents` (My Learners, Enrollee Population). |
| **Cycle 3 (`students` → `enrollments` → `classes`)** | `teachers_update_own_class_students` (`013`) on `students` queried `enrollments JOIN classes`, entering Cycle 1. | Broke teacher updates to learner health/nutritional records. |
| **Cascading cross-table triggers** | `assignments`, `materials`, `submissions`, `announcements`, `eccd_assessments`, `consents`, `curricula`, `topics`, `curriculum_guide_assignments`, `storage.objects` (`teacher-materials`) queried `classes` / `enrollments` / `students` / `student_parents` directly in RLS expressions. | Any write or select across these tables triggered Cycles 1 or 2. |

---

## 2. Helper Functions Added (`020_rls_recursion_fix.sql`)

All helpers are `STABLE`, `SECURITY DEFINER`, `SET search_path = ''` with schema-qualified `public.*` table references, use `(select auth.uid())`, and have `EXECUTE` revoked from `PUBLIC, anon` and granted only to `authenticated`:

- `public.current_app_role()`
- `public.is_admin()` / `public.is_admin_or_superadmin()`
- `public.current_teacher_cdc_id()`
- `public.is_approved_teacher()`
- `public.is_teacher_of_class(p_class_id uuid)`
- `public.class_ids_for_teacher()`
- `public.student_ids_for_parent()`
- `public.class_ids_for_parent()`
- `public.is_parent_of_student(p_student_id uuid)`
- `public.is_teacher_of_student(p_student_id uuid)`
- `public.is_parent_of_cdc(p_cdc_id uuid)`
- `public.is_teacher_assigned_curriculum(p_curriculum_id uuid)`
- `public.can_teacher_read_curriculum_file(p_file_path text)`

---

## 3. Policies Rewritten

- `students`: `students_parent_own`, `teachers_update_own_class_students`
- `student_parents`: `student_parents_parent_own`, `student_parents_teacher_cdc`
- `classes`: `classes_parent_enrolled`
- `enrollments`: `enrollments_teacher_cdc`, `enrollments_parent_own`
- `curriculum_guide_assignments`: `cga_teacher_select_own`
- `curricula`: `curricula_teacher_assigned_select`
- `topics`: `topics_teacher_assigned_select`
- `storage.objects`: `teacher_materials_curriculum_guides_read`
- `assignments`: `assignments_teacher_cdc`, `assignments_parent_select`
- `materials`: `materials_teacher_cdc`, `materials_parent_select`
- `submissions`: `submissions_teacher_cdc_select`, `submissions_teacher_cdc_update`, `submissions_parent_own_select`, `submissions_parent_own_insert`, `submissions_parent_own_update_editable`
- `announcements`: `announcements_parent_select`
- `eccd_assessments`: `eccd_teacher_cdc`, `eccd_parent_own`
- `consents`: `consents_teacher_cdc`

---

## 4. Access Matrix (Before vs. After)

Nothing was widened; every role retains the exact intended access:

| Role | Access Before (Intended) | Access After (`020_rls_recursion_fix.sql`) |
| --- | --- | --- |
| **Admin** | Full access across all tables, curricula, and storage buckets | Unchanged (`public.is_admin()` / `public.is_admin_or_superadmin()`) |
| **Teacher** | Own profile/classes/CDC learners, assigned curriculum guides & files, own/CDC materials, submissions for CDC/class learners | Unchanged (enforced via `is_teacher_of_class`, `is_teacher_of_student`, `is_teacher_assigned_curriculum`, `can_teacher_read_curriculum_file`) |
| **Parent** | Own children (`student_parents`), enrolled classes, published class materials/assignments/announcements, own submissions/consents/ECCD | Unchanged (enforced via `is_parent_of_student`, `class_ids_for_parent`, `student_ids_for_parent`, `is_parent_of_cdc`) |
| **Anon** | None (except explicit anon-safe RPCs) | Unchanged (`REVOKE ALL ... FROM PUBLIC, anon`) |

---

## 5. How I Can Check It Myself

1. **Apply Migration:** Open **Supabase Dashboard → SQL Editor**, paste and run `supabase/migrations/020_rls_recursion_fix.sql`.
2. **Admin Add & Assign Curriculum Guide:**
   - Log in as **Admin**, go to **Curriculum Guides → + Add Curriculum Guide**, enter a title/level/SY, attach a PDF, and click **Save**.
   - **Pass:** Saves cleanly without `"infinite recursion detected in policy for relation classes"`, and remains visible after refreshing and logging back in.
   - Click **Assign / Details**, select Teacher A, and click **Assign Selected**.
3. **Assigned Teacher vs. Unassigned Teacher:**
   - Log in as **Teacher A** and open **Assigned Topics & Tasks**. **Pass:** The assigned guide appears under **Assigned Curriculum Guides** and **Open Guide** opens the PDF.
   - Log in as **Teacher B** (not assigned to that guide/CDC/class). **Pass:** That guide is NOT visible.
4. **Parent Dashboard:**
   - Log in as a **Parent** with an enrolled child. **Pass:** Home view, enrolled class activities, materials, and submissions load with no RLS errors.
5. **Check Postgres Logs:**
   - Open **Supabase Dashboard → Logs → Postgres Logs** and filter for `recursion` or `42P17`. **Pass:** Zero `infinite recursion` errors after running `020_rls_recursion_fix.sql`.

### What Could Not Be Checked in Sandbox
- Live SQL execution against Postgres/Supabase (migrations are written as SQL files only per instructions and must be applied in Supabase SQL Editor).
