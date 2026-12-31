import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  renameSync,
  existsSync,
  statSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { Execution } from '../../server/execution/execution.ts';
import type {
  CoordinatorMessage,
  WorkerMessage as ReportedWorkerMessage,
} from '../../server/execution/index.ts';
import { tmpdir } from 'node:os';
import { WebSocketServer } from 'ws';
import { WorkerAgent, loadConfig, resolveWorkspace, validateConfig } from '../../workers/agent.mjs';
import { boundedArgs, jsonLines, sanitizedEnv } from '../../workers/process.ts';
import { probeNative } from '../../workers/native.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { fake } from '../support/fake.ts';
import type { IncomingMessage, Server } from 'node:http';
import type {
  DispatchedJob,
  JobResult,
  ReceivedMessage,
  WorkerAgentOptions,
  WorkerMessage,
} from '../../workers/agent.mjs';

type AgentJob = Extract<DispatchedJob, { kind: 'agent' }>;
type FileJob = Extract<DispatchedJob, { kind: 'file' }>;
type Entry = { name: string; type: string; bytes: number; modifiedAt: number };
type CoordinatorSide = {
  on(event: 'message', listener: (bytes: string) => void): void;
  send(data: string): void;
  terminate(): void;
  close(code?: number, reason?: string): void;
};
type TestServer = new (options: { server: Server }) => {
  on(
    event: 'connection',
    listener: (socket: CoordinatorSide, request: IncomingMessage) => void,
  ): void;
  clients: Set<CoordinatorSide>;
  close(done: (error?: Error) => void): void;
};
type Sent = WorkerMessage & {
  jobId: string;
  eventType: string;
  status: string;
  sequence: number;
  payload: { text?: string };
  result: JobResult;
};

const TEMP = realpathSync(process.env.BOTROOM_TEST_TMPDIR || tmpdir());
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate: () => unknown, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (predicate()) return;
    await delay(10);
  }
  throw new Error('Fixture condition timed out');
}

function setup(t: TestContext, extra: { fileAccess?: string[] } = {}) {
  const dir = mkdtempSync(join(TEMP, 'botroom-worker-test-'));
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  const config = {
    coordinatorUrl: 'http://127.0.0.1:1',
    name: 'Fixture worker',
    stateDir: join(dir, 'state'),
    workspaces: { fixture: workspace },
    commands: { node: { binary: process.execPath } },
    engines: {},
    ...extra,
  };
  const messages: Sent[] = [];
  const worker = new WorkerAgent(config, { send: (message) => messages.push(message as Sent) });
  worker.connectorBinary = async () => false;
  t.after(() => worker.close());
  return { dir, workspace, config, worker, messages };
}

function job<J extends DispatchedJob = DispatchedJob>(
  id: string,
  args: string[] = [],
  extra: Record<string, unknown> = {},
): J {
  return {
    id,
    kind: 'command',
    command: 'node',
    args,
    workspaceId: 'fixture',
    botId: 'fixture-bot',
    deadline: Date.now() + 5000,
    ...extra,
  } as J;
}

function fixture(dir: string, name: string, code: string) {
  const file = join(dir, name);
  writeFileSync(file, `#!${process.execPath}\n${code}`, { mode: 0o700 });
  return file;
}

const CLAUDE_FIXTURE = `
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('2.1.300 (Claude Code)'); process.exit(); }
if (args.includes('auth')) { if (JSON.stringify(args) !== JSON.stringify(['--setting-sources','','auth','status'])) process.exit(2); console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'})); process.exit(); }
if (!args.includes('-p') || args.includes('--bare') || args.includes('--continue') || args.some(a=>a.includes('bypass') || a.includes('skip-permissions')) ||
    args[args.indexOf('--permission-mode')+1] !== 'dontAsk' || args[args.indexOf('--permission-prompts')+1] !== 'none') process.exit(9);
if (Object.keys(process.env).some(k=> /^(OPENAI_|ANTHROPIC_|CODEX_|BOTROOM_)/.test(k))) process.exit(8);
const id = args[args.indexOf(args.includes('--resume') ? '--resume' : '--session-id')+1];
let text=''; process.stdin.on('data',c=>text+=c); process.stdin.on('end',()=>{
 const emit = m=>console.log(JSON.stringify({...m,session_id:id}));
 emit({type:'system',subtype:'init',apiKeySource:'none',model:'fixture'});
 emit({type:'stream_event',event:{delta:{type:'text_delta',text:'hello '}}});
 emit({type:'assistant',message:{content:[{type:'tool_use',name:'Read'}]}});
 emit({type:'result',subtype:'success',result:(args.includes('--resume')?'resumed:':'new:')+text,permission_denials:[]});
});`;

