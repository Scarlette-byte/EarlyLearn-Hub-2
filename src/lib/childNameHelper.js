import { supabase } from './supabaseClient.js';
import { TABLES } from './tableNames.js';

/**
 * Builds a child's display name strictly from a `students` record
 * (`first_name`, `middle_name`, `last_name`).
 * Never falls back to a parent's profile or metadata name.
 */
export function getChildDisplayName(student, fallback = 'Your child') {
  if (!student || typeof student !== 'object') return fallback;
  const parts = [student.first_name, student.middle_name, student.last_name]
    .map((p) => String(p || '').trim())
    .filter(Boolean);
  if (parts.length > 0) {
    return parts.join(' ');
  }
  return fallback;
}

/**
 * Fetches all students linked to a parent via `student_parents`.
 */
export async function fetchLinkedChildrenForParent(parentId) {
  if (!parentId || parentId === 'demo-student') return [];
  const { data, error } = await supabase
    .from(TABLES.STUDENT_PARENTS)
    .select(
      `
      student_id,
      is_primary_contact,
      students:student_id (
        id,
        first_name,
        middle_name,
        last_name,
        birthdate,
        sex,
        barangay_id,
        cdc_id,
        approval_status,
        rejection_reason,
        enrollments (
          id,
          class_id,
          status,
          classes (
            id,
            teacher_id,
            name
          )
        )
      )
    `
    )
    .eq('parent_id', parentId);

  if (error) throw error;
  return (data || [])
    .map((row) => ({
      ...row.students,
      is_primary_contact: Boolean(row.is_primary_contact),
    }))
    .filter((s) => s && s.id);
}
