// Supabase Edge Function: create-parent
// Allows an approved Teacher (scoped to their own CDC/class) or an Admin
// to provision a Parent & Learner account with a server-generated CSPRNG one-time password
// (24h expiry, must_change_password: true). Never stores plaintext passwords anywhere.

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
  const chars = [lower[rand(lower.length)], upper[rand(upper.length)], digits[rand(digits.length)], symbols[rand(symbols.length)]];
  while (chars.length < length) chars.push(all[rand(all.length)]);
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
  if (!token) return jsonResponse({ error: 'Unauthorized.' }, 401);

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: { user: caller }, error: callerErr } = await supabaseAdmin.auth.getUser(token);
  if (callerErr || !caller) return jsonResponse({ error: 'Unauthorized.' }, 401);

  const callerRole = String(caller.app_metadata?.role || '').toLowerCase().trim();
  if (callerRole !== 'admin' && callerRole !== 'teacher') {
    return jsonResponse({ error: 'Forbidden: Only Administrators or approved Teachers can create parent accounts.' }, 403);
  }

  if (callerRole === 'teacher') {
    const { data: callerTeacher } = await supabaseAdmin
      .from('teachers')
      .select('status, is_active')
      .eq('id', caller.id)
      .maybeSingle();
    if (!callerTeacher || callerTeacher.is_active === false || (callerTeacher.status && callerTeacher.status !== 'approved')) {
      return jsonResponse({ error: 'Forbidden: Teacher account is not approved.' }, 403);
    }
  }

  let payload: {
    authEmail?: string;
    displayIdentifier?: string;
    parentName?: string;
    childName?: string;
    childAge?: string;
    barangay?: string;
    cdcName?: string;
    cdcId?: string;
    teacherId?: string;
    teacherName?: string;
    registrationCode?: string;
  };
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const authEmail = String(payload.authEmail || '').trim().toLowerCase();
  const displayIdentifier = String(payload.displayIdentifier || authEmail).trim();
  const parentName = String(payload.parentName || '').trim();
  const childName = String(payload.childName || '').trim();

  if (!authEmail || !parentName || !childName) {
    return jsonResponse({ error: 'authEmail, parentName, and childName are required.' }, 400);
  }

  const temporaryPassword = generateTempPassword(12);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  const effectiveTeacherId = callerRole === 'teacher' ? caller.id : payload.teacherId || null;

  const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email: authEmail,
    password: temporaryPassword,
    email_confirm: true,
    app_metadata: {
      role: 'student',
      must_change_password: true,
      temp_password_expires_at: expiresAt,
    },
    user_metadata: {
      full_name: childName,
      parent_name: parentName,
      child_name: childName,
      child_age: payload.childAge || '3-3.11',
      barangay: payload.barangay || null,
      cdc_name: payload.cdcName || null,
      cdc_id: payload.cdcId || null,
      teacher_id: effectiveTeacherId,
      adviser_name: payload.teacherName || null,
      teacher_name: payload.teacherName || null,
      contact_number: displayIdentifier,
      registration_code: payload.registrationCode || null,
      approval_status: 'approved',
    },
  });

  if (createErr || !created?.user) {
    return jsonResponse({ error: createErr?.message || 'Failed to create parent account.' }, 400);
  }

  const newUserId = created.user.id;

  await supabaseAdmin.from('profiles').upsert({
    id: newUserId,
    email: authEmail,
    full_name: childName,
    phone_number: displayIdentifier,
    role: 'student',
    is_active: true,
    must_change_password: true,
  });

  await supabaseAdmin.from('parents').upsert({
    id: newUserId,
    full_name: parentName,
    phone_number: displayIdentifier,
  });

  await supabaseAdmin.schema('audit').from('logs').insert({
    actor_uid: caller.id,
    actor_role: callerRole,
    table_name: 'auth.users',
    op: 'EVENT',
    event_type: 'parent_account_created',
    metadata: {
      parent_user_id: newUserId,
      child_name: childName,
      teacher_id: effectiveTeacherId,
    },
  });

  return jsonResponse(
    {
      ok: true,
      user: created.user,
      temporaryPassword,
      expiresAt,
    },
    201
  );
});
