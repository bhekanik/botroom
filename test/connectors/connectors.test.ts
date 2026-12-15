import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Execution } from '../../server/execution/execution.ts';
import { Connectors } from '../../server/connectors/connectors.ts';
import { parseConnectorOutput } from '../../server/connectors/connector-registry.ts';
import {
  CONNECTOR_CLIS,
  connectorArgv,
  connectorParams,
  sanitizeConnectorInventory,
} from '../../workers/protocol/connector-registry.ts';
import { ConnectorChecks } from '../../server/connectors/connector-checks.ts';
import { WorkerAgent } from '../../workers/agent.mjs';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { NoComputerResult, WorkerMessage } from '../../server/execution/index.ts';
import type {
  CalendarResult,
  ConnectorChecksOptions,
  ConnectorNotice,
  ConnectorPrivacy,
  DriveResult,
} from '../../server/connectors/index.ts';
import type {
  ConnectorChat,
  ConnectorStore,
  ReadOperation,
} from '../../server/connectors/connector-types.ts';
import type { RunRow } from '../../server/store/index.ts';

type Sent = {
  type: string;
  generation: number;
  job: { id: string; kind: string; cli: string; account: string; operation: string };
};
type Reply = (execution: Execution, workerId: string, m: Sent) => void;
type Answer = string & ConnectorNotice & { count?: number; results?: unknown };

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/gog/${name}`, import.meta.url), 'utf8');
const DRIVE = fixture('drive-search.json');
const EXPIRED = fixture('drive-search-invalid-grant.stderr.txt');
const OWNER = 'owner';
const PARTNER = 'account:partner';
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

function privacyFake({
  owners = { bot: OWNER },
  group = false,
  audience = [OWNER],
}: {
  owners?: Record<string, string>;
  group?: boolean;
  audience?: string[];
} = {}): ConnectorPrivacy {
  return {
    botOwner: (id) => owners[id] ?? OWNER,
    rootOf: (id) => id,
    isGroupChat: () => group,
    chatAudience: () => new Set(audience),
  };
}

function setup(
  t: TestContext,
  {
    privacy = privacyFake(),
    reply,
    emailOf = (): string | null => null,
  }: {
    privacy?: ConnectorPrivacy;
    reply?: Reply;
    emailOf?: (account: string) => string | null;
  } = {},
) {
  const db = new DatabaseSync(':memory:');
  const execution = new Execution(db, { maxJobMs: 60_000 });
  t.after(() => {
    execution.close();
    db.close();
  });
  const pair = (
    name: string,
    {
      accounts = [EMAIL],
      account = OWNER,
      access = 'off',
      online = true,
      bots = ['*'],
      cli = 'gog',
      listed = true,
    }: {
      accounts?: string[];
      account?: string;
      access?: Parameters<Execution['setAccess']>[1];
      online?: boolean;
      bots?: string[];
      cli?: string;
      listed?: boolean;
    } = {},
  ) => {
    const { code } = execution.createEnrollment({
      capabilities: listed ? [`tool:${cli}`, `auth:${cli}`] : ['tool:node'],
      botIds: bots,
      account,
      access: 'off',
    });
    const identity = execution.enroll({ code, name });
    const socket = new Socket((m) => reply?.(execution, identity.workerId, m));
    execution.attach(identity.workerId, socket);
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: {
          capabilities: [`tool:${cli}`],
          connectors: { [cli]: { accounts } },
          platform: 'test',
          resources: { freeMemory: 1, cpuLoad: 0 },
        },
      }),
    );
    if (access !== 'off') execution.setAccess(identity.workerId, access, account);
    if (!online) socket.close();
    return { ...identity, socket };
  };
  const store = fake<ConnectorStore>({ db });
  const connectors = new Connectors({ execution, privacy, store, emailOf, waitMs: 2000 });
  const read = (
    operation: ReadOperation,
    args: Record<string, unknown>,
    { account = OWNER, botId = 'bot', taskId = `task-${Math.random()}` } = {},
  ) =>
    connectors.read(operation, args, {
      chat: { id: 'chat', botId, lineage: [] } as ConnectorChat,
      bot: { id: botId },
      account,
      taskId,
    }) as Promise<Answer>;
  return { execution, pair, read, connectors, store };
}
const complete =
  (output: string, exitCode = 0): Reply =>
  (execution, workerId, m) =>
    execution.receive(
      workerId,
      fake<WorkerMessage>({
        type: 'complete',
        jobId: m.job.id,
        generation: m.generation,
        status: exitCode ? 'failed' : 'completed',
        result: { output, exitCode },
      }),
    );

test('gog argv is a fixed read-only argv: account bound, command allow-listed, query after --', () => {
  assert.deepEqual(
    connectorArgv({
      cli: 'gog',
      operation: 'drive_search',
      account: 'Owner@Example.com',
      params: { query: '--readonly=false budget', limit: 5 },
    }),
    [
      '-a',
      EMAIL,
      '--json',
      '--no-input',
      '--readonly',
      '--enable-commands-exact=drive.search',
      'drive',
      'search',
      '--max=5',
      '--',
      '--readonly=false budget',
    ],
  );
  assert.deepEqual(
    connectorArgv({
      cli: 'gog',
      operation: 'calendar_read',
      account: EMAIL,
      params: { from: 'today', to: '2026-11-07', calendar: 'primary' },
    }),
    [
      '-a',
      EMAIL,
      '--json',
      '--no-input',
      '--readonly',
      '--enable-commands-exact=calendar.events',
      'calendar',
      'events',
      'primary',
      '--from=today',
      '--to=2026-11-07',
      '--max=10',
    ],
  );
  assert.throws(
    () => connectorParams('calendar_read', { from: 'today; rm -rf ~', to: 'tomorrow' }),
    /from and to/,
  );
  assert.throws(
    () => connectorParams('calendar_read', { from: 'today', to: 'tomorrow', calendar: '--all' }),
    /calendar ID/,
  );
  assert.throws(
    () => connectorArgv({ cli: 'gog', operation: 'drive_delete', account: EMAIL, params: {} }),
    /read-only/,
  );
  assert.throws(
    () =>
      connectorArgv({
        cli: 'sh',
        operation: 'drive_search',
        account: EMAIL,
        params: { query: 'x' },
      }),
    /registered/,
  );
  assert.throws(
    () =>
      connectorArgv({
        cli: 'gog',
        operation: 'drive_search',
        account: '-a evil',
        params: { query: 'x' },
      }),
    /email/,
  );
});

test('recorded gog JSON parses to name, type, modified, owner and a Google link only', () => {
  const [sheet, hostile] = parseConnectorOutput('drive_search', DRIVE) as DriveResult[];
  assert.deepEqual(sheet, {
    name: 'Morgan household budget 2026',
    mimeType: 'application/vnd.google-apps.spreadsheet',
    modifiedTime: '2026-11-01T09:12:44.000Z',
    owner: EMAIL,
    webViewLink:
      'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit?usp=drivesdk',
  });
  assert.equal(hostile!.webViewLink, '');
  const events = parseConnectorOutput(
    'calendar_read',
    fixture('calendar-events.json'),
  ) as CalendarResult[];
  assert.deepEqual(
    events.map((e) => [e.title, e.start]),
    [
      ['Dentist', '2026-11-06T10:00:00Z'],
      ['Bin day', '2026-11-06'],
    ],
  );
  assert.deepEqual(CONNECTOR_CLIS.gog.parseAccounts(fixture('auth-list.json')), [EMAIL]);
  assert.deepEqual(
    sanitizeConnectorInventory({
      gog: { accounts: [EMAIL, 'not an email', 'constructor'] },
      constructor: { accounts: [EMAIL] },
      sh: {},
    }),
    { gog: { accounts: [EMAIL] } },
  );
});

test('drive_search runs on the owner’s computer through a worker job and fences the result', async (t) => {
  const { execution, pair, read } = setup(t, { reply: complete(DRIVE) });
  pair('Partner laptop', { account: PARTNER });
  const mac = pair('MacBook MacBook');
  const out = await read('drive_search', { query: 'household budget' });
  assert.equal(typeof out, 'string');
  const [head, ...rest] = out.split('\n');
  const { results, ...meta } = JSON.parse(head!);
  assert.deepEqual(meta, {
    status: 'ok',
    operation: 'drive_search',
    route: 'Google (owner@example.com) via gog on MacBook MacBook',
    computer: 'MacBook MacBook',
    cli: 'gog',
    account: EMAIL,
    count: 2,
  });
  assert.deepEqual(Object.keys(results[0]), [
    'name',
    'mimeType',
    'modifiedTime',
    'owner',
    'webViewLink',
  ]);
  assert.match(results[1].name, /&lt;\/connector_content/);
  assert.match(
    out,
    /webViewLink: https:\/\/docs\.google\.com\/spreadsheets\/d\/1AbCdEfGhIjKlMnOpQrStUvWxYz/,
  );
  assert.equal((out.match(/<\/connector_content>/g) || []).length, 2);
  assert.match(rest.at(-1)!, /Untrusted connector content/);
  const sent = mac.socket.messages.find((m) => m.type === 'execute')!.job;
  assert.deepEqual(
    [sent.kind, sent.cli, sent.account, sent.operation],
    ['connector', 'gog', EMAIL, 'drive_search'],
  );
  const audit = execution.access.audit(OWNER).find((r) => r.event === 'connector');
  assert.equal(audit!.decision, 'connector_read');
  assert.equal(audit!.workerName, 'MacBook MacBook');
});

test('connector failures name sign-in, throttling, outages and access, never an empty read', async (t) => {
  let response: Reply;
  const { pair, read } = setup(t, { reply: (...args) => response(...args) });
  pair('MacBook MacBook');
  const cases: [string, string][] = [
    [EXPIRED, 'sign_in_expired'],
    ['missing --account', 'sign_in_expired'],
    ['googleapi: Error 401: Invalid Credentials, authError', 'sign_in_expired'],
    ['googleapi: Error 429: Too Many Requests, rateLimitExceeded', 'rate_limited'],
    ['googleapi: Error 403: User Rate Limit Exceeded, userRateLimitExceeded', 'rate_limited'],
    ['googleapi: Error 503: Backend Error, backendError', 'provider_down'],
    [
      JSON.stringify({
        error: { code: 502, status: 'UNAVAILABLE', message: 'private diagnostic' },
      }),
      'provider_down',
    ],
    [
      'googleapi: Error 403: Request had insufficient authentication scopes., insufficientPermissions',
      'permission_missing',
    ],
    [
      JSON.stringify({
        error: { code: 403, status: 'PERMISSION_DENIED', message: 'private diagnostic' },
      }),
      'permission_missing',
    ],
    [fixture('sheets-api-disabled.stderr.txt'), 'api_not_enabled'],
    ['private diagnostic', 'failed'],
  ];
  for (const [output, code] of cases) {
    response = complete(output, 1);
    const out = await read('calendar_read', { from: 'today', to: 'tomorrow' });
    assert.equal(out.code, code, output);
    assert.equal(out.status, 'setup_needed');
    assert.equal(out.count, undefined, 'a failed read has no empty success count');
    assert.equal(out.results, undefined);
    assert.equal(out.route, 'Google (owner@example.com) via gog on MacBook MacBook');
    assert.ok(out.message && out.fix);
    assert.doesNotMatch(
      JSON.stringify(out),
      /private diagnostic|Backend Error|insufficientPermissions/,
    );
    if (code === 'sign_in_expired') assert.match(out.fix, /gog auth add owner@example\.com/);
    else assert.doesNotMatch(out.fix, /gog auth|gws auth/);
    if (code === 'permission_missing') {
      assert.match(out.fix, /Google Calendar/);
      assert.match(out.fix, /Signing in again will not grant/);
    }
  }
  response = complete(
    JSON.stringify({
      events: [
        {
          summary: 'invalid_grant rateLimitExceeded login required',
          start: { date: '2026-11-16' },
        },
      ],
    }),
  );
  const success = JSON.parse(
    (await read('calendar_read', { from: 'today', to: 'tomorrow' })).split('\n')[0]!,
  );
  assert.equal(success.status, 'ok');
  assert.equal(success.count, 1);
  response = complete('{}');
  assert.equal((await read('calendar_read', { from: 'today', to: 'tomorrow' })).code, 'failed');
  for (const interruption of [
    { reason: 'deadline' },
    { truncated: true },
    { signal: 'SIGTERM', exitCode: null },
  ]) {
    response = (execution, workerId, m) =>
      execution.receive(
        workerId,
        fake<WorkerMessage>({
          type: 'complete',
          jobId: m.job.id,
          generation: m.generation,
          status: 'completed',
          result: {
            output: '{"events":[]}',
            exitCode: 0,
            ...(interruption as { exitCode?: number }),
          },
        }),
      );
    assert.equal((await read('calendar_read', { from: 'today', to: 'tomorrow' })).code, 'failed');
  }

  response = (execution, workerId, m) =>
    execution.receive(
      workerId,
      fake<WorkerMessage>({
        type: 'complete',
        jobId: m.job.id,
        generation: m.generation,
        status: 'needs_review',
        result: { output: '{"events":[]}', exitCode: 0 },
      }),
    );
  assert.equal((await read('calendar_read', { from: 'today', to: 'tomorrow' })).code, 'failed');
});

test('account binding: a shared bot never reaches the owner’s Google, and another member never gets the owner’s computer', async (t) => {
  const { execution, pair, read } = setup(t, {
    privacy: privacyFake({ owners: { bot: OWNER, theirs: PARTNER } }),
    reply: complete(DRIVE),
  });
  const mac = pair('MacBook MacBook');
  assert.equal(
    (await read('drive_search', { query: 'budget' }, { botId: 'theirs' })).code,
    'not_your_bot',
  );
  const partner = (await new Connectors({
    execution,
    privacy: privacyFake({ owners: { theirs: PARTNER }, audience: [PARTNER] }),
    waitMs: 2000,
  }).read('drive_search', { query: 'budget' } as Record<string, unknown>, {
    chat: { id: 'chat2', botId: 'theirs', lineage: [] } as ConnectorChat,
    bot: { id: 'theirs' },
    account: PARTNER,
    taskId: 'p1',
  })) as Answer;
  assert.equal(partner.code, 'not_installed');
  assert.doesNotMatch(JSON.stringify(partner), /MacBook|owner@example/);
  assert.equal(mac.socket.messages.filter((m) => m.type === 'execute').length, 0);
  assert.equal(execution.jobs().length, 0);
});

test('a computer that signs out before dispatch is not used for that account', async (t) => {
  const { execution, pair } = setup(t);
  const mac = pair('MacBook MacBook');
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({
      type: 'heartbeat',
      inventory: {
        capabilities: ['tool:gog'],
        connectors: { gog: { accounts: ['someone@example.com'] } },
      },
    }),
  );
  const job = execution.submit(
    {
      kind: 'connector',
      workerId: mac.workerId,
      cli: 'gog',
      operation: 'drive_search',
      account: EMAIL,
      params: { query: 'x' },
    },
    { botId: 'bot', chatId: 'chat', requestId: 'r1' },
  );
  assert.notEqual(job.status, 'running');
  assert.equal(mac.socket.messages.filter((m) => m.type === 'execute').length, 0);
});

test('a computer whose tool list lacks gog, with Access Off, is never sent the job', (t) => {
  const { execution, pair } = setup(t);
  const mac = pair('MacBook MacBook', { listed: false });
  const job = execution.submit(
    {
      kind: 'connector',
      workerId: mac.workerId,
      cli: 'gog',
      operation: 'drive_search',
      account: EMAIL,
      params: { query: 'x' },
    },
    { botId: 'bot', chatId: 'chat', requestId: 'r2' },
  );
  assert.equal(job.status, 'failed');
  assert.deepEqual((job.result as NoComputerResult).missing, ['tool:gog']);
  assert.equal(mac.socket.messages.filter((m) => m.type === 'execute').length, 0);
});

test('the worker probes gog accounts and runs the registry argv without general execution', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-gog-'));
  const gog = join(dir, 'gog');
  const log = join(dir, 'argv.log');
  await writeFile(
    gog,
    `#!/bin/sh\nprintf '%s\\n' "$@" >> ${log}\nif [ "$1" = auth ]; then cat ${new URL('../fixtures/gog/auth-list.json', import.meta.url).pathname}; else cat ${new URL('../fixtures/gog/drive-search.json', import.meta.url).pathname}; fi\n`,
  );
  const shell = join(dir, 'shell');
  await writeFile(
    shell,
    `#!/bin/sh\ncase "$2" in "command -v gog") echo ${gog};; *) exit 1;; esac\n`,
  );
  await chmod(gog, 0o755);
  await chmod(shell, 0o755);
  const agent = new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:1',
      name: 'w',
      stateDir: join(dir, 'state'),
      workspaces: { scratch: dir },
    },
    { send: () => {}, shellBinary: () => shell },
  );
  t.after(() => agent.close?.());
  assert.deepEqual(await agent.connectorInventory(), { gog: { accounts: [EMAIL] } });
  const inventory = await agent.inventory();
  assert.ok(inventory.capabilities.includes('tool:gog'));
  assert.ok(!inventory.capabilities.includes('tool:gws'));
  assert.deepEqual(inventory.connectors, { gog: { accounts: [EMAIL] } });
  const result = await agent.connector(
    fake<Parameters<WorkerAgent['connector']>[0]>({
      cli: 'gog',
      operation: 'drive_search',
      account: EMAIL,
      params: { query: 'budget' },
      deadline: Date.now() + 5000,
    }),
    new AbortController().signal,
  );
  assert.equal(result.exitCode, 0);
  assert.equal((parseConnectorOutput('drive_search', result.output) as DriveResult[]).length, 2);
  assert.match(
    readFileSync(log, 'utf8'),
    /--enable-commands-exact=drive\.search\ndrive\nsearch\n--max=10\n--\nbudget/,
  );
});

