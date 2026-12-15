import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  sanitizeCodingHarnesses,
  sanitizeEnginesInventory,
  sanitizeT3CodeInventory,
} from '../../workers/protocol/coding-harnesses.ts';
import {
  T3_CODE_CAPABILITY,
  classifyT3Watch,
  normalizeT3List,
  normalizeT3Show,
  parseT3Json,
  t3CodeArgv,
  validateT3CodeJob,
} from '../../workers/protocol/t3-code.ts';
import { probeT3Code, readT3CodeMetadata, runT3Code } from '../../workers/t3-code.ts';
import { WorkerAgent } from '../../workers/agent.mjs';
import type { DispatchedJob } from '../../workers/agent.mjs';

const TEMP = realpathSync(process.env.BOTROOM_TEST_TMPDIR || tmpdir());

test('validateT3CodeJob and t3CodeArgv validate provider/model/worktree and pass prompt via stdin', () => {
  const job = validateT3CodeJob({
    action: 'start',
    project: '~/code/bhekanik/botroom',
    prompt: 'Fix the "bug"\nwith `backticks` and $(echo hi)',
    provider: 'antigravity',
    model: 'gemini-4-neon',
    options: ['reasoningEffort=high'],
    worktree: 'origin/main',
    branch: 't3/fix-bug',
  });
  const built = t3CodeArgv(job, '/home/alex');
  assert.deepEqual(built.argv, [
    'thread',
    'start',
    '--json',
    '--generate-title',
    '--provider',
    'antigravity',
    '--model',
    'gemini-4-neon',
    '--option',
    'reasoningEffort=high',
    '--worktree',
    'origin/main',
    '--branch',
    't3/fix-bug',
    '/home/alex/code/bhekanik/botroom',
    '-',
  ]);
  assert.equal(built.stdin, 'Fix the "bug"\nwith `backticks` and $(echo hi)');

  assert.throws(
    () =>
      validateT3CodeJob({
        action: 'start',
        project: '/repo',
        prompt: 'hi',
        provider: 'antigravity',
      }),
    /Pass model together with provider/,
  );
  assert.throws(
    () =>
      validateT3CodeJob({
        action: 'start',
        project: '/repo',
        prompt: 'hi',
        model: 'gemini-4-neon',
        options: ['effort=high'],
      }),
    /require both provider and model/,
  );
  assert.throws(
    () => validateT3CodeJob({ action: 'start', project: '/repo', prompt: 'hi', branch: 't3/x' }),
    /Pass worktree/,
  );
  assert.throws(
    () => validateT3CodeJob({ action: 'start', project: '--bad', prompt: 'hi' }),
    /must not start with "-"/,
  );
  assert.throws(
    () => validateT3CodeJob({ action: 'show', threadId: '../escape' }),
    /Invalid T3 Code thread ID/,
  );
});

test('parseT3Json tolerates leading T3 CLI warning lines and classifyT3Watch handles states', () => {
  const raw = `[21:07:32.804] WARN (#28): Database migration history diverges\n{"thread":{"threadId":"th-1","status":"running","activeRunId":"run-1","latestRunId":"run-1","pendingRequestCount":0,"blockedOnThreadWait":false,"settled":false,"pendingBackgroundTasks":[]},"messages":[{"role":"assistant","runId":"run-1","text":"Working"}],"error":null}`;
  const snapshot = normalizeT3Show(parseT3Json(raw));
  assert.equal(snapshot.thread.threadId, 'th-1');
  assert.equal(classifyT3Watch(snapshot, { startedAt: 1000 }, 5000).state, 'running');

  const idleSameRun = {
    ...snapshot,
    thread: { ...snapshot.thread, status: 'idle', activeRunId: null, latestRunId: 'run-1' },
  };
  assert.equal(
    classifyT3Watch(idleSameRun, { previousRunId: 'run-1', startedAt: 1000 }, 5000).state,
    'running',
  );
  assert.equal(
    classifyT3Watch(idleSameRun, { previousRunId: 'run-1', startedAt: 1000 }, 25_000).state,
    'completed',
  );

  const needsInput = {
    ...snapshot,
    thread: { ...snapshot.thread, pendingRequestCount: 1 },
  };
  assert.equal(classifyT3Watch(needsInput, { startedAt: 1000 }, 5000).state, 'needs_input');

  const failed = { ...snapshot, error: 'Provider quota exhausted' };
  assert.equal(classifyT3Watch(failed, { startedAt: 1000 }, 5000).state, 'failed');

  const listed = normalizeT3List([{ threadId: 'th-2', title: 'One' }], 5);
  assert.equal(listed.length, 1);
  assert.equal(listed[0]!.threadId, 'th-2');
});

