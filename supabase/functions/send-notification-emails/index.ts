// Supabase Edge Function: send-notification-emails
// Triggered by Database Webhook on `email_outbox` INSERT or scheduled cron job.
// Features:
//   - 15-minute digest batching per (user_id + class_id + category)
//   - Exponential backoff retries + dead-letter after max_attempts
//   - Per-recipient (10/hr) and per-class (200/hr) rate limits
//   - Global kill switch via EMAIL_NOTIFICATIONS_ENABLED=false
//   - Audit logging via audit.logs without raw bodies or child PII

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import {
  buildDigestNotificationEmail,
  getEmailProviderDiagnostics,
  isEmailSendingEnabled,
  sendTransactionalEmail,
  signUnsubscribeToken,
} from '../_shared/emailProvider.ts';

console.info('[send-notification-emails] cold_start', JSON.stringify(getEmailProviderDiagnostics()));

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

const MAX_PER_RECIPIENT_PER_HOUR = 10;
const MAX_PER_CLASS_PER_HOUR = 200;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server configuration error.' }, 500);
  }

  // Authorize either via service role / webhook secret or an active admin JWT
  const webhookSecret = Deno.env.get('EMAIL_WEBHOOK_SECRET') || '';
  const providedSecret = req.headers.get('x-webhook-secret') || '';
  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const authorizedBySecret =
    (webhookSecret && providedSecret === webhookSecret) || token === serviceRoleKey;

  if (!authorizedBySecret) {
    if (!token) return jsonResponse({ error: 'Unauthorized.' }, 401);
    const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !user) return jsonResponse({ error: 'Unauthorized.' }, 401);
    const { data: prof } = await supabaseAdmin
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .maybeSingle();
    if (!prof || prof.role !== 'admin' || prof.is_active !== true) {
      return jsonResponse({ error: 'Forbidden.' }, 403);
    }
  }

  let bodyPayload: Record<string, unknown> = {};
  try {
    const rawBody = await req.text();
    if (rawBody.trim()) {
      const parsed = JSON.parse(rawBody);
      if (parsed && typeof parsed === 'object') {
        bodyPayload = parsed as Record<string, unknown>;
      }
    }
  } catch {
    bodyPayload = {};
  }

  const requestedAction = String(bodyPayload.action || bodyPayload.mode || '').trim().toLowerCase();
  if (requestedAction === 'self_check' || requestedAction === 'self-check') {
    return jsonResponse({
      ok: true,
      action: 'self_check',
      ...getEmailProviderDiagnostics(),
    });
  }

  if (!isEmailSendingEnabled()) {
    return jsonResponse({ ok: true, skipped: true, reason: 'EMAIL_NOTIFICATIONS_ENABLED=false' });
  }

  const appOrigin = String(
    Deno.env.get('APP_ORIGIN') || 'https://earlylearn-hub.vercel.app'
  ).replace(/\/$/, '');

  const now = new Date();
  const nowIso = now.toISOString();
  const oneHourAgoIso = new Date(Date.now() - 3600 * 1000).toISOString();
  const todayStartIso = `${nowIso.slice(0, 10)}T00:00:00.000Z`;
  const tomorrowStartIso = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
  const dailyCap = Math.max(1, Number(Deno.env.get('EMAIL_DAILY_CAP') || 250));

  const { count: sentTodayCount } = await supabaseAdmin
    .from('email_outbox')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'sent')
    .gte('sent_at', todayStartIso);

  let sentToday = sentTodayCount || 0;
  if (sentToday >= dailyCap) {
    await supabaseAdmin.schema('audit').from('logs').insert({
      actor_role: 'system',
      table_name: 'email_outbox',
      op: 'EVENT',
      event_type: 'email_daily_cap_reached',
      metadata: { sent_today: sentToday, daily_cap: dailyCap },
    });
    return jsonResponse({ ok: true, capReached: true, sentToday, dailyCap, processed: 0, sent: 0, failed: 0 });
  }

  // Fetch due queued/failed rows ordered by priority (announcements/feedback first) then created_at
  const { data: dueRows, error: fetchErr } = await supabaseAdmin
    .from('email_outbox')
    .select('*')
    .in('status', ['queued', 'failed'])
    .lte('next_retry_at', nowIso)
    .order('priority', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(100);

  if (fetchErr) return jsonResponse({ error: fetchErr.message }, 500);
  if (!dueRows || dueRows.length === 0) {
    return jsonResponse({ ok: true, processed: 0, sent: 0, failed: 0 });
  }

  // Group into 15-minute digest batches by digest_window_key
  const groups = new Map<string, typeof dueRows>();
  for (const row of dueRows) {
    const key = row.digest_window_key || row.id;
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }

  let sentCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let capReached = false;

  for (const [, batch] of groups.entries()) {
    const first = batch[0];
    const batchIds = batch.map((r) => r.id);

    if (sentToday >= dailyCap) {
      capReached = true;
      await supabaseAdmin
        .from('email_outbox')
        .update({ status: 'queued', next_retry_at: tomorrowStartIso, last_error: `Daily cap (${dailyCap}) reached; resumed tomorrow.` })
        .in('id', batchIds);
      continue;
    }

    // Claim batch atomically
    await supabaseAdmin
      .from('email_outbox')
      .update({ status: 'processing' })
      .in('id', batchIds)
      .in('status', ['queued', 'failed']);

    // Check recipient verified email + preferences + delivery_status
    const { data: settings } = await supabaseAdmin
      .from('user_notification_settings')
      .select('notification_email, email_verified_at, prefs, unsubscribed_all_at, delivery_status')
      .eq('user_id', first.user_id)
      .maybeSingle();

    const recipientEmail = settings?.notification_email?.trim().toLowerCase() || '';
    const prefEnabled = settings?.prefs?.[first.category] !== false;

    if (
      !recipientEmail ||
      recipientEmail.endsWith('@earlylearn.ph') ||
      !settings?.email_verified_at ||
      settings?.unsubscribed_all_at ||
      (settings?.delivery_status && settings.delivery_status !== 'active') ||
      !prefEnabled
    ) {
      await supabaseAdmin
        .from('email_outbox')
        .update({ status: 'skipped', last_error: 'No verified or opted-in notification email.' })
        .in('id', batchIds);
      skippedCount += batch.length;
      continue;
    }

    // Per-recipient rate limit
    const { count: recipientRecent } = await supabaseAdmin
      .from('email_outbox')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', first.user_id)
      .eq('status', 'sent')
      .gte('sent_at', oneHourAgoIso);

    if ((recipientRecent || 0) >= MAX_PER_RECIPIENT_PER_HOUR) {
      const deferIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      await supabaseAdmin
        .from('email_outbox')
        .update({ status: 'queued', next_retry_at: deferIso, last_error: 'Per-recipient hourly rate limit reached' })
        .in('id', batchIds);
      continue;
    }

    // Per-class rate limit
    if (first.class_id) {
      const { count: classRecent } = await supabaseAdmin
        .from('email_outbox')
        .select('id', { count: 'exact', head: true })
        .eq('class_id', first.class_id)
        .eq('status', 'sent')
        .gte('sent_at', oneHourAgoIso);

      if ((classRecent || 0) >= MAX_PER_CLASS_PER_HOUR) {
        const deferIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        await supabaseAdmin
          .from('email_outbox')
          .update({ status: 'queued', next_retry_at: deferIso, last_error: 'Per-class hourly rate limit reached' })
          .in('id', batchIds);
        continue;
      }
    }

    const { data: recipientProfile } = await supabaseAdmin
      .from('profiles')
      .select('full_name')
      .eq('id', first.user_id)
      .maybeSingle();

    const unsubToken = await signUnsubscribeToken(first.user_id, first.category);
    const unsubscribeUrl = `${appOrigin}/email-action?mode=unsubscribe&token=${unsubToken}`;
    const emailContent = buildDigestNotificationEmail({
      items: batch,
      appOrigin,
      unsubscribeUrl,
    });

    const res = await sendTransactionalEmail({
      to: recipientEmail,
      toName: String(recipientProfile?.full_name || '').trim() || undefined,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
      unsubscribeUrl,
      eventType: first.event_type,
      tags: [first.event_type, first.category].filter(Boolean),
      templateKey: first.category,
      params: {
        class_name: first.class_name || 'EarlyLearn Hub',
        teacher_name: first.teacher_name || 'MSWDO Manolo Fortich',
        item_title:
          batch.length > 1
            ? `${batch.length} new updates (${first.item_title || 'View in app'})`
            : first.item_title || 'New update',
        item_count: batch.length,
        link: `${appOrigin}${first.action_link || '/login'}`,
        unsubscribe_url: unsubscribeUrl,
      },
    });

    if (res.ok) {
      sentToday += 1;
      const sentAtIso = new Date().toISOString();
      await supabaseAdmin
        .from('email_outbox')
        .update({
          status: 'sent',
          sent_at: sentAtIso,
          provider: res.provider,
          last_error: null,
        })
        .in('id', batchIds);

      await supabaseAdmin.schema('audit').from('logs').insert({
        actor_uid: first.user_id,
        actor_role: 'system',
        table_name: 'email_outbox',
        op: 'EVENT',
        event_type: 'email_notification_sent',
        metadata: {
          batch_size: batch.length,
          event_type: first.event_type,
          category: first.category,
          provider: res.provider,
          recipient_masked: first.recipient_email_masked,
        },
      });
      sentCount += batch.length;
    } else {
      const retryable = res.retryable !== false;
      for (const row of batch) {
        const nextAttempts = (row.attempts || 0) + 1;
        const isDead = retryable && nextAttempts >= (row.max_attempts || 5);
        const backoffSeconds = Math.min(3600, Math.pow(2, nextAttempts) * 60);
        const nextRetryIso = retryable
          ? new Date(Date.now() + backoffSeconds * 1000).toISOString()
          : '9999-12-31T23:59:59.000Z';

        await supabaseAdmin
          .from('email_outbox')
          .update({
            status: isDead ? 'dead_letter' : 'failed',
            attempts: nextAttempts,
            next_retry_at: nextRetryIso,
            last_error: res.error || 'email_send_failed',
            provider: res.provider,
          })
          .eq('id', row.id);
      }

      await supabaseAdmin.schema('audit').from('logs').insert({
        actor_uid: first.user_id,
        actor_role: 'system',
        table_name: 'email_outbox',
        op: 'EVENT',
        event_type: 'email_notification_failed',
        metadata: {
          batch_size: batch.length,
          event_type: first.event_type,
          provider: res.provider,
          retryable,
          error: res.error || 'email_send_failed',
        },
      });
      failedCount += batch.length;
    }
  }

  return jsonResponse({
    ok: true,
    processed: dueRows.length,
    sent: sentCount,
    failed: failedCount,
    skipped: skippedCount,
    capReached,
    sentToday,
    dailyCap,
  });
});
