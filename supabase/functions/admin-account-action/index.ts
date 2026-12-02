// Supabase Edge Function: admin-account-action
// Allows an active `admin` to deactivate or reactivate another `admin` account.
// Enforces:
//   - Self-targeting forbidden
//   - Last active admin cannot be deactivated (also enforced by DB trigger)
//   - Session revocation on deactivation
//   - Audit log entry + notification to all other active admins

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
    return jsonResponse({ error: 'Forbidden: Administrator role required.' }, 403);
  }

  const { data: callerProfile } = await supabaseAdmin
    .from('profiles')
    .select('role, is_active, full_name')
    .eq('id', caller.id)
    .maybeSingle();

  if (!callerProfile || callerProfile.role !== 'admin' || callerProfile.is_active !== true) {
    return jsonResponse({ error: 'Forbidden: Active administrator account required.' }, 403);
  }

  let payload: { targetUserId?: string; action?: string; reason?: string };
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const targetUserId = String(payload.targetUserId || '').trim();
  const action = String(payload.action || '').trim().toLowerCase();
  const reason = String(payload.reason || '').trim();

  if (!targetUserId || !['deactivate', 'reactivate'].includes(action)) {
    return jsonResponse({ error: 'Valid targetUserId and action (deactivate|reactivate) are required.' }, 400);
  }
  if (!reason) {
    return jsonResponse({ error: 'A reason is required for administrator status changes.' }, 400);
  }
  if (targetUserId === caller.id) {
    return jsonResponse({ error: 'Administrators cannot deactivate or modify their own account.' }, 403);
  }

  const { data: targetProfile } = await supabaseAdmin
    .from('profiles')
    .select('id, role, is_active, full_name, email')
    .eq('id', targetUserId)
    .maybeSingle();

  if (!targetProfile || targetProfile.role !== 'admin') {
    return jsonResponse({ error: 'Target administrator not found.' }, 404);
  }

  const nextActive = action === 'reactivate';

  if (!nextActive) {
    const { count } = await supabaseAdmin
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .eq('is_active', true)
      .neq('id', targetUserId);

    if ((count ?? 0) === 0) {
      return jsonResponse({ error: 'Cannot deactivate the last active administrator.' }, 409);
    }
  }

  const { error: updErr } = await supabaseAdmin
    .from('profiles')
    .update({ is_active: nextActive, updated_at: new Date().toISOString() })
    .eq('id', targetUserId);

  if (updErr) {
    return jsonResponse({ error: updErr.message }, 400);
  }

  // Enforce at Auth layer (ban when deactivated, unban when reactivated) + revoke sessions
  await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
    ban_duration: nextActive ? 'none' : '876000h',
  });
  if (!nextActive) {
    await supabaseAdmin.auth.admin.signOut(targetUserId, 'global');
  }

  const eventType = nextActive ? 'admin_reactivated' : 'admin_deactivated';
  await supabaseAdmin.schema('audit').from('logs').insert({
    actor_uid: caller.id,
    actor_role: 'admin',
    table_name: 'profiles',
    op: 'EVENT',
    event_type: eventType,
    metadata: {
      target_user_id: targetUserId,
      target_email: targetProfile.email,
      reason,
    },
  });

  // Notify all other active admins
  const { data: admins } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('role', 'admin')
    .eq('is_active', true);

  if (Array.isArray(admins)) {
    for (const adm of admins) {
      if (adm.id === caller.id || adm.id === targetUserId) continue;
      await supabaseAdmin.rpc('create_notification', {
        p_user_id: adm.id,
        p_type: eventType,
        p_title: nextActive ? 'Administrator Reactivated' : 'Administrator Deactivated',
        p_body: `${targetProfile.full_name} was ${nextActive ? 'reactivated' : 'deactivated'} by ${callerProfile.full_name}. Reason: ${reason}`,
        p_link: '/admin/users/admins',
      });
    }
  }

  return jsonResponse({ ok: true, targetUserId, is_active: nextActive });
});
