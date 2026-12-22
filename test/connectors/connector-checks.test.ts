import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import {
  ConnectorChecks,
  CHECKS,
  SHEETS_PROBE_ID,
} from '../../server/connectors/connector-checks.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { WorkerMessage } from '../../server/execution/index.ts';

type Sent = {
  type: string;
  generation: number;
  job: { id: string; operation: string; params: { spreadsheet: string } };
};
type Reply = (m: Sent, done: (result: { output: string; exitCode: number }) => void) => void;
type Options = ConstructorParameters<typeof ConnectorChecks>[0];

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/gog/${name}`, import.meta.url), 'utf8');
const EMAIL = 'owner@example.com';

class Socket extends EventEmitter {
  readyState = 1;
  messages: Sent[] = [];
  declare onExecute: (m: Sent) => void;
  constructor(onExecute: (m: Sent) => void) {
    super();
    this.onExecute = onExecute;
  }
  send(message: string) {
    const m = JSON.parse(message);
    this.messages.push(m);
    if (m.type === 'execute') queueMicrotask(() => this.onExecute?.(m));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

function setup(t: TestContext, reply: { current: Reply }, options: Partial<Options> = {}) {
  const { db } = new Store(':memory:');
  const execution = new Execution(db, { maxJobMs: 60_000 });
  const policy = new Policy(
    fake<ConstructorParameters<typeof Policy>[0]>({
      db,
      bots: () => [],
      bot: (id) => ({ id }),
      chat: (id) => ({ id, botId: 'bot', lineage: [] }),
    }),
  );
  execution.policy = policy;
  policy.computers = execution.access;
  t.after(() => {
    execution.close();
    db.close();
  });
  const { code } = execution.createEnrollment({
    capabilities: ['tool:gog', 'auth:gog'],
    botIds: ['*'],
    access: 'off',
  });
  const mac = execution.enroll({ code, name: 'MacBook MacBook' });
  const socket = new Socket((m) =>
    reply.current(m, (result) =>
      execution.receive(
        mac.workerId,
        fake<WorkerMessage>({
          type: 'complete',
          jobId: m.job.id,
          generation: m.generation,
          status: 'completed',
          result,
        }),
      ),
    ),
  );
  execution.attach(mac.workerId, socket);
  const hello = fake<WorkerMessage>({
    type: 'hello',
    version: 1,
    inventory: {
      capabilities: ['tool:gog'],
      connectors: { gog: { accounts: [EMAIL] } },
      platform: 'test',
      resources: { freeMemory: 1, cpuLoad: 0 },
    },
  });
  execution.receive(mac.workerId, hello);
  const events: Parameters<NonNullable<Options['event']>>[0][] = [];
  const checks = new ConnectorChecks({
    execution,
    store: { db, log: () => {} },
    waitMs: 2000,
    event: (detail) => events.push(detail),
    ...options,
  });
  return { execution, checks, socket, db, events };
}

const GOOD: Reply = (m, done) =>
  done({
    output:
      m.job.operation === 'drive_search'
        ? fixture('drive-search.json')
        : fixture('calendar-events.json'),
    exitCode: 0,
  });
const SHEETS_OFF: Reply = (m, done) =>
  m.job.operation === 'sheet_read'
    ? done({ output: fixture('sheets-api-disabled.stderr.txt'), exitCode: 6 })
    : GOOD(m, done);

test('a switched-off Sheets API shows with its console link, and the next good read clears it', async (t) => {
  const reply: { current: Reply } = { current: SHEETS_OFF };
  const { checks, execution, socket, events } = setup(t, reply);
  await checks.run();
  assert.deepEqual(
    socket.messages.filter((m) => m.type === 'execute').map((m) => m.job.operation),
    CHECKS.map((check) => check.operation),
  );
  const [problem, ...rest] = checks.problems('owner');
  assert.equal(rest.length, 0);
  assert.deepEqual(
    { email: problem!.email, label: problem!.label, code: problem!.code },
    { email: EMAIL, label: 'Google Sheets', code: 'api_not_enabled' },
  );
  assert.equal(
    problem!.link,
    'https://console.developers.google.com/apis/api/sheets.googleapis.com/overview?project=123456789012',
  );
  assert.match(problem!.fix, /click Enable/);
  assert.equal(
    socket.messages.find((m) => m.job?.operation === 'sheet_read')!.job.params.spreadsheet,
    SHEETS_PROBE_ID,
  );
  assert.equal(execution.jobs().length, 0);

  assert.deepEqual(
    events.map(({ workerId: _id, ...rest }) => rest),
    [
      {
        account: 'owner',
        computer: 'MacBook MacBook',
        email: EMAIL,
        service: 'sheets',
        code: 'api_not_enabled',
      },
    ],
  );
  await checks.run();
  assert.equal(events.length, 1);
  reply.current = GOOD;
  await checks.run();
  assert.deepEqual(checks.problems('owner'), []);
  assert.equal(events.at(-1)!.code, 'ok');
  for (const [output, expected] of [
    ['googleapi: Error 404: Requested entity was not found., notFound', null],
    ['googleapi: Error 429: Too Many Requests, rateLimitExceeded', 'rate_limited'],
    ['googleapi: Error 503: Backend Error, backendError', 'provider_down'],
    ['unrecognized failure', 'failed'],
  ] as const) {
    reply.current = (m, done) =>
      m.job.operation === 'sheet_read' ? done({ output, exitCode: 1 }) : GOOD(m, done);
    await checks.run();
    assert.deepEqual(
      checks.problems('owner').map((row) => row.code),
      expected ? [expected] : [],
    );
  }
});

test('an expired sign-in shows on every service, and a computer that is asleep keeps last night’s answer', async (t) => {
  const reply: { current: Reply } = {
    current: (m, done) =>
      done({ output: fixture('drive-search-invalid-grant.stderr.txt'), exitCode: 1 }),
  };
  const { checks, execution } = setup(t, reply);
  await checks.run();
  assert.deepEqual(
    checks.problems('owner').map((row) => [row.label, row.code]),
    [
      ['Google Calendar', 'sign_in_expired'],
      ['Google Drive', 'sign_in_expired'],
      ['Google Sheets', 'sign_in_expired'],
    ],
  );
  assert.equal(checks.problems('someone-else').length, 0);

  execution.db.prepare('UPDATE execution_workers SET seen=0').run();
  reply.current = GOOD;
  await checks.run();
  assert.equal(checks.problems('owner').length, 3);
});

test('a computer that was offline is recorded as not checked and raises nothing; a sign-in that works again afterwards clears it (D-707)', async (t) => {
  const reply: { current: Reply } = { current: GOOD };
  const { checks, execution, events } = setup(t, reply);
  execution.db.prepare('UPDATE execution_workers SET seen=0').run();
  await checks.run();
  const rows = checks.problems('owner');
  assert.deepEqual(
    [...new Set(rows.map((row) => [row.code, row.message].join('|')))],
    ['not_checked|Not checked: MacBook MacBook was offline.'],
  );
  assert.equal(events.length, 0, 'only a real failed read raises anything');
  execution.db.prepare('UPDATE execution_workers SET seen=?').run(Date.now());
  await checks.run();
  assert.deepEqual(checks.problems('owner'), []);
});

const EXPIRED: Reply = (m, done) =>
  done({ output: fixture('drive-search-invalid-grant.stderr.txt'), exitCode: 1 });

test('a dismissed account stays hidden until its problem changes or clears', async (t) => {
  const reply: { current: Reply } = { current: EXPIRED };
  let changed = 0;
  const { checks, execution } = setup(t, reply, { changed: () => changed++ });
  await checks.run();
  const [row] = checks.problems('owner');
  assert.throws(
    () => checks.dismiss('someone-else', { workerId: row!.workerId, email: EMAIL }),
    /not found/,
  );
  const before = changed;
  assert.deepEqual(checks.dismiss('owner', { workerId: row!.workerId, email: EMAIL }), {
    workerId: row!.workerId,
    email: EMAIL,
    dismissed: 3,
  });
  assert.equal(changed, before + 1);
  assert.deepEqual(checks.problems('owner'), []);

  await checks.run();
  assert.deepEqual(checks.problems('owner'), [], 'the same failure stays dismissed');

  reply.current = SHEETS_OFF;
  await checks.run();
  assert.deepEqual(
    checks.problems('owner').map((row) => row.code),
    ['api_not_enabled'],
    'a different failure shows again',
  );

  reply.current = GOOD;
  await checks.run();
  reply.current = EXPIRED;
  await checks.run();
  assert.equal(checks.problems('owner').length, 3, 'a failure after a good read shows again');
  assert.equal(execution.jobs().length, 0);
});

test('an account App connections already read is not checked on the computer and never shows', async (t) => {
  const reply: { current: Reply } = { current: EXPIRED };
  const covered = new Set<string>();
  const { checks, socket } = setup(t, reply, {
    appCovers: (owner, service, email) => covered.has(`${owner}|${service}|${email}`),
  });
  await checks.run();
  assert.equal(checks.problems('owner').length, 3);
  covered.add(`owner|calendar|${EMAIL}`);
  assert.deepEqual(
    checks.problems('owner').map((row) => row.service),
    ['drive', 'sheets'],
  );
  socket.messages.length = 0;
  await checks.run();
  assert.deepEqual(
    socket.messages.filter((m) => m.type === 'execute').map((m) => m.job.operation),
    ['drive_search', 'sheet_read'],
  );
  covered.clear();
  assert.deepEqual(
    checks.problems('owner').map((row) => row.service),
    ['drive', 'sheets'],
    'the covered row was removed rather than left stale',
  );
});
