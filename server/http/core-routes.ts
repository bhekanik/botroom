import {
  calls,
  devices,
  heartbeats,
  routineScripts,
  meetings,
  people,
  outboundPhone,
} from '../../contracts/index.ts';

import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import {
  CONTRACT_VERSION,
  SUBMIT_MESSAGE_LIMITS,
  MEMORY_OPERATIONS,
  SCHEDULE_OPERATIONS,
  DREAM_OPERATIONS,
  COMPUTER_OPERATIONS,
  TRUST_OPERATIONS,
} from '../../contracts/index.ts';

import { ApplicationFailure } from '../access/index.ts';

import { PROVIDER_OPERATIONS } from '../../contracts/index.ts';

import { SETTINGS_OPERATIONS } from '../../contracts/index.ts';
import { SURFACE_OPERATIONS } from '../../contracts/index.ts';

import { eventResponse } from './events.ts';
import { openApiDocument } from './openapi-document.ts';

import type { Environment, HttpRouteContext } from './route-context.ts';
export function registerCoreRoutes(
  app: Hono<Environment>,
  ctx: HttpRouteContext,
  {
    sse,
    appleMinimumBuild,
  }: { sse: { pingMs?: number; backlogBytes?: number }; appleMinimumBuild?: number },
) {
  const { application, meta, principal, uniqueQuery, jsonBody } = ctx;
  app.get('/api/v1/capabilities', (c) =>
    c.json({
      data: {
        contractVersion: CONTRACT_VERSION,
        operations: [
          'state.read',
          'chat.submit',
          'operation.read',
          'approval.read',
          'approval.recheck',
          'approval.decide',
          'run.stop',
          ...(application.search ? ['search.read'] : []),
          ...(application.searchEvent ? ['search.event'] : []),
          ...(application.position() ? ['events.observe'] : []),
          ...(application.readMessageInteractions && application.setMessageReaction
            ? ['message.interactions.read', 'message.reaction.set']
            : []),
          ...(application.openDesk
            ? [
                'desk.open',
                'transcript.read',
                'attachment.upload',
                'attachment.delete',
                'resource.read',
                'run.details',
              ]
            : []),
          ...(application.listBots
            ? [
                'bot.list',
                'bot.read',
                'bot.create',
                'bot.rename',
                'name.release',
                'mentions.read',
                'mentions.apply',
                'face.set',
                'bot.delete',
                'conversation.clear',
                'bot.export',
                'bot.share',
              ]
            : []),
          ...(application.readAttention
            ? [
                'attention.read',
                'attention.receipt',
                'attention.readThrough',
                'attention.seen',
                'attention.present',
              ]
            : []),
          ...(application.updateBotNotifications ? ['bot.notifications.update'] : []),
          ...(application.updateBotRoster ? ['bot.roster.update'] : []),
          ...(application.devicesAvailable?.() ? devices.DEVICE_OPERATIONS : []),
          ...(application.callsAvailable?.() ? calls.CALL_OPERATIONS : []),
          ...(application.meetingsAvailable?.() ? meetings.MEETING_OPERATIONS : []),
          ...(application.peopleAvailable?.() ? people.PEOPLE_OPERATIONS : []),
          ...(application.readBotHeartbeat ? heartbeats.HEARTBEAT_OPERATIONS : []),
          ...(application.listBotRoutineScripts ? routineScripts.ROUTINE_SCRIPT_OPERATIONS : []),
          ...(application.outboundPhoneAvailable?.()
            ? outboundPhone.OUTBOUND_PHONE_OPERATIONS
            : []),
          ...(application.readPush
            ? ['push.read', 'push.subscribe', 'push.unsubscribe', 'push.test']
            : []),
          ...(application.readAboutYou && application.saveNote && application.readSkills
            ? MEMORY_OPERATIONS
            : []),
          ...(application.readSchedules && application.startDream
            ? [...SCHEDULE_OPERATIONS, ...DREAM_OPERATIONS]
            : []),
          ...(application.enrollComputer ? COMPUTER_OPERATIONS : []),
          ...(application.readTrust && application.readVault && application.listTokens
            ? TRUST_OPERATIONS
            : []),
          ...(application.readUsage && application.shareWithHousehold ? PROVIDER_OPERATIONS : []),
          ...(application.readWorkspace &&
          application.listPages &&
          application.readGroup &&
          application.readLibrary &&
          application.retryChat
            ? SURFACE_OPERATIONS
            : []),
          ...(application.readConnection && application.readHtmlCard ? SETTINGS_OPERATIONS : []),
        ],
        limits: SUBMIT_MESSAGE_LIMITS,
        ...(appleMinimumBuild === undefined
          ? {}
          : { clients: { apple: { minimumBuild: appleMinimumBuild } } }),
      },
      meta: meta(c.get('requestId')),
    }),
  );
  app.get('/api/v1/openapi.json', (c) => c.json(openApiDocument()));
  app.get('/api/v1/state', async (c) => {
    if ([...new URL(c.req.url).searchParams.keys()].some((key) => key !== 'chat'))
      throw new ApplicationFailure('invalid_input', 'Unsupported state query.');
    const position = application.position();
    return c.json({
      data: await application.state(principal(c.env.principal), c.req.query('chat') ?? null),
      meta: meta(c.get('requestId'), position),
    });
  });
  const searchKeys = new Set(['q', 'kinds', 'bot', 'person', 'artifact', 'from', 'to', 'limit']);
  app.get('/api/v1/search', async (c) => {
    if (!application.search) throw new ApplicationFailure('unavailable', 'Search is unavailable.');
    const query: Record<string, string | undefined> = {};
    for (const [key, value] of new URL(c.req.url).searchParams) {
      if (!searchKeys.has(key) || key in query)
        throw new ApplicationFailure('invalid_input', 'Unsupported search query.');
      query[key] = value;
    }
    return c.json({
      data: await application.search(principal(c.env.principal), query),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/search/events', bodyLimit({ maxSize: 65536 }), async (c) => {
    if (!application.searchEvent)
      throw new ApplicationFailure('unavailable', 'Search is unavailable.');
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported search query.');
    if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
      return c.json(
        {
          error: {
            code: 'unsupported_media',
            message: 'Expected application/json.',
            retryable: false,
            requestId: c.get('requestId'),
            outcome: 'not_accepted',
          },
        },
        415,
      );
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      throw new ApplicationFailure('invalid_input', 'Request body must be JSON.');
    }
    return c.json({
      data: await application.searchEvent(principal(c.env.principal), input),
      meta: meta(c.get('requestId')),
    });
  });
  app.get('/api/v1/events', (c) => {
    const query = uniqueQuery(c.req.url, ['presence']);
    if (query.presence !== undefined && !['background', 'nearby'].includes(query.presence))
      throw new ApplicationFailure('invalid_input', 'Unsupported presence.');
    if (!c.env.revalidate)
      throw new ApplicationFailure('unavailable', 'Session revalidation is unavailable.');
    return eventResponse(
      c.req.raw,
      (since, listener) => {
        const who = principal(c.env.principal);
        const release = who.token
          ? undefined
          : application.connectPresence?.(who, query.presence ?? 'foreground');
        try {
          const off = application.subscribe(who, since, listener);
          return () => {
            off();
            release?.();
          };
        } catch (error) {
          release?.();
          throw error;
        }
      },
      c.env.revalidate,
      sse,
    );
  });
  app.get('/api/v1/operations/:operationId', async (c) => {
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported operation query.');
    const read = application.receipt ?? application.operation;
    return c.json({
      data: await read(principal(c.env.principal), c.req.param('operationId')),
      meta: meta(c.get('requestId')),
    });
  });
  app.get('/api/v1/approvals/:approvalId', (c) => {
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported approval query.');
    if (!application.approvalView)
      throw new ApplicationFailure('unavailable', 'Approval reads are unavailable.');
    return c.json({
      data: application.approvalView(principal(c.env.principal), c.req.param('approvalId')),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/approvals/:approvalId/recheck', bodyLimit({ maxSize: 65536 }), async (c) => {
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported approval query.');
    if (!application.recheckApproval)
      throw new ApplicationFailure('unavailable', 'Approval checks are unavailable.');
    return c.json({
      data: await application.recheckApproval(
        principal(c.env.principal),
        c.req.param('approvalId'),
        await jsonBody(c),
      ),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/approvals/:approvalId/decision', bodyLimit({ maxSize: 65536 }), async (c) => {
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported approval query.');
    if (!application.decideApproval)
      throw new ApplicationFailure('unavailable', 'Approval decisions are unavailable.');
    if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
      return c.json(
        {
          error: {
            code: 'unsupported_media',
            message: 'Expected application/json.',
            retryable: false,
            requestId: c.get('requestId'),
            outcome: 'not_accepted',
          },
        },
        415,
      );
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      throw new ApplicationFailure('invalid_input', 'Request body must be JSON.');
    }
    return c.json(
      {
        data: await application.decideApproval(
          principal(c.env.principal),
          c.req.param('approvalId'),
          input,
        ),
        meta: meta(c.get('requestId')),
      },
      200,
    );
  });
  app.post('/api/v1/runs/:runId/stop', bodyLimit({ maxSize: 65536 }), async (c) => {
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported stop query.');
    if (!application.stopRun) throw new ApplicationFailure('unavailable', 'Stop is unavailable.');
    if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
      return c.json(
        {
          error: {
            code: 'unsupported_media',
            message: 'Expected application/json.',
            retryable: false,
            requestId: c.get('requestId'),
            outcome: 'not_accepted',
          },
        },
        415,
      );
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      throw new ApplicationFailure('invalid_input', 'Request body must be JSON.');
    }
    return c.json(
      {
        data: await application.stopRun(principal(c.env.principal), c.req.param('runId'), input),
        meta: meta(c.get('requestId')),
      },
      200,
    );
  });
}
