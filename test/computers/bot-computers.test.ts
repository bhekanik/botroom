import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { Cloud } from '../../server/computers/cloud.ts';
import { Costs } from '../../server/spend/costs.ts';
import { Execution } from '../../server/execution/execution.ts';
import { ComputerManager, homeOf } from '../../server/computers/manager.ts';
import { WorkerHostProvider } from '../../server/computers/worker-host.ts';
import { ComputerHost, validateComputerHost } from '../../workers/computer-host.mjs';
import { WorkerAgent } from '../../workers/agent.mjs';
import { assertGuard } from '../../workers/computer-guard.ts';
import { createFakePodman } from '../support/fake-podman.ts';
import { fake as stand } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { ComputerProvider, ComputerRecord, LeaseGrant } from '../../server/computers/index.ts';
import type { ProviderStartOptions } from '../../server/computers/provider.ts';
import type { HomeDelete } from '../../server/computers/records.ts';
import type { WorkerMessage } from '../../server/execution/index.ts';

const WS = 'workspace-1';

type Host = { id: string; name?: string; online: boolean; running: number; max: number };
type MemoryInfo = {
  id: string;
  state: string;
  labels?: ProviderStartOptions['labels'];
  hostId?: string | null;
  home?: string | null;
  removed?: boolean;
};
type FakeProvider = ComputerProvider & {
  calls: [op: string, args: unknown][];
  states: Map<string | null, MemoryInfo>;
  resumeError: string | null;
};
type CloudLease = LeaseGrant & { jobId: string };
type HostReply = {
  id: string;
  state: string;
  home: string;
  freshHome?: boolean;
  imageRecreated?: boolean;
  exitCode: number;
  largest: { path: string; bytes: number }[];
  running: number;
  maxRunning: number;
  memoryFreeMb: number;
  cpus: number;
  load1: number;
  removed: number;
};
type HostError = { code?: string; reason?: string; definitive?: boolean; status?: number };

function fakeProvider({ hosts = null }: { hosts?: Host[] | null } = {}) {
  const states = new Map<string | null, MemoryInfo>();
  const calls: [op: string, args: unknown][] = [];
  let seq = 0;
  const provider = {
    calls,
    states,
    async list() {
      return [...states.values()].filter((info) => !info.removed);
    },
    async create(options: ProviderStartOptions) {
      calls.push(['create', options]);
      const id = `${options.hostId ?? 'e2b'}/vm-${seq++}`;
      const info = {
        id,
        state: 'running',
        labels: options.labels,
        hostId: options.hostId ?? null,
        home: options.home ?? undefined,
      };
      states.set(id, info);
      return info;
    },
    async inspect(id: string | null) {
      const info = states.get(id);
      if (hosts && info?.hostId && !hosts.find((h) => h.id === info.hostId)?.online)
        throw Object.assign(new Error('computer_host_unavailable'), {
          code: 'computer_host_unavailable',
          definitive: true,
        });
      return info;
    },
    async validate() {},
    async setTimeout() {},
    resumeError: null,
    async resume(id: string | null) {
      calls.push(['resume', id]);
      if (provider.resumeError)
        throw Object.assign(new Error(provider.resumeError), {
          code: provider.resumeError,
          definitive: true,
        });
      states.get(id)!.state = 'running';
      return states.get(id);
    },
    async pause(id: string | null) {
      states.get(id)!.state = 'paused';
    },
    async snapshot() {
      return { id: `snap-${seq++}` };
    },
    async act() {
      return { ok: true };
    },
    startsPersonDesktop() {
      return true;
    },
  } as unknown as FakeProvider;
  if (hosts) {
    provider.place = (async () => {
      const skipped = [];
      for (const host of hosts) {
        if (!host.online) {
          skipped.push({ hostId: host.id, name: host.name, reason: 'offline' });
          continue;
        }
        if (host.running >= host.max) {
          skipped.push({
            hostId: host.id,
            name: host.name,
            reason: 'full',
            running: host.running,
            maxRunning: host.max,
          });
          continue;
        }
        return { hostId: host.id, skipped };
      }
      throw Object.assign(new Error('computer_hosts_full'), {
        code: 'computer_hosts_full',
        definitive: true,
        reason: 'Every computer host that’s on is busy. It starts when one frees up.',
      });
    }) as ComputerProvider['place'];
    provider.removeHome = async (entry) => {
      calls.push(['removeHome', entry]);
      const host = hosts.find((h) => h.id === entry.hostId);
      if (!host?.online)
        throw Object.assign(new Error('computer_host_unavailable'), {
          code: 'computer_host_unavailable',
          definitive: true,
        });
      for (const info of states.values())
        if (info.home === entry.home && info.hostId === entry.hostId) info.removed = true;
    };
  }
  return provider;
}

function cloudFixture(
  t: TestContext,
  {
    hosts,
    owners = {},
    clock,
  }: { hosts?: Host[]; owners?: Record<string, string>; clock?: () => number } = {},
) {
  const store = new Store(':memory:');
  const a = store.createBot({ name: 'Ada', instructions: 'Test', provider: 'test', model: 'test' });
  const b = store.createBot({ name: 'Bea', instructions: 'Test', provider: 'test', model: 'test' });
  store.addChat('chat-a', a.id, 'A');
  store.addChat('chat-a2', a.id, 'A again');
  store.addChat('chat-b', b.id, 'B');
  store.addChat('delegated', b.id, 'Delegated', 'chat-a');
  const provider = fakeProvider({ hosts });
  const open = () => {
    const cloud = new Cloud(store, {
      provider,
      config: {
        enabled: true,
        apiKey: 'test-only-not-real',
        budgetMinutes: 600,
        allowedBots: [a.id, b.id],
      },
    });
    if (clock) cloud.manager.now = clock;
    cloud.ownerOf = (botId) => owners[botId] ?? 'owner';
    return cloud;
  };
  let cloud = open();
  t.after(async () => {
    await cloud.close();
    store.close();
  });
  const computerOf = (jobId: string) =>
    cloud.manager.status().computers.find((c) => c.lease?.jobId === jobId)!;
  return {
    store,
    get cloud() {
      return cloud;
    },
    provider,
    a,
    b,
    computerOf,
    restart: async () => {
      await cloud.close();
      cloud = open();
    },
  };
}

