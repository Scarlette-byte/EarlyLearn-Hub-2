#!/usr/bin/env node
/**
 * Manual First-Admin Bootstrap Script
 * Run once on a fresh environment using your Supabase Service Role key:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... ADMIN_EMAIL=... ADMIN_NAME="MSWDO Admin" node scripts/bootstrap-first-admin.mjs
 *
 * Prompts for or reads ADMIN_PASSWORD (min 12 chars recommended) and creates the initial
 * active `admin` account with `app_metadata.role = 'admin'`.
 */

import { createClient } from '@supabase/supabase-js';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceKey) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.');
  process.exit(1);
}

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const rl = readline.createInterface({ input, output });
try {
  const email = (process.env.ADMIN_EMAIL || (await rl.question('First Admin Email (real email): '))).trim().toLowerCase();
  const fullName = (process.env.ADMIN_NAME || (await rl.question('Full Name: '))).trim() || 'MSWDO Administrator';
  const password = process.env.ADMIN_PASSWORD || (await rl.question('Initial Password (min 8 chars): '));

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.endsWith('@earlylearn.ph')) {
    throw new Error('A real, non-synthetic email address is required.');
  }
  if (!password || password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }

  const { count } = await supabase
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('role', 'admin')
    .eq('is_active', true);

  if ((count ?? 0) > 0) {
    throw new Error('An active admin already exists. Use the Admin Invite flow in Manage Users instead.');
  }

  const { data: created, error: createErr } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: 'admin', must_change_password: false },
    user_metadata: { full_name: fullName },
  });

  if (createErr || !created?.user) {
    throw new Error(createErr?.message || 'Failed to create auth user.');
  }

  const { error: profErr } = await supabase.from('profiles').upsert({
    id: created.user.id,
    email,
    full_name: fullName,
    role: 'admin',
    is_active: true,
    must_change_password: false,
  });

  if (profErr) {
    await supabase.auth.admin.deleteUser(created.user.id);
    throw new Error(`Profile upsert failed: ${profErr.message}`);
  }

  console.log(`Bootstrap complete! Admin ${email} (${created.user.id}) created.`);
} finally {
  rl.close();
}
