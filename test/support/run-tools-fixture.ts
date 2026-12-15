import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { TestContext } from 'node:test';
import type {
  AssistantMessage,
  JsonObject,
  Message,
  ToolResultMessage,
  Usage,
} from '@earendil-works/pi-ai';

import type { Runtime, RuntimeOptions } from '../../server/runtime/compose.ts';
import { fake } from './fake.ts';

export type ScriptedCall = [name: string, args: JsonObject];
type RunToolsOptions = RuntimeOptions & {
  account?: string;
  onRuntime?: (opened: {
    runtime: Runtime;
    chat: Awaited<ReturnType<Runtime['createChat']>>;
  }) => unknown;
};

const usage: Usage = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function scripted(calls: readonly ScriptedCall[], seen: Message[][]) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    seen.push(context.messages);
    const first = seen.length === 1;
    const content: AssistantMessage['content'] = first
      ? calls.map(([name, args]) => ({ type: 'toolCall', id: randomUUID(), name, arguments: args }))
      : [{ type: 'text', text: 'Done.' }];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content,
      stopReason: first ? 'toolUse' : 'stop',
      timestamp: Date.now(),
      usage,
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return models;
}

export async function runTools(
  t: TestContext,
  calls: readonly ScriptedCall[],
  { account = 'owner', onRuntime = () => {}, ...options }: RunToolsOptions = {},
) {
  const seen: Message[][] = [];
  const dir = await mkdtemp(join(tmpdir(), 'botroom-everyday-'));
  const runtime = await createRuntime(dir, {
    models: scripted(calls, seen),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted', input: ['text'] }],
    ...options,
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Helper', instructions: 'Helps.' }, account);
  const chat = await runtime.createChat(bot.id, '', null, account);
  await onRuntime({ runtime, chat });
  await (
    await runtime.submit(chat.id, 'Please work it out.', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account,
    })
  ).wait(ctx);
  const results = (seen[1] ?? []).filter((m): m is ToolResultMessage => m.role === 'toolResult');
  const body = (r: ToolResultMessage) =>
    r.content
      .map((c) => (c as { text?: string }).text)
      .join('')
      .replace(/\n?\[Now: [^\]]*\]$/, '')
      .replace(/^<tool_result[^>]*>\n/, '')
      .replace(/\n<\/tool_result>[\s\S]*$/, '');
  return {
    runtime,
    results,
    parsed: results.map((r): unknown => {
      try {
        return JSON.parse(body(r));
      } catch {
        return body(r);
      }
    }),
  };
}