const CODEX_FIXTURE = `
const readline=require('node:readline');
const args=process.argv.slice(2);
if(args[0]!=='app-server' || !args.includes('model_provider="openai"') || !args.includes('forced_login_method="chatgpt"')) process.exit(9);
let initialized=false; let session='thread-fixture';
const send=m=>console.log(JSON.stringify(m));
readline.createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);
 if(m.method==='initialize') { initialized=true; send({id:m.id,result:{}}); }
 else if(m.method==='initialized') {} 
 else if(!initialized) process.exit(8);
 else if(m.method==='account/read') send({id:m.id,result:{account:{type:'chatgpt',planType:'plus'},requiresOpenaiAuth:true}});
 else if(m.method==='model/list') send({id:m.id,result:{data:[{id:'fixture',model:'fixture'}]}});
 else if(m.method==='thread/start' || m.method==='thread/resume') {
  if(m.params.approvalPolicy!=='on-request' || !['read-only','workspace-write'].includes(m.params.sandbox) || !m.params.cwd) process.exit(7);
  session=m.params.threadId || session; send({id:m.id,result:{thread:{id:session}}});
 } else if(m.method==='turn/start') {
  send({id:m.id,result:{turn:{id:'turn-fixture'}}});
  send({method:'turn/started',params:{threadId:session,turn:{id:'turn-fixture'}}});
  if(m.params.input[0].text==='exhausted') { send({method:'turn/completed',params:{threadId:session,turn:{id:'turn-fixture',status:'failed',error:{message:'Subscription rate limit reached'}}}}); return; }
  if(m.params.input[0].text==='hang') return;
  send({id:900,method:'item/commandExecution/requestApproval',params:{threadId:session}});
 } else if(m.method==='turn/interrupt') {
  send({id:m.id,result:{}}); send({method:'turn/completed',params:{threadId:session,turn:{id:'turn-fixture',status:'interrupted'}}});
 } else if(m.id===900) {
  if(m.result?.decision!=='decline') process.exit(6);
  send({method:'item/started',params:{threadId:session,item:{id:'item1',type:'agentMessage'}}});
  send({method:'item/agentMessage/delta',params:{threadId:session,delta:'codex streamed'}});
  send({method:'turn/completed',params:{threadId:session,turn:{id:'turn-fixture',status:'completed'}}});
 }
});`;

test('Legacy native text events cannot renew a lease or replay a cancelled effect after coordinator and worker restart', async (t) => {
  const { dir, worker, messages } = setup(t);
  let activeWorker = worker;
  const calls = join(dir, 'native-starts.txt');
  const streaming = CLAUDE_FIXTURE.replace(
    'const id = args[',
    `fs.appendFileSync(${JSON.stringify(calls)}, 'run\\n');\nconst id = args[`,
  ).replace(
    "emit({type:'result',subtype:'success',result:(args.includes('--resume')?'resumed:':'new:')+text,permission_denials:[]});",
    "setInterval(()=>emit({type:'stream_event',event:{delta:{type:'text_delta',text:'hello '}}}),10);",
  );
  worker.config.engines.claude = { binary: fixture(dir, 'legacy-progress.cjs', streaming) };
  let now = Date.now();
  const path = join(dir, 'execution.sqlite');
  let db = new DatabaseSync(path);
  let execution = new Execution(db, { now: () => now, maxJobMs: 5000 });
  t.after(async () => {
    await activeWorker.close();
    execution.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const capabilities = ['workspace:fixture', 'engine:claude', 'auth:claude'];
  const identity = execution.enroll({
    code: execution.createEnrollment({ capabilities, botIds: ['bot'] }).code,
    name: 'Native fixture transport',
  });
  const delivered: CoordinatorMessage[] = [];
  class Bridge extends EventEmitter {
    readyState = 1;
    send(data: string) {
      const message = JSON.parse(data) as CoordinatorMessage;
      delivered.push(message);
      void activeWorker.handleMessage(fake<ReceivedMessage>(message));
    }
    close() {
      this.readyState = 3;
      this.emit('close');
    }
  }
  const report = (message: WorkerMessage) => {
    messages.push(message as Sent);
    execution.receive(identity.workerId, message as ReportedWorkerMessage);
  };
  activeWorker.sendOverride = report;
  execution.attach(identity.workerId, new Bridge());
  execution.receive(
    identity.workerId,
    fake<ReportedWorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: { capabilities, platform: 'test' },
    }),
  );
  const requestedDeadline = now + 15000;
  const submitted = execution.submit(
    { kind: 'agent', engine: 'claude', workspaceId: 'fixture', prompt: 'Fixture repeated output.' },
    { botId: 'bot', chatId: 'chat', requestId: 'legacy-progress', deadline: requestedDeadline },
  );
  assert.equal(submitted.deadline, now + 5000);
  await until(
    () =>
      messages.filter((message) => message.type === 'event' && message.eventType === 'text_delta')
        .length >= 3,
  );
  const deltas = messages.filter(
    (message) => message.type === 'event' && message.eventType === 'text_delta',
  );
  assert.ok(deltas.every((message) => message.payload.text === 'hello '));
  assert.ok(new Set(deltas.map((message) => message.sequence)).size >= 3);
  const leaseDeadline = execution.job(submitted.id)!.deadline;
  activeWorker.replay();
  activeWorker.receipt(activeWorker.row(submitted.id)!);
  assert.equal(execution.job(submitted.id)!.deadline, leaseDeadline);
  assert.equal(leaseDeadline < requestedDeadline, true);
  now = leaseDeadline;
  execution.tick();
  await until(() => execution.job(submitted.id)?.status === 'cancelled');
  assert.equal(execution.job(submitted.id)!.reasonCode, 'deadline');
  const original = delivered.find((message) => message.type === 'execute');
  assert.ok(original?.type === 'execute');
  assert.equal(readFileSync(calls, 'utf8'), 'run\n');
  const config = activeWorker.config;
  await activeWorker.close();
  execution.close();
  db.close();
  db = new DatabaseSync(path);
  execution = new Execution(db, { now: () => now, maxJobMs: 5000 });
  activeWorker = new WorkerAgent(config, { send: report });
  execution.attach(identity.workerId, new Bridge());
  await activeWorker.handleMessage(fake<ReceivedMessage>(original));
  assert.equal(activeWorker.row(submitted.id)!.status, 'cancelled');
  assert.equal(execution.job(submitted.id)!.status, 'cancelled');
  assert.equal(readFileSync(calls, 'utf8'), 'run\n');
});

