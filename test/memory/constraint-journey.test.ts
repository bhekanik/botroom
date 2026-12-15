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
import { createRuntime } from '../../server/runtime/compose.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';

const requests: string[] = [];

function models() {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const messages = context.messages ?? [];
    const text = JSON.stringify(messages);
    requests.push(text);
    const last = [...messages].reverse().find((message) => message.role === 'user');
    const said = (
      typeof last?.content === 'string'
        ? last.content
        : (last?.content ?? []).map((part) => ('text' in part ? part.text : '')).join('')
    ).replace(/^\[sent[^\]]*\]\n/, '');
    const id = /status\W+proposed[\s\S]*?/.test(text)
      ? /id\W+([0-9a-f-]{36})\W+text\W+Do not email/.exec(text)?.[1]
      : undefined;
    const done = messages.some(
      (message) => message.role === 'toolResult' && message.toolName === 'decide_constraint',
    );
    const call: [string, JsonObject] | null =
      !done && id && /^keep it/i.test(said) ? ['decide_constraint', { id, keep: true }] : null;
    const reply = done
      ? 'Done. I will not email clients on Fridays.'
      : id && /^hello/i.test(said)
        ? 'Before we start: you told me to stop emailing clients on Fridays. Shall I keep that as a rule?'
        : 'All right.';
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: call
        ? [{ type: 'toolCall', id: randomUUID(), name: call[0], arguments: call[1] }]
        : [{ type: 'text', text: reply }],
      stopReason: call ? 'toolUse' : 'stop',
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

let shared: { runtime: Awaited<ReturnType<typeof createRuntime>>; dir: string } | undefined;
after(async () => {
  if (shared) {
    await shared.runtime.close();
    await rm(shared.dir, { recursive: true, force: true });
  }
});

test(
  'S41: a rule dream proposed waits as proposed, the bot asks, "keep it" makes it active',
  { timeout: 60000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'constraint-journey-'));
    const runtime = await createRuntime(dir, {
      models: models(),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      dreamGenerate: async ({ input }) => {
        const index = (input as { sources: { body: string }[] }).sources.findIndex((source) =>
          source.body.includes('stop emailing clients on Fridays'),
        );
        return JSON.stringify({
          notes: [],
          ...(index >= 0
            ? {
                constraints: [
                  { text: 'Do not email clients on Fridays.', kind: 'do_not', sources: [index] },
                ],
              }
            : {}),
          reason: 'Scripted night.',
        });
      },
    });
    shared = { runtime, dir };
    const bot = runtime.createBot({ name: 'PA', instructions: 'Assistant.' }, 'owner');
    const chat = await runtime.desks.ensure(bot.id, 'owner');
    const send = async (text: string) =>
      (
        await runtime.submit(chat.id, text, randomUUID(), null, {
          source: 'owner',
          words: 'person',
          account: 'owner',
        })
      ).wait(ctx);

    await send('Please stop emailing clients on Fridays.');
    const done = await runtime.dream.wait(
      runtime.dream.start({ chatId: chat.id, requestId: 'night-1' }).id,
    );
    assert.equal(done!.status, 'completed');
    assert.deepEqual(runtime.constraints.forChat(chat.id, 'owner'), [], 'nothing is active yet');
    const [proposal] = runtime.constraints.pending(chat.id, 'owner');
    assert.ok(proposal, 'the rule is waiting as a proposal');
    assert.deepEqual(
      runtime.attention
        .pending()
        .filter((item) => item.target === `constraint-${proposal.id}`)
        .map((item) => [item.chatId, item.kind]),
      [[chat.id, 'input']],
      'the attention list points at the bot’s own chat',
    );
    const [card] = (await runtime.snapshot(chat.id, 'owner')).constraintProposals;
    assert.equal(card?.id, proposal.id, 'the proposal shows as a card in that chat');
    assert.equal(card.quote, 'Please stop emailing clients on Fridays.');
    assert.equal(card.message?.chatId, chat.id);
    assert.match(
      runtime.citations.original(chat.id, card.message!.entryId)?.text ?? '',
      /stop emailing clients on Fridays/,
      'the card links to the message the rule came from',
    );

    const from = requests.length;
    await send('hello');
    assert.ok(
      requests.slice(from).some((text) => /"status\W+proposed/.test(text)),
      'the next prompt carries the rule marked proposed',
    );
    assert.deepEqual(runtime.constraints.forChat(chat.id, 'owner'), [], 'asking does not apply it');

    await send('keep it');
    const [rule] = runtime.constraints.forChat(chat.id, 'owner');
    assert.equal(rule?.text, 'Do not email clients on Fridays.');
    assert.equal(runtime.constraints.pending(chat.id, 'owner').length, 0);
    assert.deepEqual(
      runtime.attention.pending().filter((item) => item.target === `constraint-${proposal.id}`),
      [],
      'the attention item is gone once it is decided',
    );
  },
);
