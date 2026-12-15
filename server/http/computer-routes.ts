import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { ApplicationFailure } from '../access/index.ts';

import type { ComputerApplication } from '../application/index.ts';
import { computerViewDocument } from './computer-view-document.ts';

import type { Environment, HttpRouteContext } from './route-context.ts';
export function registerComputerRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, principal, uniqueQuery, noQuery, jsonBody, reply } = ctx;
  const computer = () => {
    if (!application.enrollComputer || !application.submitJob || !application.acquireBotComputer)
      throw new ApplicationFailure('unavailable', 'Computers are unavailable.');
    return application as typeof application & Required<ComputerApplication>;
  };
  app.post('/api/v1/computers/enrollments', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = computer();
    noQuery(c.req.url);
    return reply(c, await ops.enrollComputer(principal(c.env.principal), await jsonBody(c)), 201);
  });
  app.get('/api/v1/computers/enrollments/:enrollmentId', async (c) => {
    const ops = computer();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.readComputerEnrollment(principal(c.env.principal), c.req.param('enrollmentId')),
    );
  });
  app.post(
    '/api/v1/computers/:workerId/boundary-check',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = computer();
      noQuery(c.req.url);
      await jsonBody(c);
      return reply(
        c,
        await ops.checkComputerBoundary(principal(c.env.principal), c.req.param('workerId')),
      );
    },
  );
  app.post('/api/v1/computers/:workerId/revoke', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = computer();
    noQuery(c.req.url);
    await jsonBody(c);
    return reply(c, await ops.revokeComputer(principal(c.env.principal), c.req.param('workerId')));
  });
  app.post('/api/v1/computers/:workerId/access', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = computer();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.setComputerAccess(
        principal(c.env.principal),
        c.req.param('workerId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/computers/:workerId/tools', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = computer();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.setComputerTools(
        principal(c.env.principal),
        c.req.param('workerId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/computers/:workerId/tools/undo', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = computer();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.undoComputerTools(
        principal(c.env.principal),
        c.req.param('workerId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/chats/:chatId/jobs', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = computer();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.submitJob(principal(c.env.principal), c.req.param('chatId'), await jsonBody(c)),
      202,
    );
  });
  app.post('/api/v1/jobs/:jobId/cancel', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = computer();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.cancelJob(principal(c.env.principal), c.req.param('jobId'), await jsonBody(c)),
    );
  });
  app.get('/api/v1/jobs/:jobId/events', async (c) => {
    const ops = computer();
    return reply(
      c,
      await ops.readJobEvents(
        principal(c.env.principal),
        c.req.param('jobId'),
        uniqueQuery(c.req.url, ['after']),
      ),
    );
  });
  app.post(
    '/api/v1/chats/:chatId/native-sessions/reset',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = computer();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.resetNativeSession(
          principal(c.env.principal),
          c.req.param('chatId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post(
    '/api/v1/chats/:chatId/bot-computer/acquire',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = computer();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.acquireBotComputer(
          principal(c.env.principal),
          c.req.param('chatId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post(
    '/api/v1/chats/:chatId/bot-computer/actions',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = computer();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.actOnBotComputer(
          principal(c.env.principal),
          c.req.param('chatId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post(
    '/api/v1/chats/:chatId/bot-computer/release',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = computer();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.releaseBotComputer(
          principal(c.env.principal),
          c.req.param('chatId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post(
    '/api/v1/chats/:chatId/bot-computer/takeover',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = computer();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.takeOverBotComputer(
          principal(c.env.principal),
          c.req.param('chatId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post(
    '/api/v1/chats/:chatId/bot-computer/handback',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = computer();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.handBackBotComputer(
          principal(c.env.principal),
          c.req.param('chatId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post(
    '/api/v1/chats/:chatId/bot-computer/dismiss-takeover',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = computer();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.dismissTakeoverBotComputer(
          principal(c.env.principal),
          c.req.param('chatId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post('/api/v1/bots/:botId/computer/stop', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = computer();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.stopBotComputer(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
    );
  });
  app.get('/api/v1/bots/:botId/computer/actions', async (c) => {
    const ops = computer();
    return reply(
      c,
      await ops.readBotComputerActions(
        principal(c.env.principal),
        c.req.param('botId'),
        uniqueQuery(c.req.url, ['limit']),
      ),
    );
  });
  app.get('/api/v1/bots/:botId/computer/still', async (c) => {
    const ops = computer();
    noQuery(c.req.url);
    const still = await ops.readBotComputerStill(principal(c.env.principal), c.req.param('botId'));
    return new Response(new Uint8Array(still.bytes), {
      status: 200,
      headers: {
        'Content-Type': still.mimeType,
        'Content-Length': String(still.bytes.length),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    });
  });
  const viewAsset = async (c: Context<Environment>, asset: string) => {
    const ops = computer();
    noQuery(c.req.url);
    const viewer = principal(c.env.principal);
    const chatId = c.req.param('chatId') ?? '';
    if (asset === '' || asset === 'index.html' || asset === 'app')
      return computerViewDocument(
        await ops.readBotComputerViewDocument(viewer, chatId),
        asset === 'app' ? 'app' : 'frame',
      );
    const file = await ops.readBotComputerView(viewer, chatId, asset);
    return new Response(new Uint8Array(file.body), {
      status: file.status,
      headers: {
        'Content-Type': file.contentType,
        'Content-Length': String(file.body.length),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Frame-Options': 'SAMEORIGIN',
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    });
  };
  app.get('/api/v1/chats/:chatId/bot-computer/view/', (c) => viewAsset(c, ''));
  app.get('/api/v1/chats/:chatId/bot-computer/view/:asset', (c) =>
    viewAsset(c, c.req.param('asset')),
  );
  app.post('/api/v1/bots/:botId/computer/clear', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = computer();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.clearBotComputer(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
    );
  });
  app.post(
    '/api/v1/bots/:botId/computer/private-range',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = computer();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.setBotComputerPrivateRange(
          principal(c.env.principal),
          c.req.param('botId'),
          await jsonBody(c),
        ),
      );
    },
  );
}
