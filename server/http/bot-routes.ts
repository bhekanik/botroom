import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { ApplicationFailure } from '../access/index.ts';

import type { Environment, HttpRouteContext } from './route-context.ts';
export function registerBotRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, meta, principal, uniqueQuery, noQuery, jsonBody } = ctx;
  const bots = () => {
    const {
      listBots,
      readBot,
      suggestBot,
      createBot,
      renameBot,
      releaseName,
      readMentions,
      applyMentions,
      setFace,
      deleteBot,
      clearConversation,
      exportBot,
      shareBot,
    } = application;
    if (
      !listBots ||
      !readBot ||
      !suggestBot ||
      !createBot ||
      !renameBot ||
      !releaseName ||
      !readMentions ||
      !applyMentions ||
      !setFace ||
      !deleteBot ||
      !clearConversation ||
      !exportBot ||
      !shareBot
    )
      throw new ApplicationFailure('unavailable', 'Bots are unavailable.');
    return {
      listBots,
      readBot,
      suggestBot,
      createBot,
      renameBot,
      releaseName,
      readMentions,
      applyMentions,
      setFace,
      deleteBot,
      clearConversation,
      exportBot,
      shareBot,
    };
  };
  app.get('/api/v1/bots', async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    return c.json({
      data: await ops.listBots(principal(c.env.principal)),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/bots', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    return c.json(
      {
        data: await ops.createBot(principal(c.env.principal), await jsonBody(c)),
        meta: meta(c.get('requestId')),
      },
      201,
    );
  });
  app.post('/api/v1/bots/suggest', bodyLimit({ maxSize: 16384 }), async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    return c.json({
      data: await ops.suggestBot(principal(c.env.principal), await jsonBody(c)),
      meta: meta(c.get('requestId')),
    });
  });
  app.get('/api/v1/bots/:botId', async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    return c.json({
      data: await ops.readBot(principal(c.env.principal), c.req.param('botId')),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/bots/:botId/rename', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    return c.json({
      data: await ops.renameBot(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/bots/:botId/names/release', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    return c.json({
      data: await ops.releaseName(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
      meta: meta(c.get('requestId')),
    });
  });
  app.get('/api/v1/bots/:botId/mentions', async (c) => {
    const ops = bots();
    return c.json({
      data: await ops.readMentions(
        principal(c.env.principal),
        c.req.param('botId'),
        uniqueQuery(c.req.url, ['name']),
      ),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/bots/:botId/mentions/apply', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    return c.json({
      data: await ops.applyMentions(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/bots/:botId/face', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    return c.json({
      data: await ops.setFace(principal(c.env.principal), c.req.param('botId'), await jsonBody(c)),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/bots/:botId/delete', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    return c.json({
      data: await ops.deleteBot(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/bots/:botId/conversation/clear', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    return c.json({
      data: await ops.clearConversation(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
      meta: meta(c.get('requestId')),
    });
  });
  app.get('/api/v1/bots/:botId/export', async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    const copy = await ops.exportBot(principal(c.env.principal), c.req.param('botId'));
    return new Response(copy.markdown, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(copy.markdown)),
        'Content-Disposition': `attachment; filename="${copy.filename}"; filename*=UTF-8''${encodeURIComponent(copy.filename)}`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });
  app.post('/api/v1/bots/:botId/share', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = bots();
    noQuery(c.req.url);
    return c.json({
      data: await ops.shareBot(principal(c.env.principal), c.req.param('botId'), await jsonBody(c)),
      meta: meta(c.get('requestId')),
    });
  });
}
