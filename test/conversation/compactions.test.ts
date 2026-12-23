import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createBeforeCompact } from '../../server/conversation/compaction/compaction-hook.ts';
import { Compactions } from '../../server/conversation/compaction/compactions.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { Store } from '../../server/store/store.ts';
import { fake } from '../support/fake.ts';
import { until } from '../support/substantial-request-fixture.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { BeforeCompactDeps } from '../../server/conversation/index.ts';
import type { Runtime } from '../../server/runtime/compose.ts';

type Cut = Parameters<ReturnType<typeof createBeforeCompact>>[0];

function models({ onSummarize = () => {} }: { onSummarize?: () => void } = {}) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const system =
      typeof context.systemPrompt === 'string'
        ? context.systemPrompt
        : JSON.stringify(context.messages?.[0] ?? '');
    if (JSON.stringify(context.messages?.[0] ?? '').includes('context summarization assistant'))
      onSummarize();
    const summary =
      /compacting|summaris|summariz/i.test(system) || /SUMMARIZATION|summary/i.test(system);
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [
        {
          type: 'text',
          text: summary
            ? 'The venue decision was the Old Hall; the budget check is still open.'
            : 'Done.',
        },
      ],
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

const hook: { onSummarize?: () => void } = {};
let shared: Promise<{ dir: string; runtime: Runtime }> | undefined;
const lab = () =>
  (shared ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), 'compact-'));
    const runtime = await createRuntime(dir, {
      models: models({ onSummarize: () => hook.onSummarize?.() }),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      compaction: { enabled: true, keepRecentTokens: 1, reserveTokens: 500, backgroundTokens: 0 },
    });
    return { dir, runtime };
  })());
after(async () => {
  if (!shared) return;
  const { dir, runtime } = await shared;
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
});
const newDesk = async () => {
  const { runtime } = await lab();
  const bot = runtime.createBot(
    { name: `PA ${randomUUID().slice(0, 6)}`, instructions: 'Personal assistant.' },
    'owner',
  );
  const chat = await runtime.createChat(bot.id, 'Desk');
  return { runtime, bot, chat };
};

