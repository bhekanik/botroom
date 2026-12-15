import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { T3_CODE_CAPABILITY } from '../../workers/protocol/t3-code.ts';
import { T3Code, resolveT3CodeRoute } from '../../server/tools/t3-code.ts';
import { hasCodingHarnessWorker } from '../../server/tools/t3-code-route.ts';
import { validateJob } from '../../server/execution/job-input.ts';
import { workerForDiscovery } from '../../server/execution/worker-skill-discovery.ts';
import type { WorkerRecord } from '../../server/execution/worker-records.ts';
import type { T3CodeWorker } from '../../server/tools/t3-code.ts';

function fakePrivacy({
  owner = 'bk',
  group = false,
  audience = ['bk'],
}: { owner?: string; group?: boolean; audience?: string[] } = {}) {
  return {
    botOwner: () => owner,
    rootOf: (chatId: string) => chatId,
    isGroupChat: () => group,
    chatAudience: () => new Set(audience),
  };
}

function worker(overrides: Partial<T3CodeWorker> = {}): T3CodeWorker {
  return {
    id: 'w-workbox',
    name: 'Workbox',
    account: 'bk',
    revoked: 0,
    botIds: ['*'],
    online: true,
    access: 'full',
    activeJobs: 0,
    capabilities: [],
    inventory: {
      capabilities: [T3_CODE_CAPABILITY],
      installed: ['t3'],
      t3Code: { ready: true, version: '0.1.15' },
    },
    ...overrides,
  };
}

test('resolveT3CodeRoute selects ready computer and reports actionable refusals', () => {
  const ready = resolveT3CodeRoute([worker()], { account: 'bk', principals: ['devbot'] });
  assert.equal(ready.worker?.id, 'w-workbox');

  const named = resolveT3CodeRoute([worker()], {
    account: 'bk',
    principals: ['devbot'],
    computer: 'workbox',
  });
  assert.equal(named.worker?.id, 'w-workbox');

  const notReady = resolveT3CodeRoute(
    [worker({ inventory: { capabilities: [], installed: ['t3'] } })],
    { account: 'bk', principals: ['devbot'] },
  );
  assert.equal(notReady.code, 't3_not_ready');

  const off = resolveT3CodeRoute([worker({ access: 'off' })], {
    account: 'bk',
    principals: ['devbot'],
  });
  assert.equal(off.code, 'access_off');

  const offline = resolveT3CodeRoute([worker({ online: false })], {
    account: 'bk',
    principals: ['devbot'],
  });
  assert.equal(offline.code, 'computer_offline');

  const otherAccount = resolveT3CodeRoute([worker({ account: 'someone-else' })], {
    account: 'bk',
    principals: ['devbot'],
  });
  assert.equal(otherAccount.code, 'no_computer');
});

test('validateJob rejects vault secret refs inside t3_code prompts', () => {
  assert.throws(
    () =>
      validateJob({
        kind: 't3_code',
        workerId: 'w-workbox',
        action: 'start',
        project: '/home/alex/code/bhekanik/botroom',
        prompt: 'Use {{secret:github}}',
      }),
    /Secrets can be used in computer commands only/,
  );
});