test('each bot gets its own computer and home, delegated or not; one bot never gets another bot’s', async (t) => {
  const f = cloudFixture(t);
  const leaseA = (await f.cloud.acquire({ chatId: 'chat-a', requestId: 'one' })) as CloudLease;
  const leaseB = (await f.cloud.acquire({ chatId: 'chat-b', requestId: 'one' })) as CloudLease;
  assert.equal(leaseA.status, 'leased');
  assert.equal(leaseB.status, 'leased');
  assert.notEqual(leaseA.providerId, leaseB.providerId);
  assert.equal(f.computerOf(leaseA.jobId).botId, f.a.id);
  assert.equal(f.computerOf(leaseB.jobId).botId, f.b.id);
  const [createA] = f.provider.calls
    .filter(([op]) => op === 'create')
    .map(([, options]) => options as ProviderStartOptions);
  assert.equal(createA!.home, undefined);
  assert.notEqual(homeOf(WS, f.a.id), homeOf(WS, f.b.id));
  assert.match(homeOf(WS, f.a.id), /^[0-9a-f]{32}$/);
  assert.deepEqual(
    f.cloud.status('chat-a').computers.map((c) => c.botId),
    [f.a.id],
  );
  const file = { name: 'report.bin', bytes: Buffer.from('a report'), hash: 'synthetic' };
  f.provider.readFile = async (id) => {
    assert.equal(id, leaseA.providerId);
    return file;
  };
  assert.deepEqual(
    await f.cloud.readFile({
      jobId: leaseA.jobId,
      chatId: 'chat-a',
      account: 'owner',
      path: 'report.bin',
    }),
    file,
  );
  await assert.rejects(
    async () =>
      f.cloud.readFile({
        jobId: leaseA.jobId,
        chatId: 'chat-b',
        account: 'owner',
        path: 'report.bin',
      }),
    /not in this conversation/,
  );
  await assert.rejects(
    async () =>
      f.cloud.readFile({
        jobId: leaseA.jobId,
        chatId: 'chat-a',
        account: 'account:other',
        path: 'report.bin',
      }),
    /another account/,
  );
  await f.cloud.release({ jobId: leaseA.jobId, chatId: 'chat-a' });
  await assert.rejects(
    async () =>
      f.cloud.readFile({
        jobId: leaseA.jobId,
        chatId: 'chat-a',
        account: 'owner',
        path: 'report.bin',
      }),
    /stale_lease/,
  );
  const createsBeforeResume = f.provider.calls.filter(([op]) => op === 'create');
  assert.equal(
    createsBeforeResume.filter(([, options]) => (options as ProviderStartOptions).botId === f.a.id)
      .length,
    1,
  );
  const callsBeforeResume = f.provider.calls.length;
  const second = (await f.cloud.acquire({ chatId: 'chat-a2', requestId: 'two' })) as CloudLease;
  assert.equal(second.status, 'leased');
  assert.equal(second.providerId, leaseA.providerId);
  assert.deepEqual(
    f.provider.calls.filter(([op]) => op === 'create'),
    createsBeforeResume,
  );
  assert.deepEqual(f.provider.calls.slice(callsBeforeResume), [['resume', leaseA.providerId]]);
  await f.cloud.release({ jobId: second.jobId, chatId: 'chat-a2' });
  await f.cloud.release({ jobId: leaseB.jobId, chatId: 'chat-b' });
  const delegated = (await f.cloud.acquire({
    chatId: 'delegated',
    requestId: 'work',
  })) as CloudLease;
  assert.equal(delegated.providerId, leaseB.providerId, 'a delegated bot uses its own computer');
});

test('a bot computer paused by a host restart is repaired, not stuck in an error', async (t) => {
  const f = cloudFixture(t);
  const lease = (await f.cloud.acquire({ chatId: 'chat-a', requestId: 'one' })) as CloudLease;
  const c = f.computerOf(lease.jobId);
  await f.cloud.release({ chatId: 'chat-a', jobId: lease.jobId });
  f.provider.states.get(c.providerId)!.state = 'paused';
  const row = f.cloud.manager.data.computers.find((x) => x.id === c.id)!;
  row.state = 'error';
  row.problem = 'pause_unconfirmed';
  row.providerState = 'paused';
  row.lease = null;
  f.cloud.manager.save();
  await f.cloud.manager.reconcile();
  const after = f.cloud.manager.data.computers.find((x) => x.id === c.id)!;
  assert.equal(after.state, 'paused');
  assert.equal(
    after.problem,
    null,
    'the stale pause note is cleared once the host confirms paused',
  );
  assert.equal(f.cloud.status('chat-a').computers[0]!.state, 'paused');
});

