import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cachedProbe } from '../../workers/agent/inventory.ts';
import { executable } from '../../workers/agent/paths.ts';
import { fake } from '../support/fake.ts';
import type { WorkerAgent } from '../../workers/agent.ts';
import type { CachedProbe } from '../../workers/agent/state.ts';

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>((done) => (resolve = done));
  return { promise, resolve };
}

const expire = (agent: WorkerAgent, key: string) => {
  (agent.probes.get(key) as CachedProbe).expires = 0;
};

test(
  'the first probe is awaited, so the first hello carries real accounts',
  { timeout: 2000 },
  async () => {
    const agent = fake<WorkerAgent>({ probes: new Map() });
    const slow = deferred<string[]>();
    let settled = false;
    const answer = cachedProbe(agent, 'connector:gog', () => slow.promise).then((value) => {
      settled = true;
      return value;
    });
    await new Promise((done) => setImmediate(done));
    assert.equal(settled, false);
    slow.resolve(['a@example.com']);
    assert.deepEqual(await answer, ['a@example.com']);
  },
);

test(
  'an expired probe answers with its last value at once and refreshes once in the background',
  { timeout: 2000 },
  async () => {
    const agent = fake<WorkerAgent>({ probes: new Map() });
    let runs = 0;
    const refresh = deferred<string[]>();
    const probe = () => (++runs === 1 ? ['old@example.com'] : refresh.promise);
    assert.deepEqual(await cachedProbe(agent, 'connector:gog', probe), ['old@example.com']);

    expire(agent, 'connector:gog');
    assert.deepEqual(await cachedProbe(agent, 'connector:gog', probe), ['old@example.com']);
    assert.deepEqual(await cachedProbe(agent, 'connector:gog', probe), ['old@example.com']);
    assert.equal(runs, 2);

    refresh.resolve(['new@example.com']);
    await (agent.probes.get('connector:gog') as CachedProbe).promise;
    assert.deepEqual(await cachedProbe(agent, 'connector:gog', probe), ['new@example.com']);
    assert.equal(runs, 2);
  },
);

test(
  'a refresh that fails replaces the last value with false, as a failed first probe does',
  { timeout: 2000 },
  async () => {
    const agent = fake<WorkerAgent>({ probes: new Map() });
    let runs = 0;
    const probe = () => {
      if (++runs === 1) return ['old@example.com'];
      throw new Error('gog: not signed in');
    };
    await cachedProbe(agent, 'connector:gog', probe);
    expire(agent, 'connector:gog');
    assert.deepEqual(await cachedProbe(agent, 'connector:gog', probe), ['old@example.com']);
    await (agent.probes.get('connector:gog') as CachedProbe).promise;
    assert.equal(await cachedProbe(agent, 'connector:gog', probe), false);
  },
);

test('executable preserves multi-call symlink names like mise shims while resolving same-name symlinks', (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'botroom-exec-path-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'mise');
  writeFileSync(target, '#!/bin/sh\necho ok\n');
  chmodSync(target, 0o755);
  const shim = join(dir, 'claude');
  symlinkSync(target, shim);
  assert.equal(executable(shim), shim);
  const sameName = join(dir, 'sub');
  symlinkSync(target, `${sameName}-mise`);
  assert.equal(executable(`${sameName}-mise`), `${sameName}-mise`);
  const plain = join(dir, 'real-tool');
  writeFileSync(plain, '#!/bin/sh\necho ok\n');
  chmodSync(plain, 0o755);
  assert.equal(executable(plain), plain);
});
