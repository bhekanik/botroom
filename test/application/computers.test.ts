import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ComputerManager, validateAction } from '../../server/computers/manager.ts';
import type { TestContext } from 'node:test';
import type { ComputerAction, ComputerProvider, LeaseGrant } from '../../server/computers/index.ts';
import type { ComputerManagerOptions } from '../../server/computers/manager.ts';

type StartOptions = Parameters<ComputerProvider['create']>[0];
type Ready = Awaited<ReturnType<ComputerProvider['validate']>>;
type Memory = { counter: number; file: string; browser: string; identities: unknown[] };
type Sandbox = {
  id: string;
  state: string;
  labels: Record<string, string | undefined>;
  memory: Memory;
  timeoutMs: number | null | undefined;
};
type Checkpoint = { id: string; name: string; sourceId: string | null; memory: Memory };
type ProviderCall =
  | ['create', StartOptions]
  | ['resume' | 'pause' | 'snapshot', string | null]
  | ['act', string | null, string];
type Manager = Omit<ComputerManager, 'acquire'> & {
  acquire(...args: Parameters<ComputerManager['acquire']>): Promise<LeaseGrant>;
};

const MINUTE = 60_000;
const safeApproval = { cloneSafe: true, identityFree: true, quiescent: true, sensitive: false };

class FakeProvider {
  declare sandboxes: Map<string | null, Sandbox>;
  declare snapshots: Map<string, Checkpoint>;
  declare calls: ProviderCall[];
  declare sequence: number;
  declare createInvisible?: boolean;
  declare createLost?: boolean;
  declare resumeFail?: boolean;
  declare pauseFail?: boolean;
  declare pauseLost?: boolean;
  declare snapshotFail?: boolean;
  declare snapshotLost?: boolean;
  declare actFail?: boolean;
  declare persistentComputers?: boolean;
  declare refreshEgress?: (
    id: string | null,
    options: Parameters<NonNullable<ComputerProvider['refreshEgress']>>[1],
  ) => Promise<unknown>;
  constructor() {
    this.sandboxes = new Map();
    this.snapshots = new Map();
    this.calls = [];
    this.sequence = 0;
  }
  result(s: Sandbox) {
    return { id: s.id, state: s.state, labels: { ...s.labels } };
  }
  async create(options: StartOptions) {
    this.calls.push(['create', options]);
    if (this.createInvisible) throw new Error('network outcome unknown');
    const s = {
      id: `sandbox-${++this.sequence}`,
      state: 'running',
      labels: { ...options.labels },
      memory: options.checkpointId
        ? structuredClone(this.snapshots.get(options.checkpointId)!.memory)
        : { counter: 0, file: 'initial', browser: 'blank', identities: [] },
      timeoutMs: options.timeoutMs,
    };
    this.sandboxes.set(s.id, s);
    if (this.createLost) {
      this.createLost = false;
      throw new Error('create response lost');
    }
    return this.result(s);
  }
  async resume(id: string | null) {
    this.calls.push(['resume', id]);
    if (this.resumeFail) throw new Error('cannot resume');
    const s = this.sandboxes.get(id)!;
    s.state = 'running';
    return this.result(s);
  }
  async pause(id: string | null) {
    this.calls.push(['pause', id]);
    if (this.pauseFail) throw new Error('partition');
    this.sandboxes.get(id)!.state = 'paused';
    if (this.pauseLost) {
      this.pauseLost = false;
      throw new Error('pause response lost');
    }
  }
  async setTimeout(id: string | null, timeoutMs: number | null) {
    this.sandboxes.get(id)!.timeoutMs = timeoutMs;
  }
  async inspect(id: string | null) {
    const s = this.sandboxes.get(id);
    return s ? this.result(s) : null;
  }
  async list({ labels }: { labels: Record<string, string> }) {
    return [...this.sandboxes.values()]
      .filter((s) => Object.entries(labels).every(([k, v]) => s.labels[k] === v))
      .map((s) => this.result(s));
  }
  async validate(id: string | null): Promise<Ready | void> {
    assert.equal(this.sandboxes.get(id)!.state, 'running');
  }
  async snapshot(id: string | null, { name }: { name: string }) {
    this.calls.push(['snapshot', id]);
    if (this.snapshotFail) {
      this.snapshotFail = false;
      throw Object.assign(new Error('definitive refusal before capture'), { definitive: true });
    }
    const cp = {
      id: `snapshot-${++this.sequence}`,
      name,
      sourceId: id,
      memory: structuredClone(this.sandboxes.get(id)!.memory),
    };
    this.snapshots.set(cp.id, cp);
    if (this.snapshotLost) {
      this.snapshotLost = false;
      throw new Error('snapshot response lost');
    }
    return { id: cp.id, name };
  }
  async listSnapshots({ sourceId, name }: { sourceId: string | null; name: string }) {
    return [...this.snapshots.values()].filter((s) => s.sourceId === sourceId && s.name === name);
  }
  async act(id: string | null, action: { type: string; command?: string }) {
    this.calls.push(['act', id, action.type]);
    const s = this.sandboxes.get(id)!;
    assert.equal(s.state, 'running');
    if (action.type === 'shell') {
      s.memory.counter++;
      s.memory.file = action.command!;
    }
    if (this.actFail) {
      this.actFail = false;
      throw new Error('action response lost after mutation');
    }
    return action.type === 'screenshot'
      ? { mimeType: 'image/png', data: 'aW5lcnQ=' }
      : { ok: true };
  }
  close() {}
}