test('two acquires at once for one bot start one computer; the other waits rather than sharing it', async (t) => {
  const f = cloudFixture(t);
  const [one, two] = await Promise.all([
    f.cloud.acquire({ chatId: 'chat-a', requestId: 'one' }),
    f.cloud.acquire({ chatId: 'chat-a2', requestId: 'two' }),
  ]);
  assert.deepEqual([one.status, two.status], ['leased', 'waiting_resource']);
  assert.equal(two.reason, 'no_committed_clone_safe_checkpoint');
  assert.equal(f.provider.calls.filter(([op]) => op === 'create').length, 1);
  const { jobId } = one as CloudLease;
  const before = structuredClone(f.provider.calls);
  const lease = structuredClone(f.computerOf(jobId).lease);
  await assert.rejects(f.cloud.manager.acquire(jobId, { botId: f.b.id }), /job_bot_mismatch/);
  assert.deepEqual(f.provider.calls, before);
  assert.deepEqual(f.computerOf(jobId).lease, lease);
  const [again, same] = (await Promise.all([
    f.cloud.acquire({ chatId: 'chat-b', requestId: 'x' }),
    f.cloud.acquire({ chatId: 'chat-b', requestId: 'x' }),
  ])) as [CloudLease, CloudLease];
  assert.equal(again.jobId, same.jobId);
  assert.equal(again.providerId, same.providerId);
});

test('only the bot’s owner opens its screen or stops it, and the owner pays for its time', async (t) => {
  let clock = Date.UTC(2026, 10, 4, 12);
  const f = cloudFixture(t, { owners: {}, clock: () => clock });
  const owners = { [f.a.id]: 'account:ada-owner', [f.b.id]: 'owner' };
  f.cloud.ownerOf = (botId) => owners[botId]!;
  f.provider.billing = { source: 'worker_computer', microsPerSecond: 0 };
  const costs = new Costs(f.store.db, { now: () => clock });
  Object.assign(f.cloud, { costs, periodStart: () => Date.UTC(2026, 10, 1) });
  await assert.rejects(
    f.cloud.acquire({ chatId: 'chat-a', requestId: 'peek', owner: true, account: 'owner' }),
    /Only this bot’s owner can open its computer/,
  );
  await assert.rejects(
    f.cloud.stopBot({ botId: f.a.id, account: 'owner' }),
    /Only this bot’s owner/,
  );
  const shared = await f.cloud.acquire({
    chatId: 'chat-a',
    requestId: 'shared',
    account: 'account:someone-else',
  });
  assert.equal(shared.status, 'refused');
  assert.match(shared.reason!, /belongs to its owner/);
  assert.equal(f.provider.calls.length, 0);
  const lease = (await f.cloud.acquire({
    chatId: 'chat-a',
    requestId: 'work',
    account: 'account:ada-owner',
  })) as CloudLease;
  await assert.rejects(
    async () =>
      f.cloud.act({
        chatId: 'chat-a',
        jobId: lease.jobId,
        owner: true,
        account: 'owner',
        action: { type: 'screenshot' },
      }),
    /cannot share|Only this bot’s owner/,
  );
  await assert.rejects(
    f.cloud.release({ chatId: 'chat-a', jobId: lease.jobId, owner: true, account: 'owner' }),
    /Only this bot’s owner/,
  );
  clock += 90_000;
  f.cloud.manager.account();
  const row = f.store.db
    .prepare("SELECT account, botId FROM cost_events WHERE kind='computer_time'")
    .get();
  assert.deepEqual({ ...row }, { account: 'account:ada-owner', botId: f.a.id });
  const mine = f.cloud.botComputers('account:ada-owner', [f.a.id, f.b.id]);
  assert.deepEqual(Object.keys(mine), [f.a.id]);
  assert.equal(mine[f.a.id]!.state, 'running');
  assert.equal(mine[f.a.id]!.minutesThisMonth, 1.5);
  assert.equal(mine[f.a.id]!.controlledBy, 'bot');
  assert.deepEqual(Object.keys(f.cloud.botComputers('owner', [f.a.id, f.b.id])), [f.b.id]);
  assert.equal(f.cloud.botComputers('owner', [f.b.id])[f.b.id]!.state, 'none');
  assert.deepEqual(await f.cloud.stopBot({ botId: f.a.id, account: 'account:ada-owner' }), {
    stopped: 1,
  });
  assert.equal(f.cloud.botComputers('account:ada-owner', [f.a.id])[f.a.id]!.state, 'stopped');
  await assert.rejects(
    async () =>
      f.cloud.act({ chatId: 'chat-a', jobId: lease.jobId, action: { type: 'screenshot' } }),
    /stale_lease/,
  );
});

test('a computer is in use only while the bot’s current request has used it, not while it is merely on', async (t) => {
  const f = cloudFixture(t);
  f.provider.persistentComputers = true;
  const inUse = () => {
    const bot = f.cloud.botComputers('owner', [f.a.id])[f.a.id]!;
    const job = f.cloud.status('chat-a', 'owner').jobs.find((j) => j.id === lease.jobId)!;
    const live = f.cloud.liveJobs().find((j) => j.id === lease.jobId)!;
    assert.equal(bot.state, 'running');
    assert.deepEqual([job.inUse, live.inUse], [bot.inUse, bot.inUse]);
    return bot.inUse;
  };
  const first = f.store.beginRun('chat-a', 'book')!;
  const lease = (await f.cloud.acquire({ chatId: 'chat-a', requestId: 'work' })) as CloudLease;
  const computer = f.cloud.manager.data.computers.find((c) => c.lease?.jobId === lease.jobId)!;
  assert.equal(inUse(), true, 'the request that started it is using it');
  f.store.finishRun(first.id, 'completed');
  assert.equal(inUse(), false, 'the request ended and the computer stayed on');

  computer.lastActivity = Date.now() - 5 * 86_400_000;
  const second = f.store.beginRun('chat-a', 'calendar')!;
  assert.equal(inUse(), false, 'a later request that never touches it is not using it');
  await f.cloud.act({ chatId: 'chat-a', jobId: lease.jobId, action: { type: 'screenshot' } });
  assert.equal(inUse(), true, 'the later request used it');

  f.store.finishRun(second.id, 'completed');
  computer.actionPending = { id: 'step', type: 'shell', generation: computer.generation };
  assert.equal(inUse(), true, 'a step still in flight is use');
  computer.actionPending = null;

  f.store.beginRun('chat-a', 'more');
  computer.lastActivity = Date.now();
  computer.control = { by: 'person:owner' } as ComputerRecord['control'];
  assert.equal(inUse(), false, 'a person holds it, so the bot is not using it');
});

