import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { ComputerManager, homeOf, mountedHomeOf } from '../../server/computers/manager.ts';
import type {
  ComputerProvider,
  ProviderInfo,
  ProviderStartOptions,
} from '../../server/computers/provider.ts';
import { ComputerHost } from '../../workers/computer-host.ts';
import { resume } from '../../workers/computer-host/start.ts';
import { validate } from '../../workers/computer-host/ready.ts';
import { ComputerError } from '../../workers/protocol/computer-actions.ts';

type FakeOptions = {
  failValidate?: boolean;
  failPause?: boolean;
  movesHome?: boolean;
  ignoresMove?: boolean;
};

function shareOldHome(manager: ComputerManager) {
  for (const c of manager.data.computers) delete c.home;
}

function fakeProvider(options: FakeOptions = {}) {
  const containers = new Map<
    string,
    { state: string; labels: Record<string, string>; home?: string | null }
  >();
  const calls: Array<{ op: string; id?: string; profile?: string; home?: string | null }> = [];
  let seq = 0;

  const provider: ComputerProvider = {
    configured: () => true,
    persistentComputers: true,
    place: async () => ({ hostId: 'host' }),
    movesHome: () => options.movesHome !== false,
    async create(opts: ProviderStartOptions): Promise<ProviderInfo> {
      seq += 1;
      const id = `host/c-${seq}`;
      const labels: Record<string, string> = Object.fromEntries(
        Object.entries(opts.labels ?? {}).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      );
      containers.set(id, { state: 'running', labels, home: opts.home });
      calls.push({ op: 'create', id, home: opts.home });
      return {
        id,
        state: 'running',
        labels,
        hostId: 'host',
        freshHome: true,
        ...(opts.home ? { home: opts.home } : {}),
      };
    },
    async resume(id: string | null, opts: ProviderStartOptions): Promise<ProviderInfo> {
      const rec = id ? containers.get(id) : null;
      if (!rec || !id) {
        throw Object.assign(new ComputerError('computer_not_found'), { definitive: true });
      }
      rec.state = 'running';
      const freshHome = Boolean(opts.home && opts.home !== rec.home && !options.ignoresMove);
      if (freshHome) rec.home = opts.home;
      calls.push({ op: 'resume', id, home: rec.home });
      return {
        id,
        state: 'running',
        labels: rec.labels,
        hostId: 'host',
        ...(rec.home ? { home: rec.home } : {}),
        ...(freshHome ? { freshHome } : {}),
      };
    },
    async setTimeout() {},
    async validate(id: string | null) {
      calls.push({ op: 'validate', id: id ?? undefined });
      if (options.failValidate) {
        throw Object.assign(new ComputerError('desktop_processes_missing'), {
          definitive: false,
          reason: 'desktop_processes_missing (exit 1)',
        });
      }
      return { ready: true };
    },
    async inspect(id: string | null): Promise<ProviderInfo | null> {
      const rec = id ? containers.get(id) : null;
      if (!rec || !id) return null;
      return { id, state: rec.state as ProviderInfo['state'], labels: rec.labels, hostId: 'host' };
    },
    async list(): Promise<ProviderInfo[]> {
      return [...containers.entries()].map(([id, rec]) => ({
        id,
        state: rec.state as ProviderInfo['state'],
        labels: rec.labels,
        hostId: 'host',
      }));
    },
    async pause(id: string | null) {
      calls.push({ op: 'pause', id: id ?? undefined });
      if (options.failPause) throw new Error('pause_failed');
      const rec = id ? containers.get(id) : null;
      if (rec) rec.state = 'paused';
    },
    async act() {
      return { ok: true };
    },
    async snapshot() {
      return { id: 'snap-1' };
    },
    async listSnapshots() {
      return [];
    },
  };
  return { provider, containers, calls };
}

