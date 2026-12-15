// Supabase Edge Function: log-auth-attempt
// Records rate-limited unauthenticated auth failures & password reset triggers
// without ever accepting or storing passwords or plaintext identifiers.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ALLOWED_EVENTS = new Set([
  'login_failed',
  'login_rate_limited',
  'login_unconfirmed',
  'password_reset_requested',
]);

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function maskIdentifier(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '***';
  if (s.includes('@')) {
    const [local, domain] = s.split('@');
    const head = (local || '').slice(0, 2);
    return `${head || '*'}***@${domain || '***'}`;
  }
  const digits = s.replace(/\s+/g, '');
  if (digits.length >= 4) {
    return `${digits.slice(0, 2)}***${digits.slice(-2)}`;
  }
  return `${digits.slice(0, 1) || '*'}***`;
}

async function sha256Short(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ ok: false }, 500);
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON' }, 400);
  }

  const eventType = String(payload.event_type || '').toLowerCase().trim();
  if (!ALLOWED_EVENTS.has(eventType)) {
    return jsonResponse({ ok: false, error: 'Unsupported event type' }, 400);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const rawIp =
      req.headers.get('cf-connecting-ip') ||
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const ipHash = await sha256Short(rawIp);

    // Rate limit: max 25 auth-attempt log entries per hashed client IP in 15 minutes
    const windowStart = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const { count } = await supabaseAdmin
      .schema('audit')
      .from('logs')
      .select('id', { count: 'exact', head: true })
      .in('event_type', Array.from(ALLOWED_EVENTS))
      .contains('metadata', { ip_hash: ipHash })
      .gte('created_at', windowStart);

    if (typeof count === 'number' && count >= 25) {
      return jsonResponse({ ok: true, throttled: true }, 202);
    }

    const masked = maskIdentifier(String(payload.identifier || payload.identifier_masked || ''));
    const route = String(payload.route || '/login').slice(0, 120);
    const reason = String(payload.reason || '').slice(0, 80) || null;
    const ua = String(req.headers.get('user-agent') || '').slice(0, 200);

    await supabaseAdmin.schema('audit').from('logs').insert({
      actor_uid: null,
      actor_role: 'anon',
      source: 'app',
      table_name: 'auth.users',
      op: 'EVENT',
      event_type: eventType,
      action: eventType,
      entity_label: 'auth',
      status: eventType === 'password_reset_requested' ? 'success' : 'failed',
      request_context: { route, user_agent: ua, method: 'POST' },
      metadata: {
        identifier_masked: masked,
        ip_hash: ipHash,
        ...(reason ? { reason } : {}),
      },
    });
  } catch {
    // Non-blocking audit logging must never disrupt login UX
  }

  return jsonResponse({ ok: true });
});