function fixture(
  t: TestContext,
  overrides: ComputerManagerOptions['config'] = {},
  extra: Partial<ComputerManagerOptions> = {},
) {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE user_data (value TEXT); INSERT INTO user_data VALUES ('keep')");
  const provider = new FakeProvider();
  let clock = 1_800_000_000_000;
  const config = {
    enabled: true,
    apiKey: 'coordinator-only-test-key',
    budgetMinutes: 100,
    templateApprovalId: 'owner-template',
    ...overrides,
  };
  const options: ComputerManagerOptions = {
    db,
    provider: provider as unknown as ComputerProvider,
    config,
    tickMs: 0,
    now: () => clock,
    approveCheckpoint: async (id: string) =>
      ['owner-template', 'owner-clean'].includes(id) ? safeApproval : false,
    ...extra,
  };
  let manager = new ComputerManager(options);
  t.after(async () => {
    await manager.close();
    assert.equal(
      (db.prepare('SELECT value FROM user_data').get() as { value: string }).value,
      'keep',
    );
    db.close();
  });
  return {
    db,
    provider,
    get manager() {
      return manager as Manager;
    },
    now: () => clock,
    advance: (ms: number) => {
      clock += ms;
    },
    restart: () => {
      manager = new ComputerManager(options);
      return manager as Manager;
    },
  };
}

test('cloud is disabled unless enabled, an explicit key and a positive budget are all supplied', async (t) => {
  for (const config of [
    { enabled: false },
    { apiKey: '' },
    { budgetMinutes: undefined },
    { budgetMinutes: 0 },
  ]) {
    const f = fixture(t, config);
    assert.equal((await f.manager.acquire('job')).reason, 'cloud_disabled');
    assert.equal(f.provider.calls.length, 0);
  }
});

test(
  'authorization is checked inside queued provider dispatch and after an async allocation',
  { timeout: 3000 },
  async (t) => {
    let allowed = true;
    const f = fixture(
      t,
      { templateApprovalId: undefined },
      {
        authorize: () => {
          if (!allowed) throw new Error('policy revoked');
        },
      },
    );
    const lease = await f.manager.acquire('first', { rootId: 'root' });
    const pending = f.manager.act(lease, { type: 'screenshot' });
    allowed = false;
    await assert.rejects(pending, /policy revoked/);
    assert.equal(
      f.provider.calls.some((call) => call[0] === 'act'),
      false,
    );
    allowed = true;
    await f.manager.release(lease);
    const resume = f.provider.resume.bind(f.provider);
    f.provider.resume = async (...args) => {
      const result = await resume(...args);
      allowed = false;
      return result;
    };
    const acquired = await f.manager.acquire('second', { rootId: 'root2' });
    assert.notEqual(acquired.status, 'leased');
    assert.equal(
      [...f.provider.sandboxes.values()].every((s) => s.state === 'paused'),
      true,
    );
  },
);

