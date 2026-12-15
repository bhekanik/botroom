import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  renameSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as waitForIo } from 'node:timers/promises';
import { Execution } from '../../server/execution/index.ts';
import type {
  CoordinatorMessage,
  WorkerMessage as ReportedMessage,
} from '../../server/execution/index.ts';
import { ItemExecutions, Mandates } from '../../server/work/index.ts';
import { nativeGoalAuthority } from '../../server/runtime/wire/native-lease-authority.ts';
import { Privacy } from '../../server/access/index.ts';
import { createWorkScope } from '../../server/work/work-scope.ts';
import { WorkerAgent } from '../../workers/agent.ts';
import type { ReceivedMessage, WorkerMessage } from '../../workers/agent.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';

async function until(predicate: () => boolean) {
  const end = performance.now() + 5000;
  while (!predicate()) {
    if (performance.now() >= end)
      throw new Error('Native lease fixture did not reach its expected state');
    await waitForIo(5);
  }
}

async function setup(
  t: TestContext,
  options: {
    noAck?: boolean;
    legacy?: boolean;
    root?: string | null;
    changedContext?: boolean;
    missingOrigin?: boolean;
    controlledTime?: boolean;
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'native-lease-'));
  const control = join(dir, 'control');
  mkdirSync(control);
  const effects = join(dir, 'effects');
  const ready = join(dir, 'ready');
  const traceFile = join(dir, 'trace.jsonl');
  const binary = join(dir, 'codex.cjs');
  writeFileSync(
    binary,
    String.raw`#!${process.execPath}
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const trace = value => { if (${process.env.BOTROOM_NATIVE_LEASE_TRACE === '1'}) fs.appendFileSync(${JSON.stringify(traceFile)},JSON.stringify({at:Date.now(),...value})+'\n'); };
const send = value => process.stdout.write(JSON.stringify(value)+'\n');
const session = 'lease-session', turn = 'lease-turn';
const handled = new Set();
let watcher;
let poll;
function complete(id) {
  send({method:'item/completed',params:{threadId:session,turnId:turn,item:{id,type:'commandExecution',status:'completed'}}});
}
function work() {
  trace({phase:'scan',files:fs.readdirSync(${JSON.stringify(control)})});
  for (const name of fs.readdirSync(${JSON.stringify(control)})) {
    if (handled.has(name)) continue;
    handled.add(name);
    const command = JSON.parse(fs.readFileSync(${JSON.stringify(control)}+'/'+name,'utf8'));
    trace({phase:'command',id:command.id,mode:command.mode});
    if (command.mode === 'repeat') {
      send({method:'item/started',params:{threadId:session,turnId:turn,item:{id:command.id,type:'commandExecution'}}});
      complete(command.id);
      continue;
    }
    if (command.mode === 'text') {
      for (let i=0;i<4;i++) send({method:'item/agentMessage/delta',params:{threadId:session,delta:'still working'}});
      fs.writeFileSync(${JSON.stringify(join(dir, 'text-sent'))},'yes');
      continue;
    }
    send({method:'item/started',params:{threadId:session,turnId:turn,item:{id:command.id,type:'commandExecution'}}});
    execFileSync(process.execPath,['-e', 'require("node:fs").appendFileSync('+JSON.stringify(${JSON.stringify(effects)})+','+JSON.stringify(command.id+'\n')+')']);
    complete(command.id);
  }
}
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const m=JSON.parse(line);
  trace({phase:'request',method:m.method});
  if(m.method==='initialize') send({id:m.id,result:{}});
  if(m.method==='account/read') send({id:m.id,result:{requiresOpenaiAuth:true,account:{type:'chatgpt',planType:'pro'}}});
  if(m.method==='model/list') send({id:m.id,result:{data:[]}});
  if(m.method==='thread/start') send({id:m.id,result:{thread:{id:session}}});
  if(m.method==='turn/start') {
    send({id:m.id,result:{turn:{id:turn,status:'inProgress'}}});
    send({method:'turn/started',params:{threadId:session,turn:{id:turn,status:'inProgress'}}});
    watcher=fs.watch(${JSON.stringify(control)},(event,name)=>{trace({phase:'watch',event,name});work();});
    poll=setInterval(work,25);
    poll.unref();
    work();
    trace({phase:'ready'});
    fs.writeFileSync(${JSON.stringify(ready)},'yes');
  }
  if(m.method==='turn/interrupt') {
    watcher?.close();
    clearInterval(poll);
    send({id:m.id,result:{}});
    send({method:'turn/completed',params:{threadId:session,turn:{id:turn,status:'interrupted'}}});
  }
});`,
    { mode: 0o700 },
  );
  const path = join(dir, 'execution.sqlite');
  let db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE chats (id TEXT PRIMARY KEY,rootId TEXT,parentId TEXT,botId TEXT,lineage TEXT); INSERT INTO chats VALUES ('chat','chat',NULL,'bot','[]')",
  );
  const privacyStore = {
    get db() {
      return db;
    },
    chat: (id: string) => ({ id, rootId: id, parentId: null, botId: 'bot', lineage: '[]' }),
    thread: () => null,
  };
  let privacy = new Privacy(privacyStore);
  privacy.recordBot('bot', 'owner');
  privacy.recordChat('chat', 'owner');
  const contextScope = (chatId: string) => {
    const chat = privacyStore.chat(chatId);
    const revision =
      (
        db
          .prepare(
            "SELECT MAX(id) AS revision FROM sharing_audit WHERE (subject='chat' AND subjectId=?) OR (subject='bot' AND subjectId=?)",
          )
          .get(chat.rootId, chat.botId) as { revision: number | null }
      ).revision ?? 0;
    return JSON.stringify([
      privacy.chatOwner(chat.id),
      privacy.botOwner(chat.botId),
      [...privacy.chatAudience(chat.id)].sort(),
      revision,
    ]);
  };
  let execution = new Execution(db, { maxJobMs: 1000 });
  let mandates = new Mandates(db);
  let origins = new ItemExecutions(db);
  origins.originFor = () => ({
    rootRunId: 'root',
    chatId: 'chat',
    botId: 'bot',
    account: 'owner',
    scope: contextScope('chat'),
    stopEpoch: 0,
  });
  if (!options.missingOrigin) origins.rememberOrigin('work', 'root', true);
  if (options.changedContext)
    for (const shared of [true, false])
      privacy.share({
        subject: 'bot',
        id: 'bot',
        person: 'account:reader',
        shared,
        actor: 'owner',
        actionId: `before-submit-${shared}`,
      });
  const authorityExpiresAt = Date.now() + 3500;
  mandates.create({
    workItemId: 'work',
    rootRunId: 'root',
    chatId: 'chat',
    botId: 'bot',
    account: 'owner',
    cardId: 'approved-goal',
    spendLimitMicros: 1000000,
    endsAt: authorityExpiresAt,
  });
  const scopeCurrent = true;
  let permissionCurrent = true;
  const installAuthority = () => {
    execution.runOfJob = () => 'root';
    const { workScope } = createWorkScope({ store: privacyStore, privacy });
    execution.policy = {
      store: { chat: () => ({ botId: 'bot', lineage: [] }) },
      authorizeJob: () =>
        permissionCurrent
          ? { decision: 'allow' }
          : { decision: 'deny', reason: 'Original native permission expired.' },
      invalidateComputer() {},
      decideNativeAction: () => null,
      capabilitiesFor: () => [],
      recordCrossing: () => null,
      consumeJobCard() {},
      cancelJob() {},
    };
    execution.nativeAuthority = (job) =>
      nativeGoalAuthority(
        {
          mandates,
          bindingOf: () => ({ workItemId: 'work', generation: 1 }),
          originOf: (workItemId: string) => origins.origin(workItemId),
          scopeOf: workScope,
          contextScope,
          stopEpoch: () => 0,
          current: () => scopeCurrent,
          now: Date.now,
        },
        job,
      );
  };
  installAuthority();
  const capabilities = [
    'workspace:fixture',
    'engine:codex',
    'auth:codex',
    ...(options.legacy ? [] : ['native-lease:codex-v1']),
  ];
  const identity = execution.enroll({
    code: execution.createEnrollment({ capabilities, botIds: ['bot'] }).code,
    name: 'Native lease protocol fixture',
  });
  const received: WorkerMessage[] = [];
  const sent: CoordinatorMessage[] = [];
  const report = (message: WorkerMessage) => {
    received.push(message);
    if (options.noAck && message.type === 'lease_ack') return;
    execution.receive(identity.workerId, message as ReportedMessage);
  };
  const config = {
    coordinatorUrl: 'http://127.0.0.1:1',
    name: 'Lease fixture',
    stateDir: join(dir, 'worker'),
    workspaces: { fixture: dir },
    engines: { codex: { binary } },
  };
  let worker = new WorkerAgent(config, { send: report });
  worker.installedBinary = async () => false;
  await worker.botBin();
  class Bridge extends EventEmitter {
    readyState = 1;
    send(data: string) {
      const message = JSON.parse(data) as CoordinatorMessage;
      sent.push(message);
      void worker.handleMessage(fake<ReceivedMessage>(message));
    }
    close() {
      this.readyState = 3;
      this.emit('close');
    }
  }
  execution.attach(identity.workerId, new Bridge());
  execution.receive(
    identity.workerId,
    fake<ReportedMessage>({
      type: 'hello',
      version: 1,
      inventory: { capabilities, platform: 'test' },
    }),
  );
  const job = execution.submit(
    {
      kind: 'agent',
      engine: 'codex',
      workspaceId: 'fixture',
      prompt: 'Run the fixture operations once.',
    },
    {
      botId: 'bot',
      chatId: 'chat',
      account: 'owner',
      requestId: 'progress-lease',
      workItem: options.root === undefined ? 'root' : options.root,
      deadline: Date.now() + 10000,
    },
  );
  t.after(async () => {
    if (options.controlledTime) {
      worker.active?.controller.abort();
      t.mock.timers.tick(1000);
    }
    await worker.close();
    execution.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await until(
    () =>
      existsSync(ready) ||
      ['failed', 'cancelled', 'needs_review'].includes(execution.job(job.id)!.status),
  ).catch(() =>
    assert.fail(
      JSON.stringify({ job: execution.job(job.id), worker: worker.row(job.id), sent, received }),
    ),
  );
  assert.equal(
    existsSync(ready),
    true,
    JSON.stringify({ job: execution.job(job.id), worker: worker.row(job.id) }),
  );
  let command = 0;
  return {
    get execution() {
      return execution;
    },
    get worker() {
      return worker;
    },
    job,
    authorityExpiresAt,
    received,
    sent,
    latestRoot: (root: string) => {
      execution.runOfJob = () => root;
    },
    hasIndependentAuthority: () =>
      !!db.prepare('SELECT 1 FROM execution_native_authorities WHERE jobId=?').get(job.id),
    effectText: () => (existsSync(effects) ? readFileSync(effects, 'utf8') : ''),
    trace: () => (existsSync(traceFile) ? readFileSync(traceFile, 'utf8') : ''),
    command: (id: string, mode = 'work') => {
      const seq = String(command++);
      const staging = join(dir, `.cmd-${seq}`);
      writeFileSync(staging, JSON.stringify({ id, mode }));
      renameSync(staging, join(control, seq));
    },
    textSent: () => existsSync(join(dir, 'text-sent')),
    scopeSnapshot: () => ({
      owner: privacy.chatOwner('chat'),
      botOwner: privacy.botOwner('bot'),
      audience: [...privacy.chatAudience('chat')],
      botAudience: [...privacy.botAudience('bot')],
      version: contextScope('chat'),
    }),
    shareThenUnshare: () => {
      assert.equal(
        privacy.share({
          subject: 'bot',
          id: 'bot',
          person: 'account:reader',
          shared: true,
          actor: 'owner',
          actionId: 'lease-share',
        }).changed,
        true,
      );
      assert.equal(privacy.botAudience('bot').has('account:reader'), true);
      assert.equal(
        privacy.share({
          subject: 'bot',
          id: 'bot',
          person: 'account:reader',
          shared: false,
          actor: 'owner',
          actionId: 'lease-unshare',
        }).changed,
        true,
      );
    },
    revoke: () => {
      permissionCurrent = false;
    },
    restart: async () => {
      await worker.close();
      execution.close();
      db.close();
      db = new DatabaseSync(path);
      privacy = new Privacy(privacyStore);
      mandates = new Mandates(db);
      origins = new ItemExecutions(db);
      execution = new Execution(db, { maxJobMs: 1000 });
      installAuthority();
      worker = new WorkerAgent(config, { send: report });
      worker.installedBinary = async () => false;
      execution.attach(identity.workerId, new Bridge());
    },
  };
}

test('Validated native completions renew both execution owners only within the original mandate and survive no effect replay after restart', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const h = await setup(t, { controlledTime: true });
  h.latestRoot('different-latest-chat-root');
  assert.ok(
    h.execution.nativeAuthority?.(h.execution.job(h.job.id)!),
    'Cost bookkeeping must not replace the captured request root.',
  );
  const initial = h.execution.job(h.job.id)!.deadline;
  t.mock.timers.tick(Math.max(1, initial - 500 - Date.now()));
  h.command('step-1');
  await until(() => h.execution.job(h.job.id)!.deadline > initial);
  const renewed = h.execution.job(h.job.id)!.deadline;
  const grant = h.sent.find((message) => message.type === 'lease_grant');
  assert.ok(grant?.type === 'lease_grant');
  assert.equal(grant.witness.authorityExpiresAt, h.authorityExpiresAt);
  assert.equal(h.worker.active?.lease?.expiresAt, renewed);
  h.command('step-1', 'repeat');
  h.command('text', 'text');
  await until(h.textSent);
  h.worker.replay();
  assert.equal(h.execution.job(h.job.id)!.deadline, renewed);
  assert.equal(h.effectText(), 'step-1\n');
  t.mock.timers.tick(Math.max(1, initial + 1 - Date.now()));
  assert.equal(h.worker.row(h.job.id)?.status, 'running');
  assert.equal(h.worker.active?.controller.signal.aborted, false);
  let step = 2;
  while (h.execution.job(h.job.id)!.deadline < h.authorityExpiresAt) {
    const previous = h.execution.job(h.job.id)!.deadline;
    t.mock.timers.tick(Math.max(1, previous - 500 - Date.now()));
    h.command(`step-${step++}`);
    await until(
      () =>
        h.execution.job(h.job.id)!.deadline > previous ||
        ['failed', 'cancelled'].includes(h.execution.job(h.job.id)!.status),
    );
    assert.ok(
      h.execution.job(h.job.id)!.deadline > previous,
      JSON.stringify({
        job: h.execution.job(h.job.id),
        row: h.worker.row(h.job.id),
        received: h.received,
        sent: h.sent,
      }),
    );
  }
  assert.equal(h.execution.job(h.job.id)!.deadline, h.authorityExpiresAt);
  t.mock.timers.tick(Math.max(1, h.authorityExpiresAt - Date.now()));
  h.execution.tick();
  t.mock.timers.tick(500);
  await until(() => ['cancelled', 'failed'].includes(h.execution.job(h.job.id)!.status));
  const effects = h.effectText();
  const original = h.sent.find((message) => message.type === 'execute');
  assert.ok(original?.type === 'execute');
  await h.restart();
  await h.worker.handleMessage(fake<ReceivedMessage>(original));
  await h.worker.handleMessage(fake<ReceivedMessage>(grant));
  assert.equal(h.effectText(), effects);
  assert.equal(h.worker.active, null);
});

