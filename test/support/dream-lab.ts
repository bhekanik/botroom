import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fake } from './fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { Access } from '../../server/access/index.ts';
import type { DreamJob } from '../../server/memory/index.ts';

export type Input = { sources: { body: string; record?: string; entryId?: string }[] };
type Script = {
  answer: string | ((input: Input) => string);
  gate: Promise<unknown> | null;
  entered: ((value?: unknown) => void) | null;
};

function models() {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model) => {
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Noted.' }],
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

export const said = (input: Input, words: string) => {
  const i = input.sources.findIndex((s) => s.body === words);
  assert.ok(i >= 0, `no source says ${words}`);
  return i;
};
export const settle = () => new Promise((resolve) => setImmediate(resolve));

export async function lab(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'dream-staging-'));
  const script: Script = {
    answer: '{"notes":[],"reason":"Nothing new."}',
    gate: null,
    entered: null,
  };
  const runtime = await createRuntime(dir, {
    models: models(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    dreamGenerate: async ({ input }) => {
      script.entered?.();
      if (script.gate) await script.gate;
      return typeof script.answer === 'function' ? script.answer(input as Input) : script.answer;
    },
  });
  const access = fake<Access>({
    identity: async () => ({ accountId: 'owner', context: 'ctx', owner: true }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'PA', instructions: 'Personal assistant.' }, 'owner');
  const chat = await runtime.desks.ensure(bot.id, 'owner');
  const persons = () =>
    (
      runtime.store.db
        .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=? AND authorKind='person'")
        .get(chat.id) as { n: number }
    ).n;
  const bots = () =>
    (
      runtime.store.db
        .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=? AND authorKind='bot'")
        .get(chat.id) as { n: number }
    ).n;
  const say = async (text: string) => {
    await (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    while (bots() < persons()) await settle();
  };
  const post = async (path: string) => {
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1' },
        body: '{}',
      },
    );
    return { status: response.status, body: await response.json() };
  };
  const knowledgeDir = join(dir, 'knowledge');
  const files = () =>
    Object.fromEntries(
      readdirSync(knowledgeDir)
        .filter((name) => name.endsWith('.md'))
        .sort()
        .map((name) => [name, readFileSync(join(knowledgeDir, name), 'utf8')]),
    );
  const dream = async (requestId: string) =>
    runtime.dream.wait(runtime.dream.start({ chatId: chat.id, requestId }).id) as Promise<DreamJob>;
  const source = () => runtime.knowledgeSources(runtime.store.chat(chat.id));
  return { dir, runtime, bot, chat, say, post, files, knowledgeDir, dream, script, source };
}
