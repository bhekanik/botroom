import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WorkerAgent } from '../../workers/agent.mjs';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { DispatchedJob, ReceivedMessage } from '../../workers/agent.mjs';

type Frame = {
  type: string;
  status?: unknown;
  jobId?: unknown;
  generation?: unknown;
  result: { originalStatus?: unknown; retired?: unknown; resultHash?: unknown };
};

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(process.env.BOTROOM_TEST_TMPDIR || tmpdir(), 'botroom-retention-'));
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  const config = {
    coordinatorUrl: 'http://127.0.0.1:1',
    name: 'Retention fixture',
    stateDir: join(dir, 'state'),
    workspaces: { scratch: workspace },
    commands: { node: { binary: process.execPath } },
  };
  const messages: Frame[] = [];
  let worker = new WorkerAgent(config, { send: (frame) => messages.push(frame as Frame) });
  t.after(() => worker.close());
  const job = (id: string): DispatchedJob => ({
    id,
    kind: 'command',
    command: 'node',
    workspaceId: 'scratch',
    args: ['-e', 'require("fs").appendFileSync("effect.txt","once\\n")'],
    deadline: Date.now() + 5000,
  });
  function seed(
    n: number,
    {
      prefix = 'past',
      status = 'completed',
      acked = 1,
    }: { prefix?: string; status?: string; acked?: number } = {},
  ) {
    worker.db.exec('BEGIN');
    try {
      const add = worker.db.prepare(
        'INSERT INTO jobs(id,generation,status,result,acked) VALUES (?,1,?,?,?)',
      );
      for (let i = 0; i < n; i++)
        add.run(
          `${prefix}-${i}`,
          status,
          JSON.stringify({ exitCode: 0, output: 'sensitive old output' }),
          acked,
        );
      worker.db.exec('COMMIT');
    } catch (error) {
      worker.db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    get worker() {
      return worker;
    },
    workspace,
    messages,
    job,
    seed,
    restart: async () => {
      await worker.close();
      worker = new WorkerAgent(config, { send: (frame) => messages.push(frame as Frame) });
    },
  };
}

test('only old acknowledged settled details compact; uncertain, unacknowledged and pending-approval records survive', (t) => {
  const f = fixture(t);
  f.seed(1, { prefix: 'uncertain', status: 'needs_review' });
  f.seed(1, { prefix: 'unacknowledged', acked: 0 });
  f.seed(1, { prefix: 'running', status: 'running', acked: 0 });
  f.seed(1, { prefix: 'pending' });
  f.worker.db
    .prepare('INSERT INTO approvals VALUES (?,?,?,?,?,?,NULL)')
    .run('approval-1', 'pending-0', 1, 'fingerprint', '{"sensitive":"review"}', Date.now() + 5000);
  f.seed(300);
  f.worker.db
    .prepare('INSERT INTO approvals VALUES (?,?,?,?,?,?,?)')
    .run(
      'old-allowed',
      'past-0',
      1,
      'fingerprint',
      '{"sensitive":"old review"}',
      Date.now() + 5000,
      'allow',
    );
  f.worker.compactJournal();
  assert.equal(f.worker.db.prepare('SELECT count(*) AS n FROM jobs').get()!.n, 260);
  for (const id of ['uncertain-0', 'unacknowledged-0', 'running-0', 'pending-0'])
    assert.ok(f.worker.row(id), id);
  assert.ok(f.worker.db.prepare('SELECT * FROM approvals WHERE id=?').get('approval-1'));
  assert.equal(
    f.worker.db.prepare('SELECT * FROM approvals WHERE id=?').get('old-allowed'),
    undefined,
  );
  assert.equal(f.worker.row('past-0'), undefined);
  assert.ok(f.worker.row('past-299'));
  assert.equal(f.worker.journalStatus().compactedReceipts, 44);
});

test('compaction is atomic: failure to remove details cannot leave conflicting retirement state', (t) => {
  const f = fixture(t);
  f.seed(257);
  f.worker.db.exec(
    "CREATE TRIGGER fail_compaction BEFORE DELETE ON jobs WHEN OLD.id='past-0' BEGIN SELECT RAISE(ABORT,'injected storage failure'); END",
  );
  assert.throws(() => f.worker.compactJournal(), /injected storage failure/);
  assert.ok(f.worker.row('past-0'));
  assert.equal(f.worker.journalStatus().compactedReceipts, 0);
  f.worker.db.exec('DROP TRIGGER fail_compaction');
  f.worker.compactJournal();
  assert.equal(f.worker.row('past-0'), undefined);
  assert.equal(f.worker.journalStatus().compactedReceipts, 1);
});

test('normal acknowledged work passes the old 2048-record ceiling without unbounded detailed history', async (t) => {
  const f = fixture(t);
  let executions = 0;
  f.worker.perform = async () => {
    executions++;
    return { exitCode: 0, output: `result-${executions}` };
  };
  f.seed(2090, { prefix: 'stress' });
  for (let i = 0; i < 10; i++) {
    const id = `live-${i}`;
    await f.worker.execute(f.job(id), 1);
    await f.worker.handleMessage(fake<ReceivedMessage>({ type: 'ack', jobId: id, generation: 1 }));
  }
  assert.equal(executions, 10);
  const status = f.worker.journalStatus();
  assert.equal(status.retainedOperations, 256);
  assert.equal(status.compactedReceipts, 1844);
  await f.worker.execute(f.job('stress-0'), 1);
  assert.equal(executions, 10, 'a retired id is not executed again');
  assert.equal(f.worker.db.prepare('SELECT count(*) AS n FROM events').get()!.n, 0);
  await f.restart();
  await f.worker.execute(f.job('stress-0'), 2);
  assert.equal(existsSync(join(f.workspace, 'effect.txt')), false, 'nor after a restart');
  const replies = f.messages.filter((frame) => frame.jobId === 'stress-0');
  const resultHash = createHash('sha256')
    .update(JSON.stringify({ exitCode: 0, output: 'sensitive old output' }))
    .digest('hex');
  assert.deepEqual(
    replies.map(({ type, generation, status, result }) => [
      type,
      generation,
      status,
      result.retired,
      result.originalStatus,
      result.resultHash,
    ]),
    ['receipt', 'complete', 'receipt', 'complete'].map((type) => [
      type,
      1,
      'needs_review',
      true,
      'completed',
      resultHash,
    ]),
  );
  assert.doesNotMatch(
    JSON.stringify([replies, f.worker.db.prepare('SELECT * FROM retired_jobs').all()]),
    /sensitive old output/,
  );
});

test('a full protected journal durably rejects new work and cancels before receipt, never executes later', async (t) => {
  const f = fixture(t);
  f.seed(2048, { acked: 0 });
  await f.worker.execute(f.job('rejected-while-full'), 1);
  assert.equal(
    f.messages.find((frame) => frame.type === 'complete' && frame.jobId === 'rejected-while-full')!
      .status,
    'failed',
  );
  await f.worker.handleMessage(
    fake<ReceivedMessage>({ type: 'cancel', jobId: 'cancelled-while-full', generation: 1 }),
  );
  f.worker.db.prepare('UPDATE jobs SET acked=1').run();
  f.worker.compactJournal();
  await f.restart();
  await f.worker.execute(f.job('rejected-while-full'), 2);
  await f.worker.execute(f.job('cancelled-while-full'), 2);
  assert.equal(existsSync(join(f.workspace, 'effect.txt')), false);
  assert.equal(
    f.messages
      .filter((frame) => frame.type === 'complete' && frame.jobId === 'cancelled-while-full')
      .at(-1)!.status,
    'cancelled',
  );
});
