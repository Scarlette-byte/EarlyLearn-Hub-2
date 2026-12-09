import { supabase } from './supabaseClient.js';
import { uploadMediaToStorage, resolveViewableMediaUrl, validateActivityFile } from './mediaStorage.js';
import { queryClient, QUERY_KEYS } from './queryClient.js';

export function invalidateSubmissionQueries() {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.submissions }),
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.teacherSummary }),
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.studentSummary }),
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.adminSummary }),
  ]);
}

export const SKILL_LEVELS = [
  { code: 'not_yet', label: 'Not yet', score: 0, badgeClass: 'bg-slate-100 text-slate-800 border-slate-300', barClass: 'bg-slate-400' },
  { code: 'emerging', label: 'Emerging', score: 1, badgeClass: 'bg-amber-50 text-amber-900 border-amber-300', barClass: 'bg-amber-500' },
  { code: 'developing', label: 'Developing', score: 2, badgeClass: 'bg-sky-50 text-sky-900 border-sky-300', barClass: 'bg-sky-600' },
  { code: 'mastered', label: 'Mastered', score: 3, badgeClass: 'bg-emerald-50 text-emerald-900 border-emerald-300', barClass: 'bg-emerald-600' },
];

export function getSkillLevelMeta(code) {
  const clean = String(code || '').toLowerCase().trim();
  return (
    SKILL_LEVELS.find((l) => l.code === clean) || {
      code: 'unrated',
      label: 'Not rated yet',
      score: null,
      badgeClass: 'bg-slate-50 text-slate-600 border-slate-200',
      barClass: 'bg-slate-300',
    }
  );
}

/**
 * Translates technical Supabase / network / storage errors into plain-language messages.
 */
export function formatFriendlyProgressError(err, fallback = 'Something went wrong. Please try again.') {
  const raw = String(err?.message || err || '').trim();
  const lower = raw.toLowerCase();
  if (!raw) return fallback;
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('network request failed')) {
    return 'You appear to be offline or the connection timed out. Check your internet connection and try again.';
  }
  if (lower.includes('jwt expired') || lower.includes('session has expired') || lower.includes('not authenticated') || lower.includes('unauthorized')) {
    return 'Your sign-in session expired. Please sign in again to continue.';
  }
  if (lower.includes('forbidden') || lower.includes('row-level security') || lower.includes('permission denied')) {
    return raw.startsWith('Forbidden:') ? raw : 'You do not have permission to view or update this record.';
  }
  if (lower.includes('exceeds') || lower.includes('payload too large') || lower.includes('entity too large')) {
    return 'The selected file is too large. Please choose a file under 25 MB.';
  }
  if (lower.includes('mime') || lower.includes('invalid file type')) {
    return 'This file type is not supported. Please upload a photo (JPG, PNG, WebP), PDF, Word document, or MP4/WebM/MOV video.';
  }
  return raw;
}

// ---------------------------------------------------------------------------
// ADMIN: Topics & Skills Management
// ---------------------------------------------------------------------------
export async function fetchTopicsWithSkills(curriculumId) {
  if (!curriculumId) return [];
  const { data, error } = await supabase
    .from('topics')
    .select(
      'id, curriculum_id, title, quarter, theme, week_label, suggested_activities, sort_order, archived_at, created_at, ' +
      'topic_skills(id, topic_id, title, eccd_reference, sort_order, archived_at, created_at)'
    )
    .eq('curriculum_id', curriculumId)
    .is('archived_at', null)
    .order('quarter', { ascending: true })
    .order('sort_order', { ascending: true });

  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not load curriculum topics and skills.'));
  return (data || []).map((t) => ({
    ...t,
    skills: (t.topic_skills || [])
      .filter((s) => !s.archived_at)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
  }));
}

export async function createTopicWithDetails({
  curriculumId,
  title,
  quarter = 1,
  theme = '',
  weekLabel = '',
  suggestedActivities = '',
  sortOrder = 0,
}) {
  const { data, error } = await supabase
    .from('topics')
    .insert({
      curriculum_id: curriculumId,
      title: String(title || '').trim(),
      quarter: Number(quarter) || 1,
      theme: theme ? String(theme).trim() : null,
      week_label: weekLabel ? String(weekLabel).trim() : null,
      suggested_activities: suggestedActivities ? String(suggestedActivities).trim() : null,
      sort_order: Number(sortOrder) || 0,
    })
    .select()
    .single();
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not create topic.'));
  return data;
}