test('config rejects unsafe origins, relative executables, invalid argv, and resolves workspace IDs', (t) => {
  const { config, workspace, dir } = setup(t);
  assert.equal(validateConfig(config).workspaces.fixture, workspace);
  assert.equal(validateConfig(config).profile, 'trusted-host');
  for (const url of [
    'http://example.com',
    'https://user:secret@example.com',
    'https://example.com/path',
    'file:///tmp',
  ]) {
    assert.throws(() => validateConfig({ ...config, coordinatorUrl: url }));
  }
  assert.throws(
    () => validateConfig({ ...config, commands: { node: { binary: 'node' } } }),
    /absolute/,
  );
  assert.throws(
    () =>
      validateConfig({
        ...config,
        commands: { codex: { binary: process.execPath } },
        engines: { codex: { binary: process.execPath } },
      }),
    /auth capability/,
  );
  assert.throws(() => boundedArgs(['\0']));
  assert.throws(() => boundedArgs(Array(129).fill('')));
  assert.throws(() => boundedArgs(['x'.repeat(8193)]));
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify(config));
  assert.equal(loadConfig(path).name, config.name);
  assert.throws(() => resolveWorkspace(validateConfig(config), 'missing'));
});

test('workspace resolution rejects traversal, external symlinks, and replaced roots', (t) => {
  const { worker, workspace, dir } = setup(t);
  mkdirSync(join(workspace, 'nested'));
  symlinkSync(dir, join(workspace, 'escape'));
  assert.equal(resolveWorkspace(worker.config, 'fixture', 'nested'), join(workspace, 'nested'));
  assert.throws(() => resolveWorkspace(worker.config, 'fixture', '../'));
  assert.throws(() => resolveWorkspace(worker.config, 'fixture', 'escape'));
  assert.throws(() => resolveWorkspace(worker.config, 'fixture', workspace));
  const linked = join(dir, 'linked');
  symlinkSync(workspace, linked);
  assert.equal(
    validateConfig({ ...worker.config, workspaces: { linked } }).workspaces.linked,
    workspace,
  );
  renameSync(workspace, join(dir, 'moved-workspace'));
  symlinkSync(join(dir, 'moved-workspace'), workspace);
  assert.throws(() => resolveWorkspace(worker.config, 'fixture'), /root changed/);
});

test('sanitized child environment strips billing/provider/coordinator overrides and shell injection is not interpreted', async (t) => {
  const { worker } = setup(t);
  const env = sanitizedEnv({
    HOME: '/home/person',
    PATH: '/bin',
    OPENAI_API_KEY: 'sentinel',
    ANTHROPIC_AUTH_TOKEN: 'sentinel',
    CLAUDE_CODE_USE_BEDROCK: '1',
    CODEX_HOME: '/attacker',
    AWS_ACCESS_KEY_ID: 'sentinel',
    BOTROOM_TOKEN: 'sentinel',
    NODE_OPTIONS: '--require evil',
  });
  assert.deepEqual(env, { HOME: '/home/person', PATH: '/bin' });
  await worker.execute(
    job('injection', ['-e', 'console.log(process.argv[1])', '$(touch unwanted); echo nope']),
    1,
  );
  assert.match(
    JSON.parse(worker.row('injection')!.result!).output,
    /\$\(touch unwanted\); echo nope/,
  );
});

test('registered fixed prefix is preserved and unconfigured commands never spawn', async (t) => {
  const { worker, config } = setup(t);
  worker.config.commands.echo = {
    binary: process.execPath,
    args: ['-e', 'console.log(process.argv.slice(1).join("|"))'],
  };
  await worker.execute(job('prefix', ['one', 'two'], { command: 'echo' }), 1);
  assert.equal(JSON.parse(worker.row('prefix')!.result!).output.trim(), 'one|two');
  await worker.execute(job('unknown', [], { command: '/bin/sh' }), 1);
  assert.equal(worker.row('unknown')!.status, 'failed');
  assert.match(JSON.parse(worker.row('unknown')!.result!).error, /not configured/);
  assert.throws(() => new WorkerAgent(config), /already locked/);
});

test('receipt is durable before spawn; duplicate/reordered generations run only once', async (t) => {
  const { worker, workspace, config } = setup(t);
  const marker = join(workspace, 'starts');
  const script = `const fs=require('node:fs');const {DatabaseSync}=require('node:sqlite');
    const db=new DatabaseSync(${JSON.stringify(join(config.stateDir, 'worker.sqlite'))});
    if(db.prepare('SELECT status FROM jobs WHERE id=?').get('duplicate')?.status!=='running')process.exit(5);
    fs.appendFileSync(${JSON.stringify(marker)},'start\\n');setTimeout(()=>console.log('done'),150)`;
  const input = job('duplicate', ['-e', script]);
  const running = worker.execute(input, 2);
  await Promise.all([worker.execute(input, 2), worker.execute(input, 1), worker.execute(input, 3)]);
  await running;
  assert.equal(readFileSync(marker, 'utf8'), 'start\n');
  assert.equal(worker.row('duplicate')!.generation, 2);
  assert.equal(worker.row('duplicate')!.status, 'completed');
  await worker.execute(input, 3);
  assert.equal(readFileSync(marker, 'utf8'), 'start\n');
});

