import type { DeviceApplication } from '../application/index.ts';

import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { ApplicationFailure } from '../access/index.ts';

import type { Environment, Application, HttpRouteContext } from './route-context.ts';
export function registerAttentionRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, meta, principal, uniqueQuery, noQuery, jsonBody, reply } = ctx;
  const attention = () => {
    const { readAttention, leaveReceipt, readThrough, markSeen, reportPresence } = application;
    if (!readAttention || !leaveReceipt || !readThrough || !markSeen || !reportPresence)
      throw new ApplicationFailure('unavailable', 'Attention is unavailable.');
    return { readAttention, leaveReceipt, readThrough, markSeen, reportPresence };
  };
  app.get('/api/v1/attention', async (c) => {
    const ops = attention();
    return c.json({
      data: await ops.readAttention(
        principal(c.env.principal),
        uniqueQuery(c.req.url, ['chat', 'window']),
      ),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/attention/receipts', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = attention();
    noQuery(c.req.url);
    return c.json({
      data: await ops.leaveReceipt(principal(c.env.principal), await jsonBody(c)),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/attention/read-through', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = attention();
    noQuery(c.req.url);
    return c.json({
      data: await ops.readThrough(principal(c.env.principal), await jsonBody(c)),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/attention/seen', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = attention();
    noQuery(c.req.url);
    return c.json({
      data: await ops.markSeen(principal(c.env.principal), await jsonBody(c)),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/attention/present', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = attention();
    noQuery(c.req.url);
    return c.json({
      data: await ops.reportPresence(principal(c.env.principal), await jsonBody(c)),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/bots/:botId/roster', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    if (!application.updateBotRoster)
      throw new ApplicationFailure('unavailable', 'Pin settings are unavailable.');
    return reply(
      c,
      await application.updateBotRoster(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/bots/:botId/notifications', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    if (!application.updateBotNotifications)
      throw new ApplicationFailure('unavailable', 'Notification settings are unavailable.');
    return reply(
      c,
      await application.updateBotNotifications(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
    );
  });
  const deviceOps = () => {
    if (
      !application.readDevices ||
      !application.registerDevice ||
      !application.removeDevice ||
      !application.testDevice ||
      !application.registerLiveActivity ||
      !application.endLiveActivity
    )
      throw new ApplicationFailure('unavailable', 'Notifications are not set up on this Botroom.');
    return application as Application & Required<DeviceApplication>;
  };
  app.get('/api/v1/devices', async (c) => {
    noQuery(c.req.url);
    return reply(c, await deviceOps().readDevices(principal(c.env.principal)));
  });
  app.post('/api/v1/devices', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    const result = await deviceOps().registerDevice(principal(c.env.principal), await jsonBody(c));
    return reply(c, result.data, result.created ? 201 : 200);
  });
  app.post('/api/v1/devices/remove', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(c, await deviceOps().removeDevice(principal(c.env.principal), await jsonBody(c)));
  });
  app.post('/api/v1/devices/test', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(c, await deviceOps().testDevice(principal(c.env.principal), await jsonBody(c)));
  });
  app.post('/api/v1/live-activities', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await deviceOps().registerLiveActivity(principal(c.env.principal), await jsonBody(c)),
    );
  });
  app.post('/api/v1/live-activities/end', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await deviceOps().endLiveActivity(principal(c.env.principal), await jsonBody(c)),
    );
  });
  const push = () => {
    const { readPush, subscribePush, unsubscribePush, testPush } = application;
    if (!readPush || !subscribePush || !unsubscribePush || !testPush)
      throw new ApplicationFailure('unavailable', 'Notifications are unavailable.');
    return { readPush, subscribePush, unsubscribePush, testPush };
  };
  app.get('/api/v1/push', async (c) => {
    const ops = push();
    noQuery(c.req.url);
    return c.json({
      data: await ops.readPush(principal(c.env.principal)),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/push/subscriptions', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = push();
    noQuery(c.req.url);
    return c.json({
      data: await ops.subscribePush(
        principal(c.env.principal),
        await jsonBody(c),
        c.req.header('user-agent') ?? '',
      ),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/push/subscriptions/remove', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = push();
    noQuery(c.req.url);
    return c.json({
      data: await ops.unsubscribePush(principal(c.env.principal), await jsonBody(c)),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/push/test', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = push();
    noQuery(c.req.url);
    return c.json({
      data: await ops.testPush(principal(c.env.principal), await jsonBody(c)),
      meta: meta(c.get('requestId')),
    });
  });
}
