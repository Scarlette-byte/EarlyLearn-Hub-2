import { supabase } from './supabaseClient.js';

const ALLOWED_GUIDE_EXTENSIONS = ['.pdf', '.doc', '.docx'];
const ALLOWED_GUIDE_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const MAX_GUIDE_FILE_BYTES = 20 * 1024 * 1024; // 20 MB

async function safeLogEvent(eventType, metadata = {}) {
  try {
    await supabase.rpc('log_event', {
      p_event_type: eventType,
      p_metadata: metadata,
    });
  } catch {
    // Audit logging is best-effort and non-blocking
  }
}

export function validateCurriculumGuideFile(file) {
  if (!file) return { valid: true };
  const name = String(file.name || '').toLowerCase().trim();
  const hasAllowedExt = ALLOWED_GUIDE_EXTENSIONS.some((ext) => name.endsWith(ext));
  const mime = String(file.type || '').toLowerCase().trim();
  const hasAllowedMime = !mime || ALLOWED_GUIDE_MIME_TYPES.has(mime);

  if (!hasAllowedExt || !hasAllowedMime) {
    return {
      valid: false,
      error: 'Please upload a PDF or Word (.doc / .docx) file for the curriculum guide.',
    };
  }
  if (typeof file.size === 'number' && file.size > MAX_GUIDE_FILE_BYTES) {
    return {
      valid: false,
      error: 'Guide file must be 20 MB or smaller.',
    };
  }
  if (typeof file.size === 'number' && file.size <= 0) {
    return {
      valid: false,
      error: 'The selected guide file appears empty. Please choose another file.',
    };
  }
  return { valid: true };
}

/**
 * DB-backed Curriculum Guides, Topics, and Teacher/CDC/Class Assignments service.
 * Avoids multi-FK ambiguous embeds between `teachers` and `profiles` (`id` vs `approved_by`)
 * by resolving teacher names in a dedicated lookup query.
 */
export async function fetchCurriculaFromDb({ level = null, schoolYear = null } = {}) {
  let query = supabase
    .from('curricula')
    .select(
      'id, title, level, school_year, description, file_path, deleted_at, created_at, ' +
        'topics(id, title, quarter, theme, week_label, suggested_activities, sort_order, archived_at), ' +
        'curriculum_guide_assignments(id, curriculum_id, teacher_id, cdc_id, class_id, notes, created_at, ' +
        'cdc:child_development_centers(id, name), cls:classes(id, name))'
    )
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (level) query = query.eq('level', level);
  if (schoolYear) query = query.eq('school_year', schoolYear);

  const { data, error } = await query;
  if (error) throw new Error(`Failed to load curriculum guides: ${error.message}`);

  const rows = data || [];
  const teacherIds = Array.from(
    new Set(
      rows
        .flatMap((g) => (g.curriculum_guide_assignments || []).map((a) => a.teacher_id))
        .filter(Boolean)
    )
  );

  const teacherNameById = new Map();
  if (teacherIds.length > 0) {
    const { data: profRows, error: profErr } = await supabase
      .from('profiles')
      .select('id, full_name')
      .in('id', teacherIds);
    if (!profErr && Array.isArray(profRows)) {
      profRows.forEach((p) => {
        if (p?.id) teacherNameById.set(p.id, p.full_name || 'Day Care Teacher');
      });
    }
  }

  return rows.map((g) => ({
    ...g,
    topics: (g.topics || []).filter((t) => !t.archived_at),
    curriculum_guide_assignments: (g.curriculum_guide_assignments || []).map((a) => ({
      ...a,
      teacher: a.teacher_id
        ? {
            id: a.teacher_id,
            full_name: teacherNameById.get(a.teacher_id) || 'Day Care Teacher',
          }
        : null,
    })),
  }));
}

