// Supabase Edge Function: create-parent
// Allows an approved Teacher (scoped to their own CDC/class) or an Admin
// to provision a Parent & Learner account with a server-generated CSPRNG one-time password
// (24h expiry, must_change_password: true) and normalized `students` + `student_parents` + `enrollments`.
// Never logs plaintext passwords.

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

  let effectiveTeacherId: string | null = null;
  let teacherCdcId: string | null = null;
  let teacherBarangayId: string | null = null;

  if (callerRole === 'teacher') {
    const { data: callerTeacher } = await supabaseAdmin
      .from('teachers')
      .select('status, is_active, cdc_id, barangay_id')
      .eq('id', caller.id)
      .maybeSingle();
    if (!callerTeacher || callerTeacher.is_active === false || callerTeacher.status !== 'approved') {
      return jsonResponse({ error: 'Forbidden: Teacher account is not approved.' }, 403);
    }
    effectiveTeacherId = caller.id;
    teacherCdcId = callerTeacher.cdc_id || null;
    teacherBarangayId = callerTeacher.barangay_id || null;
  }

  // Rate limit: max 20 parent creations per hour per actor
  const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
  const { count: recentCreations } = await supabaseAdmin
    .schema('audit')
    .from('logs')
    .select('id', { count: 'exact', head: true })
    .eq('actor_uid', caller.id)
    .eq('event_type', 'parent_account_created')
    .gte('created_at', oneHourAgo);

  if ((recentCreations ?? 0) >= 20) {
    return jsonResponse({ error: 'Rate limit exceeded: too many accounts created this hour.' }, 429);
  }

  let payload: {
    authEmail?: string;
    displayIdentifier?: string;
    parentName?: string;
    childName?: string;
    birthdate?: string;
    birth_date?: string;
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

  // Server-side birthdate validation (Pre-K 3y0m–4y11m)
  const rawBirthdate = String(payload.birthdate || payload.birth_date || '').trim();
  let birthdateIso = '';
  if (rawBirthdate) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawBirthdate);
    if (!match) {
      return jsonResponse({ error: 'Invalid child birthdate format. Use YYYY-MM-DD.' }, 400);
    }
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    const checkDate = new Date(Date.UTC(y, m - 1, d));
    if (
      checkDate.getUTCFullYear() !== y ||
      checkDate.getUTCMonth() !== m - 1 ||
      checkDate.getUTCDate() !== d
    ) {
      return jsonResponse({ error: 'Invalid calendar birthdate for the child.' }, 400);
    }
    const now = new Date();
    const refY = now.getUTCFullYear();
    const refM = now.getUTCMonth() + 1;
    const refD = now.getUTCDate();
    if (y > refY || (y === refY && m > refM) || (y === refY && m === refM && d > refD)) {
      return jsonResponse({ error: 'Child birthdate cannot be in the future.' }, 400);
    }
    if (y < 2010) {
      return jsonResponse({ error: 'Child birthdate must be on or after January 1, 2010.' }, 400);
    }
    let totalMonths = (refY - y) * 12 + (refM - m);
    if (refD < d) totalMonths -= 1;
    if (totalMonths < 36 || totalMonths > 59) {
      return jsonResponse(
        {
          error:
            'EarlyLearn Hub serves Pre-K learners aged 3 years to 4 years 11 months. Please contact your Day Care Center or MSWDO office for placement guidance.',
        },
        400
      );
    }
    birthdateIso = rawBirthdate;
  } else {
    const isPreK2 = String(payload.childAge || '').toLowerCase().includes('4-4.11');
    const approxDate = new Date();
    approxDate.setUTCMonth(approxDate.getUTCMonth() - (isPreK2 ? 52 : 40));
    birthdateIso = approxDate.toISOString().slice(0, 10);
  }

  if (callerRole === 'admin') {
    effectiveTeacherId = payload.teacherId || null;
  }

  // Resolve active class server-side
  let resolvedClassId: string | null = null;
  let resolvedCdcId: string | null = teacherCdcId || payload.cdcId || null;
  let resolvedBarangayId: string | null = teacherBarangayId;

  if (effectiveTeacherId) {
    const { data: clsRow } = await supabaseAdmin
      .from('classes')
      .select('id, cdc_id')
      .eq('teacher_id', effectiveTeacherId)
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (clsRow) {
      resolvedClassId = clsRow.id;
      if (!resolvedCdcId) resolvedCdcId = clsRow.cdc_id;
    }
  }

  if (resolvedCdcId && !resolvedBarangayId) {
    const { data: cdcRow } = await supabaseAdmin
      .from('child_development_centers')
      .select('barangay_id')
      .eq('id', resolvedCdcId)
      .maybeSingle();
    if (cdcRow?.barangay_id) resolvedBarangayId = cdcRow.barangay_id;
  }

  const temporaryPassword = generateTempPassword(12);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  // Strictly create a Parent (`student` role) — never accept role from client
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
      full_name: parentName,
      parent_name: parentName,
      child_name: childName,
      birthdate: birthdateIso,
      barangay: payload.barangay || null,
      cdc_name: payload.cdcName || null,
      cdc_id: resolvedCdcId,
      teacher_id: effectiveTeacherId,
      adviser_name: payload.teacherName || null,
      teacher_name: payload.teacherName || null,
      contact_number: displayIdentifier,
      registration_code: payload.registrationCode || null,
      approval_status: 'approved',
    },
  });

  if (createErr || !created?.user) {
    return jsonResponse(
      { error: 'Unable to create parent account. Please check that the contact/email is not already registered.' },
      400
    );
  }

  const newUserId = created.user.id;

  // Store the PARENT's name on profiles & parents (never store the child's name as profiles.full_name)
  await supabaseAdmin.from('profiles').upsert({
    id: newUserId,
    email: authEmail,
    full_name: parentName,
    phone_number: displayIdentifier,
    role: 'student',
    is_active: true,
    must_change_password: true,
  });

  await supabaseAdmin.from('parents').upsert({
    id: newUserId,
  });

  // Provision the CHILD record in normalized `students` + `student_parents` + `enrollments`
  const nameParts = childName.split(/\s+/).filter(Boolean);
  const firstName = nameParts[0] || 'Learner';
  const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : firstName;

  let studentId: string | null = null;
  const { data: studentRow } = await supabaseAdmin
    .from('students')
    .insert({
      first_name: firstName,
      last_name: lastName,
      birthdate: birthdateIso,
      barangay_id: resolvedBarangayId,
      cdc_id: resolvedCdcId,
      approval_status: 'approved',
      approved_by: caller.id,
      approved_at: new Date().toISOString(),
    })
    .select('id')
    .single();

  if (studentRow?.id) {
    studentId = studentRow.id;
    await supabaseAdmin.from('student_parents').upsert({
      student_id: studentId,
      parent_id: newUserId,
      relationship: 'Parent',
      is_primary_contact: true,
    });

    if (resolvedClassId) {
      await supabaseAdmin.from('enrollments').upsert({
        student_id: studentId,
        class_id: resolvedClassId,
        status: 'active',
      });
    }
  }

  await supabaseAdmin.schema('audit').from('logs').insert({
    actor_uid: caller.id,
    actor_role: callerRole,
    table_name: 'auth.users',
    op: 'EVENT',
    event_type: 'parent_account_created',
    metadata: {
      parent_user_id: newUserId,
      student_id: studentId,
      teacher_id: effectiveTeacherId,
    },
  });

  return jsonResponse(
    {
      ok: true,
      user: created.user,
      studentId,
      temporaryPassword,
      expiresAt,
    },
    201
  );
});
