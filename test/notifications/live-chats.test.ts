import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../../server/notifications/events.ts';
import { publishChatUpdate } from '../../server/notifications/live-chats.ts';
import { LiveUpdates } from '../../server/notifications/live.ts';
import { createInvalidationFeed } from '../../server/application/events.ts';
import { createChatRowReader } from '../../server/application/workspace-chats.ts';
import type { InvalidationFeed } from '../../server/application/events.ts';
import type { Privacy } from '../../server/access/index.ts';

type Invalidation = Parameters<Parameters<InvalidationFeed['subscribe']>[2]>[0];

const epoch = '00000000-0000-4000-8000-000000000001';
const owner = { account: 'owner', accountId: 'owner-id', context: 'owner-session' };
const member = { account: 'account:naledi', accountId: 'naledi', context: 'naledi-session' };
const token = {
  ...owner,
  token: { id: 't', name: 'Phone', scopes: ['read'], bots: null },
};
const CONTENT = [
  'title',
  'preview',
  'acknowledgement',
  'retry',
  'doctor',
  'modelAttempts',
  'access',
];
const status = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  botId: 'bot-1',
  busy: true,
  lastRunId: 'run-1',
  lastRunStatus: 'running',
  runStarted: 1,
  runDeadline: 2,
  lastRunCost: null,
  lastRunUsage: null,
  pendingTeammateTask: false,
  lifecycle: { chatId: id, revision: 1, resolved: false, pinned: false, excluded: false },
  conversationModel: {
    override: null,
    effective: { provider: 'openai', model: 'gpt-5.5' },
    revision: 0,
  },
  conversationThinking: { override: null, revision: 0 },
  requestedModel: null,
  groupId: id === 'shared' ? 'group-1' : null,
  ...extra,
});

test('a chat.updated carries only status fields, and only to an account that can read the chat', async () => {
  const sees = new Map([
    ['owner', ['private', 'shared']],
    [member.account, ['shared']],
  ]);
  const view = {
    visible: (account: string) => ({ chats: new Set(sees.get(account) ?? []) }),
    groupOfChat: (chatId: string) => (chatId === 'shared' ? 'group-1' : null),
  };
  const privacy = { ...view, view: () => view } as unknown as Privacy;
  const reader = createChatRowReader({
    runtime: {
      chatRows: async (chatId: string) => () => (account: string) => ({
        ...status(chatId),
        groupId: undefined,
        title: `TITLE_${chatId}`,
        preview: `PREVIEW_${chatId}`,
        acknowledgement: { runId: 'run-1', text: `ACK_${chatId}`, plan: null },
        retry: { for: account },
        doctor: { status: 'open' },
        modelAttempts: [{ failure: 'MODEL_WORDS' }],
      }),
      groups: {},
    },
    privacy,
  });
  const bus = new EventBus({ now: () => 1 });
  const feed = createInvalidationFeed(
    bus,
    { chat: () => true, bot: () => true, group: () => true },
    epoch,
  );
  const seen = new Map<string, Invalidation[]>();
  for (const [name, principal] of Object.entries({ owner, member, token })) {
    seen.set(name, []);
    feed.subscribe(principal, null, (event) => seen.get(name)!.push(event));
  }
  const live = { bus, readChat: reader, closed: false };
  bus.publish(
    'chat.updated',
    {
      chatId: 'shared',
      botId: 'bot-1',
      chat: status('shared', { preview: 'PREVIEW_forged' }),
      account: 'owner',
    },
    { audience: ['owner', member.account] },
  );
  publishChatUpdate(live, { id: 'private', botId: 'bot-1' }, ['owner', member.account]);
  publishChatUpdate(live, { id: 'shared', botId: 'bot-1' }, ['owner', member.account]);
  await new Promise((resolve) => setImmediate(resolve));
  const rows = (name: string) =>
    seen.get(name)!.map((event) => [event.resources.chatId, event.data?.chat ?? null]);

  assert.deepEqual(rows('owner'), [
    ['shared', status('shared')],
    ['private', status('private')],
    ['shared', status('shared')],
  ]);
  assert.deepEqual(rows('member'), [
    ['shared', null],
    ['private', null],
    ['shared', status('shared')],
  ]);
  assert.deepEqual(
    rows('token').map(([, chat]) => chat),
    [null, null, null],
  );
  for (const event of bus.buffer.slice(1))
    for (const field of CONTENT)
      assert.equal(
        field in ((event.data.chat as object | undefined) ?? {}),
        false,
        `published ${field}`,
      );
  for (const [, events] of seen)
    for (const event of events)
      for (const field of CONTENT)
        assert.equal(field in (event.data?.chat ?? {}), false, `delivered ${field}`);
  assert.doesNotMatch(
    JSON.stringify([...seen.values()]),
    /PREVIEW_|TITLE_|ACK_|MODEL_WORDS|forged/,
  );
});

test('a change to the attempt count alone sends a plain chat.updated, so the web reads the retry line mid-run', async () => {
  const bus = new EventBus({ now: () => 1 });
  const live = new LiveUpdates(bus, () => {
    throw new Error('not started');
  });
  live.readChat = async () => () => () => status('chat-1');
  const world = (attempts: number, runStatus: string) =>
    ({
      chats: [{ id: 'chat-1', botId: 'bot-1' }],
      bots: new Map(),
      pending: [],
      answered: [],
      groupThreads: new Set(),
      running: new Map([['chat-1', { id: 'run-1' }]]),
      latestRun: new Map([['chat-1', { id: 'run-1', status: runStatus }]]),
      lifeRevisions: new Map(),
      attempts: () => attempts,
      jobs: [],
      cloudJobs: [],
      dreamMarks: new Map(),
      workers: [],
      settings: {},
      privacy: null,
      modelAvailable: () => true,
      seen: () => false,
    }) as unknown as Parameters<LiveUpdates['diff']>[0];
  live.diff(world(0, 'running'), false);
  live.diff(world(1, 'running'), false);
  live.diff(world(2, 'completed'), false);
  await new Promise((resolve) => setImmediate(resolve));
  live.close();
  assert.deepEqual(
    bus.buffer
      .filter((event) => event.type === 'chat.updated')
      .map((event) => 'chat' in event.data),
    [false, true],
  );
});
