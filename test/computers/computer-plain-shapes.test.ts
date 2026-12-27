import test from 'node:test';
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { approvalPayload } from '../../workers/protocol/approvals.ts';
import { decideComputerRun } from '../../server/computers/computer-access.ts';
import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { CLEAN_LABEL } from '../../server/trust/trust.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { HttpRuntime } from '../../server/entry/index.ts';
import type { WorkerMessage } from '../../server/execution/index.ts';
import type { Access } from '../../server/access/index.ts';
import type { SecretRow, Vault } from '../../server/vault/index.ts';

const MARKER = 'touch /tmp/botroom-marker';
const CANT_READ = /Botroom can’t read exactly what this runs/;

const SHAPES = [
  ['a shell given inline code', `sh -c '${MARKER}'`],
  ['an interpreter given inline code', `python3 -c 'import os; os.system("${MARKER}")'`],
  ['a wrapper prefix running a command', `time ${MARKER}`],
  ['xargs running a command', `echo /tmp/botroom-marker | xargs touch`],
  ['a here-string', `bash <<< '${MARKER}'`],
  ['a brace expansion in program position', '{touch,/tmp/botroom-marker}'],
  ['an env that splits a string into a command', `env -S '${MARKER}'`],
  ['a git alias value that is code', `git -c alias.mark='!${MARKER}' mark`],
  ['an awk program that runs a command', `awk 'BEGIN { system("${MARKER}") }'`],
  ['find running a further command', `find /tmp -maxdepth 0 -exec ${MARKER} \\;`],
  ['a shape inside a substitution', `echo $(sh -c '${MARKER}')`],
];

test('every unreadable shape asks on Full access, with the plain reason', () => {
  for (const [name, command] of SHAPES) {
    const result = decideComputerRun({ command, level: 'full' });
    assert.equal(result.decision, 'ask', `${name}: ${command}`);
    assert.ok(
      result.flagged!.some((text) => CANT_READ.test(text)),
      `${name} should say Botroom can’t read it, got ${JSON.stringify(result.flagged)}`,
    );
  }
});

test('a command rule clears only the line it names, never a longer line, a script by program or a parse problem', () => {
  const rule = (id: string, decision: string, pattern: object) => ({
    id,
    rule: { scope: 'global', action: 'computer_run', decision, ...pattern },
  });
  const exact = (id: string, command: string) => rule(id, 'allow', { command, exact: true });
  const inlineScript = `sh -c '${MARKER}'`;
  const decision = (command: string, rules: ReturnType<typeof rule>[]) =>
    decideComputerRun({ command, level: 'full', rules }).decision;
  assert.equal(decision(inlineScript, [rule('a', 'allow', { command: inlineScript })]), 'allow');
  assert.equal(
    decision(inlineScript, [rule('p', 'allow', { program: 'sh' })]),
    'ask',
    'a program rule never clears a script (D-330)',
  );
  assert.equal(
    decision(`${inlineScript}; sh -c 'touch /tmp/botroom-marker2'`, [
      rule('a', 'allow', { command: inlineScript }),
    ]),
    'ask',
  );
  assert.equal(decision(`env sh -c '${MARKER}'`, [exact('e', 'env')]), 'ask');
  assert.equal(decision('time npm test --watch', [exact('n', 'time npm test')]), 'ask');
  assert.equal(decision('time npm test', [exact('n', 'time npm test')]), 'allow');
  assert.equal(
    decision('echo "unterminated', [exact('u', 'echo')]),
    'ask',
    'an exact rule never clears a parse problem by prefix',
  );
});