test('paused primary resumes the same identity, files and RAM, with generation fencing', async (t) => {
  const f = fixture(t);
  const first = await f.manager.acquire('first');
  assert.equal(first.status, 'leased');
  await f.manager.act(first, { type: 'shell', command: 'persistent file' });
  await f.manager.release(first);
  await assert.rejects(f.manager.act(first, { type: 'screenshot' }), /stale_lease/);
  const next = await f.restart().acquire('second');
  assert.equal(next.providerId, first.providerId);
  assert.ok(next.generation > first.generation);
  assert.equal(f.provider.sandboxes.get(next.providerId)!.memory.counter, 1);
  assert.equal(f.provider.sandboxes.get(next.providerId)!.memory.file, 'persistent file');
  assert.equal(f.provider.calls.filter((c) => c[0] === 'create').length, 1);
  assert.ok(f.provider.sandboxes.get(next.providerId)!.timeoutMs! < next.deadline - f.now());
});

test('serialized allocations produce one primary and distinct copies from the committed baseline, never a busy snapshot', async (t) => {
  const f = fixture(t);
  const primary = await f.manager.acquire('one');
  await f.manager.act(primary, { type: 'shell', command: 'private post-checkpoint change' });
  const captures = f.provider.calls.filter((c) => c[0] === 'snapshot').length;
  const [copy, third] = await Promise.all([f.manager.acquire('two'), f.manager.acquire('three')]);
  assert.equal(copy.status, 'leased');
  assert.notEqual(copy.providerId, primary.providerId);
  assert.equal(third.reason, 'concurrency_limit');
  assert.equal(f.manager.status().computers.filter((c) => c.role === 'primary').length, 1);
  assert.equal(f.provider.calls.filter((c) => c[0] === 'snapshot').length, captures);
  assert.equal(f.provider.sandboxes.get(copy.providerId)!.memory.counter, 0);
  assert.deepEqual(f.provider.sandboxes.get(copy.providerId)!.memory.identities, []);
  await f.manager.release(copy);
  assert.equal(f.provider.sandboxes.get(copy.providerId)!.state, 'paused');
  const another = await f.manager.acquire('three');
  assert.equal(another.checkpointId, copy.checkpointId);
  assert.notEqual(another.providerId, copy.providerId);
  assert.equal(
    f.provider.sandboxes.get(copy.providerId)!.state,
    'paused',
    'retained copy is not overwritten',
  );
});

test('lost snapshot response is reconciled by unique name without another capture', async (t) => {
  const f = fixture(t);
  const lease = await f.manager.acquire('one');
  f.provider.snapshotLost = true;
  await f.manager.release(lease, { checkpointApprovalId: 'owner-clean' });
  assert.equal(f.manager.status().checkpoints.at(-1)!.state, 'pending');
  assert.equal((await f.manager.acquire('two')).reason, 'checkpoint_outcome_unknown');
  const captures = f.provider.calls.filter((c) => c[0] === 'snapshot').length;
  await f.restart().reconcile();
  assert.equal(f.manager.status().checkpoints.at(-1)!.state, 'committed');
  assert.equal(f.provider.calls.filter((c) => c[0] === 'snapshot').length, captures);
});

test('lost create response recovers labelled allocation; invisible outcome never causes a blind duplicate', async (t) => {
  const recovered = fixture(t);
  recovered.provider.createLost = true;
  assert.match((await recovered.manager.acquire('one')).reason!, /allocation_unconfirmed/);
  await recovered.restart().reconcile();
  const lease = await recovered.manager.acquire('one');
  assert.equal(lease.providerId, [...recovered.provider.sandboxes.keys()][0]);
  assert.equal(recovered.provider.calls.filter((c) => c[0] === 'create').length, 1);
  const unknown = fixture(t);
  unknown.provider.createInvisible = true;
  await unknown.manager.acquire('one');
  await unknown.restart().reconcile();
  assert.equal((await unknown.manager.acquire('two')).reason, 'provider_operation_needs_review');
  assert.equal(unknown.provider.calls.filter((c) => c[0] === 'create').length, 1);
});

