import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Type } from 'typebox';
import { executionTools } from '../../server/execution/tools.ts';
import { localSkillId, skillSummaryDigest } from '../../workers/protocol/skill-inventory.ts';
import type { WorkerRecord } from '../../server/execution/worker-records.ts';
import { fake } from '../support/fake.ts';
import type { DeepPartial } from '../support/fake.ts';
import type { Execution } from '../../server/execution/execution.ts';
import type { LocalSkill, LocalSkills } from '../../workers/protocol/skill-inventory.ts';
import type { RunLabels } from '../../server/store/index.ts';
import { runTools } from '../support/run-tools-fixture.ts';

test('a job tool whose job row is deleted while it waits answers a worded error and defers nothing', async () => {
  const handlers = new Map<string, Function>();
  const deferred: unknown[] = [];
  const worker = {
    id: 'w1',
    name: 'Mac',
    account: 'owner',
    revoked: false,
    access: 'full',
    botIds: ['*'],
    fileGrants: [],
    inventory: { capabilities: ['exec:general'] },
  };
  const { jobs } = executionTools({
    tool: (name, _description, _parameters, run) => {
      handlers.set(name, run);
      return name;
    },
    Type,
    deps: {
      execution: {
        workers: () => [worker],
        submit: () => ({ id: 'job-1', status: 'queued' }),
        wait: async () => undefined,
        job: () => undefined,
      } as never,
      accountOf: () => 'owner',
      vault: null,
      store: { run: () => null },
      trustOfRoot: () => ({}),
      mail: { indexedJob: () => null },
      stopEpochs: { get: () => 0 },
      continuations: {
        watch() {},
        defer(job) {
          deferred.push(job);
        },
      },
    },
  });
  assert.ok(jobs.length);
  const chat = { id: 'chat', lineage: [] },
    bot = { id: 'bot' },
    capture = { run: { id: 'run', rootRunId: 'run' }, stopEpoch: 0 };
  const calls: Record<string, object> = {
    computer_run: {
      computer: 'Mac',
      command: 'ls',
      intent: 'List files',
      waitIfOffline: true,
    },
    worker_command: { command: 'mxr', args: [], workspaceId: 'home' },
    native_agent: { engine: 'codex', prompt: 'Hi', workspaceId: 'home' },
    workspace_file: { action: 'list', workspaceId: 'home', path: '.' },
  };
  for (const [name, args] of Object.entries(calls)) {
    await assert.rejects(
      async () => handlers.get(name)!(args, { taskId: 't' }, null, chat, bot, capture),
      /record was deleted/,
      name,
    );
  }
  assert.deepEqual(deferred, []);
});

