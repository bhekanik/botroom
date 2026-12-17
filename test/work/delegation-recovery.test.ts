import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { household, toolResults, GROK, OUT_OF_CREDITS } from '../support/delegation-fixture.ts';
import { KEY_A } from '../support/openrouter-fixture.ts';
import type { TextContent, ToolResultMessage } from '@earendil-works/pi-ai';
import type { Step } from '../support/delegation-fixture.ts';

type Household = Awaited<ReturnType<typeof household>>;
type TextResult = ToolResultMessage & { content: [TextContent] };

const lastResult = async (h: Household, chatId: string) =>
  (await toolResults(h, chatId)).at(-1) as TextResult;
const parsed = (result: TextResult) => JSON.parse(result.content[0].text);
const activityOf = async (h: Household, who: string, botId: string) =>
  (await (who === 'owner' ? h.owner : h.partner).get('/api/state')).bots.find(
    (b: { id: string }) => b.id === botId,
  )?.activity;
const delegated = (h: Household, chatId: string) =>
  h.runtime.store.chats().filter((c) => c.parentId === chatId);
const callTo = (name: string, message: string): Step => ({
  tool: ['message_bot', { bot: name, message }],
});

test('message_bot continues the chat it already has with a teammate across turns', async (t) => {
  const h = await household(t);
  const lead = h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
  h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await h.runtime.createChat(lead.id);
  h.script.current = (call) =>
    call.step === 0 && /^first/.test(call.input)
      ? callTo('PA', 'Plan Monday')
      : call.step === 0 && /^second/.test(call.input)
        ? callTo('PA', 'And Tuesday')
        : undefined;
  assert.equal((await h.send('owner', chat.id, 'first')).status, 'done');
  const [child] = delegated(h, chat.id);
  assert.equal((await h.send('owner', chat.id, 'second')).status, 'done');
  assert.equal(delegated(h, chat.id).length, 1, 'the same chat, not a new one');
  const asked = (await h.runtime.monitor(child!.id)).entries
    .flatMap((e) => e.model || [])
    .filter((m) => m.role === 'user')
    .map((m) => JSON.stringify(m.content));
  assert.equal(asked.length, 2, 'PA saw both messages in one conversation, so it has the context');
  assert.match(asked[1]!, /And Tuesday/);
});

