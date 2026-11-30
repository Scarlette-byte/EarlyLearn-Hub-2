import { supabase } from './supabaseClient.js';

/**
 * DB-backed Curriculum, Topics, and Assignments service (replaces static curriculumData).
 * Supports soft delete via `deleted_at` where present.
 */
export async function fetchCurriculaFromDb({ level = null, schoolYear = null } = {}) {
  let query = supabase
    .from('curricula')
    .select('id, title, level, school_year, description, file_path, deleted_at, created_at, topics(id, title, quarter, sort_order)')
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (level) query = query.eq('level', level);
  if (schoolYear) query = query.eq('school_year', schoolYear);

  const { data, error } = await query;
  if (error) throw new Error(`Failed to load curricula: ${error.message}`);
  return data || [];
}

export async function uploadCurriculumGuideFile(file) {
  if (!file) return null;
  const safeName = String(file.name || 'guide.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `curriculum-guides/${Date.now()}_${safeName}`;
  const { error } = await supabase.storage.from('teacher-materials').upload(path, file, {
    contentType: file.type || 'application/octet-stream',
    upsert: false,
  });
  if (error) throw new Error(`Upload failed: ${error.message}`);
  return path;
}

export async function createCurriculumInDb({ title, level, schoolYear, description = '', filePath = null }) {
  const { data: userData } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from('curricula')
    .insert({
      title: String(title || '').trim(),
      level,
      school_year: schoolYear,
      description: description || null,
      file_path: filePath || null,
      created_by: userData?.user?.id || null,
    })
    .select()
    .single();

  if (error) throw new Error(`Failed to create curriculum: ${error.message}`);
  return data;
}

export async function updateCurriculumInDb(id, { title, level, schoolYear, description = '', filePath }) {
  const payload = {
    title: String(title || '').trim(),
    level,
    school_year: schoolYear,
    description: description || null,
  };
  if (filePath !== undefined) payload.file_path = filePath;

  const { data, error } = await supabase
    .from('curricula')
    .update(payload)
    .eq('id', id)
    .select()
    .single();

  if (error) throw new Error(`Failed to update curriculum: ${error.message}`);
  return data;
}

export async function softDeleteCurriculumInDb(id) {
  const { error } = await supabase
    .from('curricula')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id);

  if (error) throw new Error(`Failed to delete curriculum: ${error.message}`);
}

export async function createTopicInDb({ curriculumId, title, quarter = 1, sortOrder = 0 }) {
  const { data, error } = await supabase
    .from('topics')
    .insert({
      curriculum_id: curriculumId,
      title: String(title || '').trim(),
      quarter,
      sort_order: sortOrder,
    })
    .select()
    .single();

  if (error) throw new Error(`Failed to create topic: ${error.message}`);
  return data;
}

export async function createAssignmentInDb({ topicId, classId, teacherId, title, instructions = '', dueAt = null, maxScore = null }) {
  const { data, error } = await supabase
    .from('assignments')
    .insert({
      topic_id: topicId || null,
      class_id: classId,
      teacher_id: teacherId,
      title: String(title || '').trim(),
      instructions: instructions || null,
      due_at: dueAt || null,
      max_score: maxScore,
    })
    .select()
    .single();

  if (error) throw new Error(`Failed to create assignment: ${error.message}`);
  return data;
}
