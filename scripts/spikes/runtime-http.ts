import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import { HTTPException } from 'hono/http-exception';
import { SubmitMessage, messageSchema } from '../../contracts/schemas/chat.ts';

export function createHttpSpike(origin: string): Hono {
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'");
    c.header('Cache-Control', 'no-store');
    if (
      (c.req.header('Origin') && c.req.header('Origin') !== origin) ||
      c.req.header('Sec-Fetch-Site') === 'cross-site'
    )
      return c.json({ error: 'Cross-origin request rejected.' }, 403);
    if (c.req.header('Cookie') !== 'spike=session')
      return c.json({ error: 'Sign in to Botroom to continue.' }, 401);
    await next();
  });
  app.use('/spike/json', bodyLimit({ maxSize: 65_536 }));
  app.post('/spike/json', async (c) => {
    if (!c.req.header('Content-Type')?.startsWith('application/json'))
      return c.json({ error: 'Expected application/json.' }, 415);
    let value: unknown;
    try {
      value = await c.req.json();
    } catch {
      return c.json({ error: 'Request body must be JSON.' }, 400);
    }
    const parsed = SubmitMessage.safeParse(value);
    if (!parsed.success) return c.json({ error: 'Invalid message.' }, 400);
    return c.json(parsed.data, 202);
  });
  app.use('/spike/bytes', bodyLimit({ maxSize: 4096 }));
  app.post('/spike/bytes', async (c) =>
    c.body(await c.req.arrayBuffer(), 200, { 'Content-Type': 'application/octet-stream' }),
  );
  app.get('/spike/events', (c) =>
    streamSSE(c, async (stream) => {
      await stream.writeSSE({ event: 'ready', data: 'observation only' });
      await new Promise<void>((resolve) => stream.onAbort(resolve));
    }),
  );
  app.get('/spike/stream-failure', (c) =>
    streamSSE(c, async (stream) => {
      try {
        await stream.writeSSE({ event: 'chunk', data: 'partial output' });
        throw new Error('synthetic upstream failure');
      } catch {
        await stream.writeSSE({
          event: 'error',
          data: 'Output stopped; recover the original operation.',
        });
      }
    }),
  );
  app.get('/spike/cookies', (c) => {
    c.header('Set-Cookie', 'one=1; HttpOnly; SameSite=Strict', { append: true });
    c.header('Set-Cookie', 'two=2; HttpOnly; SameSite=Strict', { append: true });
    return c.json({ ok: true });
  });
  app.get('/spike/schema', (c) => c.json(messageSchema()));
  app.onError((error, c) =>
    error instanceof HTTPException
      ? error.getResponse()
      : c.json({ error: 'Request failed.' }, 500),
  );
  return app;
}

export function spikeOpenApi() {
  return {
    openapi: '3.1.0',
    info: { title: 'Botroom F1 experiment (not a released API)', version: '0.0.0' },
    paths: {
      '/spike/json': {
        post: {
          operationId: 'chat.submit',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: messageSchema() } },
          },
          responses: { '202': { description: 'Validated experiment input' } },
        },
      },
    },
  };
}
