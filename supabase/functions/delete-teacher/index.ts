// Supabase Edge Function: delete-teacher
// Supports `mode: 'archive'` (preferred default) and `mode: 'permanent'`.
//   - Verifies caller is an active `admin` via verified JWT `app_metadata.role`.
//   - Guards against self-deletion or deleting an `admin` account.
//   - Handles dependent data without orphaning: reassigns or archives classes,
//     preserves submission & enrollment history, notifies affected parents,
//     revokes sessions, and writes an audit.logs event.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server configuration error.' }, 500);
  }

  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) return jsonResponse({ error: 'Unauthorized: missing Bearer token.' }, 401);

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: { user: caller }, error: callerError } = await supabaseAdmin.auth.getUser(token);
  if (callerError || !caller) return jsonResponse({ error: 'Unauthorized.' }, 401);

  if (String(caller.app_metadata?.role || '').toLowerCase().trim() !== 'admin') {
    return jsonResponse({ error: 'Forbidden: Administrator privileges are required.' }, 403);
  }

  let payload: {
    teacherId?: string;
    mode?: 'archive' | 'permanent';
    reason?: string;
    reassignToTeacherId?: string;
  };
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const teacherId = String(payload.teacherId || '').trim();
  const mode = payload.mode === 'permanent' ? 'permanent' : 'archive';
  const reason = String(payload.reason || 'Removed by MSWD Administrator').trim();
  const reassignToTeacherId = payload.reassignToTeacherId ? String(payload.reassignToTeacherId).trim() : null;

  if (!UUID_REGEX.test(teacherId)) {
    return jsonResponse({ error: 'A valid teacher UUID (`teacherId`) is required.' }, 400);
  }
  if (teacherId === caller.id) {
    return jsonResponse({ error: 'Cannot delete or archive your own active account.' }, 400);
  }

  const { data: targetUserRes } = await supabaseAdmin.auth.admin.getUserById(teacherId);
  const targetUser = targetUserRes?.user || null;
  if (targetUser && String(targetUser.app_metadata?.role || '').toLowerCase().trim() === 'admin') {
    return jsonResponse({ error: 'Forbidden: Administrator accounts cannot be deleted here.' }, 403);
  }

  const { data: targetProfile } = await supabaseAdmin
    .from('profiles')
    .select('role, full_name')
    .eq('id', teacherId)
    .maybeSingle();

  if (targetProfile?.role === 'admin') {
    return jsonResponse({ error: 'Forbidden: Target profile belongs to an Administrator.' }, 403);
  }

  // Find affected classes and parents before modifying
  const { data: teacherClasses } = await supabaseAdmin
    .from('classes')
    .select('id, name')
    .eq('teacher_id', teacherId);

  const classIds = (teacherClasses || []).map((c: { id: string }) => c.id);
  const affectedParentIds = new Set<string>();

  if (classIds.length > 0) {
    const { data: enrRows } = await supabaseAdmin
      .from('enrollments')
      .select('student_id')
      .in('class_id', classIds);
    const studentIds = (enrRows || []).map((e: { student_id: string }) => e.student_id).filter(Boolean);
    if (studentIds.length > 0) {
      const { data: spRows } = await supabaseAdmin
        .from('student_parents')
        .select('parent_id')
        .in('student_id', studentIds);
      (spRows || []).forEach((r: { parent_id: string }) => {
        if (r.parent_id) affectedParentIds.add(r.parent_id);
      });
    }

    if (reassignToTeacherId && UUID_REGEX.test(reassignToTeacherId)) {
      await supabaseAdmin
        .from('classes')
        .update({ teacher_id: reassignToTeacherId })
        .in('id', classIds);
    } else {
      await supabaseAdmin
        .from('classes')
        .update({ is_active: false, teacher_id: null })
        .in('id', classIds);
    }
  }

  // Notify affected parents
  for (const parentId of affectedParentIds) {
    await supabaseAdmin.rpc('create_notification', {
      p_user_id: parentId,
      p_type: 'teacher_reassigned',
      p_title: 'Class Teacher Update',
      p_body: reassignToTeacherId
        ? `Your child's class has been reassigned to a new Day Care Teacher.`
        : `Your child's class teacher (${targetProfile?.full_name || 'Day Care Teacher'}) is no longer active. Submission history is preserved.`,
      p_link: '/student-dashboard',
    });
  }

  if (mode === 'archive') {
    const nowIso = new Date().toISOString();
    await supabaseAdmin
      .from('teachers')
      .update({
        status: 'archived',
        is_active: false,
        suspension_reason: reason,
        updated_at: nowIso,
      })
      .eq('id', teacherId);

    await supabaseAdmin
      .from('profiles')
      .update({ is_active: false, updated_at: nowIso })
      .eq('id', teacherId);

    if (targetUser) {
      await supabaseAdmin.auth.admin.updateUserById(teacherId, {
        ban_duration: '876000h',
        app_metadata: {
          ...(targetUser.app_metadata || {}),
          teacher_status: 'suspended',
        },
      });
      await supabaseAdmin.auth.admin.signOut(teacherId, 'global');
    }

    await supabaseAdmin.schema('audit').from('logs').insert({
      actor_uid: caller.id,
      actor_role: 'admin',
      table_name: 'teachers',
      op: 'EVENT',
      event_type: 'teacher_archived',
      metadata: {
        teacher_id: teacherId,
        reason,
        reassigned_to: reassignToTeacherId,
        affected_classes: classIds.length,
        notified_parents: affectedParentIds.size,
      },
    });

    return jsonResponse({ success: true, mode: 'archive', teacherId }, 200);
  }

  // Permanent delete: preserve submissions/enrollments; nullify teacher references where needed
  await supabaseAdmin.from('assignments').update({ teacher_id: reassignToTeacherId }).eq('teacher_id', teacherId);
  await supabaseAdmin.from('eccd_assessments').update({ assessed_by: null }).eq('assessed_by', teacherId);

  const { error: teachersDelErr } = await supabaseAdmin.from('teachers').delete().eq('id', teacherId);
  if (teachersDelErr) {
    return jsonResponse({ error: `Failed deleting teacher record: ${teachersDelErr.message}` }, 500);
  }

  await supabaseAdmin.from('profiles').delete().eq('id', teacherId);

  if (targetUser) {
    const { error: authDelErr } = await supabaseAdmin.auth.admin.deleteUser(teacherId);
    if (authDelErr) {
      return jsonResponse({ error: `Failed deleting teacher auth user: ${authDelErr.message}` }, 500);
    }
  }

  await supabaseAdmin.schema('audit').from('logs').insert({
    actor_uid: caller.id,
    actor_role: 'admin',
    table_name: 'teachers',
    op: 'EVENT',
    event_type: 'teacher_deleted',
    metadata: {
      teacher_id: teacherId,
      reason,
      reassigned_to: reassignToTeacherId,
      affected_classes: classIds.length,
      notified_parents: affectedParentIds.size,
    },
  });

  return jsonResponse({ success: true, mode: 'permanent', teacherId }, 200);
});