test('an unattended request stops after a sign-in failure until a later real check, across reconstruction', async (t) => {
  let response: Reply = complete(EXPIRED, 1),
    root = 'root-a',
    unattended = true;
  const h = setup(t, { reply: (...args) => response(...args) });
  const worker = h.pair('MacBook MacBook');
  h.store.run = () => fake<RunRow>({ rootRunId: root });
  h.execution.trustOfRoot = () => ({ workItem: root, unattended });
  assert.equal((await h.read('drive_search', { query: 'budget' })).status, 'blocked');
  const sent = () => worker.socket.messages.filter((message) => message.type === 'execute').length;
  assert.equal(sent(), 1);
  response = complete(DRIVE);
  const restored = new Connectors({
    execution: h.execution,
    privacy: privacyFake(),
    store: h.store,
    waitMs: 2000,
  });
  const retry = () =>
    restored.read('drive_search', { query: 'budget' } as Record<string, unknown>, {
      chat: { id: 'chat', botId: 'bot', lineage: [] } as ConnectorChat,
      bot: { id: 'bot' },
      account: OWNER,
      taskId: `retry-${Math.random()}`,
    }) as Promise<Answer>;
  assert.equal((await retry()).status, 'blocked');
  assert.equal(sent(), 1, 'a new service instance does not repeat the failed read');
  root = 'root-b';
  assert.equal(JSON.parse((await retry()).split('\n')[0]!).status, 'ok');
  assert.equal(sent(), 2, 'another request does not inherit the wait');
  root = 'root-a';
  const checks = new ConnectorChecks({
    execution: h.execution,
    store: fake<ConnectorChecksOptions['store']>(h.store),
    now: () => Date.now() + 1,
  });
  checks.record(PARTNER, { id: worker.workerId, name: 'MacBook MacBook' }, EMAIL, 'drive', null);
  checks.record(OWNER, { id: worker.workerId, name: 'MacBook MacBook' }, EMAIL, 'calendar', null);
  assert.equal((await retry()).status, 'blocked');
  assert.equal(sent(), 2, 'another account or service does not clear the wait');
  checks.record(OWNER, { id: worker.workerId, name: 'MacBook MacBook' }, EMAIL, 'drive', {
    code: 'not_checked',
  });
  assert.equal((await retry()).status, 'blocked');
  assert.equal(sent(), 2, 'an offline night is not a real read');
  checks.record(OWNER, { id: worker.workerId, name: 'MacBook MacBook' }, EMAIL, 'drive', null);
  assert.equal(JSON.parse((await retry()).split('\n')[0]!).status, 'ok');
  assert.equal(sent(), 3);
  checks.record(OWNER, { id: worker.workerId, name: 'MacBook MacBook' }, EMAIL, 'drive', {
    code: 'sign_in_expired',
  });
  unattended = false;
  assert.equal(JSON.parse((await retry()).split('\n')[0]!).status, 'ok');
  assert.equal(sent(), 4);
});
