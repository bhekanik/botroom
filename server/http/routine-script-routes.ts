import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { envelope, routineScripts as contract } from '../../contracts/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { RoutineScriptsApplication } from '../application/index.ts';
import { botIdParameter, operationBuilder, pathParameter } from './openapi-operation.ts';
import type { Environment, HttpRouteContext } from './route-context.ts';

export const ROUTINE_SCRIPT_OUTPUTS = {
  RoutineScriptSummary: contract.RoutineScriptSummary,
  RoutineScriptRecord: contract.RoutineScriptRecord,
  BotRoutineScripts: contract.BotRoutineScripts,
  BotRoutineScriptDetail: contract.BotRoutineScriptDetail,
  BotRoutineScriptDeleted: contract.BotRoutineScriptDeleted,
};

export const ROUTINE_SCRIPT_INPUTS = {
  BotRoutineScriptAction: contract.BotRoutineScriptAction,
};

export const ROUTINE_SCRIPT_ENVELOPES = Object.fromEntries(
  Object.entries(ROUTINE_SCRIPT_OUTPUTS).map(([name, schema]) => [
    `${name}Envelope`,
    envelope(schema),
  ]),
);

export function routineScriptPaths(json: (name: string) => unknown) {
  const operation = operationBuilder(json);
  const botOnly = [botIdParameter];
  const withName = [botIdParameter, pathParameter('name')];
  const refusals = ['400', '401', '403', '404'];
  return {
    '/api/v1/bots/{botId}/routine-scripts': {
      get: operation(
        'routine_scripts.list',
        "List one bot's saved code-mode routine scripts for this account",
        'BotRoutineScripts',
        { parameters: botOnly, refusals },
      ),
    },
    '/api/v1/bots/{botId}/routine-scripts/{name}': {
      get: operation(
        'routine_scripts.read',
        "Inspect one saved routine script's code, state cursor, and run history",
        'BotRoutineScriptDetail',
        { parameters: withName, refusals },
      ),
    },
    '/api/v1/bots/{botId}/routine-scripts/{name}/delete': {
      post: operation(
        'routine_scripts.delete',
        "Delete one saved routine script from this bot's account scope",
        'BotRoutineScriptDeleted',
        { parameters: withName, body: 'BotRoutineScriptAction', refusals },
      ),
    },
    '/api/v1/bots/{botId}/routine-scripts/{name}/reset-state': {
      post: operation(
        'routine_scripts.reset_state',
        "Clear one saved routine script's persisted state cursor",
        'BotRoutineScriptDetail',
        { parameters: withName, body: 'BotRoutineScriptAction', refusals },
      ),
    },
  };
}

export function registerRoutineScriptRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, principal, noQuery, reply } = ctx;
  const scripts = () => {
    if (!application.listBotRoutineScripts || !application.readBotRoutineScript) {
      throw new ApplicationFailure('unavailable', 'Routine scripts are unavailable.');
    }
    return application as typeof application & Required<RoutineScriptsApplication>;
  };

  app.get('/api/v1/bots/:botId/routine-scripts', async (c) => {
    const ops = scripts();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.listBotRoutineScripts(principal(c.env.principal), c.req.param('botId')),
    );
  });

  app.get('/api/v1/bots/:botId/routine-scripts/:name', async (c) => {
    const ops = scripts();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.readBotRoutineScript(
        principal(c.env.principal),
        c.req.param('botId'),
        c.req.param('name'),
      ),
    );
  });

  app.post(
    '/api/v1/bots/:botId/routine-scripts/:name/delete',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = scripts();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.deleteBotRoutineScript(
          principal(c.env.principal),
          c.req.param('botId'),
          c.req.param('name'),
        ),
      );
    },
  );

  app.post(
    '/api/v1/bots/:botId/routine-scripts/:name/reset-state',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = scripts();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.resetBotRoutineScriptState(
          principal(c.env.principal),
          c.req.param('botId'),
          c.req.param('name'),
        ),
      );
    },
  );
}
