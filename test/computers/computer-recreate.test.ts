import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Execution } from '../../server/execution/execution.ts';
import { ComputerManager } from '../../server/computers/manager.ts';
import { WorkerHostProvider } from '../../server/computers/worker-host.ts';
import {
  ComputerHost,
  ISOLATED_NETWORK,
  validateComputerHost,
} from '../../workers/computer-host.mjs';
import { WorkerAgent } from '../../workers/agent.mjs';
import { createFakePodman } from '../support/fake-podman.ts';
import { fake as stand } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { WorkerMessage } from '../../server/execution/index.ts';

type HostReply = { id: string; imageRecreated?: boolean; home?: string; freshHome?: boolean };
type HostError = { code?: string; definitive?: boolean };

const WS = 'workspace-1';
const HOME = 'a1'.repeat(16);
const labels = (role = 'primary') => ({
  botroomWorkspace: WS,
  botroomComputer: 'computer-one',
  botroomOperation: 'op-one',
  botroomRole: role,
});

function hosts(t: TestContext) {
  const fake = createFakePodman();
  const stateDir = mkdtempSync(join(tmpdir(), 'botroom-recreate-'));
  const make = (egress: boolean) => {
    const computers = new ComputerHost(
      validateComputerHost({
        enabled: true,
        podman: fake.path,
        ...(egress ? { egress: { enabled: true } } : {}),
      })!,
      { stateDir },
    );
    t.after(() => computers.close());
    return (op: string, args: Record<string, unknown> = {}) =>
      computers.handle({
        op,
        timeoutMs: 20_000,
        args: { workspace: WS, ...args },
      }) as Promise<HostReply>;
  };
  return { fake, before: make(false), after: make(true) };
}

test('a computer without a home, or one still running, is refused as before rather than recreated', async (t) => {
  const { fake, before, after } = hosts(t);
  const copy = await before('create', {
    operationId: 'op-one',
    labels: labels('copy'),
    timeoutMs: 60_000,
    checkpointId: null,
  });
  await before('pause', { id: copy.id });
  await assert.rejects(
    after('resume', { id: copy.id, timeoutMs: 60_000, egress: ['example.com'], egressHome: HOME }),
    (error: HostError) => error.code === 'egress_unavailable' && error.definitive === true,
  );
  assert.equal(fake.state().containers[copy.id]!.State.Status, 'exited');

  const running = await before('create', {
    operationId: 'op-two',
    labels: { ...labels(), botroomOperation: 'op-two' },
    timeoutMs: 60_000,
    checkpointId: null,
    home: 'b2'.repeat(16),
  });
  await assert.rejects(
    after('act', { id: running.id, egress: ['example.com'], action: { type: 'screenshot' } }),
    (error: HostError) => error.code === 'egress_unavailable',
  );
  assert.equal(
    fake.state().containers[running.id]!.State.Status,
    'running',
    'a running computer is never replaced under its bot',
  );
});

class Socket extends EventEmitter {
  readyState = 1;
  send(message: string): void;
  send() {}
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close');
  }
  reply(message: unknown) {
    this.emit('message', Buffer.from(JSON.stringify(message)));
  }
}