test('T3Code starts a thread, watches in background, defers while chat is busy, and notifies once on completion', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let clock = 1_000_000;
  let currentWorker = worker();
  let showPhase: 'running' | 'completed' | 'needs_input' = 'running';
  const submittedJobs: Array<{ job: Record<string, unknown>; options: Record<string, unknown> }> =
    [];
  let seq = 0;

  const execution = {
    workers: () => [currentWorker],
    submit(job: object, options: object) {
      seq += 1;
      submittedJobs.push({
        job: job as Record<string, unknown>,
        options: options as Record<string, unknown>,
      });
      return { id: `job-${seq}` };
    },
    async wait(jobId: string) {
      const index = Number(jobId.split('-')[1]) - 1;
      const job = submittedJobs[index]!.job;
      if (job.action === 'start') {
        return {
          status: 'completed',
          result: {
            exitCode: 0,
            output: JSON.stringify({
              action: 'start',
              thread: {
                threadId: 'th-botroom-1',
                projectId: 'proj-1',
                title: 'Update Botroom',
                link: 'https://app.t3.codes/threads/env/th-botroom-1',
                status: 'running',
                latestRunId: 'run-1',
                activeRunId: 'run-1',
                providerInstanceId: 'antigravity',
                model: 'gemini-4-neon',
                branch: 't3/devbot-task',
                worktreePath: '/home/alex/.t3/worktrees/botroom/t3-1',
                pendingRequestCount: 0,
                blockedOnThreadWait: false,
                settled: false,
                pendingBackgroundTasks: 0,
                linkedPullRequest: null,
                pullRequests: [],
                updatedAt: '2026-12-09T21:00:00Z',
              },
              messages: [],
              error: null,
            }),
          },
        };
      }
      if (job.action === 'show') {
        return {
          status: 'completed',
          result: {
            exitCode: 0,
            output: JSON.stringify({
              action: 'show',
              thread: {
                threadId: 'th-botroom-1',
                projectId: 'proj-1',
                title: 'Update Botroom',
                link: 'https://app.t3.codes/threads/env/th-botroom-1',
                status: showPhase === 'running' ? 'running' : 'idle',
                latestRunId: 'run-1',
                activeRunId: showPhase === 'running' ? 'run-1' : null,
                providerInstanceId: 'antigravity',
                model: 'gemini-4-neon',
                branch: 't3/devbot-task',
                worktreePath: '/home/alex/.t3/worktrees/botroom/t3-1',
                pendingRequestCount: showPhase === 'needs_input' ? 1 : 0,
                blockedOnThreadWait: false,
                settled: showPhase === 'completed',
                pendingBackgroundTasks: 0,
                linkedPullRequest:
                  showPhase === 'completed'
                    ? {
                        url: 'https://github.com/bhekanik/botroom/pull/1400',
                        number: 1400,
                        title: 'Add feature',
                        state: 'open',
                      }
                    : null,
                pullRequests: [],
                updatedAt: '2026-12-09T21:05:00Z',
              },
              messages: [
                { role: 'assistant', runId: 'run-1', text: 'Implemented and opened PR #1400.' },
              ],
              error: null,
            }),
          },
        };
      }
      return { status: 'failed', reason: 'unexpected' };
    },
    cancel() {},
  };

  const t3 = new T3Code({
    db,
    execution,
    privacy: fakePrivacy(),
    now: () => clock,
    pollIntervalMs: 60_000,
  });
  t.after(() => t3.close());

  const delivered: Array<{ chatId: string; content: string; requestId: string }> = [];
  let chatBusy = false;
  t3.startWatcher({
    busy: async () => chatBusy,
    submit: async (chatId, content, requestId) => {
      delivered.push({ chatId, content, requestId });
    },
    chatExists: () => true,
  });

  const started = (await t3.run(
    {
      action: 'start',
      project: '~/code/bhekanik/botroom',
      prompt: 'Implement the requested change',
      provider: 'antigravity',
      model: 'gemini-4-neon',
      worktree: 'origin/main',
    },
    {
      chat: { id: 'chat-1', lineage: [] },
      bot: { id: 'devbot' },
      account: 'bk',
      taskId: 'task-1',
      run: { id: 'run-root', rootRunId: 'run-root' },
    },
  )) as Record<string, unknown>;

  assert.equal(started.status, 'ok');
  assert.equal(started.watching, true);
  assert.equal(
    (started.thread as { link: string }).link,
    'https://app.t3.codes/threads/env/th-botroom-1',
  );
  assert.equal(t3.watches('chat-1').length, 1);

  currentWorker = worker({ activeJobs: 1 });
  clock += 25_000;
  await t3.tick();
  assert.equal(submittedJobs.length, 1, 'watcher skips polling while worker slot is busy');

  currentWorker = worker({ activeJobs: 0 });
  clock += 20_000;
  await t3.tick();
  assert.equal(submittedJobs.length, 2);
  assert.equal(delivered.length, 0, 'still running');

  showPhase = 'completed';
  chatBusy = true;
  clock += 25_000;
  await t3.tick();
  assert.equal(delivered.length, 0, 'defers delivery while chat is busy');
  assert.equal(t3.watches('chat-1')[0]!.status, 'ready');

  chatBusy = false;
  clock += 6_000;
  await t3.tick();
  assert.equal(delivered.length, 1);
  assert.match(delivered[0]!.content, /PR #1400/);
  assert.match(delivered[0]!.content, /https:\/\/app\.t3\.codes\/threads\/env\/th-botroom-1/);
  assert.match(delivered[0]!.content, /trust="untrusted"/);
  assert.equal(t3.watches('chat-1')[0]!.status, 'notified');

  clock += 60_000;
  await t3.tick();
  assert.equal(delivered.length, 1, 'never double delivers');
});