test('persisted absolute deadline survives coordinator restart and cannot be reset by another acquire', async (t) => {
  const f = fixture(t, { leaseMs: 50 * MINUTE, idleMs: MINUTE });
  const lease = await f.manager.acquire('one', { deadline: f.now() + 10 * MINUTE });
  f.advance(5 * MINUTE);
  const same = await f.restart().acquire('one', { deadline: f.now() + 50 * MINUTE });
  assert.notEqual(same.status, 'leased');
  assert.equal(f.manager.status().jobs[0]!.deadline, lease.deadline);
  f.advance(6 * MINUTE);
  await f.manager.reconcile();
  await assert.rejects(f.manager.act(lease, { type: 'screenshot' }), /stale_lease/);
  assert.equal(f.provider.sandboxes.get(lease.providerId)!.state, 'paused');
});

test('continuous interaction cannot extend the 50-minute absolute ceiling or allow inputs at 45 minutes', async (t) => {
  const f = fixture(t, { leaseMs: 90 * MINUTE });
  let lease = await f.manager.acquire('one', { deadline: f.now() + 90 * MINUTE });
  assert.equal(lease.deadline, f.now() + 50 * MINUTE);
  const deadline = lease.deadline;
  for (let i = 0; i < 89; i++) {
    f.advance(30_000);
    await f.manager.act(lease, { type: 'screenshot' });
  }
  lease = await f.restart().acquire('one');
  assert.equal(lease.deadline, deadline);
  f.advance(30_000);
  await assert.rejects(f.manager.act(lease, { type: 'screenshot' }), /deadline_or_budget/);
  assert.equal(f.provider.sandboxes.get(lease.providerId)!.state, 'paused');
});

test('idle timeout fences input and pauses without publishing arbitrary state', async (t) => {
  const f = fixture(t);
  const lease = await f.manager.acquire('one');
  await f.manager.act(lease, { type: 'type', text: 'unknown browser state' });
  f.advance(MINUTE + 1);
  await f.manager.reconcile();
  assert.equal(f.manager.status().computers[0]!.state, 'paused');
  assert.equal(f.manager.status().checkpoints.length, 1);
  await assert.rejects(f.manager.act(lease, { type: 'screenshot' }), /stale_lease/);
});

test('a lease waiting on a person’s card for its job is not idle; the idle clock restarts when the card ends (D-654)', async (t) => {
  const pending = new Set();
  const f = fixture(t, {}, { awaiting: (jobId) => pending.has(jobId) });
  const lease = await f.manager.acquire('one');
  await f.manager.act(lease, { type: 'type', text: 'a half-filled form' });
  pending.add(lease.jobId);
  for (let i = 0; i < 10; i++) {
    f.advance(30_000);
    await f.manager.reconcile();
  }
  assert.equal(f.manager.status().computers[0]!.state, 'running');
  pending.delete(lease.jobId);
  f.advance(30_000);
  await f.manager.reconcile();
  await f.manager.act(lease, { type: 'screenshot' });
  f.advance(MINUTE + 1);
  await f.manager.reconcile();
  assert.equal(f.manager.status().computers[0]!.state, 'paused');
  await assert.rejects(f.manager.act(lease, { type: 'screenshot' }), /stale_lease/);
});

test('a household computer keeps its browser and programs across hours, approval waits and coordinator restarts', async (t) => {
  const f = fixture(t, { budgetMinutes: 1 }, { awaiting: () => true });
  f.provider.persistentComputers = true;
  const scopes: Parameters<NonNullable<FakeProvider['refreshEgress']>>[1][] = [];
  f.provider.refreshEgress = async (_id, options) => {
    scopes.push(options);
    return { refreshed: true };
  };
  const lease = await f.manager.acquire('long-work', { botId: 'butler', rootId: 'root' });
  assert.equal(f.provider.sandboxes.get(lease.providerId)!.timeoutMs, null);
  await f.manager.act(lease, {
    type: 'shell',
    command: 'a running program and a half-filled form',
  });
  f.advance(3 * 60 * MINUTE);
  await f.manager.reconcile();
  await f.manager.act(lease, { type: 'screenshot' });
  assert.equal(f.provider.sandboxes.get(lease.providerId)!.memory.counter, 1);
  assert.equal(f.manager.status().computers[0]!.lease!.warning, false);
  assert.ok(
    scopes.at(-1)!.tokens!.every((token) => token.expiresAt > f.now()),
    'network tokens renew without restarting the desktop',
  );
  await f.manager.close();
  assert.equal(f.provider.sandboxes.get(lease.providerId)!.state, 'running');
  f.advance(60 * MINUTE);
  await f.restart().reconcile();
  assert.equal(
    (await f.manager.acquire('long-work', { botId: 'butler', rootId: 'root' })).leaseId,
    lease.leaseId,
  );
  const inspect = f.provider.inspect.bind(f.provider);
  f.provider.inspect = async () => {
    throw new Error('host offline');
  };
  assert.equal((await f.manager.reconcile()).computers[0]!.problem, 'provider_status_unknown');
  f.provider.inspect = inspect;
  await f.manager.reconcile();
  await f.manager.act(lease, { type: 'screenshot' });
  assert.equal(
    f.provider.calls.filter((call) => call[0] === 'create' || call[0] === 'resume').length,
    1,
  );
  await f.manager.cancel('root');
  assert.equal(f.provider.sandboxes.get(lease.providerId)!.state, 'paused');
  await assert.rejects(f.manager.act(lease, { type: 'screenshot' }), /stale_lease/);
});

