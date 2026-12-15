import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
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
import { fake } from '../support/fake.ts';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type {
  AssistantMessage,
  JsonObject,
  Message,
  TextContent,
  ToolCall,
} from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';

type Said = { content?: string | { type: string; text?: string }[] | null } | undefined;

function models({ recall = false } = {}) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const summary = JSON.stringify(context.messages?.[0] ?? '').includes(
      'context summarization assistant',
    );
    const content = recall && !summary ? recallStep(context.messages) : null;
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [
        content ?? { type: 'text', text: summary ? 'The saffron order was discussed.' : 'Noted.' },
      ],
      stopReason: content?.type === 'toolCall' ? 'toolUse' : 'stop',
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

const messageText = (message: Said) =>
  typeof message?.content === 'string'
    ? message.content
    : (message?.content ?? []).map((part) => part.text ?? '').join('');
const resultBody = (message: Said) => {
  const text = messageText(message);
  const body = /^<tool_result [^\n]+>\n([\s\S]*?)\n<\/tool_result>/u.exec(text)?.[1];
  assert.ok(body, 'the model receives the journal result in the untrusted data envelope');
  return JSON.parse(body);
};

function recallStep(messages: Message[]): TextContent | ToolCall | null {
  const input = messages.findLastIndex((message) => message.role === 'user');
  const topic = /Recall the case file for ([A-Z][a-z]+)\./.exec(messageText(messages[input]))?.[1];
  if (!topic) return null;
  const toolCall = (name: string, args: JsonObject): ToolCall => ({
    type: 'toolCall',
    id: randomUUID(),
    name,
    arguments: args,
  });
  const results = messages.slice(input + 1).filter((message) => message.role === 'toolResult');
  if (!results.length) return toolCall('journal_search', { query: topic });
  const [search, read] = results;
  const found = resultBody(search).entries;
  assert.ok(
    found.length <= 3 && found.every((row: { text: string }) => row.text.length <= 600),
    'search respects the snippet budget',
  );
  const hit = found.find(
    (row: { role: string; text: string }) =>
      row.role === 'person' && row.text.includes(`Case file for ${topic}.`),
  );
  if (!hit) return { type: 'text', text: 'The journal did not return the case file.' };
  assert.doesNotMatch(
    hit.text,
    /Reference code:/,
    'search identifies the entry without giving away the answer',
  );
  if (!read) return toolCall('journal_read', { entry: hit.citation, before: 0, after: 0 });
  const centre = resultBody(read).entries.find(
    (row: { citation: string }) => row.citation === hit.citation,
  );
  const code = /Reference code: ([0-9a-f-]+)\./.exec(centre?.text ?? '')?.[1];
  return {
    type: 'text',
    text: code ? `Recalled: ${code}` : 'The cited entry did not contain a reference code.',
  };
}

const options = () => ({
  models: models(),
  modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  compaction: { enabled: true, keepRecentTokens: 1, reserveTokens: 500, backgroundTokens: 0 },
});