test('probeT3Code and runT3Code run fake t3 CLI with person HOME, stdin prompt, and show enrichment', async (t) => {
  const dir = mkdtempSync(join(TEMP, 'botroom-t3-cli-'));
  const home = join(dir, 'home');
  const logFile = join(dir, 'calls.jsonl');
  mkdirSync(home, { recursive: true });
  const fakeT3 = join(dir, 't3');
  writeFileSync(
    fakeT3,
    `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const stdin = args.includes('-') ? fs.readFileSync(0, 'utf8') : '';
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ home: process.env.HOME, args, stdin }) + '\\n');
if (args[0] === 'status') {
  console.log('This machine\\n  Service        installed · t3@0.1.15');
  process.exit(0);
}
if (args[0] === 'thread' && args[1] === 'start') {
  console.log(JSON.stringify({ threadId: 'th-abc' }));
  process.exit(0);
}
if (args[0] === 'thread' && args[1] === 'show') {
  console.log(JSON.stringify({
    thread: {
      threadId: 'th-abc',
      title: 'Fix Botroom',
      link: 'https://app.t3.codes/threads/env-1/th-abc',
      status: 'running',
      activeRunId: 'run-1',
      latestRunId: 'run-1',
      providerInstanceId: 'antigravity',
      model: 'gemini-4-neon',
      branch: 't3/fix-botroom',
      worktreePath: '/home/alex/.t3/worktrees/botroom/t3-1',
      pendingRequestCount: 0,
      blockedOnThreadWait: false,
      settled: false,
      pendingBackgroundTasks: [],
      pullRequests: [],
    },
    messages: [{ role: 'user', runId: 'run-1', text: 'Work on botroom' }],
    error: null,
  }));
  process.exit(0);
}
process.exit(1);
`,
  );
  chmodSync(fakeT3, 0o755);

  const probe = await probeT3Code(fakeT3, home, process.env.PATH || '/usr/bin:/bin');
  assert.deepEqual(probe, { ready: true, version: '0.1.15' });

  const started = await runT3Code(
    fakeT3,
    {
      action: 'start',
      project: '~/code/bhekanik/botroom',
      prompt: 'Line 1\nLine 2 with "quotes" and `code`',
      provider: 'antigravity',
      model: 'gemini-4-neon',
      worktree: 'origin/main',
      deadline: Date.now() + 10_000,
    },
    { personHome: home, loginPath: process.env.PATH || '/usr/bin:/bin' },
  );
  assert.equal(started.exitCode, 0);
  const parsed = JSON.parse(started.output!);
  assert.equal(parsed.action, 'start');
  assert.equal(parsed.thread.threadId, 'th-abc');
  assert.equal(parsed.thread.link, 'https://app.t3.codes/threads/env-1/th-abc');
  assert.equal(parsed.thread.providerInstanceId, 'antigravity');
  assert.equal(parsed.thread.model, 'gemini-4-neon');

  const calls = readFileSync(logFile, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const startCall = calls.find((entry) => entry.args[1] === 'start');
  assert.equal(startCall.home, home);
  assert.equal(startCall.stdin, 'Line 1\nLine 2 with "quotes" and `code`');
  assert.ok(startCall.args.includes(`${home}/code/bhekanik/botroom`));

  mkdirSync(join(dir, 'w'));
  const agent = new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:1',
      name: 'Workbox',
      stateDir: join(dir, 'state'),
      workspaces: { w: join(dir, 'w') },
      generalExecution: true,
    },
    { send: () => {}, shellBinary: () => '/bin/sh' },
  );
  t.after(() => agent.close());
  agent.personHome = () => home;
  agent.loginPath = async () => process.env.PATH || '/usr/bin:/bin';
  agent.installedBinary = async (name) => (name === 't3' ? fakeT3 : false);

  const inv = await agent.inventory();
  assert.ok(inv.capabilities.includes(T3_CODE_CAPABILITY));
  assert.ok(inv.installed.includes('t3'));
  assert.deepEqual(inv.t3Code, { ready: true, version: '0.1.15' });

  const job: DispatchedJob = {
    id: 'job-t3-1',
    kind: 't3_code',
    action: 'show',
    threadId: 'th-abc',
    messages: 4,
    deadline: Date.now() + 10_000,
  };
  await agent.execute(job, 1);
  const row = agent.row('job-t3-1')!;
  assert.equal(row.status, 'completed');
  const shown = JSON.parse(JSON.parse(row.result!).output);
  assert.equal(shown.thread.threadId, 'th-abc');
});