test('a task that fails on the teammate’s model is retried once on the sender’s model, and the sender is told', async (t) => {
  const h = await household(t);
  const lead = h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
  const pa = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await h.runtime.createChat(lead.id);
  h.script.current = (call) =>
    call.id === 'gpt-6-astra'
      ? { error: OUT_OF_CREDITS }
      : call.step === 0 && /^ask/.test(call.input)
        ? callTo('PA', 'Plan my week')
        : undefined;
  assert.equal((await h.send('owner', chat.id, 'ask PA')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => c.id),
    ['gpt-6-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-sol'],
    'Lead, PA on its own model, PA retried on Lead’s model, Lead’s answer',
  );
  const result = await lastResult(h, chat.id);
  assert.equal(result.isError, false);
  const body = parsed(result);
  assert.equal(body.rescue.notice, 'PA’s model failed (out of credits) · retried on GPT-6 Sol');
  assert.deepEqual(
    [body.rescue.failedModel.id, body.rescue.retriedOn.id, body.answeredBy.id],
    ['gpt-6-astra', 'gpt-6-sol', 'gpt-6-sol'],
  );
  assert.match(body.rescue.advice, /pass your own model with message_bot's model option/);
  assert.equal(h.runtime.store.bot(pa.id).model, 'gpt-6-astra', 'PA’s own model is unchanged');
  const [child] = delegated(h, chat.id);
  assert.equal(delegated(h, chat.id).length, 1);
  assert.deepEqual(
    h.runtime.store.db
      .prepare('SELECT status FROM runs WHERE chatId=? ORDER BY created,rowid')
      .all(child!.id)
      .map((r) => r.status),
    ['failed', 'completed'],
  );
  assert.notEqual((await activityOf(h, 'owner', pa.id)).state, 'failed');
  const attention = (await h.owner.get(`/api/state?chat=${chat.id}`)).attention;
  assert.equal(
    attention.chats.find((c: { chatId: string; failures?: number }) => c.chatId === child!.id)
      ?.failures ?? 0,
    0,
  );
  assert.ok(
    !attention.items.some(
      (i: { chatId: string; kind: string }) => i.chatId === child!.id && i.kind === 'failure',
    ),
  );
});

test('a rescue spends nothing a person did not allow: pay per use only when a person started the request', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  const routes = (await h.owner.get('/api/state')).modelFallback.sameModel;
  assert.equal(
    (
      await h.owner.post('/api/v1/model-fallback/same-model', {
        sameModel: false,
        expectedRevision: routes.revision,
      })
    ).status,
    200,
  );
  const lead = h.runtime.createBot({ name: 'Grok Bot', provider: 'openai', model: 'gpt-6-sol' });
  const pa = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await h.runtime.createChat(lead.id);
  h.runtime.preferences.change(
    {
      botId: lead.id,
      chatId: chat.id,
      setting: 'chat_model',
      value: { provider: 'openrouter', model: GROK },
      expectedRevision: h.runtime.preferences.chatModel(chat.id).revision,
    },
    'human',
    { account: 'owner' },
  );
  h.script.current = (call) =>
    call.id === 'gpt-6-astra'
      ? { error: OUT_OF_CREDITS }
      : call.step === 0 && /^ask/.test(call.input)
        ? callTo('PA', 'Plan my week')
        : undefined;
  assert.equal((await h.send('owner', chat.id, 'ask PA')).status, 'done');
  const body = parsed(await lastResult(h, chat.id));
  assert.equal(body.rescue.notice, 'PA’s model failed (out of credits) · retried on Grok 4.7');
  assert.deepEqual(
    h.calls
      .filter((c) => c.provider === 'openrouter')
      .map((c) => [c.id, c.apiKey])
      .slice(0, 2),
    [
      [GROK, KEY_A],
      [GROK, KEY_A],
    ],
  );

  h.calls.length = 0;
  h.script.current = (call) =>
    call.id === 'gpt-6-astra'
      ? { error: OUT_OF_CREDITS }
      : call.step === 0 && /^nightly/.test(call.input)
        ? callTo('PA', 'Nightly plan')
        : undefined;
  await (
    await h.runtime.submit(chat.id, 'nightly digest', randomUUID(), null, {
      source: 'internal',
      account: 'owner',
    })
  ).wait(ctx);
  const refusal = await lastResult(h, chat.id);
  assert.equal(refusal.isError, true);
  assert.match(
    refusal.content[0].text,
    /PA’s model failed \(out of credits\)\. Botroom did not retry it on Grok 4\.7: Grok 4\.7 is pay per use/,
  );
  assert.equal(
    h.calls.filter((c) => c.provider === 'openrouter' && /Request from bot Grok Bot/.test(c.input))
      .length,
    0,
    'no paid retry of PA’s task',
  );
  assert.equal(h.runtime.store.bot(pa.id).model, 'gpt-6-astra');
});

test('a rescue that fails too is never tried a third time', async (t) => {
  const h = await household(t);
  const lead = h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
  h.runtime.createBot({ name: 'Twice', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await h.runtime.createChat(lead.id);
  h.script.current = (call) =>
    /Request from bot Lead/.test(call.input)
      ? { error: OUT_OF_CREDITS }
      : call.step === 0 && /^twice/.test(call.input)
        ? callTo('Twice', 'Plan')
        : undefined;
  await h.send('owner', chat.id, 'twice');
  assert.equal(h.calls.filter((c) => /Request from bot Lead/.test(c.input)).length, 2);
});