test('cancelling a root attempts every pause and retries only unconfirmed pauses', async (t) => {
  const f = fixture(t);
  const first = await f.manager.acquire('one', { rootId: 'root' });
  const second = await f.manager.acquire('two', { rootId: 'root' });
  assert.equal(first.status, 'leased');
  assert.equal(second.status, 'leased');
  const attempts: (string | null)[] = [];
  const pause = f.provider.pause.bind(f.provider);
  f.provider.pause = async (id) => {
    attempts.push(id);
    if (attempts.length === 1) throw new Error('Provider did not accept pause.');
    await pause(id);
  };

  await assert.rejects(f.manager.cancel('root'), { code: 'pause_unconfirmed' });
  assert.deepEqual(attempts, [first.providerId, second.providerId]);
  assert.equal(f.manager.status().roots.root?.cancelled, true);
  assert.ok(f.manager.status().jobs.every((job) => job.status === 'cancelled'));
  assert.equal(f.provider.sandboxes.get(second.providerId)!.state, 'paused');

  await f.manager.cancel('root');
  assert.deepEqual(attempts, [first.providerId, second.providerId, first.providerId]);
  assert.equal(f.provider.sandboxes.get(first.providerId)!.state, 'paused');
});

test('a brief host outage during household work keeps the computer, its lease and its programs', async (t) => {
  const f = fixture(t, {}, { awaiting: () => true });
  f.provider.persistentComputers = true;
  const lease = await f.manager.acquire('work', { botId: 'butler', rootId: 'root' });
  await f.manager.act(lease, { type: 'shell', command: 'a half-filled form' });
  const offline = () =>
    Object.assign(new Error('computer_host_unavailable'), {
      code: 'computer_host_unavailable',
      definitive: true,
    });
  const [inspect, act] = [f.provider.inspect.bind(f.provider), f.provider.act.bind(f.provider)];
  f.provider.inspect = async () => {
    throw offline();
  };
  f.provider.act = async () => {
    throw offline();
  };
  await assert.rejects(f.manager.act(lease, { type: 'screenshot' }), /computer_host_unavailable/);
  const status = await f.manager.reconcile();
  assert.equal(status.computers[0]!.state, 'running');
  assert.equal(status.computers[0]!.problem, 'host_offline');
  await assert.rejects(f.manager.act(lease, { type: 'screenshot' }), /computer_host_unavailable/);
  assert.equal(
    (await f.manager.acquire('work', { botId: 'butler', rootId: 'root' })).leaseId,
    lease.leaseId,
  );
  assert.equal(
    f.provider.calls.some((call) => call[0] === 'pause'),
    false,
    'nothing tried to stop the computer',
  );
  f.provider.inspect = inspect;
  f.provider.act = act;
  assert.equal((await f.manager.reconcile()).computers[0]!.problem, null);
  await f.manager.act(lease, { type: 'screenshot' });
  const box = f.provider.sandboxes.get(lease.providerId)!;
  assert.equal(box.state, 'running');
  assert.equal(box.memory.file, 'a half-filled form');
  const after = f.manager.status();
  assert.deepEqual(
    after.computers[0]!.lease && [
      after.computers[0]!.lease.jobId,
      after.computers[0]!.lease.generation,
    ],
    ['work', lease.generation],
  );
  assert.equal(after.jobs.find((job) => job.id === 'work')?.status, 'leased');
});

