// Supabase Edge Function: complete-password-change
// Called after a user with `must_change_password = true` updates their password on /login.
// Clears `app_metadata.must_change_password` and `temp_password_expires_at` using service_role
// (which the client SDK's `updateUser` cannot modify), and clears DB flags on profiles/teachers.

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

  const { data: { user }, error: userErr } = await supabaseAdmin.auth.getUser(token);
  if (userErr || !user) return jsonResponse({ error: 'Unauthorized.' }, 401);

  let payload: { newPassword?: string } = {};
  try {
    payload = await req.json();
  } catch {}

  const newPassword = String(payload.newPassword || '');
  if (newPassword && (newPassword.length < 8 || newPassword.length > 72)) {
    return jsonResponse({ error: 'Password must be between 8 and 72 characters.' }, 400);
  }

  const existingAppMeta = { ...(user.app_metadata || {}) };
  delete existingAppMeta.temp_password_expires_at;
  existingAppMeta.must_change_password = false;

  const updatePayload: Record<string, unknown> = {
    app_metadata: existingAppMeta,
  };
  if (newPassword) {
    updatePayload.password = newPassword;
  }

  const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(user.id, updatePayload);
  if (updErr) {
    return jsonResponse({ error: updErr.message || 'Failed to complete password change.' }, 400);
  }

  await supabaseAdmin
    .from('profiles')
    .update({ must_change_password: false, updated_at: new Date().toISOString() })
    .eq('id', user.id);

  await supabaseAdmin
    .from('teachers')
    .update({ must_change_password: false, updated_at: new Date().toISOString() })
    .eq('id', user.id);

  await supabaseAdmin.schema('audit').from('logs').insert({
    actor_uid: user.id,
    actor_role: String(user.app_metadata?.role || 'user'),
    table_name: 'auth.users',
    op: 'EVENT',
    event_type: 'password_changed',
    metadata: { forced_change_completed: true },
  });

  return jsonResponse({ ok: true, mustChangePassword: false });
});
