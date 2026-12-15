import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import type { AssistantMessage } from '@earendil-works/pi-ai';

export function scriptedConversationModels({ onDispatch = () => {} } = {}) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, request, options) => {
    onDispatch();
    const stream = createAssistantMessageEventStream();
    const text = JSON.stringify(request.messages.at(-1)),
      shown = /pelican-[0-9a-f]{8}/.exec(JSON.stringify(request.messages))?.[0];
    const message = (reason: 'stop' | 'aborted'): AssistantMessage => ({
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content:
        reason === 'stop'
          ? [{ type: 'text', text: text.includes('codeword') && shown ? shown : 'Hello there.' }]
          : [],
      stopReason: reason,
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    });
    const end = (reason: 'stop' | 'aborted') => {
      stream.push(
        reason === 'stop'
          ? { type: 'done', reason, message: message(reason) }
          : { type: 'error', reason, error: message(reason) },
      );
      stream.end(message(reason));
    };
    if (text.includes('Count from'))
      options!.signal!.addEventListener('abort', () => end('aborted'), { once: true });
    else queueMicrotask(() => end('stop'));
    return stream;
  };
  return models;
}