export async function fetchCurriculumAssignmentTargets() {
  const [tchRes, cdcRes, clsRes] = await Promise.all([
    supabase
      .from('teachers')
      .select('id, cdc_id, status')
      .eq('status', 'approved')
      .eq('is_active', true)
      .order('created_at', { ascending: false }),
    supabase
      .from('child_development_centers')
      .select('id, name, status')
      .is('deleted_at', null)
      .order('name'),
    supabase
      .from('classes')
      .select('id, name, level, cdc_id, teacher_id')
      .eq('is_active', true)
      .order('name'),
  ]);

  if (tchRes.error) throw new Error(`Failed to load teachers: ${tchRes.error.message}`);
  if (cdcRes.error) throw new Error(`Failed to load CDCs: ${cdcRes.error.message}`);
  if (clsRes.error) throw new Error(`Failed to load classes: ${clsRes.error.message}`);

  const teacherRows = tchRes.data || [];
  const teacherIds = teacherRows.map((t) => t.id).filter(Boolean);
  const nameById = new Map();
  if (teacherIds.length > 0) {
    const { data: profRows, error: profErr } = await supabase
      .from('profiles')
      .select('id, full_name')
      .in('id', teacherIds);
    if (profErr) throw new Error(`Failed to load teacher names: ${profErr.message}`);
    (profRows || []).forEach((p) => {
      if (p?.id) nameById.set(p.id, p.full_name || 'Day Care Teacher');
    });
  }

  return {
    teachers: teacherRows
      .map((t) => ({
        id: t.id,
        cdc_id: t.cdc_id,
        full_name: nameById.get(t.id) || 'Day Care Teacher',
      }))
      .sort((a, b) => a.full_name.localeCompare(b.full_name)),
    cdcs: cdcRes.data || [],
    classes: clsRes.data || [],
  };
}

export async function uploadCurriculumGuideFile(file) {
  if (!file) return null;
  const validation = validateCurriculumGuideFile(file);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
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
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    throw new Error('Title is required for a curriculum guide.');
  }
  const { data: userData, error: authErr } = await supabase.auth.getUser();
  if (authErr) throw new Error('Your session expired. Please sign in again.');

  const { data, error } = await supabase
    .from('curricula')
    .insert({
      title: cleanTitle,
      level,
      school_year: String(schoolYear || '').trim(),
      description: description ? String(description).trim() : null,
      file_path: filePath || null,
      created_by: userData?.user?.id || null,
    })
    .select()
    .single();

  if (error) throw new Error(`Failed to save curriculum guide: ${error.message}`);

  await safeLogEvent('curriculum_created', {
    curriculum_id: data.id,
    title: data.title,
    level: data.level,
    school_year: data.school_year,
  });

  return data;
}

export async function updateCurriculumInDb(id, { title, level, schoolYear, description = '', filePath }) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    throw new Error('Title is required for a curriculum guide.');
  }
  const payload = {
    title: cleanTitle,
    level,
    school_year: String(schoolYear || '').trim(),
    description: description ? String(description).trim() : null,
  };
  if (filePath !== undefined) payload.file_path = filePath;

  const { data, error } = await supabase
    .from('curricula')
    .update(payload)
    .eq('id', id)
    .select()
    .single();

  if (error) throw new Error(`Failed to update curriculum guide: ${error.message}`);

  await safeLogEvent('curriculum_updated', {
    curriculum_id: data.id,
    title: data.title,
  });

  return data;
}

export async function checkCurriculumDependenciesInDb(curriculumId) {
  const { data: topicRows, error: topicErr } = await supabase
    .from('topics')
    .select('id')
    .eq('curriculum_id', curriculumId);

  if (topicErr) throw new Error(`Failed to check linked topics: ${topicErr.message}`);
  const topicIds = (topicRows || []).map((t) => t.id);

  let materialCount = 0;
  let assignmentCount = 0;
  let submissionCount = 0;

  if (topicIds.length > 0) {
    const [matRes, asgRes] = await Promise.all([
      supabase.from('materials').select('id', { count: 'exact', head: true }).in('topic_id', topicIds),
      supabase.from('assignments').select('id').in('topic_id', topicIds),
    ]);
    materialCount = matRes.count || 0;
    const asgIds = (asgRes.data || []).map((a) => a.id);
    assignmentCount = asgIds.length;

    if (asgIds.length > 0) {
      const subRes = await supabase
        .from('submissions')
        .select('id', { count: 'exact', head: true })
        .in('assignment_id', asgIds);
      submissionCount = subRes.count || 0;
    }
  }

  const hasLinkedWork =
    topicIds.length > 0 || materialCount > 0 || assignmentCount > 0 || submissionCount > 0;

  return {
    canPermanentDelete: !hasLinkedWork,
    topicCount: topicIds.length,
    materialCount,
    assignmentCount,
    submissionCount,
  };
}