test(
  'end to end: after the host turns the proxy on, the bot’s next job resumes its computer on the proxy and the coordinator follows the new ID',
  { timeout: 60_000 },
  async (t) => {
    const fake = createFakePodman();
    const root = mkdtempSync(join(tmpdir(), 'botroom-recreate-e2e-'));
    const workspace = join(root, 'scratch');
    mkdirSync(workspace);
    const db = new DatabaseSync(':memory:');
    const execution = new Execution(db);
    const provider = new WorkerHostProvider({ execution });
    const { code } = execution.createEnrollment({ capabilities: ['computer:host'], botIds: ['*'] });
    const identity = execution.enroll({ code, name: 'BuildHost bot computers' });
    const contained = async () => ({ contained: true, form: 'guard', checkedAt: Date.now() });
    const start = async (egress: boolean) => {
      const socket = new Socket();
      const agent = new WorkerAgent(
        {
          coordinatorUrl: 'http://127.0.0.1:9',
          name: 'BuildHost bot computers',
          stateDir: join(root, 'state'),
          workspaces: { scratch: workspace },
          computerHost: {
            enabled: true,
            podman: fake.path,
            ...(egress ? { egress: { enabled: true } } : {}),
          },
        },
        {
          send: (message) => setImmediate(() => socket.reply(message)),
          guard: contained,
          log: { log() {}, error() {} },
        },
      );
      socket.send = (message: string) => {
        setImmediate(() => {
          void agent.handleMessage(JSON.parse(message));
        });
      };
      execution.attach(identity.workerId, socket);
      execution.receive(
        identity.workerId,
        stand<WorkerMessage>({ type: 'hello', version: 1, inventory: await agent.inventory() }),
      );
      return agent;
    };
    const manager = new ComputerManager({
      db,
      provider,
      tickMs: 0,
      config: { enabled: true, budgetMinutes: 100 },
      egressFor: () => ['example.com'],
    });
    let agent = await start(false);
    t.after(async () => {
      await manager.close();
      await agent.close();
      provider.close();
      execution.close();
      db.close();
    });

    const first = await manager.acquire('job-one', { botId: 'bot-one' });
    assert.equal(first.status, 'leased');
    await manager.release(first);
    const [before] = manager.status().computers;
    assert.equal(before!.state, 'paused');
    const stopped = Object.values(fake.state().containers).find(
      (c) => c.Config.Labels.botroomWorkspace === manager.data.workspaceId,
    )!;
    assert.ok(stopped.networks.includes(ISOLATED_NETWORK));
    fake.clearCalls();

    await agent.close();
    agent = await start(true);

    const second = await manager.acquire('job-two', { botId: 'bot-one' });
    assert.equal(
      second.status,
      'leased',
      `the job leases its computer instead of waiting (${second.reason})`,
    );
    const [after] = manager.status().computers;
    assert.equal(after!.id, before!.id, 'the same bot computer, not a new one');
    assert.notEqual(after!.providerId, before!.providerId);
    assert.equal(second.providerId, after!.providerId);
    const shot = await manager.act(second, { type: 'screenshot' });
    assert.equal(shot!.mimeType, 'image/png');
    const bot = Object.values(fake.state().containers).filter(
      (c) => c.Config.Labels.botroomWorkspace === manager.data.workspaceId,
    );
    assert.equal(bot.length, 1);
    assert.ok(bot[0]!.networks[0]!.startsWith('botroom-egress-'));
    assert.ok(bot[0]!.volume!.startsWith('botroom-home-'));
    assert.notEqual(bot[0]!.Id, stopped.Id);
    assert.equal(
      fake.state().containers[stopped.Id],
      undefined,
      'the old container is removed once the new one runs',
    );
    assert.equal(
      bot[0]!.volume,
      stopped.volume,
      'the same home volume, so the bot keeps its files',
    );
    for (const [name, value] of Object.entries(stopped.Config.Labels))
      assert.equal(bot[0]!.Config.Labels[name], value, name);
    const network = bot[0]!.networks[0]!;
    const forwarder = Object.values(fake.state().containers).find(
      (c) => c.Config.Labels.botroomEgressRole === 'forwarder',
    )!;
    assert.ok(
      bot[0]!.Config.Env.includes(
        `HTTPS_PROXY=http://${forwarder.NetworkSettings.Networks[network]!.IPAddress}:3128`,
      ),
    );
    const calls = fake.calls();
    const started = calls.findLastIndex((argv) => argv[0] === 'run');
    const limits = calls.findIndex(
      (argv) => argv[0] === 'exec' && argv.includes('/sys/fs/cgroup/memory.max'),
    );
    assert.ok(started < limits && limits < calls.findIndex((argv) => argv[0] === 'rm'));
    await manager.release(second);
    fake.clearCalls();
    const third = await manager.acquire('job-three', { botId: 'bot-one' });
    assert.equal(third.status, 'leased');
    assert.equal(third.providerId, second.providerId);
    assert.equal(
      fake.calls().some((argv) => argv[0] === 'rm'),
      false,
    );
  },
);

