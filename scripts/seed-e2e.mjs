import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

function parseEnvFile(filePath) {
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

export function assertStagingEnv() {
  const root = process.cwd();
  const envTestPath = path.join(root, '.env.test');
  if (!fs.existsSync(envTestPath)) {
    throw new Error('Missing .env.test. Copy .env.test.example to .env.test and configure your STAGING Supabase project.');
  }
  const testEnv = parseEnvFile(envTestPath);
  const prodEnv = parseEnvFile(path.join(root, '.env'));

  if (testEnv.E2E_ALLOW !== 'staging') {
    throw new Error('Refusing to run E2E seed/cleanup: E2E_ALLOW=staging must be set in .env.test.');
  }
  if (!testEnv.VITE_SUPABASE_URL || !testEnv.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.test.');
  }
  if (prodEnv.VITE_SUPABASE_URL && testEnv.VITE_SUPABASE_URL === prodEnv.VITE_SUPABASE_URL) {
    throw new Error('SAFETY ABORT: .env.test VITE_SUPABASE_URL matches production .env!');
  }
  return { envTestPath, testEnv };
}

function genStrongPassword() {
  return `E2e!${crypto.randomBytes(10).toString('base64url')}9A#`;
}

async function verifyProvidedAccount(anonClient, email, password, expectedRoles, label) {
  const { data, error } = await anonClient.auth.signInWithPassword({ email, password });
  if (error || !data?.user) {
    throw new Error(`Provided ${label} account (${email}) failed to sign in: ${error?.message || 'Unknown error'}`);
  }
  const actualRole = String(data.user.app_metadata?.role || '').toLowerCase();
  if (!expectedRoles.includes(actualRole)) {
    throw new Error(
      `Provided ${label} account (${email}) has role "${actualRole || 'none'}", expected one of [${expectedRoles.join(', ')}]. Left untouched.`
    );
  }
  await anonClient.auth.signOut();
  return data.user.id;
}

async function main() {
  const { envTestPath, testEnv } = assertStagingEnv();
  const adminClient = createClient(testEnv.VITE_SUPABASE_URL, testEnv.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const anonClient = testEnv.VITE_SUPABASE_ANON_KEY
    ? createClient(testEnv.VITE_SUPABASE_URL, testEnv.VITE_SUPABASE_ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      })
    : null;

  const roleSpecs = [
    {
      label: 'superadmin',
      emailKey: 'E2E_SUPERADMIN_EMAIL',
      passKey: 'E2E_SUPERADMIN_PASSWORD',
      defaultEmail: 'e2e-superadmin@earlylearn.test',
      fullName: 'E2E-Superadmin',
      role: 'superadmin',
      expectedRoles: ['superadmin'],
      extraAppMeta: { is_superadmin: true },
    },
    {
      label: 'admin',
      emailKey: 'E2E_ADMIN_EMAIL',
      passKey: 'E2E_ADMIN_PASSWORD',
      defaultEmail: 'e2e-admin@earlylearn.test',
      fullName: 'E2E-Admin',
      role: 'admin',
      expectedRoles: ['admin', 'superadmin'],
      extraAppMeta: {},
    },
    {
      label: 'teacher1',
      emailKey: 'E2E_TEACHER1_EMAIL',
      passKey: 'E2E_TEACHER1_PASSWORD',
      codeKey: 'E2E_TEACHER1_CODE',
      defaultCode: 'E2E-TCH-01',
      defaultEmail: 'e2e-teacher1@earlylearn.test',
      fullName: 'E2E-Teacher One',
      role: 'teacher',
      expectedRoles: ['teacher'],
      extraAppMeta: {},
    },
    {
      label: 'teacher2',
      emailKey: 'E2E_TEACHER2_EMAIL',
      passKey: 'E2E_TEACHER2_PASSWORD',
      codeKey: 'E2E_TEACHER2_CODE',
      defaultCode: 'E2E-TCH-02',
      defaultEmail: 'e2e-teacher2@earlylearn.test',
      fullName: 'E2E-Teacher Two',
      role: 'teacher',
      expectedRoles: ['teacher'],
      extraAppMeta: {},
    },
    {
      label: 'parent1',
      emailKey: 'E2E_PARENT1_EMAIL',
      passKey: 'E2E_PARENT1_PASSWORD',
      defaultEmail: 'e2e-parent1@earlylearn.test',
      fullName: 'E2E-Parent One',
      role: 'student',
      expectedRoles: ['student', 'parent'],
      extraAppMeta: {},
    },
    {
      label: 'parent2',
      emailKey: 'E2E_PARENT2_EMAIL',
      passKey: 'E2E_PARENT2_PASSWORD',
      defaultEmail: 'e2e-parent2@earlylearn.test',
      fullName: 'E2E-Parent Two',
      role: 'student',
      expectedRoles: ['student', 'parent'],
      extraAppMeta: {},
    },
  ];

  const { data: userList } = await adminClient.auth.admin.listUsers({ perPage: 1000 });
  const envUpdates = {};

  for (const spec of roleSpecs) {
    const providedEmail = (testEnv[spec.emailKey] || '').trim();
    const providedPass = (testEnv[spec.passKey] || '').trim();

    if (providedEmail && providedPass) {
      // Use existing account as-is; verify login & role without modifying it
      if (anonClient) {
        await verifyProvidedAccount(anonClient, providedEmail, providedPass, spec.expectedRoles, spec.label);
      }
      console.log(`Using provided ${spec.label} credentials from .env.test (untouched).`);
      continue;
    }

    // Only create E2E- account when credentials are empty
    const email = providedEmail || spec.defaultEmail;
    const password = genStrongPassword();
    const existing = userList?.users?.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    const app_metadata = { role: spec.role, ...spec.extraAppMeta };

    let userId;
    if (existing) {
      await adminClient.auth.admin.updateUserById(existing.id, { password, app_metadata });
      userId = existing.id;
    } else {
      const { data, error } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        app_metadata,
        user_metadata: { full_name: spec.fullName },
      });
      if (error) throw error;
      userId = data.user.id;
    }

    await adminClient.from('profiles').upsert({
      id: userId,
      full_name: spec.fullName,
      role: spec.role,
    });

    if (spec.role === 'teacher') {
      const code = (testEnv[spec.codeKey] || '').trim() || spec.defaultCode;
      await adminClient.from('teachers').upsert({
        id: userId,
        full_name: spec.fullName,
        teacher_code: code,
        registration_code: code,
        is_active: true,
      });
      if (!testEnv[spec.codeKey]) envUpdates[spec.codeKey] = code;
    }

    envUpdates[spec.emailKey] = email;
    envUpdates[spec.passKey] = password;
  }

  if (Object.keys(envUpdates).length > 0) {
    let raw = fs.readFileSync(envTestPath, 'utf8');
    for (const [k, v] of Object.entries(envUpdates)) {
      const re = new RegExp(`^${k}=.*$`, 'm');
      if (re.test(raw)) {
        raw = raw.replace(re, `${k}=${v}`);
      } else {
        raw += `\n${k}=${v}`;
      }
    }
    fs.writeFileSync(envTestPath, raw, 'utf8');
  }

  console.log('E2E staging seed finished.');
}

if (process.argv[1] && process.argv[1].endsWith('seed-e2e.mjs')) {
  main().catch((err) => {
    console.error('Seed failed:', err.message);
    process.exit(1);
  });
}