class Socket extends EventEmitter {
  declare readyState: number;
  declare messages: unknown[];
  constructor() {
    super();
    this.readyState = 1;
    this.messages = [];
  }
  send(message: string) {
    this.messages.push(JSON.parse(message));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}
function coordinator(t: TestContext) {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Ada',
    instructions: 'Help',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('chat', bot.id, 'Chat');
  const execution = new Execution(store.db);
  const policy = new Policy(store, { changed: () => execution.tick() });
  execution.policy = policy;
  policy.computers = execution.access;
  t.after(() => {
    execution.close();
    store.close();
  });
  const pair = (
    name: string,
    { access = 'full', account }: { access?: string; account?: string } = {},
  ) => {
    const { code } = execution.createEnrollment({
      capabilities: ['workspace:scratch'],
      botIds: ['*'],
      access,
      ...(account ? { account } : {}),
    });
    const identity = execution.enroll({ code, name });
    const socket = new Socket();
    execution.attach(identity.workerId, socket);
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: {
          capabilities: ['workspace:scratch', 'exec:general', 'engine:codex', 'auth:codex'],
          platform: 'darwin',
          resources: { freeMemory: 1, cpuLoad: 0 },
        },
      }),
    );
    return { ...identity, socket };
  };
  let n = 0;
  const shell = (
    worker: { workerId: string },
    command: string,
    account?: string,
    from = { botId: bot.id, chatId: 'chat' },
  ) =>
    execution.submit(
      { kind: 'shell', command, workerId: worker.workerId },
      {
        ...from,
        requestId: `run-${++n}`,
        labels: CLEAN_LABEL,
        ...(account ? { account } : {}),
      },
    );
  const card = (job: { id: string }) =>
    policy.cards('chat').find((c) => c.payload.jobId === job.id)!;
  const finish = (worker: { workerId: string }, job: { id: string }) =>
    execution.receive(
      worker.workerId,
      fake<WorkerMessage>({
        type: 'complete',
        jobId: job.id,
        generation: 1,
        status: 'completed',
        result: { exitCode: 0 },
      }),
    );
  return { store, bot, execution, policy, pair, shell, card, finish };
}

