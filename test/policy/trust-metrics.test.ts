import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Requesters } from '../../server/conversation/turn/requesters.ts';
import { fatigueMetrics } from '../../server/policy/trust-metrics.ts';

const NOW = Date.UTC(2026, 10, 11, 12);
const H = 60 * 60 * 1000,
  D = 24 * H;
const COMMAND = 'curl -sS https://api.example.com/private-command-text';
const read = (host: string) => ({
  sink: 'net.read',
  scope: { hosts: [host], methods: ['GET', 'HEAD'] },
  dataClass: 'private',
  expiry: '90d',
  expiries: ['30d', '90d'],
});
const send = (recipient: string) => ({
  sink: 'net.send',
  scope: { recipients: [recipient] },
  dataClass: 'private',
  expiry: '30d',
  expiries: ['30d', '90d'],
});

type CardSeed = {
  task?: string;
  root?: string;
  requestKey?: string;
  kind?: string;
  status: string;
  created: number;
  settled?: number | null;
  dwellMs?: number | null;
  offer?: ReturnType<typeof read> | ReturnType<typeof send> | null;
  requester?: string;
  botId?: string;
  chat?: string;
  extra?: Record<string, unknown>;
};
type CapabilitySeed = {
  sink?: string;
  scope: object;
  createdAt: number;
  expiresAt?: number;
  revokedAt?: number | null;
  botId?: string;
  account?: string;
};

