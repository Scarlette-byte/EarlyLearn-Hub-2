// Supabase Edge Function: admin-invite
// Single-admin-role invite lifecycle:
//   - action: 'issue' (authenticated active `admin` only) -> creates single-use expiring invite
//   - action: 'revoke' (authenticated active `admin` only) -> revokes an unused invite
//   - action: 'accept' (public with valid invite code) -> new admin sets their own password & real email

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

function generateSecureCode(byteLength = 18): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return `ADM-${out.slice(0, 6)}-${out.slice(6, 12)}-${out.slice(12, 18)}`;
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function isRealEmail(email: string): boolean {
  const trimmed = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return false;
  if (trimmed.endsWith('@earlylearn.ph')) return false;
  return true;
}

async function notifyAllOtherAdmins(
  supabaseAdmin: ReturnType<typeof createClient>,
  excludeUserId: string | null,
  type: string,
  title: string,
  body: string
) {
  const { data: admins } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('role', 'admin')
    .eq('is_active', true);

  if (!Array.isArray(admins)) return;
  for (const adm of admins) {
    if (excludeUserId && adm.id === excludeUserId) continue;
    await supabaseAdmin.rpc('create_notification', {
      p_user_id: adm.id,
      p_type: type,
      p_title: title,
      p_body: body,
      p_link: '/admin/users/admins',
    });
  }
}

