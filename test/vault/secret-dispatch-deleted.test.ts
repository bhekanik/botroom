import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Execution } from '../../server/execution/execution.ts';
import { Vault } from '../../server/vault/vault.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { DispatchedJob, WorkerMessage } from '../../server/execution/index.ts';

type JobRow = { status: string; reason: string };
type Sent = { type: string; jobId?: string; generation?: number; job: DispatchedJob };

const SENTINEL = 'SENTINEL-7c1de93a';

class Socket extends EventEmitter {
  readyState = 1;
  messages: Sent[] = [];
  send(message: string) {
    this.messages.push(JSON.parse(message));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-secret-scan-'));
  const db = new DatabaseSync(join(dir, 'app.sqlite'));
  db.exec('PRAGMA journal_mode=WAL');
  let clock = 100_000;
  const execution = new Execution(db, { now: () => clock, maxJobMs: 60_000 });
  const vault = new Vault(db, 'test-server-secret');
  execution.secrets = vault;
  vault.owns = (account, botId) => account === 'owner' && botId === 'bot';
  t.after(() => {
    execution.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { code } = execution.createEnrollment({ capabilities: ['exec:general'], botIds: ['bot'] });
  const { workerId } = execution.enroll({ code, name: 'BuildHost' });
  const socket = new Socket();
  const connect = () => {
    execution.attach(workerId, socket);
    execution.receive(
      workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: {
          capabilities: ['exec:general'],
          platform: 'test',
          resources: { freeMemory: 1000, cpuLoad: 0 },
        },
      }),
    );
  };
  return {
    db,
    dir,
    execution,
    vault,
    socket,
    workerId,
    connect,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

const submit = (execution: Execution, workerId: string, requestId: string) =>
  execution.submit(
    { kind: 'shell', command: `printf '%s' {{secret:token}}`, workerId },
    { botId: 'bot', chatId: 'chat', requestId },
  );
const add = (vault: Vault) =>
  vault.add(
    'owner',
    { name: 'token', label: 'Token', allBots: true, botIds: [] },
    { value: SENTINEL },
  );
const executes = (socket: Socket) =>
  socket.messages.filter((message) => message.type === 'execute');

test('a secret deleted while the job waits ends the job before anything reaches the computer, says why, and a later save does not revive it', (t) => {
  const { db, execution, vault, socket, workerId, connect, advance } = fixture(t);
  add(vault);
  const job = submit(execution, workerId, 'deleted-1');
  vault.remove('owner', 'token');

  connect();
  execution.tick();

  assert.equal(executes(socket).length, 0, 'no command was sent');
  assert.equal(
    socket.messages.filter((message) => message.type === 'cancel').length,
    0,
    'the computer never heard of this job, so there is nothing for it to cancel',
  );
  const row = db
    .prepare('SELECT status, reason FROM execution_jobs WHERE id=?')
    .get(job.id) as JobRow;
  assert.equal(
    row.status,
    'cancelled',
    'the job is finished, not waiting on a computer that was never told about it',
  );
  assert.match(row.reason, /No secret named .?token.?/);
  assert.match(row.reason, /No command was started/);
  assert.ok(
    !execution.events(job.id).some((event) => event.kind === 'dispatch_unconfirmed'),
    'nothing is left to reconcile',
  );
  assert.ok(
    !vault.audit('owner').some((entry) => entry.event === 'used'),
    'a job that never ran did not use the secret',
  );

  add(vault);
  advance(5_000);
  execution.tick();
  assert.equal(executes(socket).length, 0);
  assert.equal(
    db.prepare('SELECT status FROM execution_jobs WHERE id=?').get(job.id)!.status,
    'cancelled',
  );
});

test('a secret that can no longer be read cancels the waiting job the same way', (t) => {
  const { db, execution, vault, socket, workerId, connect } = fixture(t);
  add(vault);
  const job = submit(execution, workerId, 'unreadable-1');
  db.prepare('UPDATE vault_values SET ciphertext=?').run(Buffer.from('not the sealed value'));

  connect();
  execution.tick();

  assert.equal(executes(socket).length, 0, 'no command was sent');
  const row = db
    .prepare('SELECT status, reason FROM execution_jobs WHERE id=?')
    .get(job.id) as JobRow;
  assert.equal(row.status, 'cancelled');
  assert.match(row.reason, /No command was started/);
});

test('a secret deleted after a send that was never confirmed does not claim the command did not start', (t) => {
  const { db, execution, vault, socket, workerId, connect, advance } = fixture(t);
  add(vault);
  connect();
  const job = submit(execution, workerId, 'resend-1');
  execution.tick();
  const sent = executes(socket);
  assert.equal(sent.length, 1, 'the first send went out');
  vault.remove('owner', 'token');

  advance(2_500);
  execution.tick();

  assert.equal(executes(socket).length, 1, 'the value is not sent again');
  assert.ok(
    socket.messages.some((message) => message.type === 'cancel' && message.jobId === job.id),
    'the computer may hold the first send, so it is told to stop',
  );
  const waiting = db
    .prepare('SELECT status, reason FROM execution_jobs WHERE id=?')
    .get(job.id) as JobRow;
  assert.equal(waiting.status, 'cancelling');
  assert.doesNotMatch(waiting.reason, /No command was started/);
  assert.match(waiting.reason, /No secret named .?token.?/);

  execution.receive(
    workerId,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: job.id,
      generation: sent[0]!.generation,
      status: 'cancelled',
      result: { output: '', exitCode: 0, error: 'Cancelled before receipt; no process started.' },
    }),
  );
  const settled = db
    .prepare('SELECT status, reason FROM execution_jobs WHERE id=?')
    .get(job.id) as JobRow;
  assert.equal(settled.status, 'cancelled');
  assert.match(
    settled.reason,
    /No secret named .?token.?/,
    'the reason outlives the computer’s acknowledgement',
  );
});
