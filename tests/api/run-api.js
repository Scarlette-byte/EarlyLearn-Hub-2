import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { assertSafeTestTarget } from './seed.js';

function main() {
  const { root } = assertSafeTestTarget({ requireServiceRole: false });
  const envFile = path.join(root, 'tests', 'api', 'newman.env.json');
  const collectionFile = path.join(root, 'tests', 'api', 'earlylearn.postman_collection.json');
  const reportDir = path.join(root, 'tests', 'api', 'reports');

  if (!fs.existsSync(envFile)) {
    throw new Error('Missing `tests/api/newman.env.json`. Run `npm run test:seed` against your TEST project first.');
  }

  fs.mkdirSync(reportDir, { recursive: true });
  const junitReport = path.join(reportDir, 'newman-junit.xml');

  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  execFileSync(
    npxCmd,
    [
      'newman',
      'run',
      collectionFile,
      '-e',
      envFile,
      '--reporters',
      'cli,junit',
      '--reporter-junit-export',
      junitReport,
    ],
    { stdio: 'inherit', cwd: root, shell: process.platform === 'win32' }
  );
}

try {
  main();
} catch (err) {
  console.error('Newman API run aborted:', err.message);
  process.exit(1);
}