async function sendInviteEmailIfConfigured(
  toEmail: string | null,
  inviteUrl: string,
  code: string,
  expiresInHours: number
): Promise<{ emailSent: boolean; emailError: string | null }> {
  const resendKey = Deno.env.get('RESEND_API_KEY') || '';
  const fromEmail = Deno.env.get('INVITE_FROM_EMAIL') || 'EarlyLearn Hub <onboarding@resend.dev>';
  if (!resendKey || !toEmail) {
    return { emailSent: false, emailError: null };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail],
        subject: 'MSWD Administrator Invitation - EarlyLearn Hub',
        html: `<p>You have been invited to join <strong>EarlyLearn Hub (MSWDO Manolo Fortich)</strong> as an Administrator.</p><p>Use this single-use invite link (expires in ${expiresInHours} hours):</p><p><a href="${inviteUrl}">${inviteUrl}</a></p><p>Or enter invite code: <strong>${code}</strong></p>`,
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { emailSent: false, emailError: `Email provider returned ${res.status}: ${text || 'Failed to send'}` };
    }
    return { emailSent: true, emailError: null };
  } catch (err) {
    return { emailSent: false, emailError: err instanceof Error ? err.message : 'Email send failed' };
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

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const action = String(payload.action || '').trim().toLowerCase();

  // ------------------------------------------------------------
  // ACCEPT INVITE (New admin sets own password + real email)
  // ------------------------------------------------------------
  if (action === 'accept') {
    const rawCode = String(payload.code || '').trim().toUpperCase();
    const email = String(payload.email || '').trim().toLowerCase();
    const fullName = String(payload.full_name || '').trim();
    const password = String(payload.password || '');
    const contactNumber = payload.contact_number ? String(payload.contact_number).trim() : null;

    if (!rawCode) return jsonResponse({ error: 'Invite code is required.' }, 400);
    if (!fullName) return jsonResponse({ error: 'Full name is required.' }, 400);
    if (!isRealEmail(email)) {
      return jsonResponse(
        { error: 'Administrators must register with a real, non-synthetic email address.' },
        400
      );
    }
    if (password.length < 8 || password.length > 72) {
      return jsonResponse({ error: 'Password must be between 8 and 72 characters.' }, 400);
    }

    const codeHash = await sha256Hex(rawCode);
    const nowIso = new Date().toISOString();

    const { data: invite, error: inviteErr } = await supabaseAdmin
      .from('admin_invites')
      .select('id, email, issued_by, expires_at, used_at, revoked_at')
      .eq('code_hash', codeHash)
      .maybeSingle();

    if (inviteErr || !invite) {
      return jsonResponse({ error: 'Invalid or expired administrator invite code.' }, 400);
    }
    if (invite.used_at || invite.revoked_at) {
      return jsonResponse({ error: 'This administrator invite has already been used or revoked.' }, 400);
    }
    if (new Date(invite.expires_at).getTime() <= Date.now()) {
      return jsonResponse({ error: 'This administrator invite has expired.' }, 400);
    }
    if (invite.email && invite.email.toLowerCase() !== email) {
      return jsonResponse({ error: 'This invite is restricted to a different email address.' }, 403);
    }

    // Create Auth user with server-trusted `admin` role
    const { data: createdData, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: {
        role: 'admin',
        must_change_password: false,
      },
      user_metadata: {
        full_name: fullName,
        contact_number: contactNumber,
      },
    });

    if (createErr || !createdData?.user) {
      return jsonResponse({ error: createErr?.message || 'Failed to create administrator account.' }, 400);
    }

    const newUserId = createdData.user.id;

    // Atomically mark invite as used (single-use race guard)
    const { data: claimedRows, error: claimErr } = await supabaseAdmin
      .from('admin_invites')
      .update({ used_at: nowIso, used_by: newUserId })
      .eq('id', invite.id)
      .is('used_at', null)
      .is('revoked_at', null)
      .select('id');

    if (claimErr || !claimedRows || claimedRows.length === 0) {
      await supabaseAdmin.auth.admin.deleteUser(newUserId);
      return jsonResponse({ error: 'Invite was already redeemed.' }, 409);
    }

    const { error: profileErr } = await supabaseAdmin.from('profiles').upsert({
      id: newUserId,
      email,
      full_name: fullName,
      phone_number: contactNumber,
      role: 'admin',
      is_active: true,
      must_change_password: false,
    });

    if (profileErr) {
      await supabaseAdmin.auth.admin.deleteUser(newUserId);
      return jsonResponse({ error: `Failed to initialize admin profile: ${profileErr.message}` }, 500);
    }

    await supabaseAdmin.schema('audit').from('logs').insert({
      actor_uid: invite.issued_by,
      actor_role: 'admin',
      table_name: 'admin_invites',
      op: 'EVENT',
      event_type: 'admin_created',
      metadata: {
        new_admin_id: newUserId,
        new_admin_email: email,
        invite_id: invite.id,
        issued_by: invite.issued_by,
      },
    });

    await notifyAllOtherAdmins(
      supabaseAdmin,
      newUserId,
      'admin_created',
      'New Administrator Joined',
      `${fullName} (${email}) joined as an MSWD Administrator via invite.`
    );

    return jsonResponse({ ok: true, userId: newUserId, email }, 201);
  }

  // ------------------------------------------------------------
  // ISSUE / REVOKE INVITE (Authenticated active `admin` only)
  // ------------------------------------------------------------
  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) return jsonResponse({ error: 'Unauthorized: missing Bearer token.' }, 401);

  const { data: { user: caller }, error: callerErr } = await supabaseAdmin.auth.getUser(token);
  if (callerErr || !caller) return jsonResponse({ error: 'Unauthorized.' }, 401);

  const callerRole = String(caller.app_metadata?.role || '').toLowerCase().trim();
  if (callerRole && callerRole !== 'admin') {
    return jsonResponse({ error: 'Forbidden: Only MSWD Administrators can manage admin invites.' }, 403);
  }

  const { data: callerProfile } = await supabaseAdmin
    .from('profiles')
    .select('role, is_active, full_name')
    .eq('id', caller.id)
    .maybeSingle();

  if (!callerProfile || callerProfile.role !== 'admin' || callerProfile.is_active !== true) {
    return jsonResponse({ error: 'Forbidden: Administrator account is inactive or lacks admin role.' }, 403);
  }

  const appOrigin = String(
    payload.origin || req.headers.get('Origin') || Deno.env.get('APP_ORIGIN') || ''
  ).replace(/\/$/, '');

  if (action === 'issue' || action === 'resend') {
    let rawEmail = payload.email ? String(payload.email).trim().toLowerCase() : null;
    const oldInviteId = action === 'resend' ? String(payload.inviteId || '').trim() : '';

    if (action === 'resend') {
      if (!oldInviteId) return jsonResponse({ error: 'inviteId is required to resend.' }, 400);
      const { data: existingInvite, error: exErr } = await supabaseAdmin
        .from('admin_invites')
        .select('id, email, used_at')
        .eq('id', oldInviteId)
        .maybeSingle();
      if (exErr || !existingInvite) return jsonResponse({ error: 'Original invite not found.' }, 404);
      if (existingInvite.used_at) return jsonResponse({ error: 'This invite has already been used.' }, 400);
      rawEmail = existingInvite.email || rawEmail;

      await supabaseAdmin
        .from('admin_invites')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', oldInviteId)
        .is('used_at', null);
    }

    if (rawEmail && !isRealEmail(rawEmail)) {
      return jsonResponse({ error: 'Restricted email must be a valid non-synthetic email address.' }, 400);
    }

    const hours = Math.min(72, Math.max(1, Number(payload.expiresInHours || 24)));
    const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    const rawCode = generateSecureCode();
    const codeHash = await sha256Hex(rawCode);
    const inviteUrl = appOrigin ? `${appOrigin}/admin-invite?code=${rawCode}` : `/admin-invite?code=${rawCode}`;

    const { data: inserted, error: insertErr } = await supabaseAdmin
      .from('admin_invites')
      .insert({
        code_hash: codeHash,
        email: rawEmail,
        issued_by: caller.id,
        expires_at: expiresAt,
      })
      .select('id, email, expires_at, created_at')
      .single();

    if (insertErr || !inserted) {
      return jsonResponse({ error: insertErr?.message || 'Failed to issue invite.' }, 500);
    }

    await supabaseAdmin.schema('audit').from('logs').insert({
      actor_uid: caller.id,
      actor_role: 'admin',
      table_name: 'admin_invites',
      op: 'EVENT',
      event_type: action === 'resend' ? 'admin_invite_resent' : 'admin_invite_issued',
      metadata: {
        invite_id: inserted.id,
        previous_invite_id: oldInviteId || null,
        restricted_email: rawEmail,
        expires_at: expiresAt,
      },
    });

    await notifyAllOtherAdmins(
      supabaseAdmin,
      caller.id,
      action === 'resend' ? 'admin_invite_resent' : 'admin_invite_issued',
      action === 'resend' ? 'Admin Invite Resent' : 'New Admin Invite Issued',
      `${callerProfile.full_name || 'An administrator'} ${action === 'resend' ? 'resent an' : 'issued a'} single-use admin invite${rawEmail ? ` for ${rawEmail}` : ''}.`
    );

    const { emailSent, emailError } = await sendInviteEmailIfConfigured(rawEmail, inviteUrl, rawCode, hours);

    return jsonResponse(
      {
        ok: true,
        emailSent,
        emailError,
        invite: {
          id: inserted.id,
          code: rawCode,
          inviteUrl,
          email: rawEmail,
          expires_at: expiresAt,
        },
      },
      201
    );
  }

  if (action === 'revoke') {
    const inviteId = String(payload.inviteId || '').trim();
    if (!inviteId) return jsonResponse({ error: 'inviteId is required.' }, 400);

    const { error: revErr } = await supabaseAdmin
      .from('admin_invites')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', inviteId)
      .is('used_at', null);

    if (revErr) return jsonResponse({ error: revErr.message }, 400);

    await supabaseAdmin.schema('audit').from('logs').insert({
      actor_uid: caller.id,
      actor_role: 'admin',
      table_name: 'admin_invites',
      op: 'EVENT',
      event_type: 'admin_invite_revoked',
      metadata: { invite_id: inviteId },
    });

    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: 'Unsupported action.' }, 400);
});
