import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { envelope, heartbeats as contract } from '../../contracts/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { HeartbeatApplication } from '../application/index.ts';
import { botIdParameter, operationBuilder, queryParameter } from './openapi-operation.ts';
import type { Environment, HttpRouteContext } from './route-context.ts';

export const HEARTBEAT_OUTPUTS = {
  BotHeartbeat: contract.BotHeartbeat,
  HeartbeatRun: contract.HeartbeatRun,
  QuietHours: contract.QuietHours,
  BotHeartbeatDetails: contract.BotHeartbeatDetails,
  BotHeartbeatSaved: contract.BotHeartbeatSaved,
  BotHeartbeatRan: contract.BotHeartbeatRan,
  HeartbeatRuns: contract.HeartbeatRuns,
};

export const HEARTBEAT_INPUTS = {
  BotHeartbeatPause: contract.BotHeartbeatPause,
  BotHeartbeatRunNow: contract.BotHeartbeatRunNow,
  BotQuietHoursSet: contract.BotQuietHoursSet,
  QuietHoursSet: contract.QuietHoursSet,
};

export const HEARTBEAT_ENVELOPES = Object.fromEntries(
  Object.entries(HEARTBEAT_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);

export function heartbeatPaths(json: (name: string) => unknown) {
  const operation = operationBuilder(json);
  const parameters = [botIdParameter];
  const refusals = ['400', '401', '403', '404'];
  return {
    '/api/v1/bots/{botId}/heartbeat': {
      get: operation(
        'heartbeat.read',
        "One bot's rhythm, agenda, quiet hours and recent checks",
        'BotHeartbeatDetails',
        { parameters, refusals },
      ),
    },
    '/api/v1/bots/{botId}/heartbeat/pause': {
      post: operation(
        'heartbeat.pause',
        "Pause or resume one bot's own checks",
        'BotHeartbeatSaved',
        { parameters, body: 'BotHeartbeatPause', refusals },
      ),
    },
    '/api/v1/bots/{botId}/heartbeat/run': {
      post: operation(
        'heartbeat.run',
        'Run one check now, outside the bot rhythm and quiet hours',
        'BotHeartbeatRan',
        { parameters, body: 'BotHeartbeatRunNow', refusals },
      ),
    },
    '/api/v1/bots/{botId}/heartbeat/quiet-hours': {
      post: operation(
        'heartbeat.quiet_hours',
        'Replace the extra quiet hours you set for one bot',
        'BotHeartbeatSaved',
        { parameters, body: 'BotQuietHoursSet', refusals: [...refusals, '409'] },
      ),
    },
    '/api/v1/heartbeats/runs': {
      get: operation(
        'heartbeat.runs',
        'Recent checks and current rhythm for every bot you own',
        'HeartbeatRuns',
        { parameters: [queryParameter('botId')], refusals },
      ),
    },
    '/api/v1/settings/quiet-hours': {
      get: operation('quiet_hours.read', 'The quiet hours every bot obeys', 'QuietHours', {
        refusals: ['401', '403'],
      }),
      post: operation(
        'quiet_hours.update',
        'Replace the quiet hours every bot obeys',
        'QuietHours',
        { body: 'QuietHoursSet', refusals: ['400', '401', '403'] },
      ),
    },
  };
}

export function registerHeartbeatRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, principal, noQuery, uniqueQuery, jsonBody, reply } = ctx;
  const heartbeats = () => {
    if (!application.readBotHeartbeat || !application.setWorkspaceQuietHours) {
      throw new ApplicationFailure('unavailable', 'Heartbeats are unavailable.');
    }
    return application as typeof application & Required<HeartbeatApplication>;
  };

  app.get('/api/v1/bots/:botId/heartbeat', async (c) => {
    const ops = heartbeats();
    noQuery(c.req.url);
    return reply(c, await ops.readBotHeartbeat(principal(c.env.principal), c.req.param('botId')));
  });

  app.post('/api/v1/bots/:botId/heartbeat/pause', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = heartbeats();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.pauseBotHeartbeat(
        principal(c.env.principal),
        c.req.param('botId'),
        await jsonBody(c),
      ),
    );
  });

  app.post('/api/v1/bots/:botId/heartbeat/run', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = heartbeats();
    noQuery(c.req.url);
    return reply(c, await ops.runBotHeartbeatNow(principal(c.env.principal), c.req.param('botId')));
  });

  app.post(
    '/api/v1/bots/:botId/heartbeat/quiet-hours',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = heartbeats();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.setBotHeartbeatQuietHours(
          principal(c.env.principal),
          c.req.param('botId'),
          await jsonBody(c),
        ),
      );
    },
  );

  app.get('/api/v1/heartbeats/runs', async (c) => {
    const ops = heartbeats();
    const query = uniqueQuery(c.req.url, ['botId']);
    return reply(c, await ops.listHeartbeatRuns(principal(c.env.principal), query.botId ?? null));
  });

  app.get('/api/v1/settings/quiet-hours', async (c) => {
    const ops = heartbeats();
    noQuery(c.req.url);
    return reply(c, await ops.readWorkspaceQuietHours(principal(c.env.principal)));
  });

  app.post('/api/v1/settings/quiet-hours', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = heartbeats();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.setWorkspaceQuietHours(principal(c.env.principal), await jsonBody(c)),
    );
  });
}
