import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../server/runtime/index.ts';
import { createHttpServer } from '../server/entry/index.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { AddressInfo } from 'node:net';

const directory = await mkdtemp(join(tmpdir(), 'botroom-task-browser-'));
const models = createModels();
models.setProvider(openaiProvider());
models.streamSimple = (model, context) => {
  const index = context.messages.findLastIndex((m) => m.role === 'user');
  const results = context.messages.slice(index + 1).filter((m) => m.role === 'toolResult');
  const slow = JSON.stringify(context.messages[index]?.content).includes('slow');
  const next = slow
    ? null
    : (
        [
          ['app_status', {}],
          [
            'propose_schedule',
            { prompt: 'Remind me to brush my teeth', type: 'daily', time: '08:00' },
          ],
        ] as [string, JsonObject][]
      )[results.length];
  const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
    role: 'assistant',
    api: model.api,
    provider: model.provider,
    model: model.id,
    content: next
      ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
      : [
          {
            type: 'text',
            text: 'Review the schedule card below. It is not active until you approve it. This fixture delivers replies inside Botroom only.',
          },
        ],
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
    stream.push({ type: 'start', partial: slow ? { ...message, content: [] } : message });
    const finish = () => {
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    };
    if (slow) setTimeout(finish, 15000);
    else finish();
  });
  return stream;
};
const runtime = await createRuntime(directory, {
  models,
  modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted fixture only' }],
  cloudConfig: { enabled: false, allowedBots: [] },
});
const bot = runtime.createBot({
  name: 'Task fixture',
  instructions: 'Only disposable scheduling proof.',
});
const chat = await runtime.createChat(bot.id);
const server = createHttpServer(runtime);
server.listen(Number(process.env.PORT || 0), '127.0.0.1');
await once(server, 'listening');
console.log(
  JSON.stringify({
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    directory,
    chatId: chat.id,
    botId: bot.id,
    pid: process.pid,
    scripted: true,
  }),
);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await runtime.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    void stop();
  });
const timer = setTimeout(() => {
  void stop();
}, 10 * 60_000);
timer.unref();