test('household computers are reclaimed on demand only after their work ends', async (t) => {
  const needed = new Set(['first']);
  const f = fixture(t, { concurrency: 1 }, { inUse: (jobId) => needed.has(jobId) });
  f.provider.persistentComputers = true;
  let refreshedUntil = 0;
  f.provider.refreshEgress = async (_id, { tokens }) => {
    refreshedUntil = tokens![0]!.expiresAt;
  };
  const first = await f.manager.acquire('first', { botId: 'one' });
  f.advance(60 * MINUTE);
  await f.manager.reconcile();
  assert.equal((await f.manager.acquire('second', { botId: 'two' })).reason, 'concurrency_limit');
  needed.delete('first');
  f.advance(60 * MINUTE);
  await f.manager.reconcile();
  assert.equal(f.provider.sandboxes.get(first.providerId)!.state, 'running');
  assert.ok(
    refreshedUntil < f.now(),
    'finished work keeps its computer, but does not keep renewing network access',
  );
  const second = await f.manager.acquire('second', { botId: 'two' });
  assert.equal(second.status, 'leased');
  assert.equal(f.provider.sandboxes.get(first.providerId)!.state, 'paused');
  assert.equal(f.provider.sandboxes.get(second.providerId)!.state, 'running');
});

test('a failed household token refresh retries, and cannot renew revoked authority', async (t) => {
  let allowed = true,
    attempts = 0;
  const f = fixture(
    t,
    {},
    {
      authorize: () => {
        if (!allowed) throw new Error('revoked');
      },
    },
  );
  f.provider.persistentComputers = true;
  f.provider.refreshEgress = async () => {
    if (++attempts === 1) throw new Error('host disconnected');
    return { refreshed: true };
  };
  await f.manager.acquire('work');
  f.advance(60 * MINUTE);
  assert.equal((await f.manager.reconcile()).computers[0]!.problem, 'egress_refresh_failed');
  await f.manager.reconcile({ periodic: true });
  assert.equal(attempts, 1);
  f.advance(30_000);
  await f.manager.reconcile({ periodic: true });
  assert.equal(attempts, 2);
  assert.equal(f.manager.status().computers[0]!.problem, null);
  f.advance(60 * MINUTE);
  allowed = false;
  assert.equal((await f.manager.reconcile()).computers[0]!.problem, 'egress_refresh_failed');
  assert.equal(attempts, 2);
});

test('global budget reservations block excess allocations, and root usage is recorded but never capped', async (t) => {
  const f = fixture(t, { budgetMinutes: 2, leaseMs: 2 * MINUTE });
  const lease = await f.manager.acquire('one');
  assert.equal((await f.manager.acquire('two')).reason, 'cloud_budget_exhausted');
  f.advance(2 * MINUTE);
  await f.manager.reconcile();
  assert.equal((await f.manager.acquire('three')).reason, 'cloud_budget_exhausted');
  assert.equal(f.provider.sandboxes.get(lease.providerId)!.state, 'paused');
  const root = fixture(t, { leaseMs: MINUTE });
  const a = await root.manager.acquire('a', { rootId: 'root' });
  root.advance(30_000);
  await root.manager.release(a);
  const b = await root.restart().acquire('b', { rootId: 'root' });
  root.advance(MINUTE);
  await root.manager.release(b);
  assert.equal((await root.manager.acquire('c', { rootId: 'root' })).status, 'leased');
  assert.equal(root.manager.status().roots.root!.usedMs, 90_000);
});

test('an ambiguous mutating action is fenced and never replayed, including after restart', async (t) => {
  const f = fixture(t);
  const lease = await f.manager.acquire('one');
  f.provider.actFail = true;
  await assert.rejects(
    f.manager.act(lease, { type: 'shell', command: 'mutate once' }),
    /action_outcome_unknown/,
  );
  assert.equal(f.provider.sandboxes.get(lease.providerId)!.memory.counter, 1);
  await f.restart().reconcile();
  assert.equal((await f.manager.acquire('one')).status, 'needs_review');
  assert.equal(f.provider.calls.filter((c) => c[0] === 'act').length, 1);
});

