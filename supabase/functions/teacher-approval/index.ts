// Supabase Edge Function: teacher-approval
// Allows an active MSWD Administrator to Approve, Reject, Suspend, or Reactivate a Teacher.
// On approval: sets `app_metadata.teacher_status = 'approved'`, confirms CDC & class row,
// generates a unique parent registration code, logs to `audit.logs`, and notifies the teacher.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function generateRegistrationCode(cdcName: string): string {
  const prefix = (cdcName || 'CDC')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6) || 'CDC';
  const buf = new Uint8Array(4);
  crypto.getRandomValues(buf);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < buf.length; i++) suffix += alphabet[buf[i] % alphabet.length];
  return `ELH-${prefix}-${suffix}`;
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
  if (!token) return jsonResponse({ error: 'Unauthorized.' }, 401);

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: { user: caller }, error: callerErr } = await supabaseAdmin.auth.getUser(token);
  if (callerErr || !caller) return jsonResponse({ error: 'Unauthorized.' }, 401);

  if (String(caller.app_metadata?.role || '').toLowerCase() !== 'admin') {
    return jsonResponse({ error: 'Forbidden: Only MSWD Administrators can review teacher applications.' }, 403);
  }

  const { data: callerProfile } = await supabaseAdmin
    .from('profiles')
    .select('role, is_active, full_name')
    .eq('id', caller.id)
    .maybeSingle();

  if (!callerProfile || callerProfile.role !== 'admin' || callerProfile.is_active !== true) {
    return jsonResponse({ error: 'Forbidden: Active administrator account required.' }, 403);
  }

  let payload: {
    teacherId?: string;
    action?: string;
    reason?: string;
    cdcId?: string;
    className?: string;
  };
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const teacherId = String(payload.teacherId || '').trim();
  const action = String(payload.action || '').trim().toLowerCase();
  const reason = String(payload.reason || '').trim();

  if (!teacherId || !['approve', 'reject', 'suspend', 'reactivate'].includes(action)) {
    return jsonResponse({ error: 'Valid teacherId and action (approve|reject|suspend|reactivate) are required.' }, 400);
  }

  if ((action === 'reject' || action === 'suspend') && reason.length < 5) {
    return jsonResponse({ error: `A reason (at least 5 characters) is required to ${action} a teacher.` }, 400);
  }

  const { data: targetUser, error: userErr } = await supabaseAdmin.auth.admin.getUserById(teacherId);
  if (userErr || !targetUser?.user) {
    return jsonResponse({ error: 'Teacher auth account not found.' }, 404);
  }

  const { data: teacherRow } = await supabaseAdmin
    .from('teachers')
    .select('id, cdc_id, barangay_id, registration_code, status')
    .eq('id', teacherId)
    .maybeSingle();

  if (!teacherRow) {
    return jsonResponse({ error: 'Teacher record not found.' }, 404);
  }

  const nowIso = new Date().toISOString();
  const existingAppMeta = targetUser.user.app_metadata || {};

  if (action === 'approve' || action === 'reactivate') {
    const confirmedCdcId = String(payload.cdcId || teacherRow.cdc_id || '').trim();
    if (!confirmedCdcId) {
      return jsonResponse({ error: 'A Day Care Center (cdcId) must be confirmed before approval.' }, 400);
    }

    const { data: cdcRow } = await supabaseAdmin
      .from('child_development_centers')
      .select('id, name, barangay_id')
      .eq('id', confirmedCdcId)
      .maybeSingle();

    if (!cdcRow) {
      return jsonResponse({ error: 'Selected Day Care Center not found.' }, 400);
    }

    const regCode = teacherRow.registration_code || generateRegistrationCode(cdcRow.name);

    await supabaseAdmin.auth.admin.updateUserById(teacherId, {
      app_metadata: {
        ...existingAppMeta,
        role: 'teacher',
        teacher_status: 'approved',
      },
    });

    await supabaseAdmin
      .from('teachers')
      .update({
        status: 'approved',
        is_active: true,
        cdc_id: cdcRow.id,
        barangay_id: cdcRow.barangay_id,
        registration_code: regCode,
        rejection_reason: null,
        suspension_reason: null,
        approved_by: caller.id,
        approved_at: nowIso,
        reviewed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', teacherId);

    // Ensure a normalized `classes` row exists for this teacher & CDC
    const { data: existingClasses } = await supabaseAdmin
      .from('classes')
      .select('id')
      .eq('teacher_id', teacherId)
      .limit(1);

    if (!existingClasses || existingClasses.length === 0) {
      await supabaseAdmin.from('classes').insert({
        cdc_id: cdcRow.id,
        teacher_id: teacherId,
        name: String(payload.className || `${cdcRow.name} — Class A`).trim(),
        level: 'Pre-K1',
        school_year: '2026-2027',
        is_active: true,
      });
    }

    const eventType = action === 'approve' ? 'teacher_approved' : 'teacher_reactivated';
    await supabaseAdmin.schema('audit').from('logs').insert({
      actor_uid: caller.id,
      actor_role: 'admin',
      table_name: 'teachers',
      op: 'EVENT',
      event_type: eventType,
      metadata: { teacher_id: teacherId, cdc_id: cdcRow.id, registration_code: regCode, reason: reason || null },
    });

    await supabaseAdmin.rpc('create_notification', {
      p_user_id: teacherId,
      p_type: eventType,
      p_title: action === 'approve' ? 'Teacher Account Approved' : 'Teacher Account Reactivated',
      p_body: `Your Day Care Teacher account for ${cdcRow.name} is now active. Registration code: ${regCode}.`,
      p_link: '/teacher/overview',
    });

    try {
      await supabaseAdmin.rpc('enqueue_notification_email', {
        p_user_id: teacherId,
        p_event_type: eventType,
        p_category: 'submissions_and_approvals',
        p_class_id: null,
        p_class_name: cdcRow.name,
        p_teacher_name: 'MSWDO Manolo Fortich',
        p_item_title: action === 'approve' ? 'Teacher Account Approved' : 'Teacher Account Reactivated',
        p_action_link: '/teacher/overview',
        p_idempotency_key: `${eventType}:${teacherId}:${nowIso}`,
      });
    } catch {
      // Best-effort email enqueue
    }

    return jsonResponse({ ok: true, status: 'approved', registration_code: regCode });
  }

  // REJECT or SUSPEND
  const nextStatus = action === 'reject' ? 'rejected' : 'suspended';

  await supabaseAdmin.auth.admin.updateUserById(teacherId, {
    app_metadata: {
      ...existingAppMeta,
      role: 'teacher',
      teacher_status: nextStatus,
    },
  });

  await supabaseAdmin
    .from('teachers')
    .update({
      status: nextStatus,
      is_active: false,
      rejection_reason: action === 'reject' ? reason : teacherRow.status === 'rejected' ? reason : null,
      suspension_reason: action === 'suspend' ? reason : null,
      reviewed_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', teacherId);

  await supabaseAdmin.auth.admin.signOut(teacherId, 'global');

  const eventType = action === 'reject' ? 'teacher_rejected' : 'teacher_suspended';
  await supabaseAdmin.schema('audit').from('logs').insert({
    actor_uid: caller.id,
    actor_role: 'admin',
    table_name: 'teachers',
    op: 'EVENT',
    event_type: eventType,
    metadata: { teacher_id: teacherId, reason },
  });

  await supabaseAdmin.rpc('create_notification', {
    p_user_id: teacherId,
    p_type: eventType,
    p_title: action === 'reject' ? 'Teacher Application Declined' : 'Teacher Account Suspended',
    p_body: `Reason: ${reason}. Contact the MSWDO Administrator for assistance.`,
    p_link: '/login',
  });

  try {
    await supabaseAdmin.rpc('enqueue_notification_email', {
      p_user_id: teacherId,
      p_event_type: eventType,
      p_category: 'submissions_and_approvals',
      p_class_id: null,
      p_class_name: null,
      p_teacher_name: 'MSWDO Manolo Fortich',
      p_item_title: action === 'reject' ? 'Teacher Application Update' : 'Teacher Account Status Update',
      p_action_link: '/login',
      p_idempotency_key: `${eventType}:${teacherId}:${nowIso}`,
    });
  } catch {
    // Best-effort email enqueue
  }

  return jsonResponse({ ok: true, status: nextStatus });
});
