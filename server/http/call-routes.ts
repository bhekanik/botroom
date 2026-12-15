import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { ApplicationFailure } from '../access/index.ts';
import type { CallsApplication } from '../application/index.ts';
import type { Application, Environment, HttpRouteContext } from './route-context.ts';

export function registerCallRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, principal, noQuery, jsonBody, reply } = ctx;
  const ops = () => {
    if (
      !application.readActiveCall ||
      !application.readCall ||
      !application.startCall ||
      !application.ringingCall ||
      !application.answerCall ||
      !application.declineCall ||
      !application.unansweredCall ||
      !application.endCall ||
      !application.updateAccountCalls ||
      !application.updateBotCalls ||
      !application.listBotCalls ||
      !application.updateBotVoice
    )
      throw new ApplicationFailure('unavailable', 'Calls are unavailable.');
    return application as Application & Required<CallsApplication>;
  };

  app.get('/api/v1/calls/active', async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().readActiveCall(principal(c.env.principal)));
  });

  app.get('/api/v1/calls/:callId', async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().readCall(principal(c.env.principal), c.req.param('callId')));
  });

  app.post('/api/v1/calls/start', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().startCall(principal(c.env.principal), await jsonBody(c)), 201);
  });

  app.post('/api/v1/calls/:callId/ringing', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().ringingCall(principal(c.env.principal), c.req.param('callId'), await jsonBody(c)),
    );
  });

  app.post('/api/v1/calls/:callId/answer', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().answerCall(principal(c.env.principal), c.req.param('callId'), await jsonBody(c)),
    );
  });

  app.post('/api/v1/calls/:callId/decline', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().declineCall(principal(c.env.principal), c.req.param('callId'), await jsonBody(c)),
    );
  });

  app.post('/api/v1/calls/:callId/unanswered', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().unansweredCall(
        principal(c.env.principal),
        c.req.param('callId'),
        await jsonBody(c),
      ),
    );
  });

  app.post('/api/v1/calls/:callId/end', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().endCall(principal(c.env.principal), c.req.param('callId'), await jsonBody(c)),
    );
  });

  app.post('/api/v1/account/calls', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().updateAccountCalls(principal(c.env.principal), await jsonBody(c)));
  });

  app.get('/api/v1/bots/:botId/calls', async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().listBotCalls(principal(c.env.principal), c.req.param('botId')));
  });

  app.post('/api/v1/bots/:botId/calls', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().updateBotCalls(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
    );
  });

  app.post('/api/v1/bots/:botId/voice', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().updateBotVoice(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
    );
  });
}
