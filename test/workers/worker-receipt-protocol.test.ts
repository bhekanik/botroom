import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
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
  result?: unknown;
};

function fixture(t: TestContext) {
  const dir = mkdtempSync(
    join(process.env.BOTROOM_TEST_TMPDIR || tmpdir(), 'botroom-receipt-protocol-'),
  );
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  const config = {
    coordinatorUrl: 'http://127.0.0.1:1',
    name: 'Protocol fixture',
    stateDir: join(dir, 'state'),
    workspaces: { scratch: workspace },
    commands: { node: { binary: process.execPath } },
  };
  const frames: Frame[] = [],
    runs: string[] = [];
  const open = () => {
    const agent = new WorkerAgent(config, { send: (frame) => frames.push(frame) });
    agent.perform = async (job) => {
      runs.push(job.id);
      return { exitCode: 0, output: 'ran' };
    };
    t.after(() => agent.close());
    return agent;
  };
  const worker = open();
  const job = (id: string): DispatchedJob => ({
    id,
    kind: 'command',
    command: 'node',
    workspaceId: 'scratch',
    args: [],
    deadline: Date.now() + 5000,
  });
  const seedRow = (id: string, status: string, acked = 0) =>
    worker.db
      .prepare('INSERT INTO jobs(id,generation,status,result,acked) VALUES (?,1,?,?,?)')
      .run(id, status, JSON.stringify({ output: 'kept' }), acked);
  const mark = () => frames.length;
  const since = (from: number) =>
    frames.slice(from).map((frame) => `${frame.type}:${frame.status ?? ''}`);
  return { worker, open, frames, runs, job, seedRow, mark, since };
}

test('an operation ID that is retired, retained or compacted never starts a process again', async (t) => {
  const f = fixture(t);
  f.seedRow('retained-done', 'completed');
  f.seedRow('retained-review', 'needs_review');
  f.worker.retention.recordNotStarted('retired-detail', 1, 'failed', { error: 'slot busy' });
  f.worker.db
    .prepare("INSERT INTO retired_jobs VALUES ('compacted',1,'completed','hash',NULL)")
    .run();
  for (const id of ['retained-done', 'retained-review', 'retired-detail', 'compacted']) {
    for (const generation of [1, 2]) await f.worker.execute(f.job(id), generation);
  }
  assert.deepEqual(f.runs, []);
  const answers = (id: string) =>
    f.frames.filter((frame) => frame.jobId === id && frame.type === 'complete');
  for (const [id, status] of [
    ['retained-done', 'completed'],
    ['retained-review', 'needs_review'],
    ['retired-detail', 'failed'],
    ['compacted', 'needs_review'],
  ] as const)
    assert.deepEqual(
      answers(id).map((frame) => [frame.generation, frame.status]),
      [
        [1, status],
        [1, status],
      ],
      `${id}: each request is answered once, under the generation that owns it`,
    );
  assert.equal((answers('compacted').at(-1)!.result as { retired: boolean }).retired, true);
  await f.worker.execute(f.job('never-seen'), 1);
  assert.deepEqual(f.runs, ['never-seen']);
});

test('cancel and ack answer only for the generation that owns the operation', async (t) => {
  const f = fixture(t);
  f.seedRow('retained-done', 'completed');
  f.worker.retention.recordNotStarted('retired-detail', 1, 'failed', { error: 'slot busy' });
  f.seedRow('unacknowledged', 'completed');
  for (const id of ['retained-done', 'unacknowledged'])
    f.worker.db
      .prepare('INSERT INTO events VALUES (?,1,?)')
      .run(id, JSON.stringify({ type: 'event', jobId: id, generation: 1, sequence: 1 }));
  let from = f.mark();
  await f.worker.handleMessage(
    fake<ReceivedMessage>({ type: 'cancel', jobId: 'retired-detail', generation: 2 }),
  );
  await f.worker.handleMessage(
    fake<ReceivedMessage>({ type: 'cancel', jobId: 'retained-done', generation: 1 }),
  );
  await f.worker.handleMessage(
    fake<ReceivedMessage>({ type: 'cancel', jobId: 'retained-done', generation: 2 }),
  );
  await f.worker.handleMessage(
    fake<ReceivedMessage>({ type: 'ack', jobId: 'unknown', generation: 1 }),
  );
  await f.worker.handleMessage(
    fake<ReceivedMessage>({ type: 'cancel', jobId: 'unknown-zero', generation: 0 }),
  );
  assert.deepEqual(f.since(from), [], 'a stale, settled or unknown cancel says nothing');
  assert.equal(f.worker.row('unknown-zero'), undefined);
  await f.worker.handleMessage(
    fake<ReceivedMessage>({ type: 'cancel', jobId: 'retired-detail', generation: 1 }),
  );
  assert.deepEqual(
    f.since(from),
    ['receipt:failed', 'complete:failed'],
    'the owning generation gets the tombstone back',
  );
  await f.worker.handleMessage(
    fake<ReceivedMessage>({ type: 'ack', jobId: 'retained-done', generation: 2 }),
  );
  assert.equal(f.worker.row('retained-done')!.acked, 0, 'a stale ack does not settle the receipt');
  await f.worker.handleMessage(
    fake<ReceivedMessage>({ type: 'ack', jobId: 'retained-done', generation: 1 }),
  );
  assert.equal(f.worker.row('retained-done')!.acked, 1);
  f.seedRow('running', 'running');
  await f.worker.handleMessage(
    fake<ReceivedMessage>({ type: 'ack', jobId: 'running', generation: 1 }),
  );
  assert.equal(f.worker.row('running')!.acked, 0, 'an ack cannot settle a running operation');
  from = f.mark();
  await f.worker.handleMessage(
    fake<ReceivedMessage>({ type: 'cancel', jobId: 'cancelled-early', generation: 3 }),
  );
  assert.deepEqual(f.since(from), ['complete:cancelled']);
  await f.worker.execute(f.job('cancelled-early'), 3);
  assert.deepEqual(f.runs, [], 'a cancel that beat the execute leaves a tombstone');
  await f.worker.close();
  const restarted = f.open();
  from = f.mark();
  restarted.replay();
  assert.deepEqual(
    f.frames.slice(from).map((frame) => `${frame.type}:${frame.jobId}`),
    [
      'event:unacknowledged',
      'receipt:unacknowledged',
      'complete:unacknowledged',
      'receipt:running',
      'complete:running',
      'receipt:cancelled-early',
      'complete:cancelled-early',
    ],
    'a restart replays only what was never acknowledged',
  );
  assert.deepEqual(
    restarted.db
      .prepare('SELECT job_id FROM events')
      .all()
      .map((row) => row.job_id),
    ['unacknowledged'],
    'the acknowledgement removed the settled job’s events',
  );
});
