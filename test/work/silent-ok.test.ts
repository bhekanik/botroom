import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { SILENT_OK, scheduledMessagePrompt, withReport } from '../../server/work/silent-ok.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { PiPart } from '../../server/conversation/index.ts';

type Turn = { outcome: Record<string, string>; reply: string };
type Script = { due?: Turn; change?: Turn; personReply?: string };
type Call = { text: string; wake: boolean; change: boolean };

function scripted(script: Script, calls: Call[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const text = JSON.stringify(context.messages ?? '');
    const itemId = /Work item id: ([A-Za-z0-9_-]+)/.exec(text)?.[1];
    const change = /Internal change wake/.test(text);
    const called = (context.messages ?? []).some(
      (message) => message.role === 'toolResult' && message.toolName === 'run_outcome',
    );
    calls.push({ text, wake: !!itemId, change });
    const { outcome, reply } = (change ? script.change : script.due) ?? {};
    const content: AssistantMessage['content'] =
      itemId && !called
        ? [
            {
              type: 'toolCall',
              id: randomUUID(),
              name: 'run_outcome',
              arguments: { ...outcome, workItemId: itemId },
            },
          ]
        : [{ type: 'text', text: itemId ? reply! : (script.personReply ?? 'Here is the answer.') }];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content,
      stopReason: content[0]!.type === 'toolCall' ? 'toolUse' : 'stop',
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

async function workspace(t: TestContext, script: Script) {
  const dir = await mkdtemp(join(tmpdir(), 'silent-ok-'));
  const calls: Call[] = [];
  const runtime = await createRuntime(dir, {
    models: scripted(script, calls),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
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
      title: 'Watch the council consultation',
      doneWhen: 'BK knows the consultation close date',
      nextAction: 'Read the consultation page',
      nextActionAt: Date.now() - 1_000,
      authority: 'read',
    },
    { chatId: desk.id, account: 'owner', runId: seeded.id, stopEpoch: 0, taskId: 'seed-task' },
  ).item;
  runtime.store.finishRun(seeded.id, 'completed');
  const wakeRow = () =>
    runtime.store.db
      .prepare("SELECT status,reply,content FROM wake_runs WHERE workItemId=? AND trigger='due'")
      .get(item.id) as { status: string; reply: string | null; content: string };
  const shown = async () => (await runtime.snapshot(desk.id, 'owner')).wakeReplies;
  return { runtime, desk, item, calls, wakeRow, shown };
}

const WAIT = {
  outcome: 'wait',
  reason: 'Checked the consultation page.',
  waitingOn: 'the council',
};
const CHANGE = 'The close date moved to 12 November.';

test(
  'a wake that writes a material change and ends wait posts it',
  { timeout: 60000 },
  async (t) => {
    const h = await workspace(t, { due: { outcome: WAIT, reply: CHANGE } });
    await h.runtime.wake.tick();
    assert.equal(h.wakeRow().status, 'delivered');
    assert.deepEqual(
      await h.shown(),
      [CHANGE],
      'the person reads the change, though the run ended wait',
    );
  },
);

test(
  'a wake whose whole reply is the token posts nothing and keeps its record',
  { timeout: 60000 },
  async (t) => {
    const h = await workspace(t, {
      due: {
        outcome: { outcome: 'done', reason: 'Close date known.', evidence: 'Consultation page' },
        reply: ` ${SILENT_OK}\n`,
      },
    });
    await h.runtime.wake.tick();
    const row = h.wakeRow();
    assert.equal(row.status, 'recorded', 'the run is recorded');
    assert.match(row.content, /Wake result for "Watch the council consultation"/);
    assert.deepEqual(await h.shown(), [], 'no message reaches the conversation');
    assert.deepEqual(h.runtime.wake.notifications(h.desk.id), []);
  },
);

test(
  'a wake that answers the token but ends ask or blocked still posts its reason',
  { timeout: 60000 },
  async (t) => {
    for (const outcome of ['ask', 'blocked']) {
      const h = await workspace(t, {
        due: {
          outcome: { outcome, reason: 'Booking the slot needs your go-ahead.', waitingOn: 'BK' },
          reply: SILENT_OK,
        },
      });
      await h.runtime.wake.tick();
      assert.equal(h.wakeRow().status, 'delivered', outcome);
      assert.deepEqual(
        await h.shown(),
        ['Booking the slot needs your go-ahead.'],
        `${outcome} posts its reason, never the token`,
      );
    }
  },
);

test(
  'a malformed token reply posts as written, and an empty reply keeps the rule it had',
  { timeout: 60000 },
  async (t) => {
    const mixed = `Nothing changed. ${SILENT_OK}`;
    const a = await workspace(t, { due: { outcome: WAIT, reply: mixed } });
    await a.runtime.wake.tick();
    assert.equal(a.wakeRow().status, 'delivered');
    assert.deepEqual(
      await a.shown(),
      [mixed],
      'only the exact token is silent (D-414); the reader does not parse the words',
    );
    const b = await workspace(t, { due: { outcome: WAIT, reply: '' } });
    await b.runtime.wake.tick();
    assert.equal(b.wakeRow().status, 'recorded');
    assert.deepEqual(await b.shown(), []);
  },
);

test(
  "only an unattended run is told about the token; a person's own request is unaffected",
  { timeout: 60000 },
  async (t) => {
    const h = await workspace(t, {
      due: { outcome: WAIT, reply: SILENT_OK },
      personReply: 'The consultation closes on 12 November.',
    });
    await h.runtime.wake.tick();
    const wake = h.calls.filter((call) => call.wake);
    assert.ok(
      wake.length && wake.every((call) => call.text.includes(SILENT_OK)),
      'the wake prompt names the token',
    );
    const before = h.calls.length;
    await (
      await h.runtime.submit(h.desk.id, 'When does the consultation close?', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    const person = h.calls.slice(before);
    assert.ok(
      person.length && person.every((call) => !call.text.includes(SILENT_OK)),
      "a person's request never sees the token",
    );
    const view = await h.runtime.transcript(h.desk.id);
    const said = view.entries
      .flatMap((entry) => entry.model ?? [])
      .filter((message) => message.role === 'assistant')
      .map((message) => (message.content as PiPart[]).map((part) => part.text ?? '').join(''));
    assert.deepEqual(said, ['The consultation closes on 12 November.']);
  },
);

test('a script report gives up its own text first when a scheduled prompt is too long', () => {
  const promptFor = (task: string) =>
    scheduledMessagePrompt(task, [{ at: 1, text: 'z'.repeat(8_000) }]);
  const task = `Start. ${'y'.repeat(15_900)} End of task.`;
  assert.equal(withReport(task, 'short', promptFor), promptFor(`${task}\n\nshort`));
  const prompt = withReport(task, `Report. ${'x'.repeat(10_000)}`, promptFor);
  assert.ok(prompt.length <= 32_000);
  assert.match(prompt, /End of task\.\n\nReport\. x+\n\[Cut here/);
});
