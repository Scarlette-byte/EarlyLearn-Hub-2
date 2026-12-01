// Supabase Edge Function: brevo-webhook
// Receives Brevo transactional events (unsubscribed, hard_bounce, blocked, spam)
// Verified with BREVO_WEBHOOK_SECRET via `x-brevo-secret` header, Bearer token, or `?secret=` query param.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { removeBrevoContact } from '../_shared/emailProvider.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-brevo-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function mapBrevoEventToStatus(evt: string): 'unsubscribed' | 'hard_bounce' | 'blocked' | 'spam' | null {
  const clean = evt.toLowerCase().trim();
  if (clean === 'unsubscribed' || clean === 'unsubscribe') return 'unsubscribed';
  if (clean === 'hard_bounce' || clean === 'hardbounce' || clean === 'invalid_email') return 'hard_bounce';
  if (clean === 'blocked' || clean === 'soft_bounce') return clean === 'blocked' ? 'blocked' : null;
  if (clean === 'spam' || clean === 'complaint') return 'spam';
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  const expectedSecret = Deno.env.get('BREVO_WEBHOOK_SECRET') || '';
  if (!expectedSecret) {
    return jsonResponse({ error: 'BREVO_WEBHOOK_SECRET is not configured.' }, 500);
  }

  const url = new URL(req.url);
  const querySecret = url.searchParams.get('secret') || '';
  const headerSecret = req.headers.get('x-brevo-secret') || '';
  const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();

  if (querySecret !== expectedSecret && headerSecret !== expectedSecret && bearer !== expectedSecret) {
    return jsonResponse({ error: 'Unauthorized webhook caller.' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server configuration error.' }, 500);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body.' }, 400);
  }

  const events = Array.isArray(body) ? body : [body];
  let updatedCount = 0;

  for (const item of events) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawEvent = String(rec.event || '');
    const mappedStatus = mapBrevoEventToStatus(rawEvent);
    const email = String(rec.email || '').trim().toLowerCase();
    const reason = String(rec.reason || rawEvent || 'Brevo delivery event').slice(0, 200);

    if (!mappedStatus || !email) continue;

    const { data: matchedUsers } = await supabaseAdmin
      .from('user_notification_settings')
      .select('user_id')
      .ilike('notification_email', email);

    const nowIso = new Date().toISOString();
    for (const u of matchedUsers || []) {
      const updatePayload: Record<string, unknown> = {
        delivery_status: mappedStatus,
        delivery_status_reason: reason,
        delivery_status_updated_at: nowIso,
        updated_at: nowIso,
      };
      if (mappedStatus === 'unsubscribed') {
        updatePayload.unsubscribed_all_at = nowIso;
      }

      await supabaseAdmin
        .from('user_notification_settings')
        .update(updatePayload)
        .eq('user_id', u.user_id);

      await supabaseAdmin
        .from('email_outbox')
        .update({ status: 'skipped', last_error: `Brevo webhook: ${mappedStatus}` })
        .eq('user_id', u.user_id)
        .in('status', ['queued', 'failed']);

      await supabaseAdmin.schema('audit').from('logs').insert({
        actor_uid: u.user_id,
        actor_role: 'system',
        table_name: 'user_notification_settings',
        op: 'EVENT',
        event_type: `brevo_${mappedStatus}`,
        metadata: { user_id: u.user_id, reason },
      });

      updatedCount += 1;
    }

    await removeBrevoContact(email, { blacklist: true });
  }

  return jsonResponse({ ok: true, updated: updatedCount });
});