test('deleting a bot deletes its computers and home volumes; an offline host gets it when it reconnects', async (t) => {
  const hosts = [
    { id: 'mac', name: 'Mac', online: true, running: 0, max: 2 },
    { id: 'linux', name: 'Linux box', online: true, running: 0, max: 2 },
  ];
  const f = cloudFixture(t, { hosts });
  const onMac = (await f.cloud.acquire({ chatId: 'chat-a', requestId: 'one' })) as CloudLease;
  await f.cloud.release({ chatId: 'chat-a', jobId: onMac.jobId });
  hosts[0]!.online = false;
  const onLinux = (await f.cloud.acquire({ chatId: 'chat-a', requestId: 'two' })) as CloudLease;
  const keep = (await f.cloud.acquire({ chatId: 'chat-b', requestId: 'one' })) as CloudLease;
  f.cloud.manager.data.computers.push(
    stand<ComputerRecord>({
      id: 'copy-1',
      role: 'copy',
      botId: f.a.id,
      providerId: 'linux/vm-copy',
      state: 'paused',
      generation: 0,
      lease: null,
    }),
  );
  f.provider.states.set('linux/vm-copy', {
    id: 'linux/vm-copy',
    state: 'paused',
    labels: {},
    hostId: 'linux',
  });
  const result = await f.cloud.forgetBot(f.a.id);
  assert.deepEqual(result, {
    removed: 3,
    pending: 1,
    hosts: [
      { hostId: 'mac', computers: 1, state: 'queued' },
      { hostId: 'linux', computers: 2, state: 'removed' },
    ],
  });
  const removal = f.provider.calls.find(
    ([op, entry]) => op === 'removeHome' && (entry as HomeDelete).hostId === 'linux',
  )![1] as HomeDelete;
  assert.deepEqual(removal.providerIds!.sort(), [onLinux.providerId, 'linux/vm-copy'].sort());
  const home = homeOf(f.cloud.manager.data.workspaceId, f.a.id);
  assert.deepEqual(f.cloud.manager.data.homeDeletes, [
    { home, hostId: 'mac', providerIds: [onMac.providerId] },
  ]);
  assert.equal(f.provider.states.get(onLinux.providerId)!.removed, true);
  assert.deepEqual(
    f.cloud.manager.status().computers.map((c) => c.botId),
    [f.b.id],
    'the other bot keeps its computer',
  );
  hosts[0]!.online = true;
  await f.cloud.manager.reconcile();
  assert.deepEqual(f.cloud.manager.data.homeDeletes, []);
  assert.equal(f.provider.states.get(onMac.providerId)!.removed, true);
  assert.equal(
    f.cloud.manager.status().computers.some((c) => c.orphan),
    false,
  );
  assert.equal(keep.status, 'leased');
});

test('clearing waits for every host across restart, blocks new leases, and an old confirmation cannot clear later files', async (t) => {
  const hosts = [
    { id: 'mac', online: true, running: 0, max: 2 },
    { id: 'linux', online: true, running: 0, max: 2 },
  ];
  const f = cloudFixture(t, { hosts });
  const mac = (await f.cloud.acquire({ chatId: 'chat-a', requestId: 'mac' })) as CloudLease;
  await f.cloud.release({ chatId: 'chat-a', jobId: mac.jobId });
  hosts[0]!.online = false;
  const linux = (await f.cloud.acquire({ chatId: 'chat-a', requestId: 'linux' })) as CloudLease;
  const other = (await f.cloud.acquire({ chatId: 'chat-b', requestId: 'keep' })) as CloudLease;
  const home = homeOf(f.cloud.manager.data.workspaceId, f.a.id),
    operationId = randomUUID();
  f.cloud.homeLabels.join(home, { integrity: 'untrusted', confidentiality: 'secret' });
  assert.throws(
    () => f.cloud.clearHomes({ botId: f.a.id, account: 'account:other', operationId }),
    /owner/,
  );
  const clearing = await f.cloud.clearHomes({ botId: f.a.id, account: 'owner', operationId });
  assert.equal(clearing.status, 'clearing');
  assert.equal(clearing.pendingHosts, 1);
  assert.equal(
    f.cloud.homeLabels.read(home).confidentiality,
    'secret',
    'an offline copy keeps the home label',
  );
  assert.equal(f.provider.states.get(linux.providerId)!.removed, true);
  assert.equal(
    f.provider.states.get(other.providerId)!.removed,
    undefined,
    'another bot keeps its computer',
  );
  assert.equal(
    (await f.cloud.acquire({ chatId: 'chat-a2', requestId: 'blocked' })).status,
    'waiting_resource',
  );
  const overlapping = randomUUID();
  assert.equal(
    (await f.cloud.clearHomes({ botId: f.a.id, account: 'owner', operationId: overlapping }))
      .status,
    'clearing',
  );
  await f.restart();
  assert.equal(
    (await f.cloud.acquire({ chatId: 'chat-a2', requestId: 'blocked' })).status,
    'waiting_resource',
    'restart cannot open a lease before removal',
  );
  assert.equal(f.cloud.homeLabels.read(home).confidentiality, 'secret');
  hosts[0]!.online = true;
  await f.cloud.manager.reconcile();
  assert.equal(f.provider.states.get(mac.providerId)!.removed, true);
  assert.equal(f.cloud.homeLabels.read(home).confidentiality, 'public');
  assert.equal(
    (await f.cloud.clearHomes({ botId: f.a.id, account: 'owner', operationId })).status,
    'cleared',
  );
  const fresh = (await f.cloud.acquire({
    chatId: 'chat-a2',
    requestId: 'new-files',
  })) as CloudLease;
  assert.equal(fresh.status, 'leased');
  f.cloud.homeLabels.join(home, { integrity: 'untrusted', confidentiality: 'private' });
  for (const id of [operationId, overlapping])
    assert.equal(
      (await f.cloud.clearHomes({ botId: f.a.id, account: 'owner', operationId: id })).status,
      'cleared',
    );
  assert.equal(
    f.cloud.homeLabels.read(home).confidentiality,
    'private',
    'replayed receipts never downgrade later data',
  );
  assert.equal(
    f.provider.states.get(fresh.providerId)!.removed,
    undefined,
    'replayed confirmations never delete the new computer',
  );
  await assert.rejects(
    f.cloud.clearHomes({ botId: f.b.id, account: 'owner', operationId }),
    (error: HostError) => error.status === 409,
  );
  const interrupted = randomUUID();
  f.cloud.manager.homeClears.prepare = async () => {
    throw new Error('Simulated process interruption before queue preparation');
  };
  await assert.rejects(
    f.cloud.clearHomes({ botId: f.a.id, account: 'owner', operationId: interrupted }),
    /Simulated process interruption/,
  );
  assert.equal(f.cloud.homeLabels.read(home).confidentiality, 'private');
  await f.restart();
  const manager = f.cloud.manager;
  const save = manager.save;
  manager.save = () => {
    if (
      manager.data.homeClears.some(
        (item) => item.operationId === interrupted && item.status === 'cleared',
      )
    )
      throw new Error('Simulated save failure at confirmation');
    save.call(manager);
  };
  await assert.rejects(manager.reconcile(), /Simulated save failure at confirmation/);
  manager.reconciled = true;
  assert.equal(
    (await f.cloud.acquire({ chatId: 'chat-a2', requestId: 'unsaved-clear' })).status,
    'waiting_resource',
    'a clear that was not saved keeps the computer closed',
  );
  assert.equal(f.cloud.homeLabels.read(home).confidentiality, 'private');
  manager.save = save;
  await manager.reconcile();
  assert.equal(
    (await f.cloud.clearHomes({ botId: f.a.id, account: 'owner', operationId: interrupted }))
      .status,
    'cleared',
  );
  assert.equal(
    f.provider.states.get(fresh.providerId)!.removed,
    true,
    'restart finishes an admitted command that had not prepared its queue',
  );
  assert.equal(f.cloud.homeLabels.read(home).confidentiality, 'public');
});