function seed() {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  new Policy(store);
  const requesters = new Requesters(store.db);
  const bot = store.createBot({
    name: 'Ada',
    instructions: 'Help',
    provider: 'fake',
    model: 'fake',
  });
  const hidden = store.createBot({
    name: 'Hidden',
    instructions: 'Help',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('chat-a', bot.id, 'Chat');
  store.addChat('chat-h', hidden.id, 'Hidden chat');
  const db = store.db;
  const run = (
    id: string,
    created: number,
    {
      integrity = null,
      account = 'owner',
      chat = 'chat-a',
    }: { integrity?: string | null; account?: string; chat?: string } = {},
  ) => {
    db.prepare(
      "INSERT INTO runs(id,chatId,requestId,rootRunId,deadline,status,created) VALUES (?,?,?,?,?,'completed',?)",
    ).run(id, chat, `req-${id}`, id, created + H, created);
    if (integrity)
      db.prepare("INSERT INTO run_labels VALUES (?,?,'private','[]',?)").run(
        id,
        integrity,
        created,
      );
    requesters.recordRun(id, account);
  };
  run('R1', NOW - 1 * D, { integrity: 'untrusted' });
  run('R2', NOW - 2 * D, { integrity: 'untrusted' });
  run('R3', NOW - 3 * D, { integrity: 'untrusted' });
  run('R4', NOW - 4 * D, { integrity: 'untrusted' });
  run('R5', NOW - 1 * D);
  run('R6', NOW - 40 * D, { integrity: 'untrusted' });
  run('R7', NOW - 1 * D, { integrity: 'untrusted', account: 'account:member' });
  run('R8', NOW - 1 * D, { integrity: 'trusted' });
  run('RH', NOW - 1 * D, { integrity: 'untrusted', chat: 'chat-h' });
  db.prepare(
    "INSERT INTO runs(id,chatId,requestId,rootRunId,deadline,status,created) VALUES ('R1-child','chat-a','req-child','R1',?,'completed',?)",
  ).run(NOW, NOW - D + H);

  const card = (
    id: string,
    {
      task,
      root,
      requestKey,
      kind = 'shell',
      status,
      created,
      settled = null,
      dwellMs = null,
      offer = null,
      requester = 'owner',
      botId = bot.id,
      chat = 'chat-a',
      extra = {},
    }: CardSeed,
  ) => {
    if (task && root) db.prepare('INSERT INTO run_tools VALUES (?,?)').run(task, root);
    const jobId = `job-${id}`;
    db.prepare(`INSERT INTO execution_jobs(id,requestKey,botId,chatId,input,requirements,status,reason,deadline,created,updated,requester)
      VALUES (?,?,?,?,?,'[]','completed','',?,?,?,?)`).run(
      jobId,
      requestKey ?? `${chat}:${kind === 'connector' ? 'connector' : 'computer-run'}-${task}`,
      botId,
      chat,
      JSON.stringify({ kind, command: COMMAND }),
      created + H,
      created,
      created,
      requester,
    );
    const payload = {
      kind: 'job',
      jobId,
      input: { kind, command: COMMAND },
      ...(offer ? { capabilityOffer: offer } : {}),
      ...extra,
    };
    db.prepare('INSERT INTO policy_cards VALUES (?,?,?,?,1,?,?,?,?)').run(
      id,
      chat,
      `job-${jobId}`,
      `fp-${id}`,
      JSON.stringify(payload),
      status,
      created + H,
      created,
    );
    if (settled !== null)
      db.prepare('INSERT INTO policy_card_settled VALUES (?,?)').run(id, settled);
    if (dwellMs !== null) db.prepare('INSERT INTO policy_card_dwell VALUES (?,?)').run(id, dwellMs);
  };
  card('c1', {
    task: 't1',
    root: 'R1',
    status: 'denied',
    created: NOW - 21 * H,
    settled: NOW - 20 * H,
    dwellMs: 800,
    offer: read('api.example.com'),
  });
  card('c2', {
    task: 't2',
    root: 'R2',
    status: 'approved',
    created: NOW - 11 * H,
    settled: NOW - 10 * H,
    dwellMs: 3000,
    offer: read('api.example.com'),
    extra: { granted: true },
  });
  card('c3', {
    task: 't3',
    root: 'R1',
    kind: 'connector',
    status: 'expired',
    created: NOW - 22 * H,
    settled: NOW - 21 * H,
  });
  card('c4', {
    task: 't4',
    root: 'R5',
    status: 'applied',
    created: NOW - 23 * H,
    settled: NOW - 22 * H,
  });
  card('c5', {
    requestKey: 'chat-a:owner:direct',
    status: 'denied',
    created: NOW - 5 * H,
    settled: NOW - 4 * H,
    dwellMs: 2000,
  });
  card('c6', {
    task: 't6',
    root: 'R3',
    status: 'pending',
    created: NOW - 5 * H,
    offer: send('sam@example.com'),
  });
  card('c7', {
    task: 't7',
    root: 'R4',
    status: 'denied',
    created: NOW - 5 * H,
    settled: NOW - 5 * H,
    extra: { blocked: { crossing: 'send to sam@example.com' } },
  });
  card('c8', {
    task: 't8',
    root: 'R6',
    status: 'denied',
    created: NOW - 40 * D,
    settled: NOW - 40 * D,
    dwellMs: 100,
  });
  card('c9', {
    task: 't9',
    root: 'R7',
    status: 'approved',
    created: NOW - 5 * H,
    settled: NOW - 4 * H,
    dwellMs: 100,
    requester: 'account:member',
  });
  db.prepare("INSERT INTO run_tools VALUES ('task','R5')").run();
  card('c10', {
    task: 'task-10',
    root: 'R4',
    requestKey: 'chat-a:connector-write-task-10-abc123',
    kind: 'connector',
    status: 'applied',
    created: NOW - 3 * D,
    settled: NOW - 3 * D + H,
    dwellMs: 1200,
  });
  card('c11', {
    task: 't11',
    root: 'R2',
    status: 'denied',
    created: NOW - 31 * H,
    settled: NOW - 30 * H,
    offer: read('z.example.com'),
  });
  card('c12', {
    task: 't12',
    root: 'R3',
    status: 'denied',
    created: NOW - 61 * H,
    settled: NOW - 60 * H,
    dwellMs: 5000,
    offer: read('w.example.com'),
  });
  card('c13', {
    task: 't13',
    root: 'R3',
    status: 'approved',
    created: NOW - 31 * H,
    settled: NOW - 30 * H,
    dwellMs: 1500,
    offer: read('w.example.com'),
  });
  card('cH', {
    task: 'tH',
    root: 'RH',
    status: 'denied',
    created: NOW - 5 * H,
    settled: NOW - 4 * H,
    dwellMs: 100,
    botId: hidden.id,
    chat: 'chat-h',
  });

  const capability = (
    id: string,
    {
      sink = 'net.read',
      scope,
      createdAt,
      expiresAt = NOW + 60 * D,
      revokedAt = null,
      botId = bot.id,
      account = 'owner',
    }: CapabilitySeed,
  ) =>
    db
      .prepare(
        `INSERT INTO capabilities(id,account,botId,sink,scope,dataClass,createdAt,expiresAt,revokedAt,createdBy,lastUsedAt) VALUES (?,?,?,?,?,'private',?,?,?,?,NULL)`,
      )
      .run(
        id,
        account,
        botId,
        sink,
        JSON.stringify(scope),
        createdAt,
        expiresAt,
        revokedAt,
        account,
      );
  capability('K1', {
    sink: 'net.send',
    scope: { recipients: ['sam@example.com'] },
    createdAt: NOW - 2 * D,
    expiresAt: NOW + 20 * D,
  });
  capability('K2', {
    scope: { hosts: ['x.example.com'], methods: ['GET', 'HEAD'] },
    createdAt: NOW - 3 * H,
    revokedAt: NOW - 2 * H,
  });
  capability('K3', {
    scope: { hosts: ['y.example.com'], methods: ['GET', 'HEAD'] },
    createdAt: NOW - 5 * D,
    revokedAt: NOW - 1 * D,
  });
  capability('K5', {
    scope: { hosts: ['z.example.com'], methods: ['GET', 'HEAD'] },
    createdAt: NOW - 25 * H,
    botId: '*',
  });
  capability('KM', {
    scope: { hosts: ['m.example.com'], methods: ['GET', 'HEAD'] },
    createdAt: NOW - 3 * H,
    revokedAt: NOW - 3 * H + 1,
    account: 'account:member',
  });
  return { store, execution, bot, hidden };
}

test('fatigue metrics carry ids and counts only, and each account counts only its own requests and cards', (t) => {
  const { store, execution, hidden } = seed();
  t.after(() => {
    execution.close();
    store.close();
  });
  const owner = fatigueMetrics(store.db, {
    account: 'owner',
    canSeeBot: (botId) => botId !== hidden.id,
    now: NOW,
  });
  assert.equal(owner.cardsPerMarkedReply.cards, 9);
  const text = JSON.stringify(owner);
  for (const secret of [
    'private-command-text',
    'curl',
    'sam@example.com',
    'example.com',
    'chat-a',
    'job-',
  ])
    assert.ok(!text.includes(secret), `metrics must not carry ${secret}`);
  const member = fatigueMetrics(store.db, { account: 'account:member', now: NOW });
  assert.deepEqual(
    [member.cardsPerMarkedReply.cards, member.repeatAsks.shown],
    [1, 1],
    'the member counts only the card raised in its own request',
  );
});