export async function softDeleteCurriculumInDb(curriculumOrId) {
  const id = typeof curriculumOrId === 'string' ? curriculumOrId : curriculumOrId?.id;
  const { error } = await supabase
    .from('curricula')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id);

  if (error) throw new Error(`Failed to archive curriculum guide: ${error.message}`);

  await safeLogEvent('curriculum_archived', {
    curriculum_id: id,
    title: curriculumOrId?.title || null,
  });
}

export async function permanentlyDeleteCurriculumInDb(curriculum) {
  const deps = await checkCurriculumDependenciesInDb(curriculum.id);
  if (!deps.canPermanentDelete) {
    throw new Error(
      `Cannot permanently delete because ${deps.topicCount} topic(s), ${deps.materialCount} material(s), or ${deps.submissionCount} submission(s) are linked to this guide. Please archive it instead.`
    );
  }

  if (curriculum.file_path) {
    const { error: storageErr } = await supabase.storage
      .from('teacher-materials')
      .remove([curriculum.file_path]);
    if (storageErr) {
      throw new Error(`Failed to remove stored guide file: ${storageErr.message}`);
    }
  }

  const { error } = await supabase.from('curricula').delete().eq('id', curriculum.id);
  if (error) throw new Error(`Failed to permanently delete curriculum guide: ${error.message}`);

  await safeLogEvent('curriculum_permanently_deleted', {
    curriculum_id: curriculum.id,
    title: curriculum.title,
    file_path: curriculum.file_path || null,
  });
}

export async function saveCurriculumGuideAssignments({
  curriculum,
  teacherIds = [],
  cdcIds = [],
  classIds = [],
  notes = '',
}) {
  const { data: userData } = await supabase.auth.getUser();
  const assignedBy = userData?.user?.id || null;
  const cleanNotes = notes ? String(notes).trim() : null;

  const existing = curriculum.curriculum_guide_assignments || [];
  const existingTeachers = new Set(existing.map((a) => a.teacher_id).filter(Boolean));
  const existingCdcs = new Set(existing.map((a) => a.cdc_id).filter(Boolean));
  const existingClasses = new Set(existing.map((a) => a.class_id).filter(Boolean));

  const rowsToInsert = [];
  for (const tid of teacherIds) {
    if (!existingTeachers.has(tid)) {
      rowsToInsert.push({ curriculum_id: curriculum.id, teacher_id: tid, assigned_by: assignedBy, notes: cleanNotes });
    }
  }
  for (const cid of cdcIds) {
    if (!existingCdcs.has(cid)) {
      rowsToInsert.push({ curriculum_id: curriculum.id, cdc_id: cid, assigned_by: assignedBy, notes: cleanNotes });
    }
  }
  for (const clsid of classIds) {
    if (!existingClasses.has(clsid)) {
      rowsToInsert.push({ curriculum_id: curriculum.id, class_id: clsid, assigned_by: assignedBy, notes: cleanNotes });
    }
  }

  if (rowsToInsert.length === 0) {
    throw new Error('Select at least one new teacher, CDC, or class to assign.');
  }

  // Notifications & opt-in emails are dispatched server-side by `trg_notify_curriculum_assigned` (Migration 046)
  const { error } = await supabase.from('curriculum_guide_assignments').insert(rowsToInsert);
  if (error) throw new Error(`Failed to assign curriculum guide: ${error.message}`);

  await safeLogEvent('curriculum_guide_assigned', {
    curriculum_id: curriculum.id,
    title: curriculum.title,
    teacher_ids: teacherIds,
    cdc_ids: cdcIds,
    class_ids: classIds,
  });
}

export async function removeCurriculumGuideAssignment(assignmentId, curriculumTitle = '') {
  const { error } = await supabase
    .from('curriculum_guide_assignments')
    .delete()
    .eq('id', assignmentId);

  if (error) throw new Error(`Failed to unassign curriculum guide: ${error.message}`);

  await safeLogEvent('curriculum_guide_unassigned', {
    assignment_id: assignmentId,
    title: curriculumTitle,
  });
}

const VALID_MSWD_LEVELS = new Set(['Pre-K1', 'Pre-K2', 'Kindergarten']);

