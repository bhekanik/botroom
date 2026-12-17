import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type ChatBody = { model?: string; messages?: unknown[]; [field: string]: unknown };
export type Reply =
  | { text: string; toolCall?: undefined }
  | { toolCall: { name: string; arguments: unknown }; text?: undefined };

export const KEY = 'sk-gateway-test-key-1234';
export const MODELS = [
  'openrouter/x-ai/grok-4.7',
  'openrouter/google/gemini-3-flash',
  'ollama/qwen3:8b',
  'gpt-6-sol',
  'gpt-6-luna',
];

export async function fakeOpenAICompatible({
  models = MODELS,
  reply = (body: ChatBody): Reply => ({ text: `Hello from ${body.model}.` }),
  listModels = true,
} = {}) {
  const state = {
    models,
    reply,
    calls: [] as { method: string | undefined; path: string }[],
    requests: [] as (ChatBody & { authorization: string | undefined })[],
  };
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    const path = new URL(req.url!, 'http://x').pathname;
    state.calls.push({ method: req.method, path });
    if (req.headers.authorization !== `Bearer ${KEY}`)
      return json(res, 401, { error: { message: 'bad key' } });
    if (req.method === 'GET' && path === '/v1/models')
      return listModels
        ? json(res, 200, {
            object: 'list',
            data: state.models.map((id) => ({ id, object: 'model' })),
          })
        : json(res, 404, { error: 'not found' });
    if (req.method === 'POST' && path === '/v1/chat/completions') {
      const body: ChatBody = JSON.parse(raw || '{}');
      state.requests.push({ ...body, authorization: req.headers.authorization });
      const answer = state.reply(body);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const chunk = (delta: object, finish: string | null = null) =>
        `data: ${JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      res.write(chunk({ role: 'assistant', content: '' }));
      if (answer.toolCall) {
        res.write(
          chunk({
            tool_calls: [
              {
                index: 0,
                id: 'call_1',
                type: 'function',
                function: {
                  name: answer.toolCall.name,
                  arguments: JSON.stringify(answer.toolCall.arguments),
                },
              },
            ],
          }),
        );
        res.write(chunk({}, 'tool_calls'));
      } else {
        for (const word of answer.text.split(/(?<= )/)) res.write(chunk({ content: word }));
        res.write(chunk({}, 'stop'));
      }
      res.write(
        `data: ${JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [], usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 } })}\n\n`,
      );
      return res.end('data: [DONE]\n\n');
    }
    json(res, 404, { error: 'not found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    state,
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}