test('computer inventory scopes local skill metadata and existing routes without granting or running anything', async () => {
  const handlers = new Map<string, Function>(),
    labels: RunLabels[] = [],
    submitted: unknown[] = [];
  const now = Date.now(),
    root = '/fixture/skills',
    path = root + '/docs/SKILL.md',
    sha256 = skillSummaryDigest('docs', 'Use when writing a document. https://not-given.example/');
  const skill: LocalSkill = {
    id: localSkillId(root, path, sha256),
    root,
    path,
    sha256,
    name: 'docs',
    description: 'Use when writing a document. https://not-given.example/',
    source: 'worker-local',
    ownership: 'local-installation',
  };
  const report: LocalSkills = {
    version: 1,
    status: 'reported',
    checkedAt: now,
    partial: false,
    skills: [skill],
  };
  const worker = fake<WorkerRecord>({
    id: 'eligible',
    name: 'Fixture computer',
    account: 'owner',
    revoked: 0,
    online: true,
    access: 'full',
    generalExecution: true,
    botIds: ['parent', 'bot'],
    fileGrants: [],
    capabilities: ['engine:codex', 'auth:codex'],
    inventory: {
      capabilities: ['exec:general', 'engine:codex', 'auth:codex'],
      localSkills: report,
    },
  });
  let workers = [worker],
    group = false,
    privacyAvailable = true,
    audience = new Set(['owner']);
  executionTools({
    tool: (name, _description, _parameters, run) => {
      handlers.set(name, run);
      return name;
    },
    Type,
    deps: {
      execution: fake<Execution>({
        workers: () => workers,
        submit: (request) => {
          submitted.push(request);
          throw new Error('Discovery cannot submit work');
        },
        wait: async () => undefined,
        job: () => undefined,
      }),
      accountOf: () => 'owner',
      vault: null,
      store: {
        run: () => null,
        markLabels: (_root, value) => {
          labels.push(value);
        },
      },
      get privateWorkerSkillAudience() {
        return privacyAvailable
          ? (_chatId: string, account: string) =>
              !group && audience.size === 1 && audience.has(account)
          : undefined;
      },
      trustOfRoot: () => ({}),
      mail: { indexedJob: () => null },
      stopEpochs: { get: () => 0 },
      continuations: { watch() {}, defer() {} },
    },
  });
  const inventory = () =>
    handlers.get('computer_inventory')!(
      {},
      { taskId: 'fixture' },
      null,
      { id: 'chat', lineage: ['parent'] },
      { id: 'bot' },
      { run: { id: 'run', rootRunId: 'root' }, stopEpoch: 0 },
    );
  const result = inventory();
  assert.deepEqual(result[0].skillDiscovery.skills, [skill]);
  assert.deepEqual(result[0].skillDiscovery.routes, [
    { tool: 'computer_run', computer: 'eligible' },
    { tool: 'native_agent', workerId: 'eligible', engine: 'codex', workspaceId: '~' },
  ]);
  assert.equal(result[0].inventory.localSkills, undefined);
  assert.match(result[0].skillDiscovery.notice, /grants no tools/);
  assert.equal(labels.length, 1);
  assert.equal(labels[0]?.integrity, 'untrusted');
  assert.equal(labels[0]?.confidentiality, 'private');
  assert.equal(labels[0]?.sources[0]?.id, 'eligible');
  assert.doesNotMatch(JSON.stringify(labels), /not-given|https/);
  assert.deepEqual(submitted, []);
  const unavailable: DeepPartial<WorkerRecord>[] = [
    { account: 'other' },
    { botIds: ['bot'] },
    { revoked: 1 },
    { access: 'off' },
    { online: false },
    {
      generalExecution: false,
      capabilities: [],
      inventory: { ...worker.inventory, capabilities: [] },
    },
    { inventory: { ...worker.inventory, localSkills: undefined } },
    { inventory: { ...worker.inventory, localSkills: { ...report, checkedAt: now - 180_000 } } },
    {
      inventory: {
        ...worker.inventory,
        localSkills: { ...report, status: 'unconfigured', skills: [] },
      },
    },
    { inventory: { ...worker.inventory, localSkills: { ...report, skills: [] } } },
    {
      botIds: [],
      fileGrants: [
        { botId: 'parent', workspaceId: 'home', action: 'read' },
        { botId: 'bot', workspaceId: 'home', action: 'read' },
      ],
    },
  ];
  for (const changed of unavailable) {
    workers = [fake<WorkerRecord>({ ...worker, ...changed })];
    labels.length = 0;
    assert.doesNotMatch(
      JSON.stringify(inventory()),
      /Use when writing a document/,
      JSON.stringify(changed),
    );
    assert.equal(labels.length, 0);
  }
  workers = [worker];
  audience = new Set(['owner', 'shared-reader']);
  labels.length = 0;
  const shared = inventory();
  assert.equal(shared.length, 1);
  assert.deepEqual(shared[0].inventory, { capabilities: worker.inventory.capabilities });
  assert.equal(shared[0].skillDiscovery.status, 'not_available');
  assert.doesNotMatch(JSON.stringify(shared), /Use when writing a document/);
  assert.equal(labels.length, 0);
  audience = new Set(['other']);
  assert.equal(inventory()[0].skillDiscovery.status, 'not_available');
  assert.equal(labels.length, 0);
  audience = new Set(['owner']);
  privacyAvailable = false;
  assert.equal(inventory()[0].skillDiscovery.status, 'not_available');
  assert.equal(labels.length, 0);
  privacyAvailable = true;
  group = true;
  labels.length = 0;
  assert.doesNotMatch(JSON.stringify(inventory()), /Use when writing a document/);
  assert.equal(labels.length, 0);
  group = false;
  workers = [fake<WorkerRecord>({ ...worker, inventory: { capabilities: ['exec:general'] } })];
  assert.equal(inventory()[0].skillDiscovery.status, 'not_reported');
  workers = [
    fake<WorkerRecord>({
      ...worker,
      inventory: {
        ...worker.inventory,
        localSkills: { ...report, status: 'unconfigured', skills: [] },
      },
    }),
  ];
  assert.equal(inventory()[0].skillDiscovery.status, 'unconfigured');
  workers = [
    fake<WorkerRecord>({
      ...worker,
      generalExecution: false,
      capabilities: ['engine:codex', 'auth:codex', 'workspace:project'],
      inventory: {
        ...worker.inventory,
        capabilities: ['engine:codex', 'auth:codex', 'workspace:project'],
      },
    }),
  ];
  assert.deepEqual(inventory()[0].skillDiscovery.routes, [
    { tool: 'native_agent', workerId: 'eligible', engine: 'codex', workspaceId: 'project' },
  ]);
});