test('single execution slot, stale cancellation, and exact-generation cancellation', async (t) => {
  const { worker, messages } = setup(t);
  const running = worker.execute(
    job('running', ['-e', 'console.log("ready");setInterval(()=>{},1000)']),
    2,
  );
  await until(() => messages.some((m) => m.eventType === 'stdout'));
  await worker.execute(job('second', ['-e', 'console.log("must not run")']), 1);
  assert.equal(worker.row('second')!.status, 'failed');
  assert.match(messages.find((m) => m.jobId === 'second')!.result.error!, /occupied/);
  await worker.handleMessage(
    fake<ReceivedMessage>({ type: 'cancel', jobId: 'running', generation: 1 }),
  );
  assert.equal(worker.row('running')!.status, 'running');
  await worker.handleMessage(
    fake<ReceivedMessage>({ type: 'cancel', jobId: 'running', generation: 2 }),
  );
  await running;
  assert.equal(worker.row('running')!.status, 'cancelled');
  await worker.execute(job('second', ['-e', 'console.log("must not run")']), 1);
  assert.equal(worker.row('second')!.status, 'failed');
});

test('local absolute deadline kills a stubborn process group and its child', async (t) => {
  const { worker, workspace } = setup(t);
  const marker = join(workspace, 'late-effect');
  const child = `setTimeout(()=>require('node:fs').writeFileSync(${JSON.stringify(marker)},'bad'),1300);process.on('SIGINT',()=>{});process.on('SIGTERM',()=>{})`;
  const parent = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(child)}],{stdio:'ignore'});process.on('SIGINT',()=>{});process.on('SIGTERM',()=>{});setInterval(()=>{},1000)`;
  await worker.execute(job('deadline', ['-e', parent], { deadline: Date.now() + 150 }), 1);
  assert.equal(worker.row('deadline')!.status, 'failed');
  assert.equal(JSON.parse(worker.row('deadline')!.result!).reason, 'deadline');
  await delay(400);
  assert.equal(existsSync(marker), false);
  await worker.execute(
    job('expired', ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)},'bad')`], {
      deadline: Date.now() - 1,
    }),
    1,
  );
  assert.equal(existsSync(marker), false);
});

test('worker crash recovery marks durable receipt needs_review and never replays', async (t) => {
  const { worker, config, workspace } = setup(t);
  await worker.close();
  const moduleUrl = new URL('../../workers/agent.mjs', import.meta.url).href;
  const marker = join(workspace, 'replayed');
  const input = job('crashed', [
    '-e',
    `require('node:fs').appendFileSync(${JSON.stringify(marker)},'1');console.log('spawned');setTimeout(()=>{},10_000)`,
  ]);
  const program = `import {WorkerAgent} from ${JSON.stringify(moduleUrl)};
    const w=new WorkerAgent(${JSON.stringify(config)},{send:m=>{if(m.eventType==='stdout')console.log('spawned')}});
    await w.execute(${JSON.stringify(input)},1);setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', program], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill('SIGKILL'));
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  await until(() => output.includes('spawned'));
  child.kill('SIGKILL');
  await once(child, 'close');
  const messages: Sent[] = [];
  const restarted = new WorkerAgent(config, { send: (m) => messages.push(m as Sent) });
  t.after(() => restarted.close());
  await restarted.execute(
    job('crashed', ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)},'bad')`]),
    1,
  );
  assert.equal(restarted.row('crashed')!.status, 'needs_review');
  assert.equal(readFileSync(marker, 'utf8'), '1');
  assert.ok(messages.some((m) => m.type === 'complete' && m.status === 'needs_review'));
});

test('an auth probe grants auth only when it passes and never exposes its output', async (t) => {
  const { worker } = setup(t);
  worker.config.commands.node!.authProbe = {
    binary: process.execPath,
    args: ['-e', "console.log('ready sentinel-secret')"],
    includes: 'ready',
  };
  const first = await worker.inventory();
  assert.ok(first.capabilities.includes('auth:node'));
  assert.doesNotMatch(JSON.stringify(first), /sentinel-secret/);
  worker.probes.clear();
  worker.config.commands.node!.authProbe!.args = ['-e', 'process.exit(1)'];
  assert.equal((await worker.inventory()).capabilities.includes('auth:node'), false);
});

test('installed inventory reports fixed binaries without granting a tool or auth', async (t) => {
  const { worker } = setup(t);
  worker.installedBinary = async (name) => (name === 'mxr' ? '/opt/homebrew/bin/mxr' : false);
  const inventory = await worker.inventory();
  assert.deepEqual(inventory.installed, ['mxr']);
  assert.equal(inventory.capabilities.includes('tool:mxr'), false);
  assert.equal(inventory.capabilities.includes('auth:mxr'), false);
});