test('Always allow saves this exact command for this bot; it then runs with no card, and others still ask', (t) => {
  const { store, bot, execution, policy, pair, shell, card, finish } = coordinator(t);
  const mac = pair('Mac');
  const inlineScript = `sh -c '${MARKER}'`;
  const first = shell(mac, inlineScript);
  assert.equal(execution.job(first.id)!.status, 'waiting_approval');
  const review = card(first);
  assert.match((review.payload.review!.flagged as string[]).join(' '), CANT_READ);
  assert.deepEqual(review.payload.rememberRule, {
    scope: 'bot',
    botId: bot.id,
    action: 'computer_run',
    decision: 'allow',
    command: inlineScript,
    exact: true,
  });
  policy.decideCard({
    id: review.id,
    fingerprint: review.fingerprint,
    decision: 'allow',
    remember: true,
  });
  execution.tick();
  assert.equal(execution.job(first.id)!.status, 'running');
  finish(mac, first);
  const saved = policy.rules().filter((r) => r.rule.action === 'computer_run');
  assert.equal(saved.length, 1);
  assert.equal(saved[0]!.rule.command, inlineScript);
  assert.equal(saved[0]!.rule.botId, bot.id);
  assert.equal(saved[0]!.rule.exact, true);
  const again = shell(mac, inlineScript);
  assert.equal(execution.job(again.id)!.status, 'running');
  assert.equal(card(again), undefined);
  finish(mac, again);
  const other = shell(mac, `sh -c 'touch /tmp/botroom-marker2'`);
  assert.equal(execution.job(other.id)!.status, 'waiting_approval');
  const bea = store.createBot({
    name: 'Bea',
    instructions: 'Help',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('chat-bea', bea.id, 'Bea');
  const hers = shell(mac, inlineScript, undefined, { botId: bea.id, chatId: 'chat-bea' });
  assert.equal(execution.job(hers.id)!.status, 'waiting_approval');
  assert.ok(
    policy.cards('chat-bea').some((c) => c.payload.jobId === hers.id),
    'another bot’s same line asks on its own card',
  );
  policy.revoke({ id: saved[0]!.id, expectedRevision: policy.revision });
  assert.equal(execution.job(shell(mac, inlineScript).id)!.status, 'waiting_approval');
});

test('Allow once runs it this time only; plain-but-risky asks offer the same exact-command remember', (t) => {
  const { execution, policy, pair, shell, card, finish } = coordinator(t);
  const mac = pair('Mac');
  const wrapped = `time ${MARKER}`;
  const first = shell(mac, wrapped);
  const review = card(first);
  policy.decideCard({ id: review.id, fingerprint: review.fingerprint, decision: 'allow' });
  execution.tick();
  assert.equal(execution.job(first.id)!.status, 'running');
  finish(mac, first);
  assert.equal(policy.rules().length, 0);
  assert.equal(
    execution.job(shell(mac, wrapped).id)!.status,
    'waiting_approval',
    'the next run asks again',
  );
  const risky = shell(mac, 'rm notes.txt');
  assert.equal(card(risky).payload.rememberRule!.command, 'rm notes.txt');
  const send = card(shell(mac, 'curl -q -X POST https://api.example.com/items'));
  assert.equal(send.payload.rememberRule, undefined);
  assert.equal(send.payload.capabilityOffer!.sink, 'net.send');
  const copy = shell(mac, 'scp notes.txt backup.example:/srv/');
  assert.equal(execution.job(copy.id)!.status, 'waiting_approval');
  assert.equal(card(copy).payload.rememberRule, undefined);
});

test('nothing to remember when a rule or the computer level made it ask', (t) => {
  const { execution, policy, pair, shell, card } = coordinator(t);
  const asking = pair('Ask Mac', { access: 'ask' });
  assert.equal(card(shell(asking, MARKER)).payload.rememberRule, undefined);
  const mac = pair('Mac');
  policy.save({
    rule: { scope: 'global', action: 'computer_run', decision: 'ask', program: 'touch' },
    expectedRevision: policy.revision,
  });
  const job = shell(mac, MARKER);
  assert.equal(execution.job(job.id)!.status, 'waiting_approval');
  assert.equal(card(job).payload.rememberRule, undefined);
  const review = card(job);
  assert.throws(
    () =>
      policy.decideCard({
        id: review.id,
        fingerprint: review.fingerprint,
        decision: 'allow',
        remember: true,
      }),
    /cannot be remembered/,
  );
});

test('a secret used outside its declared use offers no Always allow, even when auto-review also asked', (t) => {
  const { execution, policy, pair, shell, card } = coordinator(t);
  const mac = pair('Mac');
  const vault = fake<Vault>({
    check: () => ({
      rows: new Map([
        [
          'marker_key',
          fake<SecretRow>({ uses: JSON.stringify({ hosts: ['mail.example.test'], commands: [] }) }),
        ],
      ]),
    }),
    redactor: () => (value: string) => value,
    list: ((account: string, { check }: { check?: boolean }) => {
      assert.equal(account, WORKSPACE_OWNER);
      assert.equal(check, false);
      return [{ use: { hosts: ['mail.example.test'] } }];
    }) as Vault['list'],
  });
  policy.secrets = vault;
  execution.secrets = vault;
  const job = shell(mac, `time ${MARKER} {{secret:marker_key}}`);
  assert.equal(execution.job(job.id)!.status, 'waiting_approval');
  assert.match(card(job).payload.review!.reason as string, /outside its declared use/);
  assert.match((card(job).payload.review!.flagged as string[]).join(' '), CANT_READ);
  assert.equal(card(job).payload.rememberRule, undefined);
});

test('a non-owner can allow once on their own computer but can’t save a command rule', async (t) => {
  const { store, execution, policy, pair, shell, card } = coordinator(t);
  const theirs = pair('Partner Mac', { account: 'account:partner' });
  const job = shell(theirs, `sh -c '${MARKER}'`, 'account:partner');
  assert.equal(execution.job(job.id)!.status, 'waiting_approval');
  const review = card(job);
  assert.equal(
    review.payload.rememberRule,
    undefined,
    'only the workspace owner is offered Always allow',
  );
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-owner'] === '1' ? 'owner' : 'partner',
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-owner'] === '1',
    }),
  });
  const runtime = fake<HttpRuntime & { models: unknown[] }>({
    store,
    execution,
    policy,
    models: [],
    snapshot: async () => ({ workers: execution.workers() }),
    chatOperationReferences: {},
    requestDispatches: {},
    inputEvidence: {} as HttpRuntime['inputEvidence'],
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = ({ id, ...body }: { id: string; [field: string]: unknown }) =>
    fetch(`${url}/api/v1/policy-cards/${id}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-owner': '0' },
      body: JSON.stringify(body),
    });
  const refused = await post({
    id: review.id,
    fingerprint: review.fingerprint,
    decision: 'allow',
    remember: true,
  });
  assert.equal(refused.status, 403);
  assert.match(
    (await refused.json()).error.message,
    /Only the workspace owner can save command rules/,
  );
  assert.throws(
    () =>
      policy.decideCard({
        id: review.id,
        fingerprint: review.fingerprint,
        decision: 'allow',
        remember: true,
      }),
    /cannot be remembered/,
  );
  assert.equal(policy.rules().length, 0);
  policy.decideCard({ id: review.id, fingerprint: review.fingerprint, decision: 'allow' });
  execution.tick();
  assert.equal(execution.job(job.id)!.status, 'running');
});

test('a remembered command also clears the same native action', (t) => {
  const { bot, execution, policy, pair } = coordinator(t);
  const mac = pair('Mac');
  policy.save({
    rule: {
      scope: 'bot',
      botId: bot.id,
      action: 'computer_run',
      decision: 'allow',
      command: `sh -c '${MARKER}'`,
      exact: true,
    },
    expectedRevision: policy.revision,
  });
  const job = execution.submit(
    { kind: 'agent', engine: 'codex', prompt: 'mark', workspaceId: '~' },
    { botId: bot.id, chatId: 'chat', requestId: 'native', labels: CLEAN_LABEL },
  );
  const ask = (id: string, command: string) => {
    const request = {
      engine: 'codex',
      kind: 'command',
      nativeRequestId: id,
      sessionId: 'thread-1',
      details: { command, cwd: '/tmp', reason: null, turnId: 't', itemId: id },
    };
    const { fingerprint } = approvalPayload(request, {
      jobId: job.id,
      generation: 1,
      workspaceId: '~',
      deadline: execution.job(job.id)!.deadline,
      engine: 'codex',
    });
    execution.receive(
      mac.workerId,
      fake<WorkerMessage>({
        type: 'approval_request',
        jobId: job.id,
        generation: 1,
        approvalId: `approval-${id}`,
        fingerprint,
        request,
      }),
    );
    return execution.approval(`approval-${id}`)!;
  };
  assert.equal(ask('a1', `sh -c '${MARKER}'`).status, 'approved');
  assert.equal(ask('a2', `bash -c '${MARKER}'`).status, 'pending');
});

test('Full access reviews a literal Python diagnostic as the underlying command', () => {
  const code =
    'import json,os,subprocess; p=os.path.expanduser("~/.local/bin/sample-cli"); assert os.access(p,os.X_OK), "missing"; r=subprocess.run([p,"doctor","-f","json"],capture_output=True,text=True,timeout=30); print("exit",r.returncode); d=json.loads(r.stdout) if r.stdout.strip() else {}; print("fields",list(d) if isinstance(d,dict) else type(d).__name__); print({k:v for k,v in d.items() if k.replace("_", "").lower() in ("version","reachable") and isinstance(v,(str,bool,int))})';
  const review = (script: string, level = 'full') =>
    decideComputerRun({ command: "python3 -c '" + script + "'", level });
  assert.equal(review(code).decision, 'allow');
  assert.equal(review(code, 'ask').decision, 'ask');
  assert.equal(
    decideComputerRun({
      command: "python3 -c '" + code + "'",
      level: 'full',
      rules: [{ id: 1, rule: { program: 'sample-cli', decision: 'deny' } }],
    }).decision,
    'deny',
  );
  assert.equal(
    review('import subprocess; subprocess.run(["sample-cli","--version"])').decision,
    'allow',
  );
  for (const unsafe of [
    code.replace('sample-cli', 'bash'),
    code.replace('doctor', 'send'),
    code.replace('p,"doctor"', 'cmd,"doctor"'),
    code.replace('text=True', 'shell=True'),
    code + '; print(os.system("id"))',
    code + '; subprocess.run(["sample-cli","send"])',
    code.replace('r.stdout', 'open("private")'),
  ])
    assert.equal(review(unsafe).decision, 'ask', unsafe);
});