function host(
  t: TestContext,
  {
    config = {},
    fake = createFakePodman(),
  }: { config?: Record<string, unknown>; fake?: ReturnType<typeof createFakePodman> } = {},
) {
  const computers = new ComputerHost(
    validateComputerHost({ enabled: true, podman: fake.path, ...config })!,
    { stateDir: mkdtempSync(join(tmpdir(), 'botroom-bot-host-')) },
  );
  t.after(() => computers.close());
  const call = (op: string, args: Record<string, unknown> = {}) =>
    computers.handle({
      op,
      timeoutMs: 20_000,
      args: { workspace: WS, ...args },
    }) as Promise<HostReply>;
  return { fake, call };
}
const labels = (operation = 'op') => ({
  botroomWorkspace: WS,
  botroomComputer: `c-${operation}`,
  botroomOperation: operation,
  botroomRole: 'primary',
});
const HOME = 'a1'.repeat(16);

test('host: a home over its size cap does not start and deletes nothing', async (t) => {
  const { fake, call } = host(t, { config: { homeSizeMb: 256 } });
  const volume = `botroom-home-${WS}-${HOME}`;
  fake.update((state) => {
    state.volumes[volume] = { kb: 256 * 1024 + 1 };
  });
  const dir = fake.volumeDir(volume);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'file.bin'), 'x'.repeat(1000));
  const error = await call('create', {
    operationId: 'op',
    labels: labels(),
    timeoutMs: 60_000,
    home: HOME,
  }).then(
    () => null,
    (error: HostError) => error,
  );
  assert.equal(error?.code, 'computer_home_full');
  assert.equal(error!.definitive, true);
  assert.equal(
    fake.calls().some((argv) => argv[0] === 'run'),
    false,
    'nothing runs',
  );
  assert.equal(existsSync(join(dir, 'file.bin')), true, 'nothing is deleted');
});

test('host: on a remote Podman client, which refuses unshare, an existing home is measured read-only and still capped', async (t) => {
  const { fake, call } = host(t, {
    fake: createFakePodman({ remote: true }),
    config: { homeSizeMb: 256 },
  });
  const volume = `botroom-home-${WS}-${HOME}`;
  const first = await call('create', {
    operationId: 'op-one',
    labels: labels('one'),
    timeoutMs: 60_000,
    home: HOME,
  });
  assert.equal(first.freshHome, true);
  await call('pause', { id: first.id });
  fake.update((state) => {
    delete state.containers[first.id];
  });
  const again = await call('create', {
    operationId: 'op-two',
    labels: labels('two'),
    timeoutMs: 60_000,
    home: HOME,
  });
  assert.equal(again.freshHome, undefined);
  assert.equal(
    fake.calls().some((argv) => argv[0] === 'unshare'),
    false,
    'a remote client never asks for unshare',
  );
  const measures = fake.state().measures!;
  assert.ok(measures.length > 0);
  for (const argv of measures) {
    assert.ok(
      argv.includes(`--volume=${volume}:/botroom-measure:ro,nocopy`),
      'the home is mounted read-only, without copy-up',
    );
    assert.ok(
      ['--rm', '--network=none', '--read-only', '--cap-drop=ALL'].every((flag) =>
        argv.includes(flag),
      ),
    );
    assert.equal(
      argv.some((arg) => arg.startsWith('--label=botroomWorkspace')),
      false,
      'a measure is never counted as a computer',
    );
  }
  await call('pause', { id: again.id });
  fake.update((state) => {
    delete state.containers[again.id];
    state.volumes[volume]!.kb = 256 * 1024 + 1;
  });
  const full = await call('create', {
    operationId: 'op-full',
    labels: labels('full'),
    timeoutMs: 60_000,
    home: HOME,
  }).then(
    () => null,
    (error: HostError) => error,
  );
  assert.equal(full?.code, 'computer_home_full');
});