export async function updateTopicDetails(topicId, { title, quarter, theme, weekLabel, suggestedActivities }) {
  const { data, error } = await supabase
    .from('topics')
    .update({
      title: String(title || '').trim(),
      quarter: Number(quarter) || 1,
      theme: theme ? String(theme).trim() : null,
      week_label: weekLabel ? String(weekLabel).trim() : null,
      suggested_activities: suggestedActivities ? String(suggestedActivities).trim() : null,
    })
    .eq('id', topicId)
    .select()
    .single();
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not update topic.'));
  return data;
}

export async function addTopicSkill({ topicId, title, eccdReference = '', sortOrder = 0 }) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('Skill title is required.');
  const { data, error } = await supabase
    .from('topic_skills')
    .insert({
      topic_id: topicId,
      title: cleanTitle,
      eccd_reference: eccdReference ? String(eccdReference).trim() : null,
      sort_order: Number(sortOrder) || 0,
    })
    .select()
    .single();
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not add skill.'));
  return data;
}

export async function updateTopicSkill(skillId, { title, eccdReference, sortOrder }) {
  const payload = { updated_at: new Date().toISOString() };
  if (title !== undefined) payload.title = String(title || '').trim();
  if (eccdReference !== undefined) payload.eccd_reference = eccdReference ? String(eccdReference).trim() : null;
  if (sortOrder !== undefined) payload.sort_order = Number(sortOrder) || 0;

  const { data, error } = await supabase
    .from('topic_skills')
    .update(payload)
    .eq('id', skillId)
    .select()
    .single();
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not update skill.'));
  return data;
}

export async function reorderTopicSkills(orderedSkillIds = []) {
  await Promise.all(
    orderedSkillIds.map((id, idx) =>
      supabase.from('topic_skills').update({ sort_order: idx, updated_at: new Date().toISOString() }).eq('id', id)
    )
  );
}

export async function removeOrArchiveTopicSkill(skillId) {
  const { data, error } = await supabase.rpc('admin_remove_or_archive_topic_skill', {
    p_skill_id: skillId,
  });
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not remove skill.'));
  return data;
}

export async function fetchAdminProgressSummary() {
  const { data, error } = await supabase.rpc('get_admin_progress_summary');
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not load municipal progress summary.'));
  return data || { pending_check_count: 0, checked_count: 0, redo_requested_count: 0, by_teacher: [], by_topic: [] };
}