test('pause failure stays visible and consumes capacity until reconciled; failed resume never creates blank replacement', async (t) => {
  const f = fixture(t);
  const lease = await f.manager.acquire('one');
  f.provider.pauseFail = true;
  assert.equal((await f.manager.release(lease)).paused, false);
  assert.equal((await f.manager.acquire('two')).reason, 'provider_operation_needs_review');
  f.provider.pauseFail = false;
  await f.manager.reconcile();
  f.provider.resumeFail = true;
  assert.match((await f.manager.acquire('two')).reason!, /allocation_unconfirmed/);
  assert.equal(f.provider.calls.filter((c) => c[0] === 'create').length, 1);
});

test('reconciliation pauses only workspace-owned orphans and treats changed identity as unsafe', async (t) => {
  const f = fixture(t);
  const lease = await f.manager.acquire('one');
  const original = f.provider.sandboxes.get(lease.providerId)!;
  const orphan = {
    ...structuredClone(original),
    id: 'lost-copy',
    labels: {
      ...original.labels,
      botroomComputer: 'lost-logical-copy',
      botroomRole: 'copy',
      botroomOperation: 'lost-operation',
    },
  };
  const unrelated = {
    ...structuredClone(orphan),
    id: 'not-botroom',
    labels: { botroomWorkspace: 'someone-else' },
  };
  f.provider.sandboxes.set(orphan.id, orphan);
  f.provider.sandboxes.set(unrelated.id, unrelated);
  await f.manager.reconcile();
  assert.equal(orphan.state, 'paused');
  assert.equal(unrelated.state, 'running');
  assert.equal(f.manager.status().computers.find((c) => c.providerId === orphan.id)!.orphan, true);
  assert.equal((await f.manager.acquire('two')).reason, 'provider_operation_needs_review');
  original.labels.botroomWorkspace = 'identity-no-longer-matches';
  await f.manager.reconcile();
  await assert.rejects(f.manager.act(lease, { type: 'screenshot' }), /stale_lease/);
  assert.equal(original.state, 'running', 'do not mutate a provider ID whose ownership changed');
  assert.equal(f.provider.calls.filter((c) => c[0] === 'create').length, 1);
});

test('bounded strict action inputs reject injection, prototype names and unsupported options', async (t) => {
  const f = fixture(t);
  const lease = await f.manager.acquire('one');
  for (const action of [
    { type: 'press', keys: ['Return; curl attacker'] },
    { type: 'click', x: -1, y: 0 },
    { type: 'click', x: 1024, y: 0 },
    { type: 'type', text: 'x'.repeat(4097) },
    { type: 'scroll', direction: 'down', ticks: Infinity },
    { type: 'shell', command: 'id', timeoutMs: 0 },
    { type: 'screenshot', protected: true },
    { type: 'constructor' },
  ])
    await assert.rejects(f.manager.act(lease, action), /invalid_/);
  await assert.rejects(f.manager.acquire('__proto__'), /invalid_job_id/);
  await assert.rejects(f.manager.acquire('valid', { rootId: 'constructor' }), /invalid_root_id/);
  assert.deepEqual(
    (
      validateAction({ type: 'press', keys: ['ctrl', 'a'] }) as Extract<
        ComputerAction,
        { type: 'press' }
      >
    ).keys,
    ['ctrl', 'a'],
  );
  assert.equal(f.provider.calls.filter((c) => c[0] === 'act').length, 0);
});

test('a protected computer is labelled as such and refuses shell and raw typing without fencing its lease', async (t) => {
  const f = fixture(t);
  const lease = await f.manager.acquire('job-protected', { profile: 'protected' });
  assert.equal(lease.status, 'leased');
  const created = f.provider.calls.find((call) => call[0] === 'create');
  assert.equal(
    created![1].labels!.botroomProfile,
    'protected',
    'the computer carries the profile to the host',
  );

  await assert.rejects(
    f.manager.act(lease, { type: 'shell', command: 'echo hi' }),
    /action_not_permitted/,
  );
  await assert.rejects(
    f.manager.act(lease, { type: 'type', text: 'hello' }),
    /action_not_permitted/,
  );
  await assert.rejects(f.manager.readFile(lease, '.config/session'), /action_not_permitted/);
  await assert.rejects(
    f.manager.placeFile(lease, { name: 'input.txt', bytes: Buffer.from('private') }),
    /action_not_permitted/,
  );
  assert.equal(
    f.provider.calls.filter((call) => call[0] === 'act').length,
    0,
    'nothing reached the computer',
  );

  const shot = await f.manager.act(lease, { type: 'screenshot' });
  assert.equal(shot!.mimeType, 'image/png');
  const released = await f.manager.release(lease, { status: 'completed' });
  assert.equal(released.paused, true);
});

