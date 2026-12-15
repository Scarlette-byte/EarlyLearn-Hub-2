// Supabase Edge Function: notification-email-preferences
// Actions:
//   - 'set_email' (authenticated user): stores non-@earlylearn.ph notification email, generates 24h verification token, sends verification email
//   - 'verify' (public with token): verifies token, marks email_verified_at, enables default email categories
//   - 'update_prefs' (authenticated user): updates per-category email toggles
//   - 'unsubscribe' (public with HMAC-signed token): disables category or all email notifications without logging in

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import {
  removeBrevoContact,
  sendTransactionalEmail,
  sha256Hex,
  signUnsubscribeToken,
  syncBrevoContact,
  verifyUnsubscribeToken,
} from '../_shared/emailProvider.ts';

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

function isRealEmail(email: string): boolean {
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return false;
  if (clean.endsWith('@earlylearn.ph')) return false;
  return true;
}

function generateToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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
  const appOrigin = String(
    payload.origin || req.headers.get('Origin') || Deno.env.get('APP_ORIGIN') || ''
  ).replace(/\/$/, '');

  // ------------------------------------------------------------
  // PUBLIC: VERIFY NOTIFICATION EMAIL
  // ------------------------------------------------------------
  if (action === 'verify') {
    const token = String(payload.token || '').trim();
    if (!token) return jsonResponse({ error: 'Verification token is required.' }, 400);

    const tokenHash = await sha256Hex(token);
    const { data: row, error } = await supabaseAdmin
      .from('user_notification_settings')
      .select('user_id, notification_email, verification_expires_at')
      .eq('verification_token_hash', tokenHash)
      .maybeSingle();

    if (error || !row) {
      return jsonResponse({ error: 'Invalid or already-used verification link.' }, 400);
    }
    if (!row.verification_expires_at || new Date(row.verification_expires_at).getTime() <= Date.now()) {
      return jsonResponse({ error: 'This verification link has expired. Please request a new one in your profile.' }, 400);
    }

    const nowIso = new Date().toISOString();
    const { error: updErr } = await supabaseAdmin
      .from('user_notification_settings')
      .update({
        email_verified_at: nowIso,
        verification_token_hash: null,
        verification_expires_at: null,
        unsubscribed_all_at: null,
        delivery_status: 'active',
        delivery_status_reason: null,
        delivery_status_updated_at: nowIso,
        brevo_synced_at: nowIso,
        prefs: {
          class_updates: true,
          announcements: true,
          submissions_and_approvals: true,
        },
        updated_at: nowIso,
      })
      .eq('user_id', row.user_id);

    if (updErr) return jsonResponse({ error: updErr.message }, 500);

    // Sync minimal attributes (first name, role, class/CDC) into Brevo contact list
    const { data: prof } = await supabaseAdmin
      .from('profiles')
      .select('full_name, role')
      .eq('id', row.user_id)
      .maybeSingle();

    let classOrCdcName = '';
    if (prof?.role === 'teacher') {
      const { data: tRow } = await supabaseAdmin
        .from('teachers')
        .select('child_development_centers(name)')
        .eq('id', row.user_id)
        .maybeSingle();
      classOrCdcName =
        (tRow?.child_development_centers as { name?: string } | null)?.name || '';
    } else if (prof?.role === 'student' || prof?.role === 'parent') {
      const { data: spRow } = await supabaseAdmin
        .from('student_parents')
        .select('student:students(child_development_centers(name))')
        .eq('parent_id', row.user_id)
        .limit(1)
        .maybeSingle();
      classOrCdcName =
        ((spRow?.student as { child_development_centers?: { name?: string } } | null)
          ?.child_development_centers?.name) || '';
    }

    const firstName = String(prof?.full_name || '').trim().split(/\s+/)[0] || 'User';
    if (row.notification_email) {
      await syncBrevoContact({
        email: row.notification_email,
        firstName,
        role: prof?.role || 'parent',
        classOrCdcName,
      });
    }

    await supabaseAdmin.schema('audit').from('logs').insert({
      actor_uid: row.user_id,
      actor_role: 'user',
      table_name: 'user_notification_settings',
      op: 'EVENT',
      event_type: 'notification_email_verified',
      metadata: { user_id: row.user_id },
    });

    return jsonResponse({ ok: true, message: 'Notification email verified! Email alerts are now enabled.' });
  }

  // ------------------------------------------------------------
  // PUBLIC: ONE-CLICK UNSUBSCRIBE (SIGNED TOKEN, NO LOGIN REQUIRED)
  // ------------------------------------------------------------
  if (action === 'unsubscribe') {
    const token = String(payload.token || '').trim();
    const parsed = await verifyUnsubscribeToken(token);
    if (!parsed) {
      return jsonResponse({ error: 'Invalid or expired unsubscribe link.' }, 400);
    }

    const nowIso = new Date().toISOString();
    const { data: existingSettings } = await supabaseAdmin
      .from('user_notification_settings')
      .select('notification_email, prefs')
      .eq('user_id', parsed.userId)
      .maybeSingle();

    if (parsed.category === 'all') {
      await supabaseAdmin
        .from('user_notification_settings')
        .update({
          unsubscribed_all_at: nowIso,
          delivery_status: 'unsubscribed',
          delivery_status_reason: 'Unsubscribed via email link',
          delivery_status_updated_at: nowIso,
          updated_at: nowIso,
        })
        .eq('user_id', parsed.userId);
      if (existingSettings?.notification_email) {
        await removeBrevoContact(existingSettings.notification_email, { blacklist: true });
      }
    } else {
      const nextPrefs = { ...(existingSettings?.prefs || {}), [parsed.category]: false };
      await supabaseAdmin
        .from('user_notification_settings')
        .update({ prefs: nextPrefs, updated_at: nowIso })
        .eq('user_id', parsed.userId);
    }

    await supabaseAdmin.schema('audit').from('logs').insert({
      actor_uid: parsed.userId,
      actor_role: 'user',
      table_name: 'user_notification_settings',
      op: 'EVENT',
      event_type: 'notification_email_unsubscribed',
      metadata: { user_id: parsed.userId, category: parsed.category },
    });

    return jsonResponse({
      ok: true,
      category: parsed.category,
      message:
        parsed.category === 'all'
          ? 'You have been unsubscribed from all EarlyLearn Hub email notifications. You will still receive in-app notifications.'
          : `Email notifications for "${parsed.category.replace(/_/g, ' ')}" have been turned off.`,
    });
  }

  // ------------------------------------------------------------
  // AUTHENTICATED ACTIONS: set_email / update_prefs
  // ------------------------------------------------------------
  const authHeader = req.headers.get('Authorization') || '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return jsonResponse({ error: 'Unauthorized: missing Bearer token.' }, 401);

  const { data: { user: caller }, error: callerErr } = await supabaseAdmin.auth.getUser(jwt);
  if (callerErr || !caller) return jsonResponse({ error: 'Unauthorized.' }, 401);

  if (action === 'set_email') {
    const rawEmail = String(payload.notification_email || '').trim().toLowerCase();
    const { data: prevRow } = await supabaseAdmin
      .from('user_notification_settings')
      .select('notification_email')
      .eq('user_id', caller.id)
      .maybeSingle();

    if (prevRow?.notification_email && prevRow.notification_email.toLowerCase() !== rawEmail) {
      await removeBrevoContact(prevRow.notification_email);
    }

    if (!rawEmail) {
      // Clearing notification email
      await supabaseAdmin
        .from('user_notification_settings')
        .upsert({
          user_id: caller.id,
          notification_email: null,
          email_verified_at: null,
          verification_token_hash: null,
          verification_expires_at: null,
          updated_at: new Date().toISOString(),
        });
      try {
        await supabaseAdmin.schema('audit').from('logs').insert({
          actor_uid: caller.id,
          actor_role: 'user',
          table_name: 'user_notification_settings',
          op: 'EVENT',
          event_type: 'notification_email_cleared',
          metadata: { user_id: caller.id },
        });
      } catch {
        // Non-blocking audit log
      }
      return jsonResponse({ ok: true, cleared: true });
    }

    if (!isRealEmail(rawEmail)) {
      return jsonResponse(
        { error: 'Please enter a real email address (phone-based @earlylearn.ph addresses cannot receive email).' },
        400
      );
    }

    const rawToken = generateToken();
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

    const { error: upsertErr } = await supabaseAdmin
      .from('user_notification_settings')
      .upsert({
        user_id: caller.id,
        notification_email: rawEmail,
        email_verified_at: null,
        verification_token_hash: tokenHash,
        verification_expires_at: expiresAt,
        unsubscribed_all_at: null,
        updated_at: new Date().toISOString(),
      });

    if (upsertErr) return jsonResponse({ error: upsertErr.message }, 500);

    const verifyUrl = appOrigin
      ? `${appOrigin}/email-action?mode=verify&token=${rawToken}`
      : `/email-action?mode=verify&token=${rawToken}`;
    const unsubToken = await signUnsubscribeToken(caller.id, 'all');
    const unsubscribeUrl = appOrigin
      ? `${appOrigin}/email-action?mode=unsubscribe&token=${unsubToken}`
      : `/email-action?mode=unsubscribe&token=${unsubToken}`;

    const sendRes = await sendTransactionalEmail({
      to: rawEmail,
      toName: String(caller.user_metadata?.full_name || '').trim() || undefined,
      subject: 'Verify your notification email — EarlyLearn Hub',
      unsubscribeUrl,
      eventType: 'verify_email',
      tags: ['verify_email'],
      templateKey: 'verify_email',
      params: { link: verifyUrl, unsubscribe_url: unsubscribeUrl },
      html: `<p>Please verify this email address to receive class activity, material, and announcement notifications from <strong>EarlyLearn Hub - MSWDO Manolo Fortich</strong>.</p><p><a href="${verifyUrl}" style="display:inline-block;background:#1E3F2B;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;">Verify Notification Email</a></p><p style="font-size:12px;color:#555;">This link expires in 24 hours. If you did not request this, you can safely ignore this email.</p>`,
      text: `Verify your EarlyLearn Hub notification email (expires in 24 hours):\n${verifyUrl}\n\nIf you did not request this, ignore this email.`,
    });

    await supabaseAdmin.schema('audit').from('logs').insert({
      actor_uid: caller.id,
      actor_role: 'user',
      table_name: 'user_notification_settings',
      op: 'EVENT',
      event_type: 'notification_verification_sent',
      metadata: { user_id: caller.id, email_sent: sendRes.ok, provider: sendRes.provider },
    });

    return jsonResponse({
      ok: true,
      emailSent: sendRes.ok,
      emailError: sendRes.ok ? null : sendRes.error,
      verifyUrl: sendRes.ok ? undefined : verifyUrl,
    });
  }

  if (action === 'update_prefs') {
    const prefs = (payload.prefs && typeof payload.prefs === 'object') ? payload.prefs : {};
    const { data: existing } = await supabaseAdmin
      .from('user_notification_settings')
      .select('email_verified_at, prefs')
      .eq('user_id', caller.id)
      .maybeSingle();

    if (!existing?.email_verified_at) {
      return jsonResponse({ error: 'Verify your notification email before enabling email preferences.' }, 400);
    }

    const nextPrefs = {
      class_updates: Boolean(prefs.class_updates ?? existing.prefs?.class_updates ?? true),
      announcements: Boolean(prefs.announcements ?? existing.prefs?.announcements ?? true),
      submissions_and_approvals: Boolean(prefs.submissions_and_approvals ?? existing.prefs?.submissions_and_approvals ?? true),
    };

    const anyEnabled = nextPrefs.class_updates || nextPrefs.announcements || nextPrefs.submissions_and_approvals;
    const { error: updErr } = await supabaseAdmin
      .from('user_notification_settings')
      .update({
        prefs: nextPrefs,
        unsubscribed_all_at: anyEnabled ? null : new Date().toISOString(),
        delivery_status: anyEnabled ? 'active' : 'unsubscribed',
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', caller.id);

    if (updErr) return jsonResponse({ error: updErr.message }, 500);

    const { data: userEmailRow } = await supabaseAdmin
      .from('user_notification_settings')
      .select('notification_email')
      .eq('user_id', caller.id)
      .maybeSingle();
    if (userEmailRow?.notification_email) {
      if (!anyEnabled) {
        await removeBrevoContact(userEmailRow.notification_email, { blacklist: true });
      } else {
        const { data: prof } = await supabaseAdmin
          .from('profiles')
          .select('full_name, role')
          .eq('id', caller.id)
          .maybeSingle();
        await syncBrevoContact({
          email: userEmailRow.notification_email,
          firstName: String(prof?.full_name || '').trim().split(/\s+/)[0] || 'User',
          role: prof?.role || 'parent',
        });
      }
    }
    try {
      await supabaseAdmin.schema('audit').from('logs').insert({
        actor_uid: caller.id,
        actor_role: 'user',
        table_name: 'user_notification_settings',
        op: 'EVENT',
        event_type: 'notification_email_prefs_updated',
        metadata: { user_id: caller.id, prefs: nextPrefs, delivery_enabled: anyEnabled },
      });
    } catch {
      // Non-blocking audit log
    }
    return jsonResponse({ ok: true, prefs: nextPrefs });
  }

  return jsonResponse({ error: 'Unsupported action.' }, 400);
});
