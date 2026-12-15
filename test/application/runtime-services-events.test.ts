import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../../server/notifications/events.ts';
import { createInvalidationFeed } from '../../server/application/events.ts';
import { eventResponse } from '../../server/http/events.ts';
import type { InvalidationFeed } from '../../server/application/events.ts';

type Invalidation = Parameters<Parameters<InvalidationFeed['subscribe']>[2]>[0];

const principal = { account: 'owner', accountId: 'fixture', context: 'fixture-session' };
const epoch = '00000000-0000-4000-8000-000000000001';

test('invalidation replay filters historical audiences against current access and resets across epochs', () => {
  const bus = new EventBus({ now: () => 1 });
  let accessible = true;
  const feed = createInvalidationFeed(
    bus,
    { chat: () => accessible, bot: () => true, group: () => true },
    epoch,
  );
  const start = feed.position();
  bus.publish(
    'chat.updated',
    { chatId: 'private', privateText: 'NEVER_TRANSPORT' },
    { audience: ['owner'] },
  );
  const events: Invalidation[] = [],
    off = feed.subscribe(principal, `${start.epoch}:${start.cursor}`, (event) =>
      events.push(event),
    );
  assert.deepEqual(events[0]!.resources, { chatId: 'private' });
  assert.doesNotMatch(JSON.stringify(events), /NEVER_TRANSPORT/);
  accessible = false;
  const replay: Invalidation[] = [],
    offReplay = feed.subscribe(principal, `${epoch}:${start.cursor}`, (event) =>
      replay.push(event),
    );
  assert.equal(replay.length, 0);
  const reset: Invalidation[] = [],
    offReset = feed.subscribe(principal, `old:${start.cursor}`, (event) => reset.push(event));
  assert.equal(reset[0]!.type, 'reset');
  const throwing = createInvalidationFeed(
    bus,
    {
      chat: () => {
        throw new Error('Scope disappeared');
      },
      bot: () => true,
      group: () => true,
    },
    epoch,
  );
  const offThrowing = throwing.subscribe(principal, null, () => assert.fail('hidden event'));
  assert.doesNotThrow(() => bus.publish('chat.updated', { chatId: 'gone' }));
  offThrowing();
  off();
  offReplay();
  offReset();
  assert.equal(bus.subscribers, 0);
});

test('a v1 bot.activity event carries only the activity fields, to its own account; other events carry no data', () => {
  const bus = new EventBus({ now: () => 1 });
  const feed = createInvalidationFeed(
    bus,
    { chat: () => true, bot: () => true, group: () => true },
    epoch,
  );
  const mine: Invalidation[] = [],
    theirs: Invalidation[] = [];
  const offMine = feed.subscribe(principal, null, (event) => mine.push(event));
  const offTheirs = feed.subscribe(
    { account: 'member', accountId: 'member-id', context: 'member-session' },
    null,
    (event) => theirs.push(event),
  );
  const activity = {
    state: 'working',
    chatId: 'chat-1',
    label: 'Searching Google Drive',
    since: '2026-11-13T09:00:00.000Z',
    needsYou: 0,
    with: null,
  };
  bus.publish(
    'bot.activity',
    { botId: 'bot-1', activity: { ...activity, transcript: 'NEVER_TRANSPORT' } },
    { audience: ['owner'] },
  );
  bus.publish(
    'transcript.live',
    { chatId: 'chat-1', text: 'NEVER_TRANSPORT' },
    { audience: ['owner'] },
  );
  assert.deepEqual(
    mine.map((event) => [event.type, event.resources, event.data]),
    [
      ['bot.activity', { botId: 'bot-1' }, { activity }],
      ['transcript.live', { chatId: 'chat-1' }, undefined],
    ],
  );
  assert.doesNotMatch(JSON.stringify(mine), /NEVER_TRANSPORT/);
  assert.deepEqual(theirs, []);
  offMine();
  offTheirs();
});

test('a bot.activity event whose chat or teammate is no longer visible arrives without its activity', () => {
  const bus = new EventBus({ now: () => 1 });
  const hidden = new Set<string>();
  const feed = createInvalidationFeed(
    bus,
    { chat: (_p, id) => !hidden.has(id), bot: (_p, id) => !hidden.has(id), group: () => true },
    epoch,
  );
  const start = feed.position();
  const activity = {
    state: 'working',
    chatId: 'chat-1',
    label: 'Talking to a teammate',
    since: null,
    needsYou: 0,
    with: 'bot-2',
  };
  bus.publish('bot.activity', { botId: 'bot-1', activity }, { audience: ['owner'] });
  const replay = () => {
    const events: Invalidation[] = [];
    feed.subscribe(principal, `${start.epoch}:${start.cursor}`, (event) => events.push(event))();
    return events;
  };
  assert.deepEqual(replay()[0]!.data, { activity });
  hidden.add('chat-1');
  assert.deepEqual(
    replay().map((event) => [event.type, event.resources, event.data]),
    [['bot.activity', { botId: 'bot-1' }, undefined]],
  );
  hidden.delete('chat-1');
  hidden.add('bot-2');
  assert.equal(replay()[0]!.data, undefined);
});

test('a v1 settings.changed event carries the setting key and nothing else from its data', () => {
  const bus = new EventBus({ now: () => 1 });
  const feed = createInvalidationFeed(
    bus,
    { chat: () => true, bot: () => true, group: () => true },
    epoch,
  );
  const mine: Invalidation[] = [];
  const off = feed.subscribe(principal, null, (event) => mine.push(event));
  bus.publish('settings.changed', { key: 'subscription', value: 'NEVER_TRANSPORT' });
  bus.publish('settings.changed', { key: 7 });
  bus.publish('chat.updated', { chatId: 'chat-1', key: 'subscription' });
  assert.deepEqual(
    mine.map((event) => [event.type, event.data]),
    [
      ['settings.changed', { key: 'subscription' }],
      ['settings.changed', undefined],
      ['chat.updated', undefined],
    ],
  );
  assert.doesNotMatch(JSON.stringify(mine), /NEVER_TRANSPORT/);
  off();
});

test(
  'a session that is revoked or cannot be checked ends its open stream without the check’s error',
  { timeout: 5_000 },
  async () => {
    for (const revalidate of [
      async () => false,
      async () => {
        throw new Error('PRIVATE_AUTH_ERROR');
      },
    ]) {
      let closed = 0;
      const response = eventResponse(
        new Request('http://fixture/events'),
        () => () => {
          closed++;
        },
        revalidate,
        { pingMs: 5 },
      );
      const keepAlive = setInterval(() => {}, 1000);
      try {
        assert.equal(await response.text(), 'retry: 3000\n\n');
        assert.equal(closed, 1);
      } finally {
        clearInterval(keepAlive);
      }
    }
  },
);
