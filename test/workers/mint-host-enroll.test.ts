import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { mintHostEnrollment } from '../../scripts/mint-host-enroll.ts';

test('mintHostEnrollment creates a usable owner computer:host code and skips when one is already enrolled', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-mint-enroll-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new Store(join(dir, 'app.sqlite'));
  const execution = new Execution(store.db);
  t.after(() => {
    execution.close();
    store.close();
  });

  const startedAt = Date.now();
  const first = mintHostEnrollment(dir, { now: () => startedAt });
  assert.equal(first.minted, true);
  assert.ok(first.code && first.code.length >= 24);

  const row = store.db.prepare('SELECT expires FROM execution_enrollments').get() as
    | { expires: number }
    | undefined;
  assert.ok(
    row && row.expires >= startedAt + 60 * 60_000,
    'default TTL must survive long image builds',
  );

  const enrolled = execution.enroll({ code: first.code, name: 'VPS bot computers' });
  assert.ok(enrolled.workerId);
  const worker = execution.workers().find((w) => w.id === enrolled.workerId);
  assert.ok(worker?.capabilities.includes('computer:host'));
  assert.equal(execution.access.account(enrolled.workerId), 'owner');
  assert.equal(execution.access.level(enrolled.workerId), 'off');

  const second = mintHostEnrollment(dir);
  assert.equal(second.minted, false);
  assert.equal(second.code, null);
});