test('host: a start that fails says the computer cannot start, with the reason; only a failure that left nothing running is definitive', async (t) => {
  const { fake, call } = host(t);
  const made = await call('create', { operationId: 'ok', labels: labels('ok'), timeoutMs: 60_000 });
  await call('pause', { id: made.id, workspace: WS });
  fake.update((state) => {
    state.fail = { run: 'crun: boom', start: 'crun: boom' };
  });
  await assert.rejects(
    call('create', { operationId: 'op', labels: labels(), timeoutMs: 60_000 }),
    (error: HostError) =>
      error.code === 'computer_unavailable' &&
      error.reason === 'podman_failed' &&
      error.definitive === true,
  );
  await assert.rejects(
    call('resume', { id: made.id, timeoutMs: 60_000 }),
    (error: HostError) =>
      error.code === 'computer_unavailable' &&
      error.reason === 'podman_failed' &&
      error.definitive === false,
  );
  fake.update((state) => {
    state.fail = {};
    state.failAfterStart = true;
  });
  await assert.rejects(
    call('resume', { id: made.id, timeoutMs: 60_000 }),
    (error: HostError) => error.code === 'computer_unavailable' && error.definitive === false,
  );
  assert.equal(
    fake.state().containers[made.id]!.State.Status,
    'running',
    'a failed reply does not prove the start did not happen',
  );
});

