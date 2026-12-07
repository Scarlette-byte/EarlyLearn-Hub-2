import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

export const NEWMAN_TAG = 'NEWMAN_TEST';

export function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx > 0) {
      out[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
    }
  }
  return out;
}

export function assertSafeTestTarget({ requireServiceRole = true } = {}) {
  const root = process.cwd();
  const envTestPath = path.join(root, '.env.test');
  if (!fs.existsSync(envTestPath)) {
    throw new Error(
      'Missing `.env.test`. Copy `.env.test.example` to `.env.test` and configure a dedicated TEST Supabase project.'
    );
  }

  const testEnv = { ...parseEnvFile(envTestPath), ...process.env };
  const prodEnv = parseEnvFile(path.join(root, '.env'));

  if (String(testEnv.TEST_RUN_ALLOW || '').toLowerCase() !== 'test') {
    throw new Error('SAFETY ABORT: TEST_RUN_ALLOW=test must be explicitly set in `.env.test`.');
  }

  const testUrl = String(testEnv.TEST_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = String(testEnv.TEST_SUPABASE_ANON_KEY || '').trim();
  const serviceKey = String(testEnv.TEST_SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!testUrl || testUrl.includes('your-test-project-ref')) {
    throw new Error('Missing real TEST_SUPABASE_URL in `.env.test`.');
  }
  if (!anonKey || anonKey.includes('your-test-anon-key')) {
    throw new Error('Missing real TEST_SUPABASE_ANON_KEY in `.env.test`.');
  }
  if (requireServiceRole && (!serviceKey || serviceKey.includes('your-test-service-role-key'))) {
    throw new Error('Missing real TEST_SUPABASE_SERVICE_ROLE_KEY in `.env.test`.');
  }

  const prodUrl = String(prodEnv.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  if (prodUrl && testUrl.toLowerCase() === prodUrl.toLowerCase()) {
    throw new Error(
      'SAFETY ABORT: TEST_SUPABASE_URL matches production `.env` VITE_SUPABASE_URL. Refusing to run against production!'
    );
  }

  // Also ensure the linked production CLI project ref is never targeted
  const linkedRefPath = path.join(root, 'supabase', '.temp', 'linked-project.json');
  if (fs.existsSync(linkedRefPath)) {
    try {
      const rawLinked = fs.readFileSync(linkedRefPath, 'utf8').trim();
      const parsedLinked = rawLinked.startsWith('{') ? JSON.parse(rawLinked) : { ref: rawLinked };
      const linkedRef = String(parsedLinked.project_ref || parsedLinked.ref || '').trim();
      if (linkedRef && testUrl.includes(linkedRef) && prodUrl.includes(linkedRef)) {
        throw new Error(`SAFETY ABORT: Target URL references linked production project (${linkedRef}).`);
      }
    } catch (e) {
      if (e.message.startsWith('SAFETY ABORT')) throw e;
    }
  }

  return { root, envTestPath, testEnv, testUrl, anonKey, serviceKey };
}

function makeFakePassword() {
  return `NmT!${crypto.randomBytes(10).toString('base64url')}8Q#`;
}

async function ensureUser(adminClient, { email, password, fullName, appMetadata, profileRole, contactNumber }) {
  const { data: listed } = await adminClient.auth.admin.listUsers({ perPage: 1000 });
  const existing = (listed?.users || []).find((u) => String(u.email || '').toLowerCase() === email.toLowerCase());

  let userId;
  if (existing) {
    const { error: updErr } = await adminClient.auth.admin.updateUserById(existing.id, {
      password,
      email_confirm: true,
      app_metadata: appMetadata,
      user_metadata: { full_name: fullName, test_tag: NEWMAN_TAG },
    });
    if (updErr) throw new Error(`Failed updating test user ${email}: ${updErr.message}`);
    userId = existing.id;
  } else {
    const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: appMetadata,
      user_metadata: { full_name: fullName, test_tag: NEWMAN_TAG },
    });
    if (createErr || !created?.user) {
      throw new Error(`Failed creating test user ${email}: ${createErr?.message || 'unknown'}`);
    }
    userId = created.user.id;
  }

  if (profileRole) {
    const { error: profErr } = await adminClient.from('profiles').upsert(
      {
        id: userId,
        email,
        full_name: fullName,
        role: profileRole,
        contact_number: contactNumber,
        phone_number: contactNumber,
        is_active: true,
        must_change_password: false,
      },
      { onConflict: 'id' }
    );
    if (profErr) throw new Error(`Failed upserting profile for ${email}: ${profErr.message}`);
  } else {
    // Zero-role test user: ensure no profile or app_metadata role exists
    await adminClient.from('teachers').delete().eq('id', userId);
    await adminClient.from('parents').delete().eq('id', userId);
    await adminClient.from('profiles').delete().eq('id', userId);
  }

  return userId;
}