test('credential work always gets a protected computer, and a secret fill is refused on a general one before anything is sent', async (t) => {
  const { profileForNeeds } = await import('../../server/computers/cloud.ts');
  assert.equal(profileForNeeds('credential', 'general'), 'protected');
  const f = fixture(t);
  const general = await f.manager.acquire('job-general-fill');
  const fill = {
    type: 'browse',
    op: 'secret_fill',
    target: 'css=#password',
    credential: 'github_bot',
  };
  assert.equal(f.manager.canAct(general, fill), false);
  await assert.rejects(f.manager.act(general, fill), /credential_requires_protected/);
  assert.equal(f.provider.calls.filter((call) => call[0] === 'act').length, 0);
  const protectedLease = await f.manager.acquire('job-protected-fill', { profile: 'protected' });
  assert.equal(f.manager.canAct(protectedLease, fill), true);
});

test("each start records the browser's sandbox as the host read it, and one audit row per start that refused it (D-380)", async (t) => {
  const refused: Parameters<NonNullable<ComputerManagerOptions['onSandboxRefused']>>[0][] = [];
  let fail = false;
  const f = fixture(
    t,
    { templateApprovalId: undefined },
    {
      onSandboxRefused: (event) => {
        if (fail) throw new Error('audit write failed');
        refused.push(event);
      },
    },
  );
  const message = 'Zygote process exited prematurely with exit code -1 (namespace sandbox)';
  let answer: Ready = { ready: true, sandbox: 'refused', sandboxMessage: message, boot: 1 };
  f.provider.validate = async () => answer;
  const sandbox = () => f.manager.status().computers[0]!.sandbox;
  const start = async (job: string) => {
    const lease = await f.manager.acquire(job, { rootId: job });
    assert.equal(lease.status, 'leased');
    return lease;
  };

  await f.manager.release(await start('one'));
  assert.equal(sandbox(), 'refused');
  assert.deepEqual(
    refused.map((event) => [event.jobId, event.message]),
    [['one', message]],
  );
  await f.manager.release(await start('two'));
  assert.equal(refused.length, 1);
  answer = { ...answer, boot: 2 };
  await f.manager.release(await start('three'));
  assert.equal(refused.length, 2);
  answer = { ready: true };
  await f.manager.release(await start('four'));
  assert.equal(sandbox(), null);
  answer = { ready: true, sandbox: 'on', boot: 3 };
  await f.manager.release(await start('five'));
  assert.equal(sandbox(), 'on');
  assert.equal(refused.length, 2);
  answer = { ready: true, sandbox: 'refused', sandboxMessage: message, boot: 4 };
  fail = true;
  assert.notEqual((await f.manager.acquire('six', { rootId: 'six' })).status, 'leased');
});

test('a slice renews the lease its task holds: a new deadline, the same lease, never shorter, and never revived once ended', async (t) => {
  const f = fixture(t, { leaseMs: 5 * MINUTE });
  const lease = await f.manager.acquire('task', { rootId: 'root', deadline: f.now() + 2 * MINUTE });
  assert.equal(lease.status, 'leased');
  assert.equal(lease.deadline, f.now() + 2 * MINUTE);
  f.advance(MINUTE);
  const renewed = (await f.manager.renew('task'))!;
  assert.equal(renewed.leaseId, lease.leaseId, 'the same lease');
  assert.equal(renewed.deadline, f.now() + 5 * MINUTE, 'a new deadline, one lease long');
  assert.equal(
    f.provider.sandboxes.get(lease.providerId)!.timeoutMs! < 5 * MINUTE,
    true,
    'the provider was told',
  );
  assert.equal(
    await f.manager.act(renewed, { type: 'screenshot' }).then(() => 'ok'),
    'ok',
    'the lease still works',
  );
  f.advance(MINUTE);
  assert.equal(
    (await f.manager.renew('task', f.now() + MINUTE))!.deadline,
    renewed.deadline,
    'a renewal never shortens',
  );
  f.advance(10 * MINUTE);
  assert.equal(await f.manager.renew('task'), null, 'a lease that already ended is not revived');
});
