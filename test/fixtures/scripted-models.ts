import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import type { AssistantMessage, TextContent } from '@earendil-works/pi-ai';
import { untimed } from './untimed.ts';

export const MODEL_CHOICES = [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }];

export type ScriptedStep = { text?: string; hold?: boolean };

export function scriptedModels(
  behaviour: (input: string, system: string) => ScriptedStep | null | undefined | void,
) {
  const models = createModels();
  models.setProvider(openaiProvider());
  const calls: string[] = [];
  models.streamSimple = (model, context, options) => {
    context = { ...context, messages: untimed(context.messages) };
    const raw = context.messages[context.messages.findLastIndex((m) => m.role === 'user')]?.content;
    const input =
      typeof raw === 'string'
        ? raw
        : (raw || [])
            .filter((c): c is TextContent => c.type === 'text')
            .map((c) => c.text)
            .join('\n');
    const step = behaviour(input, context.systemPrompt || '') || { text: 'ok' };
    calls.push(input);
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: step.text ?? 'ok' }],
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
      stream.push({ type: 'start', partial: { ...message, content: [] } });
      if (step.hold) {
        options?.signal?.addEventListener(
          'abort',
          () => {
            const aborted: AssistantMessage = {
              ...message,
              content: [],
              stopReason: 'aborted',
              errorMessage: 'aborted',
            };
            stream.push({ type: 'error', reason: 'aborted', error: aborted });
            stream.end(aborted);
          },
          { once: true },
        );
      } else {
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      }
    });
    return stream;
  };
  return { models, calls };
}
