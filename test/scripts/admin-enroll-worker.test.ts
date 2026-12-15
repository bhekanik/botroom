import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { Execution } from '../../server/execution/execution.ts';

const exec = promisify(execFile);
const script = new URL('../../scripts/admin/enroll-worker.mjs', import.meta.url).pathname;

test('an admin enrolment code lasts the hours asked for, not the app’s 10 minutes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-enroll-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const before = Date.now();
  const { stdout } = await exec(process.execPath, [
    script,
    '--data-dir',
    dir,
    '--name',
    'Workbox bot computers',
    '--capabilities',
    'computer:host',
    '--hours',
    '48',
  ]);
  const code = /code: (\S+)/.exec(stdout)![1]!;
  assert.match(stdout, /expires \d{4}-\d{2}-\d{2}T.* \(48 hours\)/);

  const db = new DatabaseSync(join(dir, 'app.sqlite'));
  t.after(() => db.close());
  const later = new Execution(db, { now: () => before + 47 * 60 * 60_000 });
  t.after(() => later.close());
  const { workerId } = later.enroll({ code, name: 'Workbox bot computers' });
  assert.deepEqual(
    JSON.parse(
      (
        db.prepare('SELECT capabilities FROM execution_workers WHERE id=?').get(workerId) as {
          capabilities: string;
        }
      ).capabilities,
    ),
    ['computer:host'],
  );
  assert.equal(later.access.account(workerId), 'owner');

  await assert.rejects(
    exec(process.execPath, [
      script,
      '--data-dir',
      dir,
      '--name',
      'X',
      '--capabilities',
      'computer:host',
      '--hours',
      '200',
    ]),
    /1 to 168/,
  );
});