async function lab(t: TestContext, extra: Partial<ReturnType<typeof options>> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'citations-'));
  let runtime = await createRuntime(dir, { ...options(), ...extra });
  let server: Server;
  const serve = async () => {
    const access = fake<Access>({
      identity: async () => ({ accountId: 'owner', context: 'ctx', owner: true }),
    });
    server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  };
  await serve();
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'PA', instructions: 'Personal assistant.' }, 'owner');
  const chat = await runtime.desks.ensure(bot.id, 'owner');
  const say = async (text: string) => {
    await (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    for (
      let i = 0;
      i < 200 &&
      (
        runtime.store.db
          .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=? AND authorKind='bot'")
          .get(chat.id) as { n: number }
      ).n <
        (
          runtime.store.db
            .prepare(
              "SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=? AND authorKind='person'",
            )
            .get(chat.id) as { n: number }
        ).n;
      i++
    )
      await new Promise((r) => setTimeout(r, 25));
  };
  const get = async (path: string) => {
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`,
    );
    return { status: response.status, body: await response.json() };
  };
  const reopen = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    runtime = await createRuntime(dir, { ...options(), ...extra });
    await serve();
    return runtime;
  };
  return {
    get runtime() {
      return runtime;
    },
    bot,
    chat,
    say,
    get,
    reopen,
  };
}

test(
  'B1 a note cites an entry written before the first cut; after two cuts knowledge_source still returns its words and transcript.read with journal= opens it in place',
  { timeout: 120000 },
  async (t) => {
    const h = await lab(t);
    const { runtime, chat, bot } = h;
    await h.say('We decided the saffron order arrives on Tuesday.');
    const [source] = await runtime.knowledgeSources(runtime.store.chat(chat.id));
    assert.match(
      source!.entryId as string,
      /^message-/,
      "the source is the journal entry of the person's message",
    );
    const note = runtime.knowledge.save(
      bot.id,
      { note: { title: 'Saffron order', body: 'The saffron order arrives on Tuesday.' } },
      [source!],
    );

    const first = await runtime.compactNow(chat.id);
    await h.say('And the venue is the Old Hall.');
    const second = await runtime.compactNow(chat.id);
    assert.ok(first && second && first.id !== second.id, 'two recorded cuts');
    const view = (await runtime.monitor(chat.id)).entries;
    assert.ok(
      !view.some(
        (entry) =>
          entry.kind === 'botroom.input' && JSON.stringify(entry.model).includes('saffron order'),
      ),
      'the original has left the Pi window',
    );

    const recalled = await runtime.recallSource(runtime.store.chat(chat.id), note.id, {
      chatId: chat.id,
      entryId: note.sources[0]!.entryId,
    });
    assert.match(recalled.body, /saffron order arrives on Tuesday/);
    assert.equal(recalled.compactionId, first.id, 'the first cut is the one that condensed it');

    const page = await h.get(
      `/api/v1/chats/${chat.id}/transcript?journal=${encodeURIComponent(source!.entryId)}`,
    );
    assert.equal(page.status, 200);
    const row = page.body.data.entries.find(
      (entry: { journalEntryId: string }) => entry.journalEntryId === source!.entryId,
    );
    assert.match(JSON.stringify(row.model), /saffron order arrives on Tuesday/);

    const unknown = await h.get(`/api/v1/chats/${chat.id}/transcript?journal=nothing`);
    assert.equal(unknown.status, 404);
    assert.match(unknown.body.error.message, /No entry of this conversation holds that citation/);
  },
);

test(
  'S98 fixture: three questions find their original entries with journal_search and journal_read after two real cuts',
  { timeout: 120000 },
  async (t) => {
    const h = await lab(t, { models: models({ recall: true }) });
    const { runtime, chat } = h;
    const topics = ['Aster', 'Birch', 'Cedar'];
    const facts = topics.map((topic) => ({ topic, code: randomUUID() }));
    for (const { topic, code } of facts) {
      await h.say(
        `Case file for ${topic}. ${'This is ordinary background information. '.repeat(18)}Reference code: ${code}.`,
      );
    }
    const first = await runtime.compactNow(chat.id);
    await h.say('The office closes early on Friday.');
    const second = await runtime.compactNow(chat.id);
    assert.ok(first && second && first.id !== second.id, 'two recorded cuts');
    const view = JSON.stringify((await runtime.monitor(chat.id)).entries);
    assert.ok(
      facts.every(({ code }) => !view.includes(code)),
      'none of the answers are still in the active model window',
    );
    for (const { topic, code } of facts) {
      await h.say(`Recall the case file for ${topic}.`);
      const entries = (await runtime.monitor(chat.id)).entries;
      const last = entries.findLastIndex((entry) => entry.kind === 'botroom.input');
      const response = entries.slice(last + 1).flatMap((entry) => entry.model ?? []);
      const toolResults = response.filter((message) => message.role === 'toolResult');
      assert.deepEqual(
        toolResults.map((message) => message.toolName),
        ['journal_search', 'journal_read'],
        `${topic}: ${JSON.stringify(response.map((message) => [message.role, message.toolName, message.errorMessage]))}`,
      );
      assert.equal(
        messageText(response.findLast((message) => message.role === 'assistant')),
        `Recalled: ${code}`,
        topic,
      );
    }
  },
);
