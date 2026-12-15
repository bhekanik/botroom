import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkerAgent } from '../../workers/agent.mjs';
import { assertGuard } from '../../workers/computer-guard.ts';
import { BASE_IMAGE_ID, createFakePodman } from '../support/fake-podman.ts';
import type { TestContext } from 'node:test';

const WS = 'workspace-1';
const labels = {
  botroomWorkspace: WS,
  botroomComputer: 'computer one',
  botroomOperation: 'op',
  botroomRole: 'primary',
};
const CONTAIN = { 'org.botroom.contain': '1' };

function agentFor(fake: ReturnType<typeof createFakePodman>, root: string) {
  const scratch = join(root, 'scratch');
  mkdirSync(scratch, { recursive: true });
  return new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:9',
      name: 'workbox',
      stateDir: join(root, 'state'),
      workspaces: { scratch },
      computerHost: { enabled: true, podman: fake.path },
    },
    {
      send: () => {},
      guard: (computers) => assertGuard(computers, { targets: ['127.0.0.1'] }),
      log: { log() {}, error() {} },
    },
  );
}

async function worker(t: TestContext, { contain = true } = {}) {
  const fake = createFakePodman();
  if (contain)
    fake.update((state) => {
      state.images[BASE_IMAGE_ID]!.Labels = { ...CONTAIN };
    });
  const root = mkdtempSync(join(tmpdir(), 'botroom-contain-worker-'));
  const open = () => {
    const agent = agentFor(fake, root);
    t.after(() => agent.close());
    return {
      agent,
      call: (op: string, args: Record<string, unknown> = {}) =>
        agent.computers!.handle({
          op,
          timeoutMs: 20_000,
          args: { workspace: WS, ...args },
        }) as Promise<Record<string, unknown>>,
    };
  };
  const first = open();
  const { id } = (await first.call('create', { operationId: 'op', labels, timeoutMs: null })) as {
    id: string;
  };
  return { fake, root, id, open, ...first };
}

const runs = (fake: ReturnType<typeof createFakePodman>) =>
  (fake.state() as { containRuns?: string[] }).containRuns ?? [];

test('the desktop’s processes at ready are the baseline, and containment hands exactly that baseline to the computer (D-1091)', async (t) => {
  const { fake, call, id } = await worker(t);
  await call('validate', { id });
  fake.update((state) => {
    state.baseline = '1 100\n7 120\n9 130\n11 140\n';
  });
  await call('validate', { id });
  assert.deepEqual(await call('contain', { id }), { contained: true, killed: 2, reloaded: 1 });
  assert.deepEqual(runs(fake), ['1 100\n7 120\n9 130\n']);
});

test('a baseline survives a worker restart, and a computer that started again gets a new one (D-1091)', async (t) => {
  const { fake, root, id, open, call, agent } = await worker(t);
  await call('validate', { id });
  await agent.close();
  const again = open();
  assert.equal((await again.call('contain', { id })).contained, true);
  assert.match(readFileSync(join(root, 'state', 'computer-baselines.json'), 'utf8'), /1 100/);
  fake.update((state) => {
    const container = Object.values(state.containers)[0] as { State: { StartedAt: string } };
    container.State.StartedAt = new Date(Date.now() - 500).toISOString();
    state.baseline = '1 500\n7 520\n9 530\n';
  });
  await assert.rejects(again.call('contain', { id }), { code: 'containment_baseline_missing' });
  await again.call('validate', { id });
  await again.call('contain', { id });
  assert.equal(runs(fake).at(-1), '1 500\n7 520\n9 530\n');
});

test('a computer already running for a while when the host first sees it gets no baseline, so the bot’s own processes are never taken as the desktop (D-1091)', async (t) => {
  const { fake, call, id } = await worker(t);
  fake.update((state) => {
    const container = Object.values(state.containers)[0] as { State: { StartedAt: string } };
    container.State.StartedAt = new Date(Date.now() - 3_600_000).toISOString();
  });
  await call('validate', { id });
  await assert.rejects(call('contain', { id }), { code: 'containment_baseline_missing' });
});

test('containment refuses, and says why, when the image lacks it, the baseline is missing, or the computer cannot confirm it (D-1091)', async (t) => {
  const old = await worker(t, { contain: false });
  await old.call('validate', { id: old.id });
  await assert.rejects(old.call('contain', { id: old.id }), { code: 'contain_update_required' });
  assert.deepEqual(runs(old.fake), []);

  const { fake, call, id } = await worker(t);
  await assert.rejects(call('contain', { id }), { code: 'containment_baseline_missing' });
  assert.deepEqual(runs(fake), [], 'no baseline, so nothing ran');
  await call('validate', { id });
  for (const [code, want] of [
    [3, 'containment_survivors'],
    [4, 'containment_reload_failed'],
    [1, 'containment_failed'],
  ] as const) {
    fake.update((state) => {
      state.contain = { code, out: 'contained killed=2 reloaded=1\n' };
    });
    await assert.rejects(call('contain', { id }), { code: want });
  }
  fake.update((state) => {
    state.contain = { code: 0, out: 'something else\n' };
  });
  await assert.rejects(call('contain', { id }), { code: 'containment_failed' });
});

test('a Chrome restart is reported once, with how long ago it happened, on the next step after it (D-1090)', async (t) => {
  const { fake, call, id } = await worker(t);
  const step = () => call('act', { id, action: { type: 'press', keys: ['enter'] } });
  assert.deepEqual(await step(), { ok: true }, 'the first look at a computer reports nothing');
  fake.update((state) => {
    state.restarts = [1700000040];
  });
  assert.deepEqual(await step(), { ok: true, browserRestarts: { count: 1, agoMs: [60_000] } });
  assert.deepEqual(await step(), { ok: true }, 'the same restart is not reported twice');
  fake.update((state) => {
    state.restarts = [1700000040, 1700000090, 1700000095];
  });
  assert.deepEqual(await step(), {
    ok: true,
    browserRestarts: { count: 2, agoMs: [10_000, 5000] },
  });
  fake.update((state) => {
    state.restarts = [];
  });
  assert.deepEqual(await step(), { ok: true }, 'a computer that started again counts from zero');
});
