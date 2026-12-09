// Supabase Edge Function: admin-invite
// Single-admin-role invite lifecycle:
//   - action: 'issue' | 'resend' (authenticated active `admin` only) -> creates single-use expiring invite
//   - action: 'revoke' (authenticated active `admin` only) -> revokes an unused invite
//   - action: 'accept' (public with valid invite code; signed-in Google sessions rejected) -> new admin sets password & real email

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { escapeHtml, sendTransactionalEmail, sha256Hex } from '../_shared/emailProvider.ts';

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

function isRealEmail(email: string): boolean {
  const trimmed = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return false;
  if (trimmed.endsWith('@earlylearn.ph')) return false;
  return true;
}

function isGoogleUser(user: { app_metadata?: Record<string, unknown>; identities?: Array<{ provider?: string }> } | null | undefined): boolean {
  if (!user) return false;
  if (String(user.app_metadata?.provider || '').toLowerCase() === 'google') return true;
  const providers = Array.isArray(user.app_metadata?.providers) ? user.app_metadata.providers : [];
  if (providers.some((p) => String(p).toLowerCase() === 'google')) return true;
  const identities = Array.isArray(user.identities) ? user.identities : [];
  return identities.some((i) => String(i?.provider || '').toLowerCase() === 'google');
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

async function logInviteAudit(
  supabaseAdmin: ReturnType<typeof createClient>,
  actorUid: string | null,
  actorRole: string,
  eventType: string,
  metadata: Record<string, unknown>
) {
  await supabaseAdmin.schema('audit').from('logs').insert({
    actor_uid: actorUid,
    actor_role: actorRole,
    table_name: 'admin_invites',
    op: 'EVENT',
    event_type: eventType,
    metadata,
  });
}

async function sendInviteEmailViaProvider(
  toEmail: string | null,
  inviteUrl: string,
  code: string,
  expiresInHours: number
): Promise<{ emailSent: boolean; emailError: string | null }> {
  if (!toEmail) return { emailSent: false, emailError: null };

  const safeUrl = escapeHtml(inviteUrl);
  const safeCode = escapeHtml(code);
  const safeHours = String(expiresInHours);

  const html = `
    <div style="font-family: Arial, sans-serif; color: #1E3F2B; max-width: 560px; margin: 0 auto;">
      <h2 style="margin-bottom: 8px;">MSWD Administrator Invitation</h2>
      <p>You have been invited to join <strong>EarlyLearn Hub (MSWDO Manolo Fortich)</strong> as an Administrator.</p>
      <p>Use this single-use invitation link (expires in ${safeHours} hours):</p>
      <p><a href="${safeUrl}" style="display:inline-block;padding:10px 18px;background:#1E3F2B;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;">Activate Admin Account</a></p>
      <p style="font-size:13px;">Or copy this link: <a href="${safeUrl}">${safeUrl}</a></p>
      <p style="font-size:13px;">Invite code: <strong>${safeCode}</strong></p>
      <hr style="border:none;border-top:1px solid #e5dcc9;margin:20px 0;" />
      <p style="font-size:12px;color:#5a665d;">
        This is a one-time invitation email sent by an MSWDO Administrator. If you were not expecting this invitation, you may ignore this message or contact the Manolo Fortich MSWDO office; future messages are not sent unless you opt in after creating an account.
      </p>
    </div>
  `.trim();

  const text = [
    'MSWD Administrator Invitation - EarlyLearn Hub (MSWDO Manolo Fortich)',
    `Activate your administrator account using this single-use link (expires in ${safeHours} hours): ${inviteUrl}`,
    `Invite code: ${code}`,
    'If you did not expect this invitation, please ignore this email or contact the Manolo Fortich MSWDO office.',
  ].join('\n\n');

  const res = await sendTransactionalEmail({
    to: toEmail,
    subject: 'MSWD Administrator Invitation - EarlyLearn Hub',
    html,
    text,
    eventType: 'admin_invite',
    tags: ['admin_invite'],
  });

  if (!res.ok) {
    return { emailSent: false, emailError: res.error || 'email_send_failed' };
  }
  return { emailSent: true, emailError: null };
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
  const clientIp =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown';
  const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();

  // ------------------------------------------------------------
  // ACCEPT INVITE (Email+Password only; Google-signed-in users blocked)
  // ------------------------------------------------------------
  if (action === 'accept') {
    // Policy: invited admin may NOT accept while signed in with Google (or convert any Google account).
    const maybeAuthHeader = req.headers.get('Authorization') || '';
    const maybeToken = maybeAuthHeader.replace(/^Bearer\s+/i, '').trim();
    if (maybeToken) {
      const { data: { user: activeCaller } } = await supabaseAdmin.auth.getUser(maybeToken);
      if (activeCaller && isGoogleUser(activeCaller)) {
        await logInviteAudit(supabaseAdmin, activeCaller.id, 'authenticated', 'admin_invite_failed', {
          reason: 'google_session_blocked',
        });
        return jsonResponse(
          {
            error:
              'Administrator accounts cannot be activated while signed in with Google. Please sign out of Google first and use a dedicated email and password.',
          },
          403
        );
      }
    }

    // Per-IP rate limit on invite acceptance attempts (max 10/hour)
    if (clientIp !== 'unknown') {
      const { count: acceptAttempts } = await supabaseAdmin
        .schema('audit')
        .from('logs')
        .select('id', { count: 'exact', head: true })
        .in('event_type', ['admin_invite_failed', 'admin_invite_expired'])
        .contains('metadata', { ip: clientIp })
        .gte('created_at', oneHourAgo);

      if ((acceptAttempts ?? 0) >= 10) {
        return jsonResponse(
          { error: 'Too many invite activation attempts. Please try again later.' },
          429
        );
      }
    }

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
      await logInviteAudit(supabaseAdmin, null, 'anon', 'admin_invite_failed', {
        reason: 'invalid_code',
        ip: clientIp,
      });
      return jsonResponse({ error: 'Invalid, expired, or revoked administrator invite code.' }, 400);
    }
    if (invite.used_at || invite.revoked_at) {
      await logInviteAudit(supabaseAdmin, null, 'anon', 'admin_invite_failed', {
        invite_id: invite.id,
        reason: invite.used_at ? 'already_used' : 'revoked',
        ip: clientIp,
      });
      return jsonResponse({ error: 'This administrator invite has already been used or revoked.' }, 400);
    }
    if (new Date(invite.expires_at).getTime() <= Date.now()) {
      await logInviteAudit(supabaseAdmin, null, 'anon', 'admin_invite_expired', {
        invite_id: invite.id,
        ip: clientIp,
      });
      return jsonResponse({ error: 'This administrator invite has expired. Ask an MSWD Administrator to resend it.' }, 400);
    }
    if (invite.email && invite.email.toLowerCase() !== email) {
      await logInviteAudit(supabaseAdmin, null, 'anon', 'admin_invite_failed', {
        invite_id: invite.id,
        reason: 'email_mismatch',
        ip: clientIp,
      });
      return jsonResponse({ error: 'This invite must be activated with the invited email address.' }, 403);
    }

    // Create Auth user with server-trusted `admin` role (never accept role from client)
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
      await logInviteAudit(supabaseAdmin, null, 'anon', 'admin_invite_failed', {
        invite_id: invite.id,
        reason: 'account_creation_failed',
        ip: clientIp,
      });
      // Do not leak whether another user/Google account already registered that email
      return jsonResponse(
        {
          error:
            'Could not activate the administrator account with that email. Use an unregistered dedicated email address or contact an existing MSWD Administrator.',
        },
        400
      );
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
      return jsonResponse({ error: 'Failed to initialize administrator profile.' }, 500);
    }

    await logInviteAudit(supabaseAdmin, invite.issued_by, 'admin', 'admin_invite_accepted', {
      invite_id: invite.id,
      new_admin_id: newUserId,
      issued_by: invite.issued_by,
    });

    await notifyAllOtherAdmins(
      supabaseAdmin,
      newUserId,
      'admin_created',
      'New Administrator Joined',
      `${fullName} joined as an MSWD Administrator via single-use invite.`
    );

    return jsonResponse({ ok: true, userId: newUserId }, 201);
  }

  // ------------------------------------------------------------
  // ISSUE / RESEND / REVOKE INVITE (Authenticated active `admin` only)
  // ------------------------------------------------------------
  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) return jsonResponse({ error: 'Unauthorized: missing Bearer token.' }, 401);

  const { data: { user: caller }, error: callerErr } = await supabaseAdmin.auth.getUser(token);
  if (callerErr || !caller) return jsonResponse({ error: 'Unauthorized.' }, 401);

  const callerRole = String(caller.app_metadata?.role || '').toLowerCase().trim();
  if (callerRole !== 'admin') {
    return jsonResponse({ error: 'Forbidden: Only MSWD Administrators can manage admin invites.' }, 403);
  }

  const { data: callerProfile } = await supabaseAdmin
    .from('profiles')
    .select('role, is_active, full_name, email')
    .eq('id', caller.id)
    .maybeSingle();

  if (!callerProfile || callerProfile.role !== 'admin' || callerProfile.is_active !== true) {
    return jsonResponse({ error: 'Forbidden: Administrator account is inactive or lacks admin role.' }, 403);
  }

  if (action === 'issue' || action === 'resend') {
    // Rate limit per admin: max 10 invite issues/resends per hour
    const { count: adminRecentCount } = await supabaseAdmin
      .schema('audit')
      .from('logs')
      .select('id', { count: 'exact', head: true })
      .eq('actor_uid', caller.id)
      .in('event_type', ['admin_invite_issued', 'admin_invite_resent'])
      .gte('created_at', oneHourAgo);

    if ((adminRecentCount ?? 0) >= 10) {
      return jsonResponse({ error: 'Rate limit exceeded: too many admin invites created this hour.' }, 429);
    }

    const appOrigin = String(
      payload.origin || req.headers.get('Origin') || Deno.env.get('APP_ORIGIN') || ''
    ).replace(/\/$/, '');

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

    // Block inviting self
    const callerEmails = new Set(
      [caller.email, callerProfile.email].filter(Boolean).map((e) => String(e).trim().toLowerCase())
    );
    if (rawEmail && callerEmails.has(rawEmail)) {
      return jsonResponse({ error: 'You cannot send an administrator invite to your own email address.' }, 400);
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
      return jsonResponse({ error: 'Failed to issue invite.' }, 500);
    }

    // Log creation with IDs and event types only (never store invite codes or tokens)
    await logInviteAudit(
      supabaseAdmin,
      caller.id,
      'admin',
      action === 'resend' ? 'admin_invite_resent' : 'admin_invite_issued',
      {
        invite_id: inserted.id,
        previous_invite_id: oldInviteId || null,
        has_restricted_email: Boolean(rawEmail),
        expires_at: expiresAt,
      }
    );

    await notifyAllOtherAdmins(
      supabaseAdmin,
      caller.id,
      action === 'resend' ? 'admin_invite_resent' : 'admin_invite_issued',
      action === 'resend' ? 'Admin Invite Resent' : 'New Admin Invite Issued',
      `${callerProfile.full_name || 'An administrator'} ${action === 'resend' ? 'resent a' : 'issued a'} single-use admin invite.`
    );

    const { emailSent, emailError } = await sendInviteEmailViaProvider(rawEmail, inviteUrl, rawCode, hours);

    if (rawEmail) {
      await logInviteAudit(
        supabaseAdmin,
        caller.id,
        'admin',
        emailSent ? 'admin_invite_sent' : 'admin_invite_failed',
        {
          invite_id: inserted.id,
          reason: emailSent ? null : emailError || 'email_send_failed',
        }
      );
    }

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

    await logInviteAudit(supabaseAdmin, caller.id, 'admin', 'admin_invite_revoked', {
      invite_id: inviteId,
    });

    return jsonResponse({ ok: true });
  }

  if (action === 'delete') {
    const inviteId = String(payload.inviteId || '').trim();
    if (!inviteId) return jsonResponse({ error: 'inviteId is required.' }, 400);

    const { error: delErr } = await supabaseAdmin
      .from('admin_invites')
      .delete()
      .eq('id', inviteId);

    if (delErr) return jsonResponse({ error: delErr.message }, 400);

    await logInviteAudit(supabaseAdmin, caller.id, 'admin', 'admin_invite_deleted', {
      invite_id: inviteId,
    });

    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: 'Unsupported action.' }, 400);
});