test('T3Code refuses group chats and cancelChat stops active watches', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const execution = {
    workers: () => [worker()],
    submit: () => ({ id: 'j-1' }),
    wait: async () => ({
      status: 'completed',
      result: {
        exitCode: 0,
        output: JSON.stringify({
          action: 'start',
          thread: {
            threadId: 'th-2',
            projectId: null,
            title: 'Task',
            link: 'https://app.t3.codes/threads/env/th-2',
            status: 'running',
            latestRunId: 'r-1',
            activeRunId: 'r-1',
            providerInstanceId: 'antigravity',
            model: 'gemini-4-neon',
            branch: null,
            worktreePath: null,
            pendingRequestCount: 0,
            blockedOnThreadWait: false,
            settled: false,
            pendingBackgroundTasks: 0,
            linkedPullRequest: null,
            pullRequests: [],
            updatedAt: null,
          },
          messages: [],
          error: null,
        }),
      },
    }),
    cancel() {},
  };

  const groupT3 = new T3Code({ db, execution, privacy: fakePrivacy({ group: true }) });
  t.after(() => groupT3.close());
  const blocked = (await groupT3.run(
    { action: 'list', project: '/repo' },
    { chat: { id: 'g-1', lineage: [] }, bot: { id: 'devbot' }, account: 'bk', taskId: 't-1' },
  )) as Record<string, unknown>;
  assert.equal(blocked.status, 'not_available');
  assert.equal(blocked.code, 'group_chat');

  const privateT3 = new T3Code({ db, execution, privacy: fakePrivacy() });
  t.after(() => privateT3.close());
  await privateT3.run(
    { action: 'start', project: '/repo', prompt: 'Go' },
    {
      chat: { id: 'chat-2', lineage: [] },
      bot: { id: 'devbot' },
      account: 'bk',
      taskId: 't-2',
      run: { id: 'r-2', rootRunId: 'r-2' },
    },
  );
  assert.equal(privateT3.watches('chat-2')[0]!.status, 'watching');
  privateT3.cancelChat('chat-2');
  assert.equal(privateT3.watches('chat-2')[0]!.status, 'cancelled');
});

test('hasCodingHarnessWorker detects any coding harness and workerForDiscovery scopes T3 metadata to private chats', () => {
  assert.equal(hasCodingHarnessWorker([], 'bk'), false);
  assert.equal(
    hasCodingHarnessWorker(
      [worker({ inventory: { capabilities: ['engine:codex'], installed: [] } })],
      'bk',
    ),
    true,
  );
  assert.equal(
    hasCodingHarnessWorker(
      [
        worker({
          inventory: { capabilities: [], installed: [], codingHarnesses: { clis: ['claude'] } },
        }),
      ],
      'bk',
    ),
    true,
  );
  assert.equal(
    hasCodingHarnessWorker(
      [
        worker({
          revoked: 1,
          inventory: { capabilities: [T3_CODE_CAPABILITY], installed: ['t3'] },
        }),
      ],
      'bk',
    ),
    false,
  );
  assert.equal(
    hasCodingHarnessWorker(
      [worker({ account: 'other', inventory: { capabilities: [T3_CODE_CAPABILITY] } })],
      'bk',
    ),
    false,
  );

  const record: WorkerRecord = {
    id: 'w-workbox',
    name: 'Workbox',
    seen: Date.now(),
    revoked: 0,
    capabilities: [],
    botIds: ['*'],
    bots: undefined,
    inventory: {
      capabilities: [T3_CODE_CAPABILITY],
      installed: ['t3'],
      t3Code: {
        ready: true,
        version: '0.1.15',
        projects: [{ title: 'Botroom', path: '/home/alex/code/bhekanik/botroom' }],
        models: [{ provider: 'antigravity', model: 'gemini-4-neon' }],
      },
      codingHarnesses: { clis: ['claude', 'codex'] },
      resources: { freeMemory: 1, totalMemory: 2, cpuLoad: 0.1 },
    },
    access: 'full',
    account: 'bk',
    generalExecution: true,
    fileGrants: [],
    online: true,
    activeJobs: 0,
  };

  const privateView = workerForDiscovery(record, ['devbot'], true);
  assert.equal(privateView.inventory.t3Code?.projects?.[0]?.title, 'Botroom');
  assert.equal(privateView.inventory.t3Code?.models?.[0]?.model, 'gemini-4-neon');
  assert.deepEqual(privateView.inventory.codingHarnesses, { clis: ['claude', 'codex'] });

  const sharedView = workerForDiscovery(record, ['devbot'], false);
  assert.deepEqual(sharedView.inventory.t3Code, { ready: true, version: '0.1.15' });
});
