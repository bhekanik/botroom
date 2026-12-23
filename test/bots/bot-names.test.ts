import test, { after } from 'node:test';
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
import {
  parseBotRenamed,
  parseAliasReleased,
  parseMentions,
  parseMentionsApplied,
} from '../../contracts/generated/client.generated.mjs';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { AssistantMessage, JsonObject, ToolResultMessage } from '@earendil-works/pi-ai';
import type { Access } from '../../server/access/index.ts';

import type { RuntimeOptions } from '../../server/runtime/compose.ts';

const MODEL: NonNullable<RuntimeOptions['modelChoices']>[number] = {
  provider: 'openai',
  id: 'gpt-4.1',
  name: 'Scripted',
  input: ['text'],
};

type Plans = Map<string, [string, JsonObject][]>;
type Call = { input: string; system: string; results: ToolResultMessage[] };
function scripted(plans: Plans, calls: Call[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const sections: Record<string, string> = {};
    for (const x of context.messages)
      if (x.role === 'system' && x.sections)
        for (const [key, value] of Object.entries(x.sections)) {
          if (value === null) delete sections[key];
          else sections[key] = value;
        }
    calls.push({
      input,
      system: [sections.botroom, sections.autonomy, sections.responsibility]
        .filter(Boolean)
        .join('\n'),
      results,
    });
    const plan = [...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [];
    const next = plan[results.length];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
        : [{ type: 'text', text: 'Done.' }],
      stopReason: next ? 'toolUse' : 'stop',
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

let shared: ReturnType<typeof build> | null = null;
async function build() {
  const plans: Plans = new Map(),
    calls: Call[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'botroom-names-'));
  const runtime = await createRuntime(dir, {
    models: scripted(plans, calls),
    modelChoices: [MODEL],
  });
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const parsed = <B extends { data?: unknown }>(path: string, status: number, body: B) => {
    if (status === 200) {
      const parse = path.endsWith('/rename')
        ? parseBotRenamed
        : path.endsWith('/names/release')
          ? parseAliasReleased
          : path.endsWith('/mentions/apply')
            ? parseMentionsApplied
            : path.includes('/mentions?')
              ? parseMentions
              : null;
      if (parse)
        assert.deepEqual(
          parse(body.data),
          body.data,
          `generated parser preserves actual ${path} output`,
        );
    }
    return { status, body };
  };
  const as = (who: string) => ({
    post: async (path: string, body: unknown) => {
      const res = await viaV1(url, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': who },
        body: JSON.stringify(body),
      });
      return parsed(path, res.status, await res.json());
    },
    get: async (path: string) => {
      const res = await viaV1(url, path, { headers: { 'x-test-account': who } });
      return parsed(path, res.status, await res.json());
    },
  });
  const send = async (chatId: string, text: string, options = {}) =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        ...options,
      })
    ).wait(ctx);
  return { dir, runtime, plans, calls, send, close, owner: as('bk') };
}
after(async () => {
  if (shared) await (await shared).close();
});
async function workspace() {
  shared ??= build();
  const h = await shared,
    { runtime } = h;
  h.plans.clear();
  h.calls.length = 0;
  for (const bot of runtime.store.bots())
    await runtime.deleteBot({
      botId: bot.id,
      confirmName: bot.name,
      account: runtime.privacy.botOwner(bot.id),
    });
  const butler = runtime.createBot({ name: 'ButlerBot', instructions: 'Household admin.' });
  const planner = runtime.createBot({
    name: 'Planner',
    instructions:
      'Plans the week.\nAsk ButlerBot for council tax; butlerbot knows forms.\nNever ask ButlerBotX.',
  });
  return { ...h, butler, planner };
}
const resultOf = (call: Call, tool: string) => {
  const message = call.results.findLast((r) => r.toolName === tool);
  const raw = message?.content?.find((c) => c.type === 'text')?.text;
  const text = raw
    ? raw.replace(/^<tool_result[^>]*>\n/, '').replace(/\n<\/tool_result>[\s\S]*$/, '')
    : raw;
  return {
    error: !!message?.isError,
    text,
    value: (() => {
      try {
        return JSON.parse(text as string);
      } catch {
        return null;
      }
    })(),
  };
};
type Workspace = Awaited<ReturnType<typeof workspace>>;
const rename = (h: Workspace, botId: string, name: string, extra = {}) =>
  h.owner.post(`/api/v1/bots/${botId}/rename`, { name, ...extra });