// ---------------------------------------------------------------------------
// TEACHER: Unlocked Guide, Class Topic Assignment, Submissions & Checking
// ---------------------------------------------------------------------------
export async function fetchTeacherUnlockedCurricula() {
  const { data, error } = await supabase
    .from('curricula')
    .select(
      'id, title, level, school_year, description, file_path, created_at, ' +
      'topics(id, title, quarter, theme, week_label, suggested_activities, sort_order, archived_at, ' +
      'topic_skills(id, title, eccd_reference, sort_order, archived_at))'
    )
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not load assigned curriculum guides.'));
  return (data || []).map((c) => ({
    ...c,
    topics: (c.topics || [])
      .filter((t) => !t.archived_at)
      .sort((a, b) => (a.quarter ?? 1) - (b.quarter ?? 1) || (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map((t) => ({
        ...t,
        skills: (t.topic_skills || [])
          .filter((s) => !s.archived_at)
          .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
      })),
  }));
}

export async function fetchTeacherOwnedClasses(teacherId) {
  if (!teacherId) return [];
  const { data, error } = await supabase
    .from('classes')
    .select('id, name, level, cdc_id, teacher_id')
    .eq('teacher_id', teacherId)
    .eq('is_active', true)
    .order('name');
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not load your classes.'));
  return data || [];
}

export async function assignTopicToClassInDb({
  topicId,
  classId,
  title,
  instructions = '',
  weekLabel = '',
  dueAt = null,
  materialId = null,
}) {
  const { data, error } = await supabase.rpc('assign_topic_to_class', {
    p_topic_id: topicId,
    p_class_id: classId,
    p_title: title,
    p_instructions: instructions || null,
    p_week_label: weekLabel || null,
    p_due_at: dueAt || null,
    p_material_id: materialId || null,
  });
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not assign topic to your class.'));
  return data;
}

export async function fetchTeacherClassAssignments(teacherId) {
  if (!teacherId) return [];
  const { data, error } = await supabase
    .from('assignments')
    .select(
      'id, topic_id, class_id, teacher_id, title, instructions, quarter, week_label, due_at, material_id, archived_at, created_at, ' +
      'classes(id, name, level), topics(id, title, quarter, theme, week_label, topic_skills(id, title, eccd_reference, sort_order, archived_at))'
    )
    .eq('teacher_id', teacherId)
    .is('archived_at', null)
    .order('created_at', { ascending: false });
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not load class topic assignments.'));
  return data || [];
}

export async function fetchTeacherAssignmentSubmissions(teacherId) {
  if (!teacherId) return [];
  const { data, error } = await supabase
    .from('submissions')
    .select(
      'id, assignment_id, student_id, submitted_by, notes, status, attempt_number, is_current, redo_reason, redo_requested_at, feedback, submitted_at, checked_at, ' +
      'students(id, first_name, middle_name, last_name), ' +
      'assignments!inner(id, title, quarter, week_label, instructions, teacher_id, class_id, topic_id, ' +
      'classes(id, name), ' +
      'topics(id, title, quarter, theme, week_label, curricula(id, title, level), topic_skills(id, title, eccd_reference, sort_order, archived_at))), ' +
      'submission_files(id, file_url, file_name, mime_type, file_size_bytes), ' +
      'topic_skill_ratings(id, skill_id, level, score, rated_at, is_latest_for_submission)'
    )
    .eq('assignments.teacher_id', teacherId)
    .eq('is_current', true)
    .order('submitted_at', { ascending: false });

  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not load student submissions.'));
  return data || [];
}

export async function reviewSubmissionAndRateInDb({ submissionId, ratings, comment = '', idempotencyKey = null }) {
  const { data, error } = await supabase.rpc('review_submission_and_rate', {
    p_submission_id: submissionId,
    p_ratings: ratings,
    p_comment: comment,
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not save ratings and feedback.'));
  return data;
}

export async function askSubmissionRedoInDb({ submissionId, reason = '' }) {
  const { data, error } = await supabase.rpc('ask_submission_redo', {
    p_submission_id: submissionId,
    p_reason: reason,
  });
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not send redo request.'));
  return data;
}

export async function fetchTeacherClassProgressSummary() {
  const { data, error } = await supabase.rpc('get_teacher_class_progress_summary');
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not load class progress summary.'));
  return data || { pending_check_count: 0, checked_count: 0, redo_requested_count: 0, topic_averages: [], learner_topics: [] };
}

// ---------------------------------------------------------------------------
// PARENT: Assigned Topics, Private Submission Upload, Progress & Badges
// ---------------------------------------------------------------------------
export async function fetchParentAssignedActivities(studentId) {
  if (!studentId) return [];
  const { data: enrollments, error: enrErr } = await supabase
    .from('enrollments')
    .select('class_id')
    .eq('student_id', studentId)
    .eq('status', 'active');
  if (enrErr) throw new Error(formatFriendlyProgressError(enrErr, 'Could not verify your child’s class.'));
  const classIds = (enrollments || []).map((e) => e.class_id).filter(Boolean);
  if (classIds.length === 0) return [];

  const baseSelect =
    'id, topic_id, class_id, teacher_id, title, instructions, quarter, week_label, due_at, material_id, created_at, ' +
    'classes(id, name), ' +
    'topics(id, title, quarter, theme, week_label, suggested_activities, topic_skills(id, title, eccd_reference, sort_order, archived_at))';

  let [asgRes, subRes] = await Promise.all([
    supabase
      .from('assignments')
      .select(`${baseSelect}, materials(id, title, content_url, content_text, type)`)
      .in('class_id', classIds)
      .is('archived_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('submissions')
      .select(
        'id, assignment_id, student_id, notes, status, attempt_number, is_current, redo_reason, redo_requested_at, feedback, submitted_at, checked_at, ' +
        'submission_files(id, file_url, file_name, mime_type, file_size_bytes), ' +
        'topic_skill_ratings(id, skill_id, level, score, rated_at, is_latest_for_submission)'
      )
      .eq('student_id', studentId)
      .eq('is_current', true),
  ]);

  if (asgRes.error && (asgRes.status === 400 || asgRes.error.code === '42703' || asgRes.error.code === 'PGRST204')) {
    // Fallback without materials(...) embed if legacy schema differs
    asgRes = await supabase
      .from('assignments')
      .select(baseSelect)
      .in('class_id', classIds)
      .is('archived_at', null)
      .order('created_at', { ascending: false });
  }

  if (asgRes.error) throw new Error(formatFriendlyProgressError(asgRes.error, 'Could not load assigned activities.'));
  if (subRes.error) throw new Error(formatFriendlyProgressError(subRes.error, 'Could not load submissions.'));

  const subByAssignment = new Map();
  (subRes.data || []).forEach((s) => {
    if (s.assignment_id) subByAssignment.set(s.assignment_id, s);
  });

  return (asgRes.data || []).map((a) => ({
    ...a,
    materials: a.materials
      ? {
          ...a.materials,
          file_url: a.materials.content_url || a.materials.file_url || null,
          mime_type: a.materials.type || a.materials.mime_type || '',
        }
      : null,
    submission: subByAssignment.get(a.id) || null,
  }));
}

export async function fetchChildSubmissionsHistory(studentId) {
  if (!studentId) return [];
  const { data, error } = await supabase
    .from('submissions')
    .select(
      'id, assignment_id, student_id, submitted_by, notes, status, attempt_number, is_current, redo_reason, redo_requested_at, feedback, submitted_at, checked_at, ' +
      'assignments(id, title, quarter, week_label, material_id, topics(id, title, theme)), ' +
      'submission_files(id, file_url, file_name, mime_type, file_size_bytes)'
    )
    .eq('student_id', studentId)
    .eq('is_current', true)
    .order('submitted_at', { ascending: false });

  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not load submitted works.'));
  return data || [];
}

export async function submitChildActivityWithFile({
  assignmentId,
  studentId,
  notes = '',
  file = null,
}) {
  if (!assignmentId || !studentId) {
    throw new Error('Missing child or activity assignment details.');
  }
  if (!file) {
    throw new Error('Please attach a photo, video, or activity file before submitting.');
  }

  const check = validateActivityFile(file);
  if (!check.valid) throw new Error(check.error);

  const allowedCategories = new Set(['image', 'video', 'pdf', 'document']);
  if (!allowedCategories.has(check.category)) {
    throw new Error('Please upload a photo (JPG, PNG, WebP), document (PDF, Word), or video (MP4, WebM, MOV).');
  }

  const uploaded = await uploadMediaToStorage({
    file,
    bucket: 'student-submissions',
    folder: `assignment_${assignmentId}`,
  });

  if (!uploaded?.storageRef || !uploaded?.path) {
    throw new Error('File upload did not return a valid storage location. Please try again.');
  }

  try {
    const { data, error } = await supabase.rpc('submit_child_activity', {
      p_assignment_id: assignmentId,
      p_student_id: studentId,
      p_notes: notes || null,
      p_file_url: uploaded.storageRef,
      p_file_name: file.name,
      p_mime_type: file.type || 'application/octet-stream',
      p_file_size_bytes: file.size,
    });

    if (error) throw error;
    if (!data?.id) {
      throw new Error('Submission record was not confirmed by the server.');
    }

    await invalidateSubmissionQueries();
    return data;
  } catch (err) {
    // Clean up newly uploaded storage object so failed/rejected RPCs leave no orphans
    await supabase.storage.from('student-submissions').remove([uploaded.path]).catch(() => {});
    throw new Error(formatFriendlyProgressError(err, 'Could not submit activity.'));
  }
}

export async function fetchChildProgressOverview(studentId) {
  if (!studentId) return null;
  const { data, error } = await supabase.rpc('get_child_progress_overview', {
    p_student_id: studentId,
  });
  if (error) throw new Error(formatFriendlyProgressError(error, 'Could not load child progress.'));
  return data;
}

export async function getSignedPrivateFileUrl(rawUrl) {
  if (!rawUrl) return '';
  return resolveViewableMediaUrl(rawUrl);
}
