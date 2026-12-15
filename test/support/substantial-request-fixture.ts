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
import type { AssistantMessage, JsonObject, Message } from '@earendil-works/pi-ai';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

const MODEL = { provider: 'openai', id: 'gpt-4.1', name: 'Fixture' };
export const textOf = (
  message: { content?: string | { type: string; text?: string }[] | null } | undefined,
): string => {
  const content = message?.content ?? '';
  return Array.isArray(content)
    ? content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n')
    : content;
};
export async function until(
  read: () => boolean | object | null | undefined,
  label: string,
): Promise<void> {
  for (let i = 0; i < 1000; i++) {
    if (await read()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${label}.`);
}
export type Step = { text: string } | { tool: string; args: JsonObject };
const cleanups = new WeakMap<
  TestContext,
  { close: (() => Promise<void>)[]; directories: Set<string> }
>();
export async function preparedRuntime(
  t: TestContext,
  main: (messages: Message[]) => Step,
  options: RuntimeOptions = {},
  existing?: string,
) {
  const directory = existing ?? (await mkdtemp(join(tmpdir(), 'botroom-substantial-')));
  const calls: { kind: string; messages: Message[] }[] = [];
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    const kind = context.systemPrompt?.startsWith('Prepare an execution brief')
      ? 'understanding'
      : 'conversation';
    calls.push({ kind, messages: structuredClone(context.messages) });
    const simple = JSON.stringify(context.messages).includes('What is 2 + 2?');
    const step: Step =
      kind === 'understanding'
        ? {
            tool: 'understand_request',
            args: {
              understanding: simple
                ? 'Answer the arithmetic question.'
                : 'Inspect the readings and report the total.',
              requests: [
                simple ? 'What is 2 + 2?' : 'Inspect the readings and report their total.',
              ],
              classification: simple ? 'simple' : 'standard',
              answerLength: simple ? 'short' : 'standard',
              constraints: [],
              assumptions: [],
              uncertainties: [],
              steps: [],
              contextUsed: [],
              successCriteria: [simple ? 'Answer 4.' : 'Report the checked total of 19 and 23.'],
              assessment: {
                complexity: 'low',
                intelligence: 'standard',
                executionPriority: 'speed',
              },
            },
          }
        : main(context.messages);
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
      stopReason: 'tool' in step ? 'toolUse' : 'stop',
      content:
        'tool' in step
          ? [{ type: 'toolCall', id: randomUUID(), name: step.tool, arguments: step.args }]
          : [{ type: 'text', text: step.text }],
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
      stream.push({ type: 'done', reason: 'tool' in step ? 'toolUse' : 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  const runtime = await createRuntime(directory, {
    subscriptionAccount: () => ({ models, choices: () => [MODEL] }),
    keySecret: 'test-secret-that-is-long-enough-1234',
    prepareRequests: true,
    acknowledgements: { enabled: false },
    ...options,
  });
  await runtime.subscriptions.load('owner');
  if (!existing)
    runtime.backgroundModels.set(
      'owner',
      'understanding',
      { provider: MODEL.provider, model: MODEL.id },
      { expectedRevision: 0 },
    );
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await runtime.close();
  };
  let cleanup = cleanups.get(t);
  if (!cleanup) {
    cleanup = { close: [], directories: new Set() };
    cleanups.set(t, cleanup);
    const owned = cleanup;
    t.after(async () => {
      for (const stop of owned.close.toReversed()) await stop();
      for (const path of owned.directories) await rm(path, { recursive: true, force: true });
    });
  }
  cleanup.close.push(close);
  if (!existing) cleanup.directories.add(directory);
  const ask = (chatId: string, content: string) =>
    runtime.submit(chatId, content, randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    });
  return { runtime, directory, calls, close, ask, ctx };
}

export function finishTotal(messages: Message[]): Step {
  const input = textOf(messages.findLast((message) => message.role === 'user'));
  if (input.includes('What is 2 + 2?')) return { text: '4.' };
  if (!input.includes('automatic continuation')) return { text: 'I will inspect the readings.' };
  const last = messages.at(-1);
  if (last?.role === 'toolResult' && last.toolName === 'run_outcome')
    return { text: 'The checked total is 42.' };
  if (last?.role === 'toolResult' && last.toolName === 'calculate')
    return {
      tool: 'run_outcome',
      args: { outcome: 'done', reason: 'The readings were checked.', evidence: textOf(last) },
    };
  return { tool: 'calculate', args: { expression: '19 + 23' } };
}