test('worker inventory discovers configured local guidance without adding execution or file capabilities', async (t) => {
  const { worker, workspace, config } = setup(t);
  worker.installedBinary = async () => false;
  const root = join(workspace, 'skills'),
    skill = join(root, 'document-work');
  mkdirSync(skill, { recursive: true });
  writeFileSync(
    join(skill, 'SKILL.md'),
    '---\nname: document-work\ndescription: Use when producing a local document.\nplugins: never-load\n---\nPRIVATE BODY DO NOT ADVERTISE\n',
  );
  worker.config.skillRoots = [root];
  const first = await worker.inventory();
  assert.equal(first.localSkills?.status, 'reported');
  assert.equal(first.localSkills?.skills[0]?.name, 'document-work');
  assert.equal(first.localSkills?.skills[0]?.description, 'Use when producing a local document.');
  assert.equal(
    first.localSkills?.skills[0]?.path,
    join(realpathSync(root), 'document-work', 'SKILL.md'),
  );
  assert.equal(JSON.stringify(first).includes('PRIVATE BODY'), false);
  assert.equal(JSON.stringify(first).includes('never-load'), false);
  assert.equal(first.capabilities.includes('exec:general'), false);
  assert.equal(first.capabilities.includes('file:read'), false);
  assert.throws(
    () => validateConfig({ ...config, skillRoots: Array(9).fill(root) }),
    /eight absolute/,
  );
  assert.throws(() => validateConfig({ ...config, skillRoots: ['relative'] }), /absolute path/);
  assert.throws(() => validateConfig({ ...config, skillRoots: ['/'] }), /filesystem root/);
  writeFileSync(
    join(skill, 'SKILL.md'),
    '---\nname: changed\ndescription: A changed summary.\n---\n',
  );
  assert.deepEqual((await worker.inventory()).localSkills, first.localSkills);
  worker.probes.delete('local-skills');
  const changed = (await worker.inventory()).localSkills!;
  assert.equal(changed.skills[0]?.name, 'changed');
  assert.notEqual(changed.skills[0]?.id, first.localSkills?.skills[0]?.id);
});

test('Claude streams with explicit IDs, resumes the matching session, and rejects changed workspace/model', async (t) => {
  const { worker, dir, workspace, messages } = setup(t);
  worker.config.engines.claude = { binary: fixture(dir, 'claude-fixture.cjs', CLAUDE_FIXTURE) };
  const first = job<AgentJob>('claude1', [], {
    kind: 'agent',
    engine: 'claude',
    prompt: '-leading prompt',
    model: 'fixture',
  });
  await worker.execute(first, 1);
  assert.equal(worker.row('claude1')!.status, 'completed');
  const result = JSON.parse(worker.row('claude1')!.result!);
  assert.match(result.sessionId, /^[0-9a-f-]{36}$/);
  assert.equal(result.output, 'new:-leading prompt');
  assert.ok(messages.some((m) => m.eventType === 'text_delta' && m.payload.text === 'hello '));
  await worker.execute({ ...first, id: 'claude-other', prompt: 'independent chat' }, 1);
  const other = JSON.parse(worker.row('claude-other')!.result!);
  assert.notEqual(other.sessionId, result.sessionId);
  await worker.execute(
    { ...first, id: 'claude2', sessionId: result.sessionId, prompt: 'followup' },
    1,
  );
  assert.equal(JSON.parse(worker.row('claude2')!.result!).output, 'resumed:followup');
  assert.equal(JSON.parse(worker.row('claude2')!.result!).sessionId, result.sessionId);
  await worker.execute(
    { ...first, id: 'claude-other-resume', sessionId: other.sessionId, prompt: 'other followup' },
    1,
  );
  assert.equal(JSON.parse(worker.row('claude-other-resume')!.result!).sessionId, other.sessionId);
  assert.equal(
    JSON.parse(worker.row('claude-other-resume')!.result!).output,
    'resumed:other followup',
  );
  mkdirSync(join(workspace, 'other'));
  await worker.execute({ ...first, id: 'claude3', sessionId: result.sessionId, cwd: 'other' }, 1);
  assert.match(JSON.parse(worker.row('claude3')!.result!).error, /affinity/);
  await worker.execute(
    { ...first, id: 'claude4', sessionId: result.sessionId, model: 'changed' },
    1,
  );
  assert.match(JSON.parse(worker.row('claude4')!.result!).error, /affinity/);
  await worker.execute({ ...first, id: 'claude5', sessionId: 'unknown' }, 1);
  assert.match(JSON.parse(worker.row('claude5')!.result!).error, /affinity/);
});

test('Codex initializes, verifies subscription/models, streams and denies approval requests', async (t) => {
  const { worker, dir, messages } = setup(t);
  worker.config.engines.codex = { binary: fixture(dir, 'codex-fixture.cjs', CODEX_FIXTURE) };
  const first = job<AgentJob>('codex1', [], {
    kind: 'agent',
    engine: 'codex',
    prompt: 'hello',
    model: 'fixture',
  });
  await worker.execute(first, 1);
  assert.equal(worker.row('codex1')!.status, 'completed');
  const result = JSON.parse(worker.row('codex1')!.result!);
  assert.equal(result.sessionId, 'thread-fixture');
  assert.equal(result.output, 'codex streamed');
  assert.ok(messages.some((m) => m.eventType === 'approval_denied'));
  const started = messages.find((m) => m.jobId === 'codex1' && m.eventType === 'session')!;
  assert.deepEqual((started.payload as { mode: unknown }).mode, {
    sandbox: 'read-only',
    approvalPolicy: 'on-request',
    networkAccess: false,
  });
  await worker.execute({ ...first, id: 'codex2', sessionId: result.sessionId }, 1);
  assert.equal(worker.row('codex2')!.status, 'completed');
  await worker.execute({ ...first, id: 'codex3', model: 'unavailable' }, 1);
  assert.match(JSON.parse(worker.row('codex3')!.result!).error, /not available/);
  await worker.execute({ ...first, id: 'codex-limit', prompt: 'exhausted' }, 1);
  assert.equal(worker.row('codex-limit')!.status, 'failed');
  assert.match(JSON.parse(worker.row('codex-limit')!.result!).error, /Subscription rate limit/);
});