test('Native lease grants without ACK and mixed workers keep the fixed deadline and cannot defeat cancellation', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  for (const legacy of [false, true]) {
    const h = await setup(t, { noAck: true, legacy, controlledTime: true });
    t.mock.timers.tick(1);
    const deadline = h.execution.job(h.job.id)!.deadline;
    h.command('only-effect');
    await until(() => h.effectText() === 'only-effect\n').catch((error: unknown) =>
      assert.fail(
        JSON.stringify({
          stage: 'effect',
          error: String(error),
          job: h.execution.job(h.job.id),
          worker: h.worker.row(h.job.id),
          received: h.received,
          sent: h.sent,
          trace: h.trace(),
        }),
      ),
    );
    if (!legacy) {
      await until(
        () =>
          h.received.some((message) => message.type === 'lease_ack') ||
          ['failed', 'cancelled'].includes(h.execution.job(h.job.id)!.status),
      );
      assert.ok(
        h.received.some((message) => message.type === 'lease_ack'),
        JSON.stringify({
          job: h.execution.job(h.job.id),
          row: h.worker.row(h.job.id),
          received: h.received,
          sent: h.sent,
        }),
      );
    }
    assert.equal(h.execution.job(h.job.id)!.deadline, deadline);
    assert.equal(
      h.sent.some((message) => message.type === 'lease_grant'),
      !legacy,
    );
    if (legacy) h.revoke();
    else {
      const before = h.scopeSnapshot();
      h.shareThenUnshare();
      const after = h.scopeSnapshot();
      assert.deepEqual({ ...after, version: before.version }, before);
      assert.notEqual(after.version, before.version);
    }
    const grants = h.sent.filter((message) => message.type === 'lease_grant').length;
    h.execution.tick();
    assert.equal(h.execution.job(h.job.id)!.status, 'cancelling');
    assert.notEqual(h.execution.job(h.job.id)!.reasonCode, 'deadline');
    t.mock.timers.tick(500);
    assert.ok(deadline > Date.now(), 'The original execution lease must still have time left.');
    for (const message of h.received.filter((entry) => entry.type === 'lease_ack'))
      h.execution.receive(h.execution.job(h.job.id)!.workerId!, message as ReportedMessage);
    assert.equal(h.execution.job(h.job.id)!.deadline, deadline);
    assert.equal(h.execution.job(h.job.id)!.status, 'cancelling');
    assert.equal(h.sent.filter((message) => message.type === 'lease_grant').length, grants);
    await until(() => !['running', 'cancelling'].includes(h.execution.job(h.job.id)!.status));
    assert.equal(
      h.execution.job(h.job.id)!.status,
      'cancelled',
      JSON.stringify({
        legacy,
        job: h.execution.job(h.job.id),
        row: h.worker.row(h.job.id),
        received: h.received,
        sent: h.sent,
      }),
    );
    for (const message of h.received.filter((entry) => entry.type === 'lease_ack'))
      h.execution.receive(h.execution.job(h.job.id)!.workerId!, message as ReportedMessage);
    for (const message of h.sent.filter((entry) => entry.type === 'lease_grant'))
      await h.worker.handleMessage(fake<ReceivedMessage>(message));
    assert.equal(h.execution.job(h.job.id)!.deadline, deadline);
    assert.equal(h.worker.active, null);
    assert.equal(h.effectText(), 'only-effect\n');
  }
  for (const options of [
    { changedContext: true },
    { root: 'another-request-root' },
    { root: null },
    { missingOrigin: true },
  ]) {
    const h = await setup(t, { ...options, controlledTime: true });
    assert.equal(h.hasIndependentAuthority(), false, JSON.stringify(options));
    const dispatched = h.sent.find((message) => message.type === 'execute');
    assert.ok(dispatched?.type === 'execute');
    assert.equal(dispatched.job.nativeLease, undefined);
    h.execution.cancel(h.job.id);
    t.mock.timers.tick(500);
    assert.ok(h.execution.job(h.job.id)!.deadline > Date.now());
    await until(() => h.execution.job(h.job.id)!.status === 'cancelled');
  }
});
