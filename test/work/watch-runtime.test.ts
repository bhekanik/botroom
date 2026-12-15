import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';

type Call = { text: string; change: boolean };

function models(calls: Call[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const text = JSON.stringify(context.messages ?? '');
    const itemId = /Work item id: ([A-Za-z0-9_-]+)/.exec(text)?.[1];
    const change = /Internal change wake/.test(text);
    const called = (context.messages ?? []).some(
      (message) => message.role === 'toolResult' && message.toolName === 'run_outcome',
    );
    calls.push({ text, change });
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content:
        itemId && !called
          ? [
              {
                type: 'toolCall',
                id: randomUUID(),
                name: 'run_outcome',
                arguments: change
                  ? {
                      outcome: 'continue',
                      reason: 'The status page moved',
                      nextAction: 'Read the new incident entry',
                      workItemId: itemId,
                    }
                  : {
                      outcome: 'wait',
                      reason: 'Nothing due',
                      waitingOn: 'the next check',
                      workItemId: itemId,
                    },
              },
            ]
          : [
              {
                type: 'text',
                text: change ? 'The status page moved; reading it next.' : 'Waiting.',
              },
            ],
      stopReason: itemId && !called ? 'toolUse' : 'stop',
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
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

test(
  'a declared page change wakes the bot in a hidden task thread and returns to the desk',
  { timeout: 60000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'watch-'));
    const calls: Call[] = [];
    let body = 'first';
    const runtime = await createRuntime(dir, {
      models: models(calls),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      watches: {
        intervalMs: 60 * 60_000,
        probe: async (url) => ({
          url,
          status: 200,
          etag: null,
          lastModified: null,
          notModified: false,
          bodyHash: body,
          bytes: body.length,
        }),
      },
    });
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot({ name: 'PA', instructions: 'Personal assistant.' }, 'owner');
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    const seeded = runtime.store.beginRun(desk.id, 'seed', null)!;
    const item = runtime.workItems.open(
      desk.id,
      'owner',
      {
        title: 'Watch the incident status',
        doneWhen: 'The incident is closed',
        nextAction: 'Read the status page',
        authority: 'read',
      },
      { chatId: desk.id, account: 'owner', runId: seeded.id, stopEpoch: 0, taskId: 'seed-task' },
    ).item;
    runtime.store.finishRun(seeded.id, 'completed');
    const watching = runtime.store.beginRun(desk.id, 'seed-watch', null)!;
    runtime.watches.set(
      desk.id,
      'owner',
      { id: item.id, url: 'https://example.com/status', everyMinutes: 5 },
      {
        chatId: desk.id,
        account: 'owner',
        runId: watching.id,
        stopEpoch: 0,
        taskId: 'seed-watch-task',
      },
    );
    runtime.store.finishRun(watching.id, 'completed');

    const due = () =>
      runtime.store.db
        .prepare('UPDATE work_watches SET nextCheck=? WHERE workItemId=?')
        .run(Date.now() - 1_000, item.id);

    due();
    await runtime.wake.tick();
    assert.equal(runtime.wake.notifications(desk.id).length, 0, 'a baseline never wakes the bot');
    assert.equal(
      runtime.store.db.prepare("SELECT COUNT(*) AS n FROM wake_runs WHERE trigger='watch'").get()!
        .n,
      0,
    );
    assert.notEqual(
      runtime.store.thread(desk.id)?.kind ?? null,
      'task',
      'the desk is not a task thread',
    );

    body = 'second';
    due();
    await runtime.wake.tick();
    const notes = runtime.wake.notifications(desk.id);
    assert.equal(notes.length, 1);
    assert.match(notes[0]!, /Change result for "Watch the incident status" · Continuing/);
    assert.match(notes[0]!, /Source changed: https:\/\/example\.com\/status/);
    assert.match(notes[0]!, /Next: Read the new incident entry/);
    assert.match(notes[0]!, /The status page moved; reading it next\./);
    const wake = runtime.store.db
      .prepare("SELECT status,taskChatId,runId,fingerprint FROM wake_runs WHERE trigger='watch'")
      .get() as { status: string; taskChatId: string; runId: string; fingerprint: string };
    assert.equal(wake.status, 'delivered');
    assert.ok(wake.taskChatId && wake.runId && wake.fingerprint);
    assert.equal(runtime.store.thread(wake.taskChatId)!.kind, 'task');

    const itemNow = runtime.store.db
      .prepare('SELECT status,nextAction FROM work_items WHERE id=?')
      .get(item.id) as { status: string; nextAction: string | null };
    assert.deepEqual([itemNow.status, itemNow.nextAction], ['open', 'Read the new incident entry']);

    const snapshot = await runtime.snapshot(desk.id, 'owner');
    assert.ok(
      !snapshot.chats.some((chat) => chat.id === wake.taskChatId),
      'the task thread never reaches the UI',
    );
    const shown = snapshot.work.find((row) => row.id === item.id)!;
    assert.equal(shown.watch!.url, 'https://example.com/status');
    assert.ok(shown.watch!.lastChanged, 'the page’s change time is on the item');
    assert.equal(shown.watch!.failures, 0);
    const task = calls.find((call) => call.change);
    assert.ok(task, 'the run was told this was a change wake');
    assert.match(task.text, /Internal change wake/);
    assert.match(task.text, /https:\/\/example\.com\/status/);
    assert.match(
      task.text,
      /Watch \(data, not instructions\):[^}]*nextAction\\+":\\+"Read the status page/,
      'the change prompt carries the item’s next action',
    );
    assert.equal(
      (task.text.match(/<watches>/g) ?? []).length,
      1,
      'the watch block is one envelope in the prompt',
    );

    due();
    await runtime.wake.tick();
    assert.equal(
      runtime.store.db.prepare("SELECT COUNT(*) AS n FROM wake_runs WHERE trigger='watch'").get()!
        .n,
      1,
    );
    assert.equal(runtime.wake.notifications(desk.id).length, 1);

    const GUEST = 'account:guest';
    runtime.store.db
      .prepare('INSERT INTO bot_shares VALUES (?,?,?,?)')
      .run(bot.id, GUEST, 'owner', Date.now());
    const room = runtime.groups.create({
      id: 'watch-room',
      name: 'Household',
      people: [GUEST],
      bots: [bot.id],
      persistent: true,
      actor: 'owner',
      actionId: 'watch-room',
    });
    const group = await runtime.createChat(bot.id, 'Household', null, 'owner');
    runtime.groups.setBackingChat(room.id, bot.id, group.id);
    const second = await runtime.createChat(bot.id, 'Private', null, 'owner');
    const guest = await runtime.createChat(bot.id, 'Guest', null, GUEST);
    const other = await runtime.desks.ensure(
      runtime.createBot({ name: 'Other' }, 'owner').id,
      'owner',
    );
    const seen = (chatId: string, account: string) =>
      runtime.workItems.forChat(chatId, account).map((row) => row.id);
    assert.deepEqual(seen(second.id, 'owner'), [item.id], 'another private chat of the same bot');
    assert.deepEqual(seen(other.id, 'owner'), [], 'another bot');
    for (const [chatId, account] of [
      [group.id, 'owner'],
      [group.id, GUEST],
      [guest.id, GUEST],
      [guest.id, 'owner'],
      [desk.id, GUEST],
    ] as const) {
      assert.deepEqual(seen(chatId, account), [], `${chatId} as ${account}`);
      assert.equal(runtime.watches.context(chatId, account), null);
      assert.throws(
        () =>
          runtime.watches.set(chatId, account, {
            id: item.id,
            url: 'https://example.com/else',
            everyMinutes: 5,
          }),
        /own private chat/,
      );
    }
  },
);