test('native auth rejects API billing, old Claude versions, malformed streams and missing terminal output', async (t) => {
  const { worker, dir } = setup(t);
  const apiClaude = fixture(
    dir,
    'claude-api.cjs',
    CLAUDE_FIXTURE.replace("authMethod:'claude.ai'", "authMethod:'api_key'"),
  );
  const apiCodex = fixture(
    dir,
    'codex-api.cjs',
    CODEX_FIXTURE.replace("type:'chatgpt'", "type:'apiKey'"),
  );
  assert.equal(
    (await probeNative('claude', { binary: apiClaude }, { cwd: dir })).authenticated,
    false,
  );
  assert.equal(
    (await probeNative('codex', { binary: apiCodex }, { cwd: dir })).authenticated,
    false,
  );
  const oldClaude = fixture(dir, 'claude-old.cjs', CLAUDE_FIXTURE.replace('2.1.300', '2.1.1'));
  assert.equal(
    (await probeNative('claude', { binary: oldClaude }, { cwd: dir })).authenticated,
    false,
  );
  worker.config.engines.claude = { binary: apiClaude };
  await worker.execute(
    job('api-reject', [], { kind: 'agent', engine: 'claude', prompt: 'never infer' }),
    1,
  );
  assert.equal(worker.row('api-reject')!.status, 'failed');
  const brokenClaude = fixture(
    dir,
    'claude-broken.cjs',
    CLAUDE_FIXTURE.replace(
      "emit({type:'result',subtype:'success'",
      "emit({type:'unfinished',subtype:'success'",
    ),
  );
  worker.config.engines.claude = { binary: brokenClaude };
  await worker.execute(
    job('missing-terminal', [], { kind: 'agent', engine: 'claude', prompt: 'fixture' }),
    1,
  );
  assert.equal(worker.row('missing-terminal')!.status, 'failed');
  let error: Error | undefined;
  const parser = jsonLines(
    () => assert.fail('oversized input was parsed'),
    (e) => {
      error = e;
    },
    10,
  );
  parser.write(Buffer.from('x'.repeat(20)));
  assert.match(error!.message, /oversized/);
});

test('Codex cancellation interrupts the native turn and terminates its process', async (t) => {
  const { worker, dir, messages } = setup(t);
  const marker = join(dir, 'interrupted');
  const code = CODEX_FIXTURE.replace(
    "else if(m.method==='turn/interrupt') {",
    `else if(m.method==='turn/interrupt') { require('node:fs').writeFileSync(${JSON.stringify(marker)},'interrupt');`,
  );
  worker.config.engines.codex = { binary: fixture(dir, 'codex-cancel.cjs', code) };
  const running = worker.execute(
    job('codex-cancel', [], { kind: 'agent', engine: 'codex', prompt: 'hang', model: 'fixture' }),
    1,
  );
  await until(() => messages.some((m) => m.eventType === 'session'));
  await delay(30);
  await worker.handleMessage(
    fake<ReceivedMessage>({ type: 'cancel', jobId: 'codex-cancel', generation: 1 }),
  );
  await running;
  assert.equal(worker.row('codex-cancel')!.status, 'cancelled');
  assert.equal(readFileSync(marker, 'utf8'), 'interrupt');
});

test('outbound enrollment, reconnect dedup, outcome replay and ack survive socket loss', async (t) => {
  const dir = mkdtempSync(join(TEMP, 'botroom-worker-ws-test-'));
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  const marker = join(workspace, 'start-count');
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    assert.equal(request.url, '/api/worker/enroll');
    assert.deepEqual(JSON.parse(body), { code: 'fixture-code', name: 'Fixture worker' });
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ workerId: 'worker-fixture', token: 'worker-secret' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const wss = new (WebSocketServer as unknown as TestServer)({ server });
  let connections = 0;
  let complete: Sent | undefined;
  const received: Sent[] = [];
  let input: DispatchedJob | undefined;
  wss.on('connection', (socket, request) => {
    connections++;
    assert.equal(request.headers.authorization, 'Bearer worker-secret');
    assert.equal(request.url, '/api/worker/connect?workerId=worker-fixture');
    socket.on('message', (bytes) => {
      const message = JSON.parse(bytes);
      received.push(message);
      if (message.type === 'hello') {
        if (connections === 1) worker.retryMs = 250;
        input ??= job('socket-job', [
          '-e',
          `require('node:fs').appendFileSync(${JSON.stringify(marker)},'1');console.log('started');setTimeout(()=>console.log('done'),80)`,
        ]);
        socket.send(JSON.stringify({ type: 'execute', generation: 1, job: input }));
      }
      if (message.type === 'event' && connections === 1) socket.terminate();
      if (message.type === 'complete') {
        complete = message;
        socket.send(
          JSON.stringify({ type: 'ack', jobId: message.jobId, generation: message.generation }),
        );
      }
    });
  });
  const config = {
    coordinatorUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    name: 'Fixture worker',
    stateDir: join(dir, 'state'),
    workspaces: { fixture: workspace },
    commands: { node: { binary: process.execPath } },
    engines: {},
  };
  const workerOutput: string[] = [];
  const worker = new WorkerAgent(config, {
    log: {
      log: (line) => workerOutput.push(line),
      error: (line) => workerOutput.push(line),
    },
  });
  t.after(async () => {
    await worker.close();
    for (const socket of wss.clients) socket.terminate();
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => server.close(resolve));
  });
  await worker.start({ enroll: 'fixture-code' });
  await until(() => complete && worker.row('socket-job')!.acked === 1, 7000);
  assert.equal(
    complete!.status,
    'completed',
    JSON.stringify({
      persisted: worker.row('socket-job'),
      result: complete?.result,
      events: received.filter((message) => message.type === 'event'),
      workerOutput,
    }),
  );
  assert.ok(connections >= 2);
  assert.equal(readFileSync(marker, 'utf8'), '1');
  assert.ok(received.some((m) => m.type === 'receipt' && m.status === 'completed'));
  assert.equal(statSync(join(config.stateDir, 'credentials.json')).mode & 0o777, 0o600);
  assert.equal(statSync(config.stateDir).mode & 0o777, 0o700);
  assert.doesNotMatch(JSON.stringify(received), /worker-secret/);
});