async function main() {
  const { root, testEnv, testUrl, anonKey, serviceKey } = assertSafeTestTarget({ requireServiceRole: true });
  const adminClient = createClient(testUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 1. Ensure Barangay & tagged TEST Day Care Center
  let { data: barangay } = await adminClient
    .from('barangays')
    .select('id, name')
    .limit(1)
    .maybeSingle();

  if (!barangay) {
    const { data: insBrgy, error: brgyErr } = await adminClient
      .from('barangays')
      .insert({ name: `${NEWMAN_TAG} Barangay` })
      .select('id, name')
      .single();
    if (brgyErr) throw new Error(`Failed creating barangay: ${brgyErr.message}`);
    barangay = insBrgy;
  }

  let { data: cdc } = await adminClient
    .from('child_development_centers')
    .select('id, name')
    .eq('name', `${NEWMAN_TAG} Day Care Center`)
    .maybeSingle();

  if (!cdc) {
    const { data: insCdc, error: cdcErr } = await adminClient
      .from('child_development_centers')
      .insert({
        name: `${NEWMAN_TAG} Day Care Center`,
        barangay_id: barangay.id,
        status: 'active',
      })
      .select('id, name')
      .single();
    if (cdcErr) throw new Error(`Failed creating TEST CDC: ${cdcErr.message}`);
    cdc = insCdc;
  }

  // 2. Create obviously fake test accounts (domain `@earlylearn.test`, fake 0900 numbers)
  const adminEmail = testEnv.TEST_ADMIN_EMAIL || 'newman-test-admin@earlylearn.test';
  const teacher1Email = testEnv.TEST_TEACHER1_EMAIL || 'newman-test-teacher1@earlylearn.test';
  const teacher2Email = testEnv.TEST_TEACHER2_EMAIL || 'newman-test-teacher2@earlylearn.test';
  const teacherOffEmail = testEnv.TEST_TEACHER_OFF_EMAIL || 'newman-test-teacher-off@earlylearn.test';
  const parent1Email = testEnv.TEST_PARENT1_EMAIL || 'newman-test-parent1@earlylearn.test';
  const parent2Email = testEnv.TEST_PARENT2_EMAIL || 'newman-test-parent2@earlylearn.test';
  const noroleEmail = testEnv.TEST_NOROLE_EMAIL || 'newman-test-norole@earlylearn.test';

  const passwords = {
    admin: makeFakePassword(),
    teacher1: makeFakePassword(),
    teacher2: makeFakePassword(),
    teacherOff: makeFakePassword(),
    parent1: makeFakePassword(),
    parent2: makeFakePassword(),
    norole: makeFakePassword(),
  };

  const adminId = await ensureUser(adminClient, {
    email: adminEmail,
    password: passwords.admin,
    fullName: `${NEWMAN_TAG} Admin`,
    appMetadata: { role: 'admin' },
    profileRole: 'admin',
    contactNumber: '09000000001',
  });

  const teacher1Id = await ensureUser(adminClient, {
    email: teacher1Email,
    password: passwords.teacher1,
    fullName: `${NEWMAN_TAG} Teacher One`,
    appMetadata: { role: 'teacher', teacher_status: 'approved' },
    profileRole: 'teacher',
    contactNumber: '09000000002',
  });

  const teacher2Id = await ensureUser(adminClient, {
    email: teacher2Email,
    password: passwords.teacher2,
    fullName: `${NEWMAN_TAG} Teacher Two`,
    appMetadata: { role: 'teacher', teacher_status: 'approved' },
    profileRole: 'teacher',
    contactNumber: '09000000003',
  });

  const teacherOffId = await ensureUser(adminClient, {
    email: teacherOffEmail,
    password: passwords.teacherOff,
    fullName: `${NEWMAN_TAG} Teacher DisabledCode`,
    appMetadata: { role: 'teacher', teacher_status: 'approved' },
    profileRole: 'teacher',
    contactNumber: '09000000004',
  });

  const parent1Id = await ensureUser(adminClient, {
    email: parent1Email,
    password: passwords.parent1,
    fullName: `${NEWMAN_TAG} Parent One`,
    appMetadata: { role: 'student' },
    profileRole: 'student',
    contactNumber: '09000000005',
  });

  const parent2Id = await ensureUser(adminClient, {
    email: parent2Email,
    password: passwords.parent2,
    fullName: `${NEWMAN_TAG} Parent Two`,
    appMetadata: { role: 'student' },
    profileRole: 'student',
    contactNumber: '09000000006',
  });

  await ensureUser(adminClient, {
    email: noroleEmail,
    password: passwords.norole,
    fullName: `${NEWMAN_TAG} NoRole User`,
    appMetadata: {},
    profileRole: null,
    contactNumber: null,
  });

  // 3. Upsert teachers, classes, parents, and two tagged learners inside Class 1
  const teacher1Code = 'ELH-NEWMAN-T1';
  const teacher2Code = 'ELH-NEWMAN-T2';
  const teacherOffCode = 'ELH-NEWMAN-OFF';

  const { error: tchErr } = await adminClient.from('teachers').upsert(
    [
      {
        id: teacher1Id,
        full_name: `${NEWMAN_TAG} Teacher One`,
        email: teacher1Email,
        barangay: barangay.name,
        barangay_id: barangay.id,
        cdc_id: cdc.id,
        contact_number: '09000000002',
        status: 'approved',
        is_active: true,
        registration_code: teacher1Code,
        registration_code_active: true,
        must_change_password: false,
      },
      {
        id: teacher2Id,
        full_name: `${NEWMAN_TAG} Teacher Two`,
        email: teacher2Email,
        barangay: barangay.name,
        barangay_id: barangay.id,
        cdc_id: cdc.id,
        contact_number: '09000000003',
        status: 'approved',
        is_active: true,
        registration_code: teacher2Code,
        registration_code_active: true,
        must_change_password: false,
      },
      {
        id: teacherOffId,
        full_name: `${NEWMAN_TAG} Teacher DisabledCode`,
        email: teacherOffEmail,
        barangay: barangay.name,
        barangay_id: barangay.id,
        cdc_id: cdc.id,
        contact_number: '09000000004',
        status: 'approved',
        is_active: true,
        registration_code: teacherOffCode,
        registration_code_active: false,
        must_change_password: false,
      },
    ],
    { onConflict: 'id' }
  );
  if (tchErr) throw new Error(`Failed upserting test teachers: ${tchErr.message}`);

  async function ensureClass(teacherId, className) {
    const { data: existingCls } = await adminClient
      .from('classes')
      .select('id')
      .eq('teacher_id', teacherId)
      .eq('name', className)
      .maybeSingle();
    if (existingCls) return existingCls.id;
    const { data: insCls, error: clsErr } = await adminClient
      .from('classes')
      .insert({
        cdc_id: cdc.id,
        teacher_id: teacherId,
        name: className,
        level: 'Pre-K1',
        school_year: '2026-2027',
        is_active: true,
      })
      .select('id')
      .single();
    if (clsErr) throw new Error(`Failed creating class ${className}: ${clsErr.message}`);
    return insCls.id;
  }

  const class1Id = await ensureClass(teacher1Id, `${NEWMAN_TAG} Class 1`);
  await ensureClass(teacher2Id, `${NEWMAN_TAG} Class 2`);
  await ensureClass(teacherOffId, `${NEWMAN_TAG} Class Off`);

  await adminClient.from('parents').upsert([{ id: parent1Id }, { id: parent2Id }], { onConflict: 'id' });

  async function ensureStudent(firstName, lastName, parentId) {
    const { data: existingLinks } = await adminClient
      .from('student_parents')
      .select('student_id, students(id, first_name)')
      .eq('parent_id', parentId);
    const match = (existingLinks || []).find((l) => l.students?.first_name === firstName);
    let studentId = match?.student_id;

    if (!studentId) {
      const { data: insStu, error: stuErr } = await adminClient
        .from('students')
        .insert({
          first_name: firstName,
          last_name: lastName,
          birthdate: '2022-05-15',
          barangay_id: barangay.id,
          cdc_id: cdc.id,
          approval_status: 'approved',
        })
        .select('id')
        .single();
      if (stuErr) throw new Error(`Failed creating student ${firstName}: ${stuErr.message}`);
      studentId = insStu.id;
    }

    await adminClient
      .from('student_parents')
      .upsert({ student_id: studentId, parent_id: parentId, relationship: 'Parent', is_primary_contact: true }, { onConflict: 'student_id,parent_id' });
    await adminClient
      .from('enrollments')
      .upsert({ student_id: studentId, class_id: class1Id, status: 'active' }, { onConflict: 'student_id,class_id' });

    return studentId;
  }

  const student1Id = await ensureStudent(`${NEWMAN_TAG}_ChildOne`, 'FakeLearner', parent1Id);
  const student2Id = await ensureStudent(`${NEWMAN_TAG}_ChildTwo`, 'FakeLearner', parent2Id);

  // 4. Write git-ignored Newman environment JSON (NEVER includes service_role_key)
  const newmanEnv = {
    id: 'earlylearn-newman-test-env',
    name: 'EarlyLearn Hub TEST Environment (Generated by seed.js)',
    values: [
      { key: 'supabase_url', value: testUrl, enabled: true },
      { key: 'anon_key', value: anonKey, enabled: true },
      { key: 'admin_email', value: adminEmail, enabled: true },
      { key: 'admin_password', value: passwords.admin, enabled: true },
      { key: 'teacher1_email', value: teacher1Email, enabled: true },
      { key: 'teacher1_password', value: passwords.teacher1, enabled: true },
      { key: 'teacher1_code', value: teacher1Code, enabled: true },
      { key: 'teacher2_email', value: teacher2Email, enabled: true },
      { key: 'teacher2_password', value: passwords.teacher2, enabled: true },
      { key: 'teacher_off_code', value: teacherOffCode, enabled: true },
      { key: 'parent1_email', value: parent1Email, enabled: true },
      { key: 'parent1_password', value: passwords.parent1, enabled: true },
      { key: 'parent2_email', value: parent2Email, enabled: true },
      { key: 'parent2_password', value: passwords.parent2, enabled: true },
      { key: 'norole_email', value: noroleEmail, enabled: true },
      { key: 'norole_password', value: passwords.norole, enabled: true },
      { key: 'admin_id', value: adminId, enabled: true },
      { key: 'cdc_id', value: cdc.id, enabled: true },
      { key: 'class1_id', value: class1Id, enabled: true },
      { key: 'teacher1_id', value: teacher1Id, enabled: true },
      { key: 'parent1_id', value: parent1Id, enabled: true },
      { key: 'student1_id', value: student1Id, enabled: true },
      { key: 'student2_id', value: student2Id, enabled: true },
    ],
    _postman_variable_scope: 'environment',
  };

  const outPath = path.join(root, 'tests', 'api', 'newman.env.json');
  fs.writeFileSync(outPath, JSON.stringify(newmanEnv, null, 2), 'utf8');

  console.log('TEST seed complete.');
  console.log(`Generated git-ignored Newman environment: ${path.relative(root, outPath)}`);
  console.log('Seeded variable keys written (service_role_key omitted from Newman env):');
  console.log(`  supabase_url=${testUrl}`);
  console.log(`  admin_email=${adminEmail}`);
  console.log(`  teacher1_email=${teacher1Email} (code=${teacher1Code})`);
  console.log(`  teacher2_email=${teacher2Email} (code=${teacher2Code})`);
  console.log(`  teacher_off_code=${teacherOffCode} (disabled)`);
  console.log(`  parent1_email=${parent1Email} (student1_id=${student1Id})`);
  console.log(`  parent2_email=${parent2Email} (student2_id=${student2Id})`);
  console.log(`  norole_email=${noroleEmail}`);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((err) => {
    console.error('TEST seed failed:', err.message);
    process.exit(1);
  });
}