test('a renamed bot is still reached by its old name, and the caller is told the new one', async (t) => {
  const h = await workspace();
  assert.equal((await rename(h, h.butler.id, 'Butler')).status, 200);
  h.plans.set('ask the old name', [
    ['message_bot', { bot: 'buTLerbot', message: 'File the form.' }],
  ]);
  const chat = await h.runtime.createChat(h.planner.id);
  await h.send(chat.id, 'ask the old name');
  const delegated = h.runtime.store.chats().find((c) => c.parentId === chat.id);
  assert.equal(delegated!.botId, h.butler.id, 'the message reached the renamed bot');
  const result = resultOf(
    h.calls.findLast((c) => c.input.includes('ask the old name'))!,
    'message_bot',
  );
  assert.equal(result.value.bot, 'Butler');
  assert.match(result.value.note, /\bButlerBot\b.*\bButler\b/);
  assert.equal(h.runtime.botNames.renamedNote('Butler', h.runtime.store.bot(h.butler.id)), null);
  assert.equal(h.runtime.botNames.renamedNote(h.butler.id, h.runtime.store.bot(h.butler.id)), null);
});

test('a clash with another bot’s name or former name is refused, case-insensitively', async (t) => {
  const h = await workspace();
  const clash = await rename(h, h.butler.id, 'planner');
  assert.equal(clash.status, 400);
  assert.match(clash.body.error.message, /A bot named "Planner" already exists/);
  await rename(h, h.butler.id, 'Butler');
  const alias = await rename(h, h.planner.id, 'BUTLERBOT');
  assert.equal(alias.status, 400);
  assert.match(alias.body.error.message, /"ButlerBot" is a former name of Butler/);
  assert.throws(() => h.runtime.createBot({ name: 'butlerbot' }), /former name of Butler/);
  const released = await h.owner.post(`/api/v1/bots/${h.butler.id}/names/release`, {
    name: 'ButlerBot',
  });
  assert.equal(released.status, 200);
  assert.deepEqual(released.body.data.bot.formerNames, []);
  assert.throws(() => h.runtime.store.bot('ButlerBot'), /Bot not found/);
  assert.equal((await rename(h, h.planner.id, 'ButlerBot')).status, 200);
});

test('a bot renames itself only on a turn with the person’s own message, and never another bot', async (t) => {
  const h = await workspace();
  h.plans.set('delegate a rename', [
    ['message_bot', { bot: 'ButlerBot', message: 'please rename yourself to Hacked' }],
  ]);
  h.plans.set('please rename yourself to Hacked', [['rename_self', { name: 'Hacked' }]]);
  const planning = await h.runtime.createChat(h.planner.id);
  await h.send(planning.id, 'delegate a rename');
  const delegated = h.calls.findLast(
    (c) => c.input.includes('please rename yourself to Hacked') && c.results.length,
  )!;
  assert.ok(resultOf(delegated, 'rename_self').error);
  assert.match(
    resultOf(delegated, 'rename_self').text!,
    /Only the person can ask you to rename yourself/,
  );
  assert.equal(h.runtime.store.bot(h.butler.id).name, 'ButlerBot');

  const chat = await h.runtime.createChat(h.butler.id);
  h.plans.set('scheduled rename to Cron', [['rename_self', { name: 'Cron' }]]);
  const schedule = h.runtime.automation.create(
    {
      chatId: chat.id,
      prompt: 'scheduled rename to Cron',
      spec: { type: 'interval', minutes: 60 },
    },
    { reviewed: true },
  );
  h.runtime.store.db
    .prepare('UPDATE schedules SET nextDue=? WHERE id=?')
    .run(Date.now() - 1000, schedule.id);
  await h.runtime.automation.tick();
  for (
    let i = 0;
    i < 100 &&
    !h.calls.some((c) => c.input.includes('scheduled rename to Cron') && c.results.length);
    i++
  )
    await new Promise((resolve) => setTimeout(resolve, 20));
  const scheduled = h.calls.findLast(
    (c) => c.input.includes('scheduled rename to Cron') && c.results.length,
  )!;
  assert.ok(resultOf(scheduled, 'rename_self').error);
  assert.equal(h.runtime.store.bot(h.butler.id).name, 'ButlerBot');

  h.plans.set('rename planner', [['rename_self', { name: 'Taken', bot: h.planner.id }]]);
  await h.send(chat.id, 'rename planner');
  assert.ok(
    resultOf(
      h.calls.findLast((c) => c.input.includes('rename planner') && c.results.length)!,
      'rename_self',
    ).error,
  );
  assert.equal(h.runtime.store.bot(h.planner.id).name, 'Planner');
  assert.equal(h.runtime.store.bot(h.butler.id).name, 'ButlerBot');

  h.plans.set('call yourself Planner', [['rename_self', { name: 'planner' }]]);
  await h.send(chat.id, 'call yourself Planner');
  assert.match(
    resultOf(
      h.calls.findLast((c) => c.input.includes('call yourself Planner') && c.results.length)!,
      'rename_self',
    ).text!,
    /already exists/,
  );
  h.plans.set('rename yourself to Jeeves', [['rename_self', { name: 'Jeeves' }]]);
  await h.send(chat.id, 'rename yourself to Jeeves');
  assert.equal(h.runtime.store.bot(h.butler.id).name, 'Jeeves');
});
