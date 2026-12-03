// Supabase Edge Function: admin-reset-password
// Administrator-only password reset endpoint.
// Scope matrix:
//   - admin   -> teachers and parents (student) only (never Google-only accounts or admins/self)
//   - teacher -> NONE (403; revoked)
//   - student -> NONE (403)
//   - target = admin -> NOBODY (403; admins recover via email reset link)
//   - target = self  -> NOBODY (403)
// Generates a CSPRNG one-time temporary password server-side (never client-chosen),
// sets 60-min expiry + must_change_password, revokes all target sessions, logs to audit.logs,
// and notifies the user (in-app + email if non-synthetic).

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

function generateTempPassword(length = 12): string {
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const symbols = '!@#$%&*?';
  const all = lower + upper + digits + symbols;

  const rand = (max: number) => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % max;
  };

  const chars = [
    lower[rand(lower.length)],
    upper[rand(upper.length)],
    digits[rand(digits.length)],
    symbols[rand(symbols.length)],
  ];
  while (chars.length < length) {
    chars.push(all[rand(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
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

  // 1. Verify caller JWT
  const { data: { user: caller }, error: callerError } = await supabaseAdmin.auth.getUser(token);
  if (callerError || !caller) {
    return jsonResponse({ error: 'Unauthorized: invalid or expired session token.' }, 401);
  }

  const callerRole = String(caller.app_metadata?.role || '').toLowerCase().trim();
  if (callerRole !== 'admin') {
    return jsonResponse({ error: 'Forbidden: Only MSWD Administrators can issue password resets.' }, 403);
  }

  // Verify caller is active in profiles
  const { data: callerProfile } = await supabaseAdmin
    .from('profiles')
    .select('role, is_active, full_name')
    .eq('id', caller.id)
    .maybeSingle();

  if (!callerProfile || callerProfile.role !== 'admin' || callerProfile.is_active !== true) {
    return jsonResponse({ error: 'Forbidden: Active administrator account required.' }, 403);
  }

  // 2. Parse payload (never accept a caller-chosen password)
  let payload: { userId?: string; email?: string; reason?: string };
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  let targetUserId = String(payload.userId || '').trim();
  const targetEmail = String(payload.email || '').trim().toLowerCase();
  const reason = String(payload.reason || '').trim();

  if (reason.length < 5) {
    return jsonResponse({ error: 'A reset reason (at least 5 characters) is required.' }, 400);
  }
  if (!targetUserId && !targetEmail) {
    return jsonResponse({ error: 'Either userId or email is required.' }, 400);
  }

  if (!targetUserId && targetEmail) {
    const { data: profileRow } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .ilike('email', targetEmail)
      .maybeSingle();

    if (profileRow?.id) targetUserId = String(profileRow.id);
  }

  if (!targetUserId) {
    return jsonResponse({ error: 'Target user not found.' }, 404);
  }

  if (targetUserId === caller.id) {
    return jsonResponse({ error: 'Forbidden: You cannot reset your own password via this endpoint.' }, 403);
  }

  // 3. Fetch target user & enforce role/scope matrix
  const { data: existingUserData, error: fetchErr } = await supabaseAdmin.auth.admin.getUserById(targetUserId);
  if (fetchErr || !existingUserData?.user) {
    return jsonResponse({ error: 'Target user not found.' }, 404);
  }

  const targetUser = existingUserData.user;
  const existingAppMeta = targetUser.app_metadata || {};
  const targetRole = String(existingAppMeta.role || '').toLowerCase().trim();

  if (targetRole === 'admin') {
    return jsonResponse(
      { error: 'Forbidden: Administrator passwords cannot be reset by another user. Use the email reset link on /login.' },
      403
    );
  }

  if (callerRole === 'admin' && targetRole !== 'teacher' && targetRole !== 'student') {
    return jsonResponse({ error: 'Forbidden: Target role cannot be reset.' }, 403);
  }

  // 4. Rate limits (per-actor: 10/hour; per-target: 3/hour) via audit.logs
  const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();

  const { count: actorCount } = await supabaseAdmin
    .schema('audit')
    .from('logs')
    .select('id', { count: 'exact', head: true })
    .eq('event_type', 'password_reset')
    .eq('actor_uid', caller.id)
    .gte('created_at', oneHourAgo);

  if ((actorCount ?? 0) >= 10) {
    return jsonResponse({ error: 'Rate limit exceeded: too many resets issued this hour.' }, 429);
  }

  const { count: targetCount } = await supabaseAdmin
    .schema('audit')
    .from('logs')
    .select('id', { count: 'exact', head: true })
    .eq('event_type', 'password_reset')
    .contains('metadata', { target_user_id: targetUserId })
    .gte('created_at', oneHourAgo);

  if ((targetCount ?? 0) >= 3) {
    return jsonResponse({ error: 'Rate limit exceeded: this account was reset too many times recently.' }, 429);
  }

  // 5. Generate CSPRNG one-time temporary password (60-minute expiry)
  const temporaryPassword = generateTempPassword(12);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

  const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
    password: temporaryPassword,
    app_metadata: {
      ...existingAppMeta,
      must_change_password: true,
      temp_password_expires_at: expiresAt,
    },
  });

  if (updateErr) {
    return jsonResponse({ error: updateErr.message || 'Failed to reset user password.' }, 400);
  }

  // Mirror must_change_password on profiles & teachers
  await supabaseAdmin
    .from('profiles')
    .update({ must_change_password: true, updated_at: new Date().toISOString() })
    .eq('id', targetUserId);

  if (targetRole === 'teacher') {
    await supabaseAdmin
      .from('teachers')
      .update({ must_change_password: true, updated_at: new Date().toISOString() })
      .eq('id', targetUserId);
  }

  // 6. Revoke all active sessions & refresh tokens for the target user
  await supabaseAdmin.auth.admin.signOut(targetUserId, 'global');

  // 7. Write audit log (never log the credential)
  await supabaseAdmin.schema('audit').from('logs').insert({
    actor_uid: caller.id,
    actor_role: callerRole,
    table_name: 'auth.users',
    op: 'EVENT',
    event_type: 'password_reset',
    metadata: {
      target_user_id: targetUserId,
      target_role: targetRole,
      reason,
      expires_at: expiresAt,
    },
  });

  // 8. Notify the user in-app (+ trigger recovery email if real non-synthetic email)
  await supabaseAdmin.rpc('create_notification', {
    p_user_id: targetUserId,
    p_type: 'password_reset',
    p_title: 'Your Password Was Reset',
    p_body: `A temporary password was issued by ${callerProfile.full_name || callerRole}. Please change it immediately upon login.`,
    p_link: '/login',
  });

  const userEmail = String(targetUser.email || '').toLowerCase();
  if (userEmail && !userEmail.endsWith('@earlylearn.ph')) {
    try {
      await supabaseAdmin.auth.resetPasswordForEmail(userEmail);
    } catch {
      // Best-effort email notification; do not fail the reset
    }
  }

  return jsonResponse({
    ok: true,
    userId: targetUserId,
    temporaryPassword,
    expiresAt,
    mustChangePassword: true,
  });
});