async function compactedDesk() {
  const { runtime, chat } = await newDesk();
  const say = async (text: string) =>
    (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
  await say('We decided the venue is the Old Hall.');
  const said = (await runtime.knowledgeSources(runtime.store.chat(chat.id)))[0]!.entryId;
  const first = await runtime.compactNow(chat.id);
  return { runtime, chat, say, said, first };
}

test(
  'a compaction summary is never captured as what the person said',
  { timeout: 60000 },
  async () => {
    const { runtime, chat, say, said } = await compactedDesk();
    const view = (await runtime.monitor(chat.id)).entries;
    assert.equal(
      view[0]!.kind,
      'pi.compaction',
      'the summary heads the view, as a user-role message',
    );
    assert.notEqual(said, view[0]!.id);
    await assert.rejects(
      runtime.knowledgeSources(runtime.store.chat(chat.id)),
      /No committed user source/,
    );
    await say('And the date is Friday.');
    const latest = (await runtime.monitor(chat.id)).entries.findLast(
      (entry) => entry.kind === 'botroom.input',
    );
    assert.equal(
      (await runtime.knowledgeSources(runtime.store.chat(chat.id)))[0]!.entryId,
      latest!.id,
    );
  },
);

test(
  'a summary nobody looked at before the next cut is still recorded',
  { timeout: 60000 },
  async () => {
    const { runtime, chat, say, first } = await compactedDesk();
    await say('And the date is Friday.');
    const second = await runtime.compactNow(chat.id);
    assert.notEqual(second!.id, first!.id);
    assert.ok(
      !(await runtime.monitor(chat.id)).entries.some(
        (entry) => String(entry.id) === first!.keptEntryId,
      ),
      "the first cut's kept entry has left the view",
    );
    runtime.store.db
      .prepare("UPDATE compactions SET status='started', summary=NULL, chatId=? WHERE id=?")
      .run(String(Number(chat.id)), first!.id);
    await until(() => !runtime.compactions.pendingAny(), 'the coordinator to record the first cut');

    const snapshot = await runtime.snapshot(chat.id, 'owner');
    const settled = snapshot.compactions.find((row) => row.id === first!.id);
    assert.equal(settled?.status, 'recorded');
    assert.equal(settled!.summary, first!.summary);
    assert.equal(settled!.chatId, chat.id);
    assert.equal(runtime.compactions.pendingAny(), false);
  },
);

test(
  'a cut never covers the request that is running, whatever the trigger',
  { timeout: 60000 },
  async () => {
    const { runtime, chat } = await newDesk();
    const say = async (text: string) =>
      (
        await runtime.submit(chat.id, text, randomUUID(), null, {
          source: 'owner',
          words: 'person',
          account: 'owner',
        })
      ).wait(ctx);
    await say('We decided the venue is the Old Hall.');
    const running = runtime.store.latestRun(chat.id)!;
    runtime.store.db
      .prepare("UPDATE runs SET status='running', deadline=? WHERE id=?")
      .run(Date.now() + 60_000, running.id);
    for (const trigger of [null, 'budget', 'warm_cache']) {
      await runtime.compactNow(chat.id, trigger);
      assert.equal(
        (
          runtime.store.db
            .prepare('SELECT COUNT(*) AS n FROM compactions WHERE chatId=?')
            .get(chat.id) as { n: number }
        ).n,
        0,
        `no cut for ${trigger ?? 'manual'} while the request runs`,
      );
    }
    assert.ok(
      (await runtime.monitor(chat.id)).entries.some(
        (entry) => entry.kind === 'botroom.input' && entry.data!.runId === running.id,
      ),
      'the request is still in the window',
    );
    runtime.store.finishRun(running.id, 'completed');
    assert.equal(
      (await runtime.compactNow(chat.id))?.status,
      'recorded',
      'once the request is done the same cut goes through',
    );
  },
);

test(
  'a cut never covers the request while a later slice of it is running',
  { timeout: 60000 },
  async () => {
    const { runtime, chat } = await newDesk();
    await (
      await runtime.submit(chat.id, 'We decided the venue is the Old Hall.', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    const first = runtime.store.latestRun(chat.id)!;
    const second = runtime.store.beginRun(chat.id, 'second-slice', {
      rootRunId: first.rootRunId,
      deadline: Date.now() + 60_000,
    })!;
    await runtime.compactNow(chat.id);
    assert.equal(
      (
        runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM compactions WHERE chatId=?')
          .get(chat.id) as { n: number }
      ).n,
      0,
      'no cut while the second slice runs',
    );
    assert.ok(
      (await runtime.monitor(chat.id)).entries.some(
        (entry) => entry.kind === 'botroom.input' && entry.data!.runId === first.id,
      ),
      'the request is still in the window',
    );
    runtime.store.finishRun(second.id, 'completed');
    const next = runtime.store.beginRun(chat.id, 'next-request')!;
    assert.equal(
      (await runtime.compactNow(chat.id))?.status,
      'recorded',
      'a finished request can be cut while a different one runs',
    );
    runtime.store.finishRun(next.id, 'completed');
  },
);

function overflowHook({ previous = null }: { previous?: string | null } = {}) {
  const first = { id: 'run-1', rootRunId: 'run-1' },
    live = { id: 'run-2', rootRunId: 'run-1' };
  const hook = createBeforeCompact(
    fake<BeforeCompactDeps>({
      store: {
        chat: (id) => ({ id, botId: 'bot' }),
        bot: () => ({ id: 'bot', name: 'Bot', instructions: '' }),
        run: () => live,
        slicesOf: () => [first, live],
        db: { prepare: () => ({ all: () => [] }) },
      },
      privacy: { chatOwner: () => 'owner' },
      WORKSPACE_OWNER: 'owner',
      workScope: () => null,
      workItems: {},
      watches: {},
      constraints: {},
      compactions: {
        claim: () => ({ id: 'cut', audit: {} }),
        audited() {},
        release() {},
        latestRecorded: () =>
          (previous && { summary: previous }) as { kind: 'summary'; summary: string } | null,
      },
      costs: { lastPrompt: () => null },
      preferences: { chatModel: () => ({ effective: null }) },
      requestOf: () => null,
      metered: {},
      clock: () => 1,
    }),
  );
  return (request: Pick<Cut, 'reason' | 'entries'> & Partial<Cut>) =>
    hook(
      { firstKept: '9', messages: [], ...request },
      { conversationId: 'chat.1', signal: new AbortController().signal },
    );
}
const said = (runId: string, text: string, data: { slice?: number; continues?: boolean } = {}) => ({
  id: runId + text,
  kind: 'botroom.input',
  data: { runId, ...data },
  model: [{ role: 'user', content: text }],
});

test('an overflow in a later slice cuts the earlier slice and keeps the person’s own words', async () => {
  const entries = [
    said('run-1', 'Book the Old Hall for the 14th.'),
    said('run-1', 'Botroom slice 2, carry on.', { slice: 2, continues: true }),
  ];
  const messages = entries.flatMap((entry) => entry.model);
  const { summary } = (await overflowHook()({ reason: 'overflow', entries, messages })) as {
    summary: string;
  };
  assert.match(
    summary,
    /<request_in_progress root="run-1">\nBook the Old Hall for the 14th\.\n<\/request_in_progress>/,
  );
  assert.doesNotMatch(
    summary.split('</request_in_progress>')[0]!,
    /carry on/,
    'a slice’s own prompt is not the person’s words',
  );
  const later = (await overflowHook({ previous: summary })({
    reason: 'overflow',
    entries: [{ id: 'tool', data: { runId: 'run-1' }, model: [] }],
    messages: [],
  })) as { kind: 'summary'; summary: string };
  assert.match(
    later.summary,
    /Book the Old Hall for the 14th\./,
    'a second cut of the same request still carries it',
  );
});

test('a cut of the running request is declined unless it is an overflow that spares the live slice and can carry the words', async () => {
  const entries = [said('run-1', 'Book the Old Hall.')],
    messages = entries.flatMap((entry) => entry.model);
  assert.deepEqual(await overflowHook()({ reason: 'threshold', entries, messages }), {
    kind: 'decline',
  });
  assert.deepEqual(
    await overflowHook()({
      reason: 'overflow',
      entries: [...entries, said('run-2', 'Live words.')],
      messages,
    }),
    { kind: 'decline' },
  );
  assert.deepEqual(
    await overflowHook()({ reason: 'overflow', entries, messages: [] }),
    { kind: 'decline' },
    'words withheld from the summary mean no cut',
  );
  assert.deepEqual(
    await overflowHook({
      previous: '<request_in_progress root="other">\nAnother request\n</request_in_progress>',
    })({
      reason: 'overflow',
      entries: [{ id: 'tool', data: { runId: 'run-1' }, model: [] }],
      messages: [],
    }),
    { kind: 'decline' },
  );
});

test('settle does not supersede a fresh committing claim on a miss, and guards stale updates', () => {
  let now = 1_000_000;
  const store = new Store(':memory:');
  try {
    const compactions = new Compactions(store, { now: () => now });
    const claimed = compactions.claim('chat-1', {
      reason: 'threshold',
      entries: [{ id: '1', model: [{ role: 'user', content: 'hi' }] }],
      firstKept: '2',
      pinned: [],
    })!;
    assert.equal(claimed.status, 'committing');
    assert.equal(compactions.settle('chat-1', claimed.id, null, claimed.updated), null);
    assert.equal(compactions.pending('chat-1'), true);

    now += 10 * 60_000 + 1;
    assert.equal(compactions.settle('chat-1', claimed.id, null, claimed.updated - 1), null);
    assert.equal(compactions.pending('chat-1'), true);

    const superseded = compactions.settle('chat-1', claimed.id, null, claimed.updated);
    assert.equal(superseded?.status, 'superseded');
    assert.equal(compactions.pending('chat-1'), false);
  } finally {
    store.close();
  }
});