test('D-716: a stopped primary whose image is no longer the host’s current one starts again from the current image with the same home', async (t) => {
  const { fake, before } = hosts(t);
  const first = await before('create', {
    operationId: 'op-one',
    labels: labels(),
    timeoutMs: 60_000,
    checkpointId: null,
    home: HOME,
  });
  await before('pause', { id: first.id });
  const same = await before('resume', { id: first.id, timeoutMs: 60_000 });
  assert.equal(same.id, first.id);
  assert.equal(same.imageRecreated, undefined);
  await before('pause', { id: first.id });
  const oldImage = fake.state().containers[first.id]!.Image;
  const rebuilt = 'e'.repeat(64);
  fake.update((state) => {
    state.images[oldImage]!.RepoTags = [];
    state.images[rebuilt] = {
      Id: rebuilt,
      Labels: {},
      RepoTags: ['localhost/botroom-computer:latest'],
    };
  });
  const next = await before('resume', { id: first.id, timeoutMs: 60_000 });
  assert.equal(next.imageRecreated, true);
  assert.notEqual(next.id, first.id);
  const { containers, volumes } = fake.state();
  assert.equal(containers[first.id], undefined, 'the old container is gone');
  assert.equal(containers[next.id]!.Image, rebuilt);
  assert.equal(containers[next.id]!.State.Status, 'running');
  assert.ok(Object.hasOwn(volumes, `botroom-home-${WS}-${HOME}`), 'the bot’s home is kept');
  const copy = await before('create', {
    operationId: 'op-copy',
    labels: { ...labels('copy'), botroomOperation: 'op-copy' },
    timeoutMs: 60_000,
    checkpointId: null,
  });
  await before('pause', { id: copy.id });
  fake.update((state) => {
    state.images[rebuilt]!.RepoTags = [];
  });
  const kept = await before('resume', { id: copy.id, timeoutMs: 60_000 });
  assert.equal(kept.id, copy.id);
  assert.equal(kept.imageRecreated, undefined);
});

test('D-1282: a stopped primary made before Chrome could use its sandbox starts again in a container that allows it, with the same home', async (t) => {
  const { fake, before } = hosts(t);
  const first = await before('create', {
    operationId: 'op-one',
    labels: labels(),
    timeoutMs: 60_000,
    checkpointId: null,
    home: HOME,
  });
  assert.deepEqual(fake.state().containers[first.id]!.EffectiveCaps, ['CAP_SYS_CHROOT']);
  await before('pause', { id: first.id });
  fake.update((state) => {
    state.containers[first.id]!.EffectiveCaps = null;
  });
  const next = await before('resume', { id: first.id, timeoutMs: 60_000 });
  assert.notEqual(next.id, first.id);
  assert.equal(next.imageRecreated, undefined, 'the image did not change');
  const { containers, volumes } = fake.state();
  assert.equal(containers[first.id], undefined, 'the old container is gone');
  assert.deepEqual(containers[next.id]!.EffectiveCaps, ['CAP_SYS_CHROOT']);
  assert.ok(Object.hasOwn(volumes, `botroom-home-${WS}-${HOME}`), 'the bot’s home is kept');
  await before('pause', { id: next.id });
  assert.equal((await before('resume', { id: next.id, timeoutMs: 60_000 })).id, next.id);
});

test('a stopped protected computer is made again on the home it is given, and the old home volume stays', async (t) => {
  const { fake, before } = hosts(t);
  const own = 'c3'.repeat(16);
  const old = await before('create', {
    labels: labels(),
    timeoutMs: 60_000,
    checkpointId: null,
    home: HOME,
  });
  await assert.rejects(
    before('resume', { id: old.id, timeoutMs: 60_000, home: own }),
    (error: HostError) => error.code === 'computer_home_move_refused' && error.definitive === true,
  );
  await before('pause', { id: old.id });
  const moved = await before('resume', { id: old.id, timeoutMs: 60_000, home: own });
  assert.notEqual(moved.id, old.id);
  assert.equal(moved.home, own);
  assert.equal(moved.freshHome, true);
  assert.equal(fake.state().containers[old.id], undefined);
  await before('pause', { id: moved.id });
  const again = await before('resume', { id: moved.id, timeoutMs: 60_000, home: own });
  assert.equal(again.id, moved.id);
});
