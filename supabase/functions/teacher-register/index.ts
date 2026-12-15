// Supabase Edge Function: teacher-register
// Public self-registration for Day Care Workers / Teachers.
// Always sets server-trusted `app_metadata = { role: 'teacher', teacher_status: 'pending' }`.
// Rate-limited; optionally uploads proof of appointment to private `teacher-proofs` bucket;
// DB trigger `trg_notify_teacher_application` notifies active MSWD Administrators + opt-in email.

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

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let payload: {
    full_name?: string;
    auth_email?: string;
    email?: string;
    display_identifier?: string;
    cdc_id?: string;
    position_title?: string;
    position?: string;
    contact_number?: string;
    password?: string;
    privacy_consent?: boolean;
    proof_base64?: string;
    proof_filename?: string;
    proof_content_type?: string;
  };
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const fullName = String(payload.full_name || '').trim();
  const authEmail = String(payload.auth_email || payload.email || '').trim().toLowerCase();
  const displayIdentifier = String(payload.display_identifier || authEmail).trim();
  const cdcId = String(payload.cdc_id || '').trim();
  const positionTitle = String(
    payload.position_title || payload.position || 'Child Development Worker'
  ).trim();
  const contactNumber = String(payload.contact_number || displayIdentifier).trim();
  const password = String(payload.password || '');
  const privacyConsent = payload.privacy_consent === true;

  if (!fullName || !authEmail || !cdcId) {
    return jsonResponse({ error: 'Full name, email or mobile, and Day Care Center are required.' }, 400);
  }
  if (!privacyConsent) {
    return jsonResponse({ error: 'Privacy consent is required to submit a teacher application.' }, 400);
  }
  if (password.length < 8 || password.length > 72) {
    return jsonResponse({ error: 'Password must be between 8 and 72 characters.' }, 400);
  }

  // Rate limit: max 5 sign-up attempts per hour per client IP
  const clientIp =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown';
  const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();

  if (clientIp !== 'unknown') {
    const { count: recentCount } = await supabaseAdmin
      .schema('audit')
      .from('logs')
      .select('id', { count: 'exact', head: true })
      .eq('event_type', 'teacher_signup_attempt')
      .contains('metadata', { ip: clientIp })
      .gte('created_at', oneHourAgo);

    if ((recentCount ?? 0) >= 5) {
      return jsonResponse({ error: 'Too many registration attempts. Please try again later.' }, 429);
    }
  }

  await supabaseAdmin.schema('audit').from('logs').insert({
    actor_uid: null,
    actor_role: 'anon',
    table_name: 'teachers',
    op: 'EVENT',
    event_type: 'teacher_signup_attempt',
    metadata: { ip: clientIp },
  });

  // Verify CDC exists and fetch barangay info
  const { data: cdcRow, error: cdcErr } = await supabaseAdmin
    .from('child_development_centers')
    .select('id, name, barangay_id, barangays(name)')
    .eq('id', cdcId)
    .maybeSingle();

  if (cdcErr || !cdcRow) {
    return jsonResponse({ error: 'Selected Day Care Center was not found.' }, 400);
  }

  const barangayName =
    (cdcRow as { barangays?: { name?: string } | null })?.barangays?.name || 'Manolo Fortich';

  // Create Auth user strictly as pending teacher (never trust client role/status claims)
  const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email: authEmail,
    password,
    email_confirm: true,
    app_metadata: {
      role: 'teacher',
      teacher_status: 'pending',
      must_change_password: false,
    },
    user_metadata: {
      full_name: fullName,
      contact_number: contactNumber,
      cdc_id: cdcRow.id,
      cdc_name: cdcRow.name,
      position_title: positionTitle,
    },
  });

  if (createErr || !created?.user) {
    // Do not leak exact email/account existence
    return jsonResponse(
      {
        error:
          'Unable to submit teacher application with those details. If you already applied, try signing in to check your application status.',
      },
      400
    );
  }

  const userId = created.user.id;
  let proofPath: string | null = null;

  // Optional proof of appointment upload to private bucket `teacher-proofs`
  if (payload.proof_base64 && payload.proof_filename) {
    try {
      const safeName = String(payload.proof_filename).replace(/[^a-zA-Z0-9._-]/g, '_');
      proofPath = `${userId}/${Date.now()}_${safeName}`;
      const binStr = atob(String(payload.proof_base64));
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
      const { error: uploadErr } = await supabaseAdmin.storage
        .from('teacher-proofs')
        .upload(proofPath, bytes, {
          contentType: payload.proof_content_type || 'application/octet-stream',
          upsert: true,
        });
      if (uploadErr) proofPath = null;
    } catch {
      proofPath = null;
    }
  }

  const { error: profErr } = await supabaseAdmin.from('profiles').upsert({
    id: userId,
    email: authEmail,
    full_name: fullName,
    phone_number: contactNumber,
    role: 'teacher',
    is_active: true,
    must_change_password: false,
  });

  if (profErr) {
    await supabaseAdmin.auth.admin.deleteUser(userId);
    return jsonResponse({ error: 'Failed to create teacher profile.' }, 500);
  }

  const { error: tchErr } = await supabaseAdmin.from('teachers').upsert({
    id: userId,
    full_name: fullName,
    email: authEmail,
    barangay: barangayName,
    contact_number: contactNumber,
    cdc_id: cdcRow.id,
    barangay_id: cdcRow.barangay_id,
    position_title: positionTitle,
    status: 'pending',
    is_active: false,
    proof_path: proofPath,
  });

  if (tchErr) {
    await supabaseAdmin.auth.admin.deleteUser(userId);
    return jsonResponse({ error: 'Failed to create teacher application.' }, 500);
  }

  // Record teacher privacy notice acknowledgement in audit.logs
  // (public.consents requires student_id + parent_id NOT NULL for parent-child consents)
  await supabaseAdmin.schema('audit').from('logs').insert({
    actor_uid: userId,
    actor_role: 'teacher',
    table_name: 'teachers',
    op: 'EVENT',
    event_type: 'teacher_registered',
    metadata: {
      teacher_id: userId,
      cdc_id: cdcRow.id,
      privacy_consent_accepted: true,
      privacy_consent_accepted_at: new Date().toISOString(),
    },
  });

  // Note: `trg_notify_teacher_application` (migration 043) fires AFTER INSERT ON `public.teachers`
  // to send in-app notifications and opt-in email outbox alerts to active administrators.

  return jsonResponse(
    {
      ok: true,
      userId,
      status: 'pending',
      message: 'Application submitted. An MSWD Administrator will review your account.',
    },
    201
  );
});