test('runtime worker discovery uses the canonical audience and keeps a shared-bot requester own-worker route', async (t) => {
  for (const sharedAudience of [true, false]) {
    let chatId = '';
    const { runtime, parsed } = await runTools(t, [['computer_inventory', {}]], {
      onRuntime: ({ runtime: r, chat }) => {
        chatId = chat.id;
        const root = '/fixture/skills',
          path = root + '/docs/SKILL.md';
        const sha256 = skillSummaryDigest('docs', 'Use when preparing local documents.');
        const worker = fake<WorkerRecord>({
          id: 'own-worker',
          name: 'Own fixture computer',
          account: 'owner',
          revoked: 0,
          online: true,
          access: 'full',
          generalExecution: true,
          botIds: [chat.botId],
          fileGrants: [],
          capabilities: [],
          inventory: {
            capabilities: ['exec:general'],
            localSkills: {
              version: 1,
              status: 'reported',
              checkedAt: Date.now(),
              partial: false,
              skills: [
                {
                  id: localSkillId(root, path, sha256),
                  root,
                  path,
                  sha256,
                  name: 'docs',
                  description: 'Use when preparing local documents.',
                  source: 'worker-local',
                  ownership: 'local-installation',
                },
              ],
            },
          },
        });
        r.execution.workers = () => [worker];
        assert.equal(r.groups.groupOfChat(chat.id), null);
        if (sharedAudience) {
          const audienceOf = r.privacy.chatAudience.bind(r.privacy);
          r.privacy.chatAudience = (id) =>
            id === chat.id ? new Set(['owner', 'shared-reader']) : audienceOf(id);
        } else {
          r.store.db
            .prepare('UPDATE bot_owners SET account=? WHERE botId=?')
            .run('account:other', chat.botId);
          r.privacy.share({
            subject: 'bot',
            id: chat.botId,
            person: 'owner',
            shared: true,
            actor: 'account:other',
            actionId: 'fixture-bot-share',
          });
          assert.equal(r.privacy.ownsBot('owner', chat.botId), false);
          assert.equal(r.privacy.canSeeBot('owner', chat.botId), true);
          assert.deepEqual([...r.privacy.chatAudience(chat.id)], ['owner']);
        }
      },
    });
    const result = parsed[0];
    assert.ok(Array.isArray(result));
    assert.equal(result.length, 1);
    assert.equal(result[0].id, 'own-worker');
    assert.equal(result[0].skillDiscovery.status, sharedAudience ? 'not_available' : 'reported');
    assert.equal(
      JSON.stringify(result).includes('Use when preparing local documents.'),
      !sharedAudience,
    );
    const run = runtime.store.latestRun(chatId)!;
    const labels = runtime.store.readLabels(run.rootRunId);
    assert.equal(
      labels?.sources.some((source) => source.name === 'Local skill metadata') ?? false,
      !sharedAudience,
    );
    if (!sharedAudience) {
      assert.equal(labels?.integrity, 'untrusted');
      assert.equal(labels?.confidentiality, 'private');
    }
  }
});

test('computer_run on an offline computer starts nothing and names the ones that are online', async () => {
  const handlers = new Map<string, Function>();
  const submitted: object[] = [];
  const computer = (name: string, online: boolean, access = 'full') => ({
    id: name.toLowerCase(),
    name,
    online,
    account: 'owner',
    revoked: false,
    access,
    botIds: ['*'],
    fileGrants: [],
    inventory: { capabilities: ['exec:general'] },
  });
  executionTools({
    tool: (name, _description, _parameters, run) => handlers.set(name, run),
    Type,
    deps: {
      execution: {
        workers: () => [
          computer('Laptop', false),
          computer('Server', true),
          computer('Old', true, 'off'),
        ],
        submit: (request: object) => {
          submitted.push(request);
          return { id: 'job-1', status: 'queued' };
        },
        wait: async () => undefined,
        job: () => undefined,
      } as never,
      accountOf: () => 'owner',
      vault: null,
      store: { run: () => null },
      trustOfRoot: () => ({}),
      mail: { indexedJob: () => null },
      stopEpochs: { get: () => 0 },
      continuations: { watch() {}, defer() {} },
    },
  });
  const run = (extra: object) =>
    handlers.get('computer_run')!(
      { computer: 'Laptop', command: 'ls', intent: 'List files', ...extra },
      { taskId: 't' },
      null,
      { id: 'chat', lineage: [] },
      { id: 'bot' },
      { run: { id: 'run', rootRunId: 'run' }, stopEpoch: 0 },
    );
  await assert.rejects(
    run({}),
    /Laptop is offline, so nothing was started\. Online now: Server\. Use one of these/,
  );
  assert.deepEqual(submitted, []);
  await assert.rejects(run({ waitIfOffline: true }), /record was deleted/);
  assert.equal(submitted.length, 1);
  assert.ok(!('waitIfOffline' in submitted[0]!));
});
