import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('new work in a delegated chat settles after a clear, because the erased tasks that own the chat stay', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-clear-owners-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const child = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL('../support/cleared-owner-harness.ts', import.meta.url)),
      join(dir, 'pi.sqlite'),
    ],
    { encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' },
  );
  const [cleared, settled] = child.stdout.trim().split('\n');
  assert.deepEqual(JSON.parse(cleared!), { tasks: [{ id: 200 }, { id: 201 }], leaked: { n: 0 } });
  assert.equal(settled, 'settled', `the scheduler never went idle: ${child.stderr}`);
  assert.equal(child.status, 0, child.stderr);
});