test('coordinator revocation fences the active process and does not reconnect', async (t) => {
  const dir = mkdtempSync(join(TEMP, 'botroom-worker-revoke-test-'));
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const wss = new (WebSocketServer as unknown as TestServer)({ server });
  let connections = 0;
  let revoked = false;
  wss.on('connection', (socket) => {
    connections++;
    socket.on('message', (bytes) => {
      const message = JSON.parse(bytes);
      if (message.type === 'hello') worker.retryMs = 50;
      if (message.type === 'hello')
        socket.send(
          JSON.stringify({
            type: 'execute',
            generation: 1,
            job: job('revoked', ['-e', 'console.log("ready");setInterval(()=>{},1000)']),
          }),
        );
      if (message.eventType === 'stdout') {
        socket.close(4003, 'Revoked');
        revoked = true;
      }
    });
  });
  const worker = new WorkerAgent(
    {
      coordinatorUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      name: 'Fixture worker',
      stateDir: join(dir, 'state'),
      workspaces: { fixture: workspace },
      commands: { node: { binary: process.execPath } },
      engines: {},
    },
    {
      fetchImpl: fake<NonNullable<WorkerAgentOptions['fetchImpl']>>(async () => ({
        ok: true,
        json: async () => ({ workerId: 'revoke-fixture', token: 'worker-secret' }),
      })),
    },
  );
  t.after(async () => {
    await worker.close();
    for (const socket of wss.clients) socket.terminate();
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => server.close(resolve));
  });
  await worker.start({ enroll: 'fixture' });
  await until(() => revoked, 30_000);
  await until(() => worker.row('revoked')?.status === 'cancelled');
  await delay(300);
  assert.equal(connections, 1);
  assert.equal(worker.row('revoked')!.status, 'cancelled');
});

test('file access defaults to none and jobs cannot grant or advertise their own authority', async (t) => {
  const { worker, workspace } = setup(t);
  writeFileSync(join(workspace, 'private.txt'), 'private');
  assert.equal(
    (await worker.inventory()).capabilities.some((capability) => capability.startsWith('file:')),
    false,
  );
  await worker.execute(
    job('file-denied', [], {
      kind: 'file',
      action: 'read',
      path: 'private.txt',
      fileAccess: ['read'],
    }),
    1,
  );
  assert.equal(worker.row('file-denied')!.status, 'failed');
  assert.match(JSON.parse(worker.row('file-denied')!.result!).error, /not granted/);
  assert.throws(() => validateConfig({ ...worker.config, fileAccess: ['delete'] }), /fileAccess/);
});

test('file read/write round trips binary bytes with exact 256 KiB/base64 bounds and durable deduplication', async (t) => {
  const { worker, workspace, messages } = setup(t, { fileAccess: ['read', 'write'] });
  const inventory = await worker.inventory();
  assert.ok(inventory.capabilities.includes('file:read'));
  assert.ok(inventory.capabilities.includes('file:write'));
  assert.equal(inventory.capabilities.includes('file:list'), false);
  const bytes = Buffer.alloc(262_144, 0xff);
  const data = bytes.toString('base64');
  const write = job<FileJob>('file-write', [], {
    kind: 'file',
    action: 'write',
    path: 'binary.dat',
    data,
  });
  await worker.execute(write, 1);
  assert.equal(worker.row('file-write')!.status, 'completed');
  assert.deepEqual(readFileSync(join(workspace, 'binary.dat')), bytes);
  await worker.execute({ ...write, data: Buffer.from('must not overwrite').toString('base64') }, 1);
  assert.deepEqual(readFileSync(join(workspace, 'binary.dat')), bytes);
  await worker.execute(
    job('file-read', [], { kind: 'file', action: 'read', path: 'binary.dat' }),
    1,
  );
  const result = JSON.parse(worker.row('file-read')!.result!);
  assert.equal(result.data, data);
  assert.equal(result.encoding, 'base64');
  assert.equal(result.bytes, 262_144);
  assert.equal(result.name, 'binary.dat');
  assert.ok(
    Buffer.byteLength(
      JSON.stringify(
        messages.find((message) => message.type === 'complete' && message.jobId === 'file-read'),
      ),
    ) <
      512 * 1024,
  );
  const tooBig = Buffer.alloc(262_145).toString('base64');
  for (const [id, invalid] of [
    ['oversize', tooBig],
    ['invalid', 'not base64!'],
    ['noncanonical', 'AB=='],
    ['base64-cap', 'A'.repeat(350 * 1024 + 4)],
  ]) {
    await worker.execute(
      job(`file-${id}`, [], { kind: 'file', action: 'write', path: `${id}.dat`, data: invalid }),
      1,
    );
    assert.equal(worker.row(`file-${id}`)!.status, 'failed');
    assert.equal(existsSync(join(workspace, `${id}.dat`)), false);
  }
  writeFileSync(join(workspace, 'huge.dat'), Buffer.alloc(262_145));
  await worker.execute(job('huge-read', [], { kind: 'file', action: 'read', path: 'huge.dat' }), 1);
  assert.match(JSON.parse(worker.row('huge-read')!.result!).error, /256 KiB/);
});

