// Supabase Edge Function: delete-teacher (Unified Parent & Teacher Archive / Permanent Delete)
// Authorized strictly from verified JWT (`app_metadata.role === 'admin'` & active profile).
// Cannot delete admins, self, or last active admin.
// Modes:
//   - 'archive' (default, reversible): disables login, revokes sessions, preserves all history.
//   - 'permanent': requires `confirmName` matching target's full_name; removes auth user,
//     profile, teacher/parent rows, dependent records, and Storage files without orphaning.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { removeBrevoContact } from '../_shared/emailProvider.ts';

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

async function removeStoragePaths(
  supabaseAdmin: ReturnType<typeof createClient>,
  bucket: string,
  paths: string[]
) {
  const clean = paths
    .map((p) => {
      if (typeof p !== 'string') return '';
      const trimmed = p.trim();
      if (!trimmed || trimmed.startsWith('http') || trimmed.startsWith('data:') || trimmed.startsWith('idb://') || trimmed.startsWith('sbchunk://')) {
        return '';
      }
      const prefix = `storage://${bucket}/`;
      return trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed;
    })
    .filter((p) => p.length > 0 && !p.startsWith('storage://'));
  if (clean.length === 0) return;
  try {
    await supabaseAdmin.storage.from(bucket).remove(clean);
  } catch {
    // Best-effort storage cleanup
  }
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

  // 1. Verify caller is an active admin via verified JWT
  const { data: { user: caller }, error: callerError } = await supabaseAdmin.auth.getUser(token);
  if (callerError || !caller) return jsonResponse({ error: 'Unauthorized.' }, 401);

  if (String(caller.app_metadata?.role || '').toLowerCase().trim() !== 'admin') {
    return jsonResponse({ error: 'Forbidden: Only MSWD Administrators can delete accounts.' }, 403);
  }

  const { data: callerProfile } = await supabaseAdmin
    .from('profiles')
    .select('role, is_active')
    .eq('id', caller.id)
    .maybeSingle();

  if (!callerProfile || callerProfile.role !== 'admin' || callerProfile.is_active !== true) {
    return jsonResponse({ error: 'Forbidden: Active administrator account required.' }, 403);
  }

  // 2. Parse & validate payload
  let payload: {
    targetUserId?: string;
    teacherId?: string;
    mode?: 'archive' | 'permanent';
    confirmName?: string;
    reason?: string;
    reassignToTeacherId?: string;
    deleteClassData?: boolean;
  };
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const targetUserId = String(payload.targetUserId || payload.teacherId || '').trim();
  const mode = payload.mode === 'permanent' ? 'permanent' : 'archive';
  const reason = String(payload.reason || 'Removed by MSWD Administrator').trim();
  const confirmName = String(payload.confirmName || '').trim();
  const reassignToTeacherId = payload.reassignToTeacherId ? String(payload.reassignToTeacherId).trim() : null;
  const deleteClassData = payload.deleteClassData === true;

  if (!UUID_REGEX.test(targetUserId)) {
    return jsonResponse({ error: 'A valid user UUID is required.' }, 400);
  }
  if (targetUserId === caller.id) {
    return jsonResponse({ error: 'Forbidden: You cannot delete or archive your own account.' }, 403);
  }

  // 3. Fetch target user & block admin targets
  const { data: targetUserRes } = await supabaseAdmin.auth.admin.getUserById(targetUserId);
  const targetUser = targetUserRes?.user || null;
  const targetAppRole = String(targetUser?.app_metadata?.role || '').toLowerCase().trim();

  const { data: targetProfile } = await supabaseAdmin
    .from('profiles')
    .select('role, full_name, is_active')
    .eq('id', targetUserId)
    .maybeSingle();

  const effectiveRole = targetAppRole || String(targetProfile?.role || '').toLowerCase().trim();
  if (effectiveRole === 'admin') {
    return jsonResponse({ error: 'Forbidden: Administrator accounts cannot be deleted here.' }, 403);
  }
  if (!targetUser && !targetProfile) {
    return jsonResponse({ error: 'Target account not found.' }, 404);
  }

  const displayName = String(targetProfile?.full_name || targetUser?.user_metadata?.full_name || '').trim();

  if (mode === 'permanent') {
    if (!confirmName || confirmName.toLowerCase() !== displayName.toLowerCase()) {
      return jsonResponse(
        { error: `Permanent deletion requires typing the exact name "${displayName}" to confirm.` },
        400
      );
    }
  }

  // ------------------------------------------------------------
  // ARCHIVE MODE (Reversible, keeps history, ends sessions)
  // ------------------------------------------------------------
  if (mode === 'archive') {
    const nowIso = new Date().toISOString();

    await supabaseAdmin
      .from('profiles')
      .update({ is_active: false, updated_at: nowIso })
      .eq('id', targetUserId);

    if (effectiveRole === 'teacher') {
      await supabaseAdmin
        .from('teachers')
        .update({
          status: 'archived',
          is_active: false,
          suspension_reason: reason,
          updated_at: nowIso,
        })
        .eq('id', targetUserId);

      if (reassignToTeacherId && UUID_REGEX.test(reassignToTeacherId)) {
        await supabaseAdmin
          .from('classes')
          .update({ teacher_id: reassignToTeacherId })
          .eq('teacher_id', targetUserId);
      }
    }

    if (targetUser) {
      const nextMeta: Record<string, unknown> = { ...(targetUser.app_metadata || {}) };
      if (effectiveRole === 'teacher') nextMeta.teacher_status = 'suspended';
      await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
        ban_duration: '876000h',
        app_metadata: nextMeta,
      });
      await supabaseAdmin.auth.admin.signOut(targetUserId, 'global');
    }

    await supabaseAdmin.schema('audit').from('logs').insert({
      actor_uid: caller.id,
      actor_role: 'admin',
      table_name: effectiveRole === 'teacher' ? 'teachers' : 'parents',
      op: 'EVENT',
      event_type: 'account_archived',
      metadata: {
        target_user_id: targetUserId,
        target_role: effectiveRole,
        mode: 'archive',
        reason,
      },
    });

    return jsonResponse({ success: true, mode: 'archive', targetUserId }, 200);
  }

  // ------------------------------------------------------------
  // PERMANENT DELETE MODE
  // ------------------------------------------------------------
  if (effectiveRole === 'teacher') {
    const { data: teacherClasses } = await supabaseAdmin
      .from('classes')
      .select('id, name')
      .eq('teacher_id', targetUserId);

    const classIds = (teacherClasses || []).map((c: { id: string }) => c.id);
    const affectedParentIds = new Set<string>();
    let activeLearnerCount = 0;

    if (classIds.length > 0) {
      const { data: enrRows } = await supabaseAdmin
        .from('enrollments')
        .select('student_id, status')
        .in('class_id', classIds);

      const activeEnr = (enrRows || []).filter(
        (e: { status?: string }) => !e.status || e.status === 'active' || e.status === 'approved'
      );
      activeLearnerCount = activeEnr.length;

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

      if (activeLearnerCount > 0 && !reassignToTeacherId && !deleteClassData) {
        return jsonResponse(
          {
            error: `This teacher still has ${activeLearnerCount} active learner(s). Reassign their classes to another teacher or explicitly confirm deleting class data.`,
            code: 'TEACHER_HAS_ACTIVE_LEARNERS',
            activeLearnerCount,
          },
          409
        );
      }

      if (reassignToTeacherId && UUID_REGEX.test(reassignToTeacherId)) {
        await supabaseAdmin.from('classes').update({ teacher_id: reassignToTeacherId }).in('id', classIds);
        await supabaseAdmin.from('assignments').update({ teacher_id: reassignToTeacherId }).eq('teacher_id', targetUserId);
        await supabaseAdmin.from('materials').update({ teacher_id: reassignToTeacherId }).eq('teacher_id', targetUserId);
        await supabaseAdmin.from('materials').update({ created_by: reassignToTeacherId }).eq('created_by', targetUserId);
        await supabaseAdmin.from('eccd_assessments').update({ assessor_id: reassignToTeacherId }).eq('assessor_id', targetUserId);
        await supabaseAdmin.from('announcements').update({ author_id: reassignToTeacherId }).eq('author_id', targetUserId);
        await supabaseAdmin.from('curriculum_guide_assignments').update({ teacher_id: reassignToTeacherId }).eq('teacher_id', targetUserId);
      } else {
        // Explicit deleteClassData: clean up storage files & dependent submissions before deleting classes/assignments
        const { data: mats } = await supabaseAdmin
          .from('materials')
          .select('file_url, content_url')
          .or(`teacher_id.eq.${targetUserId},created_by.eq.${targetUserId}`);
        await removeStoragePaths(
          supabaseAdmin,
          'teacher-materials',
          (mats || []).map((m: { file_url?: string; content_url?: string }) => m.file_url || m.content_url || '')
        );

        const { data: teacherAsgs } = await supabaseAdmin
          .from('assignments')
          .select('id')
          .or(`teacher_id.eq.${targetUserId},class_id.in.(${classIds.join(',')})`);
        const asgIds = (teacherAsgs || []).map((a: { id: string }) => a.id);
        if (asgIds.length > 0) {
          const { data: asgSubs } = await supabaseAdmin
            .from('submissions')
            .select('id')
            .in('assignment_id', asgIds);
          const subIds = (asgSubs || []).map((s: { id: string }) => s.id);
          if (subIds.length > 0) {
            const { data: sFiles } = await supabaseAdmin
              .from('submission_files')
              .select('file_url')
              .in('submission_id', subIds);
            await removeStoragePaths(
              supabaseAdmin,
              'student-submissions',
              (sFiles || []).map((f: { file_url?: string }) => f.file_url || '')
            );
            await supabaseAdmin.from('submission_teacher_feedback').delete().in('submission_id', subIds);
            await supabaseAdmin.from('topic_skill_ratings').delete().in('submission_id', subIds);
            await supabaseAdmin.from('submission_files').delete().in('submission_id', subIds);
            await supabaseAdmin.from('submissions').delete().in('id', subIds);
          }
        }

        await supabaseAdmin.from('submission_teacher_feedback').delete().eq('teacher_id', targetUserId);
        await supabaseAdmin.from('eccd_assessments').delete().or(`assessor_id.eq.${targetUserId},class_id.in.(${classIds.join(',')})`);
        await supabaseAdmin.from('assignments').delete().or(`teacher_id.eq.${targetUserId},class_id.in.(${classIds.join(',')})`);
        await supabaseAdmin.from('materials').delete().or(`teacher_id.eq.${targetUserId},created_by.eq.${targetUserId},class_id.in.(${classIds.join(',')})`);
        await supabaseAdmin.from('announcements').delete().or(`author_id.eq.${targetUserId},class_id.in.(${classIds.join(',')})`);
        await supabaseAdmin.from('curriculum_guide_assignments').delete().or(`teacher_id.eq.${targetUserId},class_id.in.(${classIds.join(',')})`);
        await supabaseAdmin.from('mswd_topic_assignments').delete().eq('teacher_id', targetUserId);
        await supabaseAdmin.from('enrollments').delete().in('class_id', classIds);
        await supabaseAdmin.from('classes').delete().in('id', classIds);
      }
    } else {
      const { data: mats } = await supabaseAdmin
        .from('materials')
        .select('file_url, content_url')
        .or(`teacher_id.eq.${targetUserId},created_by.eq.${targetUserId}`);
      await removeStoragePaths(
        supabaseAdmin,
        'teacher-materials',
        (mats || []).map((m: { file_url?: string; content_url?: string }) => m.file_url || m.content_url || '')
      );

      const { data: teacherAsgs } = await supabaseAdmin
        .from('assignments')
        .select('id')
        .eq('teacher_id', targetUserId);
      const asgIds = (teacherAsgs || []).map((a: { id: string }) => a.id);
      if (asgIds.length > 0) {
        const { data: asgSubs } = await supabaseAdmin
          .from('submissions')
          .select('id')
          .in('assignment_id', asgIds);
        const subIds = (asgSubs || []).map((s: { id: string }) => s.id);
        if (subIds.length > 0) {
          const { data: sFiles } = await supabaseAdmin
            .from('submission_files')
            .select('file_url')
            .in('submission_id', subIds);
          await removeStoragePaths(
            supabaseAdmin,
            'student-submissions',
            (sFiles || []).map((f: { file_url?: string }) => f.file_url || '')
          );
          await supabaseAdmin.from('submission_teacher_feedback').delete().in('submission_id', subIds);
          await supabaseAdmin.from('topic_skill_ratings').delete().in('submission_id', subIds);
          await supabaseAdmin.from('submission_files').delete().in('submission_id', subIds);
          await supabaseAdmin.from('submissions').delete().in('id', subIds);
        }
      }

      await supabaseAdmin.from('submission_teacher_feedback').delete().eq('teacher_id', targetUserId);
      await supabaseAdmin.from('eccd_assessments').delete().eq('assessor_id', targetUserId);
      await supabaseAdmin.from('assignments').delete().eq('teacher_id', targetUserId);
      await supabaseAdmin.from('materials').delete().or(`teacher_id.eq.${targetUserId},created_by.eq.${targetUserId}`);
      await supabaseAdmin.from('announcements').delete().eq('author_id', targetUserId);
      await supabaseAdmin.from('curriculum_guide_assignments').delete().eq('teacher_id', targetUserId);
      await supabaseAdmin.from('mswd_topic_assignments').delete().eq('teacher_id', targetUserId);
    }

    // Remove teacher proof file if present
    const { data: tRow } = await supabaseAdmin
      .from('teachers')
      .select('proof_path')
      .eq('id', targetUserId)
      .maybeSingle();
    if (tRow?.proof_path) {
      await removeStoragePaths(supabaseAdmin, 'teacher-proofs', [tRow.proof_path]);
    }

    for (const parentId of affectedParentIds) {
      await supabaseAdmin.rpc('create_notification', {
        p_user_id: parentId,
        p_type: 'teacher_reassigned',
        p_title: 'Class Teacher Update',
        p_body: reassignToTeacherId
          ? 'Your child’s class has been reassigned to another Day Care Teacher.'
          : 'Your child’s class was closed by the MSWD Administrator.',
        p_link: '/parent/home',
      });
    }

    await supabaseAdmin.from('registration_code_attempts').update({ teacher_id: null }).eq('teacher_id', targetUserId);

    const { error: teachersDelErr } = await supabaseAdmin.from('teachers').delete().eq('id', targetUserId);
    if (teachersDelErr) {
      return jsonResponse({ error: `Failed deleting teacher record: ${teachersDelErr.message}` }, 500);
    }
  } else {
    // PARENT / STUDENT PERMANENT DELETE
    const { data: spLinks } = await supabaseAdmin
      .from('student_parents')
      .select('student_id')
      .eq('parent_id', targetUserId);

    const studentIds = (spLinks || []).map((r: { student_id: string }) => r.student_id).filter(Boolean);

    for (const sid of studentIds) {
      const { count: otherGuardians } = await supabaseAdmin
        .from('student_parents')
        .select('parent_id', { count: 'exact', head: true })
        .eq('student_id', sid)
        .neq('parent_id', targetUserId);

      if ((otherGuardians ?? 0) > 0) {
        // Another guardian exists: only unlink this parent
        await supabaseAdmin
          .from('student_parents')
          .delete()
          .eq('student_id', sid)
          .eq('parent_id', targetUserId);
      } else {
        // Sole guardian: remove submission storage files, then delete student (cascades enrollments/submissions/eccd)
        const { data: subs } = await supabaseAdmin
          .from('submissions')
          .select('id')
          .eq('student_id', sid);
        const subIds = (subs || []).map((s: { id: string }) => s.id);
        if (subIds.length > 0) {
          const { data: sFiles } = await supabaseAdmin
            .from('submission_files')
            .select('file_url')
            .in('submission_id', subIds);
          await removeStoragePaths(
            supabaseAdmin,
            'student-submissions',
            (sFiles || []).map((f: { file_url?: string }) => f.file_url || '')
          );
        }
        await supabaseAdmin.from('consents').delete().eq('student_id', sid);
        await supabaseAdmin.from('students').delete().eq('id', sid);
      }
    }

    await supabaseAdmin.from('consents').delete().eq('parent_id', targetUserId);
    await supabaseAdmin.from('parents').delete().eq('id', targetUserId);
  }

  // Remove Brevo contact before deleting profile/settings
  const { data: notifRow } = await supabaseAdmin
    .from('user_notification_settings')
    .select('notification_email')
    .eq('user_id', targetUserId)
    .maybeSingle();
  if (notifRow?.notification_email) {
    await removeBrevoContact(notifRow.notification_email, { deleteContact: true });
  }

  // Clean shared profile/notifications/reports/ratings & Auth user
  await supabaseAdmin.from('topic_skill_ratings').delete().eq('rated_by', targetUserId);
  await supabaseAdmin.from('submissions').update({ submitted_by: null }).eq('submitted_by', targetUserId);
  await supabaseAdmin.from('submissions').update({ reviewed_by: null }).eq('reviewed_by', targetUserId);
  await supabaseAdmin.from('submissions').update({ checked_by: null }).eq('checked_by', targetUserId);
  await supabaseAdmin.from('submissions').delete().eq('student_id', targetUserId);
  await supabaseAdmin.from('curricula').update({ created_by: null }).eq('created_by', targetUserId);
  await supabaseAdmin.from('curriculum_guide_assignments').update({ assigned_by: null }).eq('assigned_by', targetUserId);
  await supabaseAdmin.from('students').update({ approved_by: null }).eq('approved_by', targetUserId);
  await supabaseAdmin.from('enrollments').update({ withdrawn_by: null }).eq('withdrawn_by', targetUserId);
  await supabaseAdmin.from('admin_invites').update({ used_by: null }).eq('used_by', targetUserId);
  await supabaseAdmin.from('admin_invites').delete().eq('issued_by', targetUserId);
  await supabaseAdmin.from('generated_reports').delete().eq('generated_by', targetUserId);
  await supabaseAdmin.from('email_outbox').delete().eq('user_id', targetUserId);
  await supabaseAdmin.from('user_notification_settings').delete().eq('user_id', targetUserId);
  await supabaseAdmin.from('notifications').delete().eq('user_id', targetUserId);
  await supabaseAdmin.from('announcements').delete().eq('author_id', targetUserId);

  // Best-effort clear any storage.objects ownership so auth.admin.deleteUser never hits a storage FK
  try {
    await supabaseAdmin.schema('storage').from('objects').update({ owner: null }).eq('owner', targetUserId);
  } catch {
    // Ignore if storage schema is not exposed via PostgREST
  }

  const { error: profilesDelErr } = await supabaseAdmin.from('profiles').delete().eq('id', targetUserId);
  if (profilesDelErr) {
    return jsonResponse({ error: `Failed deleting profile record: ${profilesDelErr.message}` }, 500);
  }

  if (targetUser) {
    await supabaseAdmin.auth.admin.signOut(targetUserId, 'global');
    const { error: authDelErr } = await supabaseAdmin.auth.admin.deleteUser(targetUserId);
    if (authDelErr) {
      return jsonResponse({ error: `Failed deleting auth user: ${authDelErr.message}` }, 500);
    }
  }

  await supabaseAdmin.schema('audit').from('logs').insert({
    actor_uid: caller.id,
    actor_role: 'admin',
    table_name: effectiveRole === 'teacher' ? 'teachers' : 'parents',
    op: 'EVENT',
    event_type: 'account_deleted',
    metadata: {
      target_user_id: targetUserId,
      target_role: effectiveRole,
      mode: 'permanent',
      reason,
    },
  });

  return jsonResponse({ success: true, mode: 'permanent', targetUserId }, 200);
});