test('host: a bot’s computer mounts its own home volume, which survives stop and start; removeHome removes only that bot’s containers and volume', async (t) => {
  const { fake, call } = host(t);
  const other = 'b2'.repeat(16);
  const mine = await call('create', {
    operationId: 'mine',
    labels: labels('mine'),
    timeoutMs: 60_000,
    home: HOME,
  });
  const run = fake.calls().find((argv) => argv[0] === 'run')!;
  assert.ok(run.includes(`--volume=botroom-home-${WS}-${HOME}:/home/botroom:rw,nosuid,nodev`));
  assert.ok(run.includes(`--label=botroomHome=${HOME}`));
  assert.equal(mine.home, HOME);
  assert.equal(mine.freshHome, true, 'only the confirmed absent volume starts clean');
  assert.equal(
    (
      await call('create', {
        operationId: 'mine',
        labels: labels('mine'),
        timeoutMs: 60_000,
        home: HOME,
      })
    ).freshHome,
    undefined,
    'a create replay does not reset home labels',
  );
  await call('pause', { id: mine.id });
  assert.equal(fake.state().containers[mine.id]!.State.Status, 'exited');
  assert.equal((await call('resume', { id: mine.id, timeoutMs: 60_000 })).state, 'running');
  assert.deepEqual(Object.keys(fake.state().volumes), [`botroom-home-${WS}-${HOME}`]);
  const theirs = await call('create', {
    operationId: 'theirs',
    labels: labels('theirs'),
    timeoutMs: 60_000,
    home: other,
  });
  fake.update((state) => {
    state.fail = { volume: 'Cannot inspect volumes' };
  });
  await assert.rejects(call('removeHome', { home: HOME }), /home_removal_unconfirmed/);
  assert.ok(
    fake.state().volumes[`botroom-home-${WS}-${HOME}`],
    'a failed volume check cannot claim the files were cleared',
  );
  fake.update((state) => {
    state.fail = {};
  });
  assert.deepEqual(
    await call('removeHome', { home: HOME }),
    { removed: 0 },
    'retry removes the retained volume after its container already stopped',
  );
  assert.deepEqual(Object.keys(fake.state().containers), [theirs.id]);
  assert.deepEqual(Object.keys(fake.state().volumes), [`botroom-home-${WS}-${other}`]);
  assert.notEqual(mine.id, theirs.id);
  const copy = await call('create', {
    operationId: 'copy',
    labels: labels('copy'),
    timeoutMs: 60_000,
  });
  assert.deepEqual(await call('removeHome', { home: HOME, ids: [copy.id, 'f'.repeat(64)] }), {
    removed: 1,
  });
  assert.equal(fake.state().containers[copy.id], undefined);
  await assert.rejects(
    call('removeHome', { home: HOME, ids: ['../x'] }),
    (error: HostError) => error.code === 'invalid_computer_id',
  );
  assert.deepEqual(await call('removeHome', { home: HOME }), { removed: 0 });
  await assert.rejects(
    call('removeHome', { home: '../etc' }),
    (error: HostError) => error.code === 'invalid_home' && error.definitive,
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
async function pairHost(
  t: TestContext,
  execution: Execution,
  name: string,
  { maxRunning = 2, online = true } = {},
) {
  const fake = createFakePodman();
  const root = mkdtempSync(join(tmpdir(), `botroom-${name}-`));
  const workspace = join(root, 'scratch');
  mkdirSync(workspace);
  const { code } = execution.createEnrollment({ capabilities: ['computer:host'], botIds: ['*'] });
  const identity = execution.enroll({ code, name });
  const socket = new Socket();
  const agent = new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:9',
      name,
      stateDir: join(root, 'state'),
      workspaces: { scratch: workspace },
      computerHost: { enabled: true, podman: fake.path, maxRunning },
    },
    {
      send: (message) => setImmediate(() => socket.reply(message)),
      guard: (computers) => assertGuard(computers, { targets: ['127.0.0.1'] }),
      log: { log() {}, error() {} },
    },
  );
  t.after(() => agent.close());
  socket.send = (message: string) => {
    setImmediate(() => {
      void agent.handleMessage(JSON.parse(message));
    });
  };
  const connect = async () => {
    execution.attach(identity.workerId, socket);
    execution.receive(
      identity.workerId,
      stand<WorkerMessage>({ type: 'hello', version: 1, inventory: await agent.inventory() }),
    );
  };
  if (online) await connect();
  return { id: identity.workerId, fake, connect, socket, agent };
}

test(
  'end to end: Mac first when on and free, the other host when it is asleep or full, a plain wait when both are full',
  { timeout: 30_000 },
  async (t) => {
    const db = new DatabaseSync(':memory:');
    const execution = new Execution(db);
    let manager: ComputerManager | undefined;
    t.after(async () => {
      await manager?.close();
      provider?.close();
      execution.close();
      db.close();
    });
    let provider: WorkerHostProvider | undefined;
    const mac = await pairHost(t, execution, 'Mac', { maxRunning: 1, online: false });
    const linux = await pairHost(t, execution, 'Linux box', { maxRunning: 1 });
    const pinMemory = (
      pair: Awaited<ReturnType<typeof pairHost>>,
      memoryFreeMb: number,
      memoryTotalMb: number,
    ) => {
      const original = pair.agent.computers!.capacity.bind(pair.agent.computers);
      pair.agent.computers!.capacity = async (deadline) => ({
        ...(await original(deadline)),
        memoryTotalMb,
        memoryFreeMb,
        cpus: 4,
        load1: 0,
      });
    };
    pinMemory(mac, 4096, 8192);
    pinMemory(linux, 1024, 4096);
    provider = new WorkerHostProvider({ execution, allowedWorkers: [mac.id, linux.id] });
    manager = new ComputerManager({
      db,
      provider,
      tickMs: 0,
      config: { enabled: true, budgetMinutes: 100 },
    });

    const asleep = (await manager.acquire('job-asleep', { botId: 'bot-a' })) as LeaseGrant;
    assert.equal(asleep.status, 'leased');
    assert.ok(asleep.providerId!.startsWith(`${linux.id}/`));
    assert.deepEqual(
      manager.status().computers[0]!.skipped!.map((h) => [h.name, h.reason]),
      [['Mac', 'offline']],
    );
    await manager.release(asleep);

    await mac.connect();
    const awake = (await manager.acquire('job-awake', { botId: 'bot-b' })) as LeaseGrant;
    assert.ok(awake.providerId!.startsWith(`${mac.id}/`));
    const spill = (await manager.acquire('job-spill', { botId: 'bot-c' })) as LeaseGrant;
    assert.ok(spill.providerId!.startsWith(`${linux.id}/`));
    assert.deepEqual(
      manager
        .status()
        .computers.find((c) => c.botId === 'bot-c')!
        .skipped!.map((h) => [h.name, h.reason]),
      [['Mac', 'full']],
    );
    const runs = () =>
      [mac, linux].flatMap((h) => h.fake.calls()).filter((argv) => argv[0] === 'run').length;
    const before = runs();
    const queued = await manager.acquire('job-queued', { botId: 'bot-d' });
    assert.equal(queued.status, 'waiting_resource');
    assert.equal(runs(), before);
    await manager.release(awake);
    const started = (await manager.acquire('job-queued', { botId: 'bot-d' })) as LeaseGrant;
    assert.ok(started.providerId!.startsWith(`${mac.id}/`));
  },
);

test('the minutes budget is each bot owner’s, per calendar month: one owner running out leaves others alone, and it resets next month', async (t) => {
  let clock = Date.UTC(2026, 10, 20, 12);
  const store = new Store(':memory:');
  const a = store.createBot({ name: 'Ada', instructions: 'Test', provider: 'test', model: 'test' });
  const b = store.createBot({ name: 'Bea', instructions: 'Test', provider: 'test', model: 'test' });
  store.addChat('chat-a', a.id, 'A');
  store.addChat('chat-b', b.id, 'B');
  const provider = Object.assign(fakeProvider(), {
    billing: { source: 'worker_computer', microsPerSecond: 0 },
  });
  const cloud = new Cloud(store, {
    provider,
    config: {
      enabled: true,
      apiKey: 'test-only-not-real',
      budgetMinutes: 3,
      allowedBots: [a.id, b.id],
    },
  });
  t.after(async () => {
    await cloud.close();
    store.close();
  });
  cloud.manager.now = () => clock;
  const owners = { [a.id]: 'account:ada', [b.id]: 'account:bea' };
  cloud.ownerOf = (botId) => owners[botId]!;
  const monthStart = () => {
    const d = new Date(clock);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  };
  Object.assign(cloud, {
    costs: new Costs(store.db, { now: () => clock }),
    periodStart: monthStart,
  });
  cloud.costs!.record({
    account: 'account:ada',
    botId: a.id,
    source: 'worker_computer',
    kind: 'computer_time',
    resource: 'worker/desktop',
    quantity: { seconds: 150 },
    amountMicros: null,
    pricing: 'free',
  });
  const refused = await cloud.acquire({
    chatId: 'chat-a',
    requestId: 'one',
    account: 'account:ada',
  });
  assert.equal(refused.status, 'waiting_resource');
  assert.match(refused.reason!, /computer minutes/);
  assert.equal(
    (await cloud.acquire({ chatId: 'chat-b', requestId: 'one', account: 'account:bea' })).status,
    'leased',
  );
  clock = Date.UTC(2026, 11, 1, 0, 0, 1);
  const nextMonth = await cloud.acquire({
    chatId: 'chat-a',
    requestId: 'two',
    account: 'account:ada',
  });
  assert.equal(nextMonth.status, 'leased');
  assert.equal(cloud.status('chat-a').budget.period, 'month');
});

test('an offline host never blocks another bot, and a refused start stays stopped with its reason', async (t) => {
  const hosts = [
    { id: 'mac', name: 'Mac', online: true, running: 0, max: 2 },
    { id: 'linux', name: 'Linux box', online: true, running: 0, max: 2 },
  ];
  const f = cloudFixture(t, { hosts });
  const a = (await f.cloud.acquire({ chatId: 'chat-a', requestId: 'one' })) as CloudLease;
  await f.cloud.release({ chatId: 'chat-a', jobId: a.jobId });
  hosts[0]!.online = false;
  await f.cloud.manager.reconcile();
  const stopped = f.cloud.manager.status().computers.find((c) => c.botId === f.a.id)!;
  assert.deepEqual([stopped.state, stopped.problem], ['paused', 'host_offline']);
  assert.equal((await f.cloud.acquire({ chatId: 'chat-b', requestId: 'one' })).status, 'leased');
  hosts[0]!.online = true;
  f.provider.resumeError = 'computer_home_full';
  const full = await f.cloud.acquire({ chatId: 'chat-a', requestId: 'three' });
  assert.equal(full.status, 'waiting_resource');
  assert.match(full.reason!, /storage limit/);
  assert.equal(f.cloud.manager.status().computers.find((c) => c.botId === f.a.id)!.state, 'paused');
  f.provider.resumeError = null;
  assert.equal(
    ((await f.cloud.acquire({ chatId: 'chat-a', requestId: 'three' })) as CloudLease).providerId,
    a.providerId,
  );
});

test('public homes start separately from existing sign-ins and never copy a controlled checkpoint', async (t) => {
  const f = cloudFixture(t, { hosts: [{ id: 'host', online: true, running: 0, max: 5 }] });
  f.provider.egressBoundary = () => ({ publicBrowsing: true, browserDoor: true, grantsOnly: true });
  let controlled = (await f.cloud.acquire({
    chatId: 'chat-a',
    requestId: 'controlled',
    profile: 'protected',
  })) as CloudLease;
  const checkpoint = (await f.cloud.release({
    chatId: 'chat-a',
    jobId: controlled.jobId,
    owner: true,
    attestation: { cloneSafe: true, identityFree: true, quiescent: true, sensitive: false },
  })) as Extract<Awaited<ReturnType<Cloud['release']>>, { checkpoint: unknown }>;
  assert.equal(checkpoint.checkpoint!.state, 'committed');
  controlled = (await f.cloud.acquire({
    chatId: 'chat-a',
    requestId: 'controlled-again',
    profile: 'protected',
  })) as CloudLease;
  const publicLease = (await f.cloud.acquire({
    chatId: 'chat-a',
    requestId: 'public',
    profile: 'public',
  })) as CloudLease;
  assert.equal(publicLease.status, 'leased');
  const creates = f.provider.calls
    .filter(([op]) => op === 'create')
    .map(([, options]) => options as ProviderStartOptions);
  assert.notEqual(
    creates[0]!.home,
    creates[1]!.home,
    'the public computer mounts no existing owner home',
  );
  assert.equal(creates[1]!.checkpointId, null, 'the public computer copies no checkpoint');
  assert.equal(creates[1]!.home, homeOf(f.cloud.manager.data.workspaceId, f.a.id, 'public'));
  f.cloud.privateRanges.set({
    botId: f.a.id,
    cidr: '192.168.1.0/24',
    reason: 'Read the NAS',
    expiresAt: Date.now() + 60000,
    account: 'owner',
  });
  const tokens = f.cloud.manager.egressOptions(f.cloud.manager.checkLease(publicLease)).tokens;
  const job = publicLease.jobId;
  assert.deepEqual(
    tokens.map(({ jobId, kind, publicBrowsing, range }) => ({
      jobId,
      kind,
      publicBrowsing,
      range,
    })),
    [
      { jobId: job, kind: 'command', publicBrowsing: true, range: null },
      { jobId: job, kind: 'browser', publicBrowsing: true, range: null },
    ],
    'both carriers have public workload scope and no private range, and no controlled token enters this proxy',
  );
  const controlledTokens = f.cloud.manager.egressOptions(
    f.cloud.manager.checkLease(controlled),
  ).tokens;
  assert.deepEqual(
    controlledTokens.map((row) => row.kind),
    ['command', 'browser'],
  );
  assert.ok(
    controlledTokens.every((row) => !row.publicBrowsing && row.range!.cidr === '192.168.1.0/24'),
    'the scoped opt-in stays on the controlled path',
  );
  assert.ok(
    controlledTokens.every((row) => row.jobId !== publicLease.jobId),
    'public tokens never enter the controlled proxy',
  );
  assert.equal(f.cloud.reach(publicLease.jobId, 'chat-a')!.publicBrowsing, true);
  assert.equal(f.cloud.reach(controlled.jobId, 'chat-a')!.publicBrowsing, false);
  f.cloud.manager.concurrency = 5;
  const waiting = await f.cloud.acquire({
    chatId: 'chat-a2',
    requestId: 'public-copy',
    profile: 'public',
  });
  assert.equal(waiting.reason, 'no_committed_clone_safe_checkpoint');
  await f.cloud.forgetBot(f.a.id);
  const removed = f.provider.calls
    .filter(([op]) => op === 'removeHome')
    .map(([, entry]) => (entry as HomeDelete).home);
  assert.ok(
    removed.includes(creates[0]!.home!) && removed.includes(creates[1]!.home!),
    'deletion covers both homes',
  );
});
