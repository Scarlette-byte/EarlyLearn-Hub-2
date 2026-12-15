#!/usr/bin/env node
/**
 * Safe Sample / Test Account Cleanup Script (Dry-Run by Default)
 *
 * Usage (dry-run list only):
 *   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... node scripts/cleanup-sample-accounts.mjs
 *
 * Extra patterns:
 *   node scripts/cleanup-sample-accounts.mjs --extra=juan,dummy
 *
 * Execute deletion (requires explicit --execute AND --ids=... or interactive confirmation):
 *   node scripts/cleanup-sample-accounts.mjs --execute --ids=uuid1,uuid2
 */

import { createClient } from '@supabase/supabase-js';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

if (!url || !serviceKey) {
  console.error('Refused: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const args = process.argv.slice(2);
const executeMode = args.includes('--execute');
const extraArg = args.find((a) => a.startsWith('--extra='));
const idsArg = args.find((a) => a.startsWith('--ids='));
const confirmUrlArg = args.find((a) => a.startsWith('--confirm-url='));

const basePatterns = ['dexter', 'e2e-', 'test', 'sample', 'demo'];
const extraPatterns = extraArg
  ? extraArg
      .replace('--extra=', '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  : [];
const patterns = Array.from(new Set([...basePatterns, ...extraPatterns]));

const allowIds = idsArg
  ? new Set(
      idsArg
        .replace('--ids=', '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    )
  : null;

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

console.log(`\nTarget Supabase Project URL: ${url}`);
console.log(`Mode: ${executeMode ? 'EXECUTE (requires confirmation)' : 'DRY-RUN (read-only)'}`);
console.log(`Patterns: ${patterns.join(', ')}\n`);

const { data: profiles, error: profErr } = await supabase
  .from('profiles')
  .select('id, full_name, email, role, is_active, created_at');

if (profErr) {
  console.error('Failed to query profiles:', profErr.message);
  process.exit(1);
}

const candidates = (profiles || []).filter((p) => {
  if (p.role === 'admin') return false; // Never target admin accounts
  const hay = `${p.full_name || ''} ${p.email || ''}`.toLowerCase();
  return patterns.some((pat) => hay.includes(pat));
});

if (candidates.length === 0) {
  console.log('No candidate sample/test accounts found.');
  process.exit(0);
}

const summaryRows = [];
for (const c of candidates) {
  let cdcName = '-';
  let linkedChildren = [];
  let enrollmentsCount = 0;
  let submissionsCount = 0;
  let classesCount = 0;

  if (c.role === 'teacher') {
    const { data: tRow } = await supabase
      .from('teachers')
      .select('cdc_id, child_development_centers(name)')
      .eq('id', c.id)
      .maybeSingle();
    cdcName = tRow?.child_development_centers?.name || '-';
    const { count: clsCount } = await supabase
      .from('classes')
      .select('id', { count: 'exact', head: true })
      .eq('teacher_id', c.id);
    classesCount = clsCount ?? 0;
  } else if (c.role === 'student') {
    const { data: spRows } = await supabase
      .from('student_parents')
      .select('student_id, students(id, first_name, middle_name, last_name)')
      .eq('parent_id', c.id);
    const sIds = (spRows || []).map((r) => r.student_id).filter(Boolean);
    linkedChildren = (spRows || [])
      .map((r) =>
        r.students
          ? [r.students.first_name, r.students.middle_name, r.students.last_name]
              .filter(Boolean)
              .join(' ')
          : ''
      )
      .filter(Boolean);
    if (sIds.length > 0) {
      const { count: eCount } = await supabase
        .from('enrollments')
        .select('id', { count: 'exact', head: true })
        .in('student_id', sIds);
      const { count: subCount } = await supabase
        .from('submissions')
        .select('id', { count: 'exact', head: true })
        .in('student_id', sIds);
      enrollmentsCount = eCount ?? 0;
      submissionsCount = subCount ?? 0;
    }
  }

  summaryRows.push({
    id: c.id,
    role: c.role,
    full_name: c.full_name,
    email: c.email || '-',
    cdc: cdcName,
    linked_children: linkedChildren.join(', ') || '-',
    counts:
      c.role === 'teacher'
        ? `classes=${classesCount}`
        : `enrollments=${enrollmentsCount}, submissions=${submissionsCount}`,
  });
}

console.table(summaryRows);

if (!executeMode) {
  console.log('\nDry-run complete. No accounts were modified.');
  console.log('To delete specific accounts, re-run with: --execute --ids=<uuid1,uuid2>');
  process.exit(0);
}

// Safety gate: verify intended database URL
const rl = readline.createInterface({ input, output });
try {
  const providedUrl = confirmUrlArg ? confirmUrlArg.replace('--confirm-url=', '').trim() : '';
  if (providedUrl !== url) {
    const typedUrl = (await rl.question(`Type the exact Supabase URL (${url}) to confirm target DB: `)).trim();
    if (typedUrl !== url) {
      console.error('Aborted: Target database URL confirmation did not match.');
      process.exit(1);
    }
  }

  const toDelete = allowIds
    ? summaryRows.filter((r) => allowIds.has(r.id))
    : summaryRows;

  if (toDelete.length === 0) {
    console.log('No matching IDs in allow-list. Exiting.');
    process.exit(0);
  }

  if (!allowIds) {
    const ans = (
      await rl.question(`Permanently delete ALL ${toDelete.length} listed candidate accounts? Type "DELETE" to proceed: `)
    ).trim();
    if (ans !== 'DELETE') {
      console.log('Aborted.');
      process.exit(0);
    }
  }

  for (const target of toDelete) {
    console.log(`Deleting ${target.role} ${target.full_name} (${target.id})...`);
    if (target.role === 'teacher') {
      await supabase.from('eccd_assessments').delete().eq('assessor_id', target.id);
      await supabase.from('materials').delete().eq('teacher_id', target.id);
      await supabase.from('assignments').delete().eq('teacher_id', target.id);
      await supabase.from('announcements').delete().eq('author_id', target.id);
      await supabase.from('classes').delete().eq('teacher_id', target.id);
      await supabase.from('teachers').delete().eq('id', target.id);
    } else {
      const { data: spRows } = await supabase
        .from('student_parents')
        .select('student_id')
        .eq('parent_id', target.id);
      for (const r of spRows || []) {
        const { count: others } = await supabase
          .from('student_parents')
          .select('parent_id', { count: 'exact', head: true })
          .eq('student_id', r.student_id)
          .neq('parent_id', target.id);
        if ((others ?? 0) > 0) {
          await supabase
            .from('student_parents')
            .delete()
            .eq('student_id', r.student_id)
            .eq('parent_id', target.id);
        } else {
          await supabase.from('students').delete().eq('id', r.student_id);
        }
      }
      await supabase.from('parents').delete().eq('id', target.id);
    }
    await supabase.from('notifications').delete().eq('user_id', target.id);
    await supabase.from('consents').delete().eq('parent_id', target.id);
    await supabase.from('profiles').delete().eq('id', target.id);
    await supabase.auth.admin.deleteUser(target.id);
    console.log(`  Done: ${target.id}`);
  }
} finally {
  rl.close();
}
