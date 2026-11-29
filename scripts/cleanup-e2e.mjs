import { createClient } from '@supabase/supabase-js';
import { assertStagingEnv } from './seed-e2e.mjs';

async function main() {
  const { testEnv } = assertStagingEnv();
  const supabase = createClient(testEnv.VITE_SUPABASE_URL, testEnv.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: list } = await supabase.auth.admin.listUsers({ perPage: 1000 });
  const e2eUsers = (list?.users || []).filter((u) =>
    u.email?.toLowerCase().startsWith('e2e-') && u.email?.toLowerCase().endsWith('@earlylearn.test')
  );

  for (const u of e2eUsers) {
    await supabase.from('teachers').delete().eq('id', u.id);
    await supabase.from('profiles').delete().eq('id', u.id);
    await supabase.auth.admin.deleteUser(u.id);
  }

  console.log(`E2E staging cleanup complete (removed ${e2eUsers.length} E2E- accounts).`);
}

main().catch((err) => {
  console.error('Cleanup failed:', err.message);
  process.exit(1);
});