test('acquiring general pauses an idle protected primary still on the old shared home, even at concurrency 1', async () => {
  const db = new DatabaseSync(':memory:');
  const fake = fakeProvider();
  const manager = new ComputerManager({
    db,
    provider: fake.provider,
    config: { enabled: true, concurrency: 1, budgetMinutes: 60 },
    inUse: () => true,
    awaiting: () => false,
    egressFor: () => [],
  });
  await manager.reconcile();

  const protectedLease = await manager.acquire('job-prot', {
    botId: 'bot-acc',
    rootId: 'root-1',
    profile: 'protected',
  });
  assert.equal(protectedLease.status, 'leased');
  shareOldHome(manager);

  const generalLease = await manager.acquire('job-gen', {
    botId: 'bot-acc',
    rootId: 'root-2',
    profile: 'general',
  });
  assert.equal(generalLease.status, 'leased');
  assert.equal(fake.containers.get(protectedLease.providerId!)?.state, 'paused');
  assert.equal(fake.containers.get(generalLease.providerId!)?.state, 'running');
  assert.ok(
    fake.calls.some((call) => call.op === 'pause' && call.id === protectedLease.providerId),
  );
});

test('acquiring general refuses with computer_home_in_use when a protected peer on the old shared home is awaiting approval or under person control', async () => {
  const db = new DatabaseSync(':memory:');
  const fake = fakeProvider();
  let awaitingProtected = true;
  const manager = new ComputerManager({
    db,
    provider: fake.provider,
    config: { enabled: true, concurrency: 2, budgetMinutes: 60 },
    inUse: () => true,
    awaiting: (jobId) => jobId === 'job-prot' && awaitingProtected,
    egressFor: () => [],
  });
  await manager.reconcile();

  const protectedLease = await manager.acquire('job-prot', {
    botId: 'bot-acc',
    rootId: 'root-1',
    profile: 'protected',
  });
  assert.equal(protectedLease.status, 'leased');
  shareOldHome(manager);

  const blocked = await manager.acquire('job-gen', {
    botId: 'bot-acc',
    rootId: 'root-2',
    profile: 'general',
  });
  assert.equal(blocked.status, 'waiting_resource');
  assert.equal(blocked.reason, 'computer_home_in_use');
  assert.equal(fake.containers.get(protectedLease.providerId!)?.state, 'running');

  awaitingProtected = false;
  const resumed = await manager.acquire('job-gen', {
    botId: 'bot-acc',
    rootId: 'root-2',
    profile: 'general',
  });
  assert.equal(resumed.status, 'leased');
});

function homeManager(options: FakeOptions = {}) {
  const db = new DatabaseSync(':memory:');
  const fake = fakeProvider(options);
  const ready: { home: string; fresh: boolean }[] = [];
  const manager: ComputerManager = new ComputerManager({
    db,
    provider: fake.provider,
    config: { enabled: true, concurrency: 2, budgetMinutes: 60 },
    inUse: () => true,
    awaiting: () => false,
    egressFor: () => [],
    onHomeReady: (c, fresh) =>
      ready.push({ home: mountedHomeOf(manager.data.workspaceId, c.botId ?? null, c), fresh }),
  });
  const acquire = (job: string, profile: 'general' | 'protected' | 'public') =>
    manager.acquire(job, { botId: 'bot-acc', rootId: `root-${job}`, profile });
  return { fake, manager, acquire, ready };
}

test('general, protected and public computers each mount their own home, and general and protected run together', async () => {
  const { fake, manager, acquire } = homeManager();
  await manager.reconcile();
  const keys = (['general', 'protected', 'public'] as const).map((profile) =>
    homeOf(manager.data.workspaceId, 'bot-acc', profile),
  );
  assert.equal(new Set(keys).size, 3);

  const held = await acquire('job-prot', 'protected');
  const general = await acquire('job-gen', 'general');
  assert.equal(held.status, 'leased');
  assert.equal(general.status, 'leased');
  assert.deepEqual(
    [...fake.containers.values()].map(({ state, home }) => ({ state, home })),
    [
      { state: 'running', home: keys[1] },
      { state: 'running', home: keys[0] },
    ],
  );
});

