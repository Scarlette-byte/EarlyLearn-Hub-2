import fs from 'node:fs';
import path from 'node:path';
import { execSync, execFileSync } from 'node:child_process';
import { parseEnvFile } from './seed.js';

function parseShellEnvLines(raw) {
  const out = {};
  for (const line of String(raw || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes('=')) continue;
    const idx = trimmed.indexOf('=');
    const key = trimmed.slice(0, idx).trim();
    let val = trimmed.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function main() {
  const root = process.cwd();
  const prodEnv = parseEnvFile(path.join(root, '.env'));

  // 1. Check Docker daemon availability
  try {
    execSync('docker info --format "{{.ServerVersion}}"', { stdio: 'pipe' });
  } catch {
    console.error(
      '\nDocker Desktop is not running.\n' +
        'Start Docker Desktop once, then re-run `npm run test:local` (no cloud Supabase project or keys needed).\n'
    );
    process.exit(1);
  }

  // 2. Write git-ignored `supabase/.env` so local Edge Functions keep email sending disabled
  const supaEnvPath = path.join(root, 'supabase', '.env');
  if (!fs.existsSync(supaEnvPath)) {
    fs.writeFileSync(
      supaEnvPath,
      [
        '# Auto-generated local Edge Runtime env for TEST (git-ignored)',
        'EMAIL_NOTIFICATIONS_ENABLED=false',
        'EMAIL_SIGNING_SECRET=local-test-signing-secret',
        'EMAIL_WEBHOOK_SECRET=local-test-email-webhook-secret',
        'BREVO_WEBHOOK_SECRET=local-test-brevo-webhook-secret',
        '',
      ].join('\n'),
      'utf8'
    );
  }

  // 3. Prepare git-ignored `--workdir` mirror (`supabase/.local-workdir`) with a `000_` pre-001 compatibility
  //    shim (legacy `cdcs.barangay` column assumed by 006) without touching applied migrations 001..043.
  const localWorkdir = path.join(root, 'supabase', '.local-workdir');
  const localSupaDir = path.join(localWorkdir, 'supabase');
  fs.rmSync(localSupaDir, { recursive: true, force: true });
  fs.mkdirSync(localSupaDir, { recursive: true });
  fs.copyFileSync(path.join(root, 'supabase', 'config.toml'), path.join(localSupaDir, 'config.toml'));
  fs.copyFileSync(supaEnvPath, path.join(localSupaDir, '.env'));
  fs.cpSync(path.join(root, 'supabase', 'functions'), path.join(localSupaDir, 'functions'), { recursive: true });
  fs.cpSync(path.join(root, 'supabase', 'migrations'), path.join(localSupaDir, 'migrations'), { recursive: true });

  fs.writeFileSync(
    path.join(localSupaDir, 'migrations', '000_local_pre_existing_schema.sql'),
    [
      '-- Local Docker bootstrap only (never applied to prod): pre-001 legacy table compatibility',
      'CREATE TABLE IF NOT EXISTS public.cdcs (',
      '  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),',
      '  barangay text,',
      '  name text NOT NULL,',
      '  created_at timestamptz NOT NULL DEFAULT now()',
      ');',
      'CREATE TABLE IF NOT EXISTS public.categories (',
      '  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),',
      "  icon text NOT NULL DEFAULT 'book',",
      '  name text NOT NULL,',
      '  created_at timestamptz NOT NULL DEFAULT now()',
      ');',
      'CREATE TABLE IF NOT EXISTS public.materials (',
      '  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),',
      '  category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,',
      '  type text,',
      '  title text NOT NULL,',
      '  description text,',
      '  content_url text,',
      '  content_text text,',
      '  file_url text,',
      '  mime_type text,',
      "  status text NOT NULL DEFAULT 'pending',",
      '  created_by uuid,',
      '  created_at timestamptz NOT NULL DEFAULT now()',
      ');',
      'CREATE TABLE IF NOT EXISTS public.submissions (',
      '  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),',
      '  material_id uuid REFERENCES public.materials(id) ON DELETE CASCADE,',
      '  submitted_by uuid,',
      '  notes text,',
      "  status text NOT NULL DEFAULT 'submitted',",
      '  score numeric(6, 2),',
      '  feedback text,',
      '  submitted_at timestamptz NOT NULL DEFAULT now(),',
      '  reviewed_at timestamptz',
      ');',
      'CREATE TABLE IF NOT EXISTS public.profiles (',
      '  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,',
      '  full_name text,',
      '  email text,',
      '  barangay text,',
      '  cdc_name text,',
      '  contact_number text,',
      '  phone_number text,',
      '  is_active boolean NOT NULL DEFAULT true,',
      '  created_at timestamptz NOT NULL DEFAULT now(),',
      '  updated_at timestamptz NOT NULL DEFAULT now()',
      ');',
      '',
    ].join('\n'),
    'utf8'
  );

  // 4. Start local Supabase stack in Docker (`http://127.0.0.1:54321`)
  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const execOpts = { stdio: 'inherit', cwd: root, shell: process.platform === 'win32' };
  console.log('Starting local Supabase (Docker) and applying migrations 000..046...');
  execFileSync(npxCmd, ['supabase', '--workdir', localWorkdir, 'start'], execOpts);

  // 5. Read ephemeral local API URL & keys from `supabase status -o env`
  const rawStatus = execFileSync(npxCmd, ['supabase', '--workdir', localWorkdir, 'status', '-o', 'env'], {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const localVars = parseShellEnvLines(rawStatus);

  const apiUrl = String(localVars.API_URL || '').trim().replace(/\/+$/, '');
  const anonKey = String(localVars.ANON_KEY || localVars.PUBLISHABLE_KEY || '').trim();
  const serviceKey = String(localVars.SERVICE_ROLE_KEY || localVars.SECRET_KEY || '').trim();
  const dbUrl = String(localVars.DB_URL || '').trim();

  if (!apiUrl || !anonKey || !serviceKey) {
    throw new Error('Could not read API_URL / ANON_KEY / SERVICE_ROLE_KEY from `supabase status -o env`.');
  }

  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(apiUrl)) {
    throw new Error(`SAFETY ABORT: Expected localhost URL from local Supabase, got: ${apiUrl}`);
  }

  const prodUrl = String(prodEnv.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  if (prodUrl && apiUrl.toLowerCase() === prodUrl.toLowerCase()) {
    throw new Error('SAFETY ABORT: Local URL unexpectedly matches `.env` VITE_SUPABASE_URL.');
  }

  // 5. Write git-ignored `.env.test` automatically (zero manual key copy-paste!)
  const envTestContent = [
    '# Auto-generated by `tests/api/setup-local.js` for Local Supabase TEST stack (git-ignored)',
    'TEST_RUN_ALLOW=test',
    `TEST_SUPABASE_URL=${apiUrl}`,
    `TEST_SUPABASE_ANON_KEY=${anonKey}`,
    `TEST_SUPABASE_SERVICE_ROLE_KEY=${serviceKey}`,
    dbUrl ? `TEST_SUPABASE_DB_URL=${dbUrl}` : '',
    'EMAIL_NOTIFICATIONS_ENABLED=false',
    '',
  ]
    .filter(Boolean)
    .join('\n');

  fs.writeFileSync(path.join(root, '.env.test'), envTestContent, 'utf8');
  console.log(`Generated git-ignored .env.test pointing to local Supabase (${apiUrl}).`);
}

main();
