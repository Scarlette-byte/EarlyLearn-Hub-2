import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { NEWMAN_TAG, assertSafeTestTarget } from './seed.js';

async function main() {
  const { root, testUrl, serviceKey } = assertSafeTestTarget({ requireServiceRole: true });
  const adminClient = createClient(testUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 1. Delete tagged curricula (cascades topics, topic_skills, curriculum_guide_assignments)
  await adminClient.from('curricula').delete().ilike('title', `${NEWMAN_TAG}%`);

  // 2. Delete tagged announcements & assignments
  await adminClient.from('announcements').delete().ilike('title', `${NEWMAN_TAG}%`);
  await adminClient.from('assignments').delete().ilike('title', `${NEWMAN_TAG}%`);

  // 3. Delete tagged students (including pending children created by Newman tests)
  await adminClient.from('students').delete().ilike('first_name', `${NEWMAN_TAG}%`);

  // 4. Delete tagged classes & CDC
  await adminClient.from('classes').delete().ilike('name', `${NEWMAN_TAG}%`);
  await adminClient.from('child_development_centers').delete().ilike('name', `${NEWMAN_TAG}%`);

  // 5. Remove tagged test auth users (`newman-test-*@earlylearn.test`) and their profiles/teacher/parent rows
  const { data: listed } = await adminClient.auth.admin.listUsers({ perPage: 1000 });
  const taggedUsers = (listed?.users || []).filter((u) => {
    const email = String(u.email || '').toLowerCase();
    const tag = String(u.user_metadata?.test_tag || '');
    return (email.startsWith('newman-test-') && email.endsWith('@earlylearn.test')) || tag === NEWMAN_TAG;
  });

  for (const u of taggedUsers) {
    await adminClient.from('notifications').delete().eq('user_id', u.id);
    await adminClient.from('email_outbox').delete().eq('user_id', u.id);
    await adminClient.from('teachers').delete().eq('id', u.id);
    await adminClient.from('parents').delete().eq('id', u.id);
    await adminClient.from('profiles').delete().eq('id', u.id);
    await adminClient.auth.admin.deleteUser(u.id);
  }

  // 6. Remove git-ignored Newman runtime env file
  const runtimeEnv = path.join(root, 'tests', 'api', 'newman.env.json');
  if (fs.existsSync(runtimeEnv)) {
    fs.unlinkSync(runtimeEnv);
  }

  console.log(`TEST cleanup complete (removed ${taggedUsers.length} tagged test user(s) and ${NEWMAN_TAG} rows).`);
}

main().catch((err) => {
  console.error('TEST cleanup failed:', err.message);
  process.exit(1);
});