test('a protected computer made on the old shared home moves to its own clean home at its next start', async () => {
  const { fake, manager, acquire, ready } = homeManager();
  await manager.reconcile();
  const first = await acquire('job-1', 'protected');
  assert.equal(first.status, 'leased');
  const shared = homeOf(manager.data.workspaceId, 'bot-acc', 'general');
  const own = homeOf(manager.data.workspaceId, 'bot-acc', 'protected');
  shareOldHome(manager);
  fake.containers.get(first.providerId!)!.home = shared;
  assert.equal(
    mountedHomeOf(manager.data.workspaceId, 'bot-acc', manager.data.computers[0]!),
    shared,
  );
  await manager.release(first);

  const second = await acquire('job-2', 'protected');
  assert.equal(second.status, 'leased');
  assert.equal(fake.containers.get(second.providerId!)?.home, own);
  assert.equal(manager.data.computers[0]?.home, own);
  assert.deepEqual(ready.at(-1), { home: own, fresh: true });
});

test('a host that cannot move a protected computer, or does not, never gives the bot the shared home', async () => {
  for (const options of [{ movesHome: false }, { ignoresMove: true }]) {
    const { fake, manager, acquire } = homeManager(options);
    await manager.reconcile();
    const first = await acquire('job-1', 'protected');
    assert.equal(first.status, 'leased');
    shareOldHome(manager);
    fake.containers.get(first.providerId!)!.home = homeOf(
      manager.data.workspaceId,
      'bot-acc',
      'general',
    );
    await manager.release(first);
    const second = await acquire('job-2', 'protected');
    assert.equal(second.status, 'waiting_resource');
    assert.equal(fake.containers.get(first.providerId!)?.state, 'paused');
    assert.equal(manager.data.computers[0]?.home, undefined);
  }
});

test('allocation_unconfirmed_reconcile_required surfaces underlying validation failure detail', async () => {
  const db = new DatabaseSync(':memory:');
  const fake = fakeProvider({ failValidate: true });
  const manager = new ComputerManager({
    db,
    provider: fake.provider,
    config: { enabled: true, concurrency: 2, budgetMinutes: 60 },
    egressFor: () => [],
  });
  await manager.reconcile();

  const waited = await manager.acquire('job-fail', {
    botId: 'bot-acc',
    rootId: 'root-fail',
    profile: 'general',
  });
  assert.equal(waited.status, 'waiting_resource');
  assert.equal(waited.reason, 'allocation_unconfirmed_reconcile_required');
  assert.match(String(waited.detail ?? ''), /desktop_processes_missing/);
});

test('worker host resume refuses when another container already holds the same botroomHome', async () => {
  const target = {
    Id: 'container-general',
    State: { Status: 'exited' },
    Config: { Labels: { botroomHome: '21db4fe14ca30fab76846a4bf1f58049' } },
  };
  const runningPeer = {
    Id: 'container-protected',
    State: { Status: 'running' },
    Config: { Labels: { botroomHome: '21db4fe14ca30fab76846a4bf1f58049' } },
  };
  const fakeHost = {
    owned: async () => target,
    find: async () => [target, runningPeer],
  } as unknown as ComputerHost;

  await assert.rejects(
    resume(fakeHost, { id: 'container-general', timeoutMs: 60_000 }, 'ws-1', Date.now() + 30_000),
    (error: unknown) =>
      (error as { code?: string; definitive?: boolean }).code === 'computer_home_in_use' &&
      (error as { definitive?: boolean }).definitive === true,
  );
});

test('worker host validate attaches exit code and stderr detail when botroom-ready times out', async () => {
  let now = 1000;
  const fakeHost = {
    owned: async () => ({ Id: 'c-1', State: { Status: 'running' } }),
    run: async () => ({
      code: 1,
      stdout: Buffer.from(''),
      stderr: Buffer.from('browse relay disconnected'),
    }),
    now: () => now,
  } as unknown as ComputerHost;

  await assert.rejects(
    validate(fakeHost, { id: 'c-1' }, 'ws-1', 2000),
    (error: unknown) =>
      (error as { code?: string; reason?: string }).code === 'desktop_processes_missing' &&
      /exit 1: browse relay disconnected/.test(String((error as { reason?: string }).reason ?? '')),
  );
});