test('file path guard denies absolute/traversal/symlink paths and missing-target parent escapes', async (t) => {
  const { worker, workspace, dir } = setup(t, { fileAccess: ['read', 'write', 'list'] });
  const outside = join(dir, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.txt'), 'outside-secret');
  symlinkSync(outside, join(workspace, 'escape'));
  symlinkSync(join(outside, 'secret.txt'), join(workspace, 'leaf'));
  mkdirSync(join(workspace, 'folder'));
  for (const [index, path] of [
    join(outside, 'secret.txt'),
    '../outside/secret.txt',
    'folder/../../outside/secret.txt',
    'escape/secret.txt',
    'leaf',
  ].entries()) {
    await worker.execute(job(`path-read-${index}`, [], { kind: 'file', action: 'read', path }), 1);
    assert.equal(worker.row(`path-read-${index}`)!.status, 'failed');
    assert.doesNotMatch(worker.row(`path-read-${index}`)!.result!, /outside-secret/);
  }
  await worker.execute(
    job('path-write', [], { kind: 'file', action: 'write', path: 'escape/new.txt', data: 'bm8=' }),
    1,
  );
  assert.equal(worker.row('path-write')!.status, 'failed');
  assert.equal(existsSync(join(outside, 'new.txt')), false);
  await worker.execute(
    job('directory-read', [], { kind: 'file', action: 'read', path: 'folder' }),
    1,
  );
  assert.match(JSON.parse(worker.row('directory-read')!.result!).error, /regular file/);
  await worker.execute(job('list-links', [], { kind: 'file', action: 'list', path: '.' }), 1);
  const entries = JSON.parse(worker.row('list-links')!.result!).entries;
  assert.equal(entries.find((entry: Entry) => entry.name === 'escape').type, 'symlink');
  assert.equal(entries.find((entry: Entry) => entry.name === 'escape').bytes, 0);
  assert.equal(
    entries.some((entry: Entry) => entry.name === 'secret.txt'),
    false,
  );
  await worker.execute(job('list-follow', [], { kind: 'file', action: 'list', path: 'escape' }), 1);
  assert.equal(worker.row('list-follow')!.status, 'failed');
  worker.config.workspaces.broad = dir;
  writeFileSync(join(worker.config.stateDir, 'credentials.json'), 'worker-token-sentinel');
  await worker.execute(
    job('state-read', [], {
      kind: 'file',
      action: 'read',
      workspaceId: 'broad',
      path: 'state/credentials.json',
    }),
    1,
  );
  assert.match(JSON.parse(worker.row('state-read')!.result!).error, /worker state/);
  assert.doesNotMatch(worker.row('state-read')!.result!, /worker-token-sentinel/);
  renameSync(workspace, join(dir, 'old-workspace'));
  symlinkSync(outside, workspace);
  await worker.execute(
    job('replaced-root', [], { kind: 'file', action: 'write', path: 'new.txt', data: 'bm8=' }),
    1,
  );
  assert.match(JSON.parse(worker.row('replaced-root')!.result!).error, /root changed/);
  assert.equal(existsSync(join(outside, 'new.txt')), false);
});

test('directory and escaped CLI results stay bounded below the shared WebSocket frame ceiling', async (t) => {
  const { worker, workspace, messages } = setup(t, { fileAccess: ['list'] });
  for (let index = 0; index < 105; index++)
    writeFileSync(join(workspace, `${index}-${'\x01'.repeat(220)}`), 'x');
  await worker.execute(job('bounded-list', [], { kind: 'file', action: 'list', path: '.' }), 1);
  const result = JSON.parse(worker.row('bounded-list')!.result!);
  assert.ok(result.entries.length <= 100);
  assert.ok(result.entries.length > 0);
  assert.equal(result.truncated, true);
  assert.ok(
    result.entries.every(
      (entry: Entry) =>
        entry.type === 'file' && entry.bytes === 1 && Number.isSafeInteger(entry.modifiedAt),
    ),
  );
  await worker.execute(
    job('escaped-output', ['-e', 'process.stdout.write("\\0".repeat(64000))']),
    1,
  );
  const escaped = JSON.parse(worker.row('escaped-output')!.result!);
  assert.equal(escaped.truncated, true);
  assert.ok(escaped.output.length > 0);
  for (const message of messages.filter((message) => message.type === 'complete'))
    assert.ok(Buffer.byteLength(JSON.stringify(message)) < 65536);
});

test('inventory carries a measured boundary only for a worker that may run any command, and a recheck request sends a fresh one at once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const plain = setup(t);
  assert.equal((await plain.worker.inventory()).boundary, undefined);

  const general = setup(t, { generalExecution: true } as never);
  const first = (await general.worker.inventory()).boundary!;
  assert.equal(first.directSocket, 'open');
  t.mock.timers.tick(5);
  await general.worker.handleMessage(fake<ReceivedMessage>({ type: 'recheck_boundary' }));
  const sent = general.messages.at(-1) as unknown as {
    type: string;
    inventory: { boundary: { checkedAt: number } };
  };
  assert.equal(sent.type, 'heartbeat');
  assert.ok(sent.inventory.boundary.checkedAt > first.checkedAt, 'the check ran again');

  const before = plain.messages.length;
  await plain.worker.handleMessage(fake<ReceivedMessage>({ type: 'recheck_boundary' }));
  assert.equal(plain.messages.length, before, 'a worker with no general execution answers nothing');
});