test('readT3CodeMetadata discovers projects and models from statev2.sqlite and worker inventory reports coding CLIs', async (t) => {
  const dir = mkdtempSync(join(TEMP, 'botroom-coding-harnesses-'));
  const home = join(dir, 'home');
  const userdata = join(home, '.t3', 'userdata');
  mkdirSync(userdata, { recursive: true });
  const db = new DatabaseSync(join(userdata, 'statev2.sqlite'));
  db.exec(`
    CREATE TABLE projection_projects (
      title TEXT,
      workspace_root TEXT,
      default_model_selection_json TEXT,
      pinned_at TEXT,
      updated_at TEXT,
      deleted_at TEXT,
      archived_at TEXT
    );
    CREATE TABLE orchestration_v2_projection_threads (
      provider_instance_id TEXT,
      default_provider TEXT,
      payload_json TEXT,
      updated_at TEXT,
      deleted_at TEXT
    );
    CREATE TABLE projection_threads (
      model_selection_json TEXT,
      updated_at TEXT,
      deleted_at TEXT
    );
  `);
  db.prepare('INSERT INTO projection_projects VALUES (?,?,?,?,?,?,?)').run(
    'Botroom',
    '/home/alex/code/bhekanik/botroom',
    JSON.stringify({ instanceId: 'antigravity', model: 'gemini-4-neon' }),
    '2026-12-09T20:00:00Z',
    '2026-12-09T22:00:00Z',
    null,
    null,
  );
  db.prepare('INSERT INTO projection_projects VALUES (?,?,?,?,?,?,?)').run(
    'No project',
    '/tmp/none',
    null,
    null,
    '2026-12-09T21:00:00Z',
    null,
    null,
  );
  db.prepare('INSERT INTO projection_projects VALUES (?,?,?,?,?,?,?)').run(
    'Archived',
    '/tmp/archived',
    null,
    null,
    '2026-12-09T21:00:00Z',
    null,
    '2026-12-09T21:00:00Z',
  );
  db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?,?,?,?,?)').run(
    'antigravity',
    'antigravity',
    JSON.stringify({ modelSelection: { instanceId: 'antigravity', model: 'gemini-4-neon' } }),
    '2026-12-09T22:05:00Z',
    null,
  );
  db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?,?,?,?,?)').run(
    'codex',
    'codex',
    JSON.stringify({ modelSelection: { instanceId: 'codex', model: 'gpt-6.2-sol' } }),
    '2026-12-09T22:04:00Z',
    null,
  );
  db.prepare('INSERT INTO projection_threads VALUES (?,?,?)').run(
    JSON.stringify({ instanceId: 'claudeAgent', model: 'claude-opus-5-5' }),
    '2026-12-09T20:00:00Z',
    null,
  );
  db.close();

  const meta = readT3CodeMetadata(home);
  assert.deepEqual(meta.projects, [
    {
      title: 'Botroom',
      path: '/home/alex/code/bhekanik/botroom',
      defaultProvider: 'antigravity',
      defaultModel: 'gemini-4-neon',
    },
  ]);
  assert.deepEqual(meta.models, [
    { provider: 'antigravity', model: 'gemini-4-neon' },
    { provider: 'codex', model: 'gpt-6.2-sol' },
    { provider: 'claudeAgent', model: 'claude-opus-5-5' },
  ]);

  assert.deepEqual(
    sanitizeCodingHarnesses({ clis: ['codex', 'claude', 'codex', 'bad cli name!'] }),
    { clis: ['claude', 'codex'] },
  );
  assert.deepEqual(
    sanitizeEnginesInventory({
      codex: { authenticated: true, version: '0.166.0', models: ['gpt-6.2-sol', 'bad model!'] },
      unknown: { authenticated: true },
    }),
    {
      codex: { authenticated: true, version: '0.166.0', models: ['gpt-6.2-sol'] },
    },
  );
  assert.deepEqual(
    sanitizeT3CodeInventory({
      ready: true,
      version: '0.1.15',
      projects: [
        { title: 'Botroom', path: '/repo/botroom' },
        { title: 'Dup', path: '/repo/botroom' },
        { title: 'Bad\nTitle', path: '/repo/bad' },
      ],
      models: [
        { provider: 'antigravity', model: 'gemini-4-neon' },
        { provider: 'antigravity', model: 'gemini-4-neon' },
      ],
    }),
    {
      ready: true,
      version: '0.1.15',
      projects: [{ title: 'Botroom', path: '/repo/botroom' }],
      models: [{ provider: 'antigravity', model: 'gemini-4-neon' }],
    },
  );

  mkdirSync(join(dir, 'w'));
  const agent = new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:1',
      name: 'Workbox',
      stateDir: join(dir, 'state'),
      workspaces: { w: join(dir, 'w') },
      generalExecution: true,
    },
    { send: () => {}, shellBinary: () => '/bin/sh' },
  );
  t.after(() => agent.close());
  agent.personHome = () => home;
  agent.installedBinary = async (name) =>
    name === 'claude' || name === 'codex' ? `/usr/local/bin/${name}` : false;

  const inv = await agent.inventory();
  assert.deepEqual(inv.codingHarnesses, { clis: ['claude', 'codex'] });
});