function mapMswdDbRowToUi(row) {
  if (!row) return null;
  const teacherName =
    row.teacher?.profiles?.full_name ||
    row.teacher?.full_name ||
    (row.target_type === 'all' ? 'All Teachers' : '');
  const cdcName =
    row.cdc?.name ||
    (row.target_type === 'all' ? 'All Child Development Centers' : '');
  const barangayName = row.brgy?.name || (row.target_type === 'all' ? 'all' : '');
  const statusMap = {
    pending: 'Pending',
    complied: 'Complied',
    overdue: 'Overdue',
  };
  const items = Array.isArray(row.mswd_topic_assignment_items)
    ? [...row.mswd_topic_assignment_items]
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
        .map((it) => ({
          quarter: it.quarter || row.quarter || 1,
          week: it.week_label || '',
          subTheme: it.sub_theme || it.topic_title || '',
          topicTitle: it.topic_title || it.sub_theme || '',
          theme: it.theme || '',
          suggestedContent: it.suggested_content || '',
          suggestedActivities: it.suggested_activities || '',
        }))
    : [];

  return {
    id: row.client_ref || row.id,
    _dbId: row.id,
    _sbMaterialId: row.legacy_material_id || null,
    targetType: row.target_type || 'teacher',
    teacherId: row.teacher_id || 'all',
    teacherAuthId: row.teacher_id || null,
    teacherName,
    barangay: barangayName,
    cdcId: row.cdc_id || null,
    cdcName,
    level: row.level || 'Pre-K1',
    quarters: Array.isArray(row.quarters) && row.quarters.length > 0 ? row.quarters : [row.quarter || 1],
    quarter: row.quarter || 1,
    weeks: Array.isArray(row.weeks) ? row.weeks : [],
    week: row.week_label || '',
    topicTitle: row.topic_title || '',
    subTheme: row.sub_theme || row.topic_title || '',
    theme: row.theme || '',
    suggestedContent: row.suggested_content || '',
    suggestedActivities: row.suggested_activities || '',
    assignedTopics: items,
    deadline: row.due_date || '',
    notes: row.notes || '',
    schoolYear: row.school_year || '',
    status: statusMap[row.compliance_status] || 'Pending',
    assignedDate: row.assigned_date || String(row.created_at || '').slice(0, 10),
    is_deleted: Boolean(row.deleted_at),
    deleted_at: row.deleted_at ? String(row.deleted_at).slice(0, 10) : null,
  };
}

export async function fetchMswdTopicAssignments() {
  const { data, error } = await supabase
    .from('mswd_topic_assignments')
    .select(
      'id, client_ref, target_type, curriculum_id, teacher_id, cdc_id, barangay_id, level, quarter, quarters, week_label, weeks, topic_title, sub_theme, theme, suggested_content, suggested_activities, due_date, notes, school_year, compliance_status, assigned_date, legacy_material_id, deleted_at, created_at, teacher:teachers(id, full_name, profiles:profiles!teachers_id_fkey(full_name)), cdc:child_development_centers(id, name), brgy:barangays(name), mswd_topic_assignment_items(id, quarter, week_label, topic_title, sub_theme, theme, suggested_content, suggested_activities, sort_order)'
    )
    .order('created_at', { ascending: false });

  if (!error && Array.isArray(data)) {
    return data.map(mapMswdDbRowToUi).filter(Boolean);
  }

  // Fallback for pre-051 environments before migrations are applied
  const { data: legacyRows, error: legErr } = await supabase
    .from('materials')
    .select('id, title, content_text, created_at')
    .ilike('title', '[MSWD_ASSIGNMENT]%')
    .order('created_at', { ascending: false });

  if (legErr || !Array.isArray(legacyRows)) return [];
  return legacyRows
    .map((row) => {
      try {
        const parsed = JSON.parse(row.content_text || '{}');
        if (parsed?.__mswd_assignment && parsed.assignment) {
          return {
            ...parsed.assignment,
            _sbMaterialId: row.id,
            sb_row_id: row.id,
          };
        }
      } catch {
        // ignore malformed JSON
      }
      return null;
    })
    .filter(Boolean);
}

