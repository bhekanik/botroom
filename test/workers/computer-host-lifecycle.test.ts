import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ComputerHost, validateComputerHost } from '../../workers/computer-host.mjs';
import { createFakePodman } from '../support/fake-podman.ts';

type Timer = { at: number; run: () => void; unref(): Timer };
const OVERFLOW = 2 ** 31 - 1;

test('a deadline pauses when due or already past, never early when further out than a timer can hold, and a closed host acts on nothing', async (t) => {
  let now = 0;
  let queue: Timer[] = [];
  t.mock.method(globalThis, 'setTimeout', (run: () => void, ms = 0) => {
    const timer: Timer = { at: now + (ms > OVERFLOW ? 1 : ms), run, unref: () => timer };
    queue.push(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', (timer: Timer) => {
    queue = queue.filter((queued) => queued !== timer);
  });
  const settled = () => new Promise((done) => setImmediate(done));
  const advance = async (to: number) => {
    for (let fired = 0; ; fired++) {
      assert.ok(fired < 10, 'a timer longer than the limit fires again at once');
      const next = queue.filter((timer) => timer.at <= to).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      queue = queue.filter((timer) => timer !== next);
      now = next.at;
      next.run();
      await settled();
    }
    now = to;
  };
  const computers = new ComputerHost(
    validateComputerHost({ enabled: true, podman: createFakePodman().path })!,
    { stateDir: mkdtempSync(join(tmpdir(), 'botroom-lifecycle-')), now: () => now },
  );
  t.after(() => computers.close());
  const paused: unknown[] = [];
  computers.pause = async ({ id, workspace }) => {
    paused.push([id, workspace, now]);
    return { paused: true };
  };

  const month = 30 * 24 * 3600 * 1000;
  computers.schedule('far', { workspace: 'ws', at: month });
  await advance(month - 1);
  assert.deepEqual(paused, []);
  await advance(month);
  assert.deepEqual(paused.splice(0), [['far', 'ws', month]]);

  computers.schedule('past', { workspace: 'ws', at: month - 4000 });
  await advance(month);
  assert.deepEqual(
    paused.splice(0),
    [['past', 'ws', month]],
    'it passed while the worker was down',
  );

  computers.schedule('closed', { workspace: 'ws', at: month });
  const due = [...queue];
  assert.equal(due.length, 1);
  computers.close();
  for (const timer of due) timer.run();
  await settled();
  assert.deepEqual(paused, [], 'not even a deadline already due when it closed');
});
