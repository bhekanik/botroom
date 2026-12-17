import test from 'node:test';
import assert from 'node:assert/strict';
import { household, toolResults, until } from '../support/delegation-fixture.ts';
import type { TextContent, ToolResultMessage } from '@earendil-works/pi-ai';
import type { ModelCall, Step } from '../support/delegation-fixture.ts';

type Household = Awaited<ReturnType<typeof household>>;

const SAFETY_STOP =
  'Botroom stopped after 50 helper and teammate runs in this conversation. That is a safety stop, not a limit on helpers or teammates. Send the next task on its own.';
const isTeammate = (call: ModelCall) => /^Request from bot/.test(call.input);
const delegated = (h: Household, chatId: string) =>
  h.runtime.store.chats().filter((c) => c.parentId === chatId);
const parsed = (result: ToolResultMessage) => JSON.parse((result.content[0] as TextContent).text);
const lead = (h: Household) =>
  h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
const mate = (h: Household, name: string) =>
  h.runtime.createBot({ name, provider: 'openai', model: 'gpt-6-astra' });
const spend = (h: Household, chatId: string, count: number) => {
  const { rootRunId } = h.runtime.store.run(chatId)!;
  const insert = h.runtime.store.db.prepare(
    "INSERT INTO delegated_runs (id, rootRunId, parentChatId, targetBotId, requestId, status, startedAt) VALUES (?,?,?,?,?,'completed',0)",
  );
  for (let i = 0; i < count; i++)
    insert.run(`earlier-${i}`, rootRunId, chatId, 'earlier-bot', `delegate-earlier-${i}`);
};

test('the 50th child run of one request is answered and the 51st is refused with the safety stop', async (t) => {
  const h = await household(t);
  const sender = lead(h);
  const names = Array.from({ length: 10 }, (_, i) => mate(h, `Mate${i + 1}`).name);
  mate(h, 'Last');
  const chat = await h.runtime.createChat(sender.id);
  const { store } = h.runtime;
  let asked = 0,
    sent = 0,
    pushedSlice = false,
    triedLast = false;
  const lastCall: Step = { tool: ['message_bot', { bot: 'Last', message: 'One more' }] };
  h.script.current = (call) => {
    if (isTeammate(call)) {
      asked += 1;
      return { text: 'Answered.' };
    }
    if (call.id !== 'gpt-6-sol') return undefined;
    const used = store.sliceToolCalls(store.latestRun(chat.id)!.id);
    if (sent < 50) {
      const batch = Math.min(8, 50 - sent);
      const tools: Step['tools'] = Array.from({ length: batch }, (_, i) => [
        'message_bot',
        { bot: names[(sent + i) % names.length]!, message: `Task ${sent + i + 1}` },
      ]);
      sent += batch;
      return { tools };
    }
    if (triedLast) return { text: 'Stopped here.' };
    if (used >= 50) {
      if (pushedSlice) return { text: 'Going on.' };
      pushedSlice = true;
      return lastCall;
    }
    triedLast = true;
    return lastCall;
  };
  await h.send('owner', chat.id, 'fan out');
  await until(() => triedLast && !store.run(chat.id), 30_000);
  assert.equal(triedLast, true, 'the request reached its 51st call');
  assert.equal(asked, 50, 'fifty teammates were asked and the 51st never was');
  const results = await toolResults(h, chat.id);
  const answered = results.filter((r) => !r.isError);
  assert.equal(answered.length, 50, 'every call inside the limit was answered');
  assert.equal(parsed(answered.at(-1)!).reply, 'Answered.', 'the 50th was answered');
  assert.ok(results.at(-1)!.isError);
  assert.ok(
    (results.at(-1)!.content[0] as TextContent).text.includes(SAFETY_STOP),
    (results.at(-1)!.content[0] as TextContent).text,
  );
  assert.ok(
    !delegated(h, chat.id).some((c) => c.botId === store.bot('Last')!.id),
    'the refused call opened no chat',
  );
});

test('calls at once cannot pass the safety stop together', async (t) => {
  const h = await household(t);
  const sender = lead(h);
  const names = ['NewA', 'NewB', 'NewC'].map((name) => mate(h, name).name);
  const chat = await h.runtime.createChat(sender.id);
  h.script.current = (call) => {
    if (call.id !== 'gpt-6-sol' || call.step !== 0) return undefined;
    spend(h, chat.id, 49);
    return { tools: names.map((bot) => ['message_bot', { bot, message: 'Hello' }]) };
  };
  await h.send('owner', chat.id, 'three');
  const results = await toolResults(h, chat.id);
  assert.equal(results.filter((r) => !r.isError).length, 1, 'only the 50th fits');
  assert.equal(
    results.filter((r) => r.isError && (r.content[0] as TextContent).text.includes(SAFETY_STOP))
      .length,
    2,
  );
  assert.equal(delegated(h, chat.id).length, 1, 'the refused calls opened no chat');
});

test('a teammate that delegates spends from the same root', async (t) => {
  const h = await household(t);
  const sender = lead(h);
  mate(h, 'Middle');
  mate(h, 'Deep');
  const chat = await h.runtime.createChat(sender.id);
  let middleResult: boolean | null = null;
  h.script.current = (call) => {
    if (call.id === 'gpt-6-sol' && call.step === 0) {
      spend(h, chat.id, 49);
      return { tool: ['message_bot', { bot: 'Middle', message: 'Ask Deep' }] };
    }
    if (isTeammate(call) && call.step === 0 && /Ask Deep/.test(call.input))
      return { tool: ['message_bot', { bot: 'Deep', message: 'Anything?' }] };
    if (call.id === 'gpt-6-astra' && call.step === 1) {
      middleResult = true;
      return { text: 'Deep could not be asked.' };
    }
    return undefined;
  };
  await h.send('owner', chat.id, 'go');
  assert.equal(middleResult, true);
  const [child] = delegated(h, chat.id);
  const refusal = (await toolResults(h, child!.id)).at(-1);
  assert.ok(
    refusal!.isError && (refusal!.content[0] as TextContent).text.includes(SAFETY_STOP),
    'the 51st run is refused one level down',
  );
  assert.deepEqual(delegated(h, child!.id), [], 'and Deep got no chat');
  assert.equal(
    (await toolResults(h, chat.id)).at(-1)!.isError,
    false,
    'the 50th, Middle, still answered',
  );
});