export async function createMswdTopicAssignments(createdOnly = [], assignedBy = null) {
  if (!Array.isArray(createdOnly) || createdOnly.length === 0) return [];
  const { data: allBrgys } = await supabase.from('barangays').select('id, name');
  const brgyByName = new Map(
    (allBrgys || []).map((b) => [String(b.name || '').trim().toLowerCase(), b.id])
  );
  const { data: allCdcs } = await supabase
    .from('child_development_centers')
    .select('id, name, barangay_id')
    .is('deleted_at', null);
  const cdcByName = new Map(
    (allCdcs || []).map((c) => [String(c.name || '').trim().toLowerCase(), c])
  );

  const insertedRows = [];
  for (const asg of createdOnly) {
    const matchedCdc = asg.cdcId
      ? (allCdcs || []).find((c) => c.id === asg.cdcId)
      : cdcByName.get(String(asg.cdcName || '').trim().toLowerCase());
    const brgyId =
      asg.barangay && asg.barangay !== 'all'
        ? brgyByName.get(String(asg.barangay).trim().toLowerCase()) || matchedCdc?.barangay_id || null
        : null;
    const isUuid = (v) =>
      typeof v === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

    const payload = {
      client_ref: asg.id || null,
      target_type: ['all', 'teacher', 'barangay', 'cdc'].includes(asg.targetType)
        ? asg.targetType
        : 'teacher',
      teacher_id: isUuid(asg.teacherAuthId) ? asg.teacherAuthId : isUuid(asg.teacherId) ? asg.teacherId : null,
      cdc_id: matchedCdc?.id || (isUuid(asg.cdcId) ? asg.cdcId : null),
      barangay_id: brgyId,
      assigned_by: isUuid(assignedBy) ? assignedBy : null,
      level: VALID_MSWD_LEVELS.has(asg.level) ? asg.level : 'Pre-K1',
      quarter: Number(asg.quarter) || 1,
      quarters: Array.isArray(asg.quarters) ? asg.quarters.map(Number).filter((n) => n >= 1 && n <= 4) : [],
      week_label: asg.week || null,
      weeks: Array.isArray(asg.weeks) ? asg.weeks.map(String) : [],
      topic_title: String(asg.topicTitle || asg.subTheme || 'Assigned Topic').trim(),
      sub_theme: asg.subTheme || null,
      theme: asg.theme || null,
      suggested_content: asg.suggestedContent || null,
      suggested_activities: asg.suggestedActivities || null,
      due_date: asg.deadline || null,
      notes: asg.notes || null,
      school_year: asg.schoolYear || null,
      compliance_status: String(asg.status || 'pending').toLowerCase() === 'complied' ? 'complied' : 'pending',
      assigned_date: asg.assignedDate || new Date().toISOString().slice(0, 10),
    };

    const { data: inserted, error } = await supabase
      .from('mswd_topic_assignments')
      .insert(payload)
      .select('id')
      .single();

    if (!error && inserted?.id) {
      insertedRows.push(inserted);
      const items = Array.isArray(asg.assignedTopics) ? asg.assignedTopics : [];
      if (items.length > 0) {
        await supabase.from('mswd_topic_assignment_items').insert(
          items.map((it, idx) => ({
            assignment_id: inserted.id,
            quarter: Number(it.quarter) || payload.quarter,
            week_label: it.week || null,
            topic_title: String(it.subTheme || it.topicTitle || `Topic ${idx + 1}`).trim(),
            sub_theme: it.subTheme || null,
            theme: it.theme || null,
            suggested_content: it.suggestedContent || null,
            suggested_activities: it.suggestedActivities || null,
            sort_order: idx + 1,
          }))
        );
      }
    }
  }
  return insertedRows;
}

export async function updateMswdTopicAssignmentStatus(asg, updates = {}) {
  if (!asg) return;
  const dbPatch = { updated_at: new Date().toISOString() };
  if (updates.status !== undefined) {
    const low = String(updates.status).toLowerCase();
    dbPatch.compliance_status =
      low === 'completed' || low === 'complied' ? 'complied' : low === 'overdue' ? 'overdue' : 'pending';
  }
  if (updates.deleted_at !== undefined) {
    dbPatch.deleted_at = updates.deleted_at;
  }

  let query = supabase.from('mswd_topic_assignments').update(dbPatch);
  if (asg._dbId) {
    query = query.eq('id', asg._dbId);
  } else if (asg.id) {
    query = query.eq('client_ref', asg.id);
  }
  await query;
}

export async function deleteMswdTopicAssignment(asgOrId) {
  const id = typeof asgOrId === 'object' ? asgOrId.id : asgOrId;
  const dbId = typeof asgOrId === 'object' ? asgOrId._dbId : null;
  const sbMatId = typeof asgOrId === 'object' ? asgOrId._sbMaterialId || asgOrId.sb_row_id : null;

  if (dbId) {
    await supabase.from('mswd_topic_assignments').delete().eq('id', dbId);
  } else if (id) {
    await supabase.from('mswd_topic_assignments').delete().eq('client_ref', id);
  }
  if (sbMatId) {
    await supabase.from('materials').delete().eq('id', sbMatId);
  }
}
