import { registerMessageInteractionRoutes } from './message-interaction-routes.ts';

import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';

import { ApplicationFailure } from '../access/index.ts';

import { registerProviderRoutes } from './provider-routes.ts';

import { registerSettingsRoutes } from './settings-routes.ts';

import { registerSurfaceRoutes } from './surface-routes.ts';

import { createRouteContext, type Application, type Environment } from './route-context.ts';
export type { Environment } from './route-context.ts';
import { registerCoreRoutes } from './core-routes.ts';
import { registerConversationRoutes } from './conversation-routes.ts';
import { registerBotRoutes } from './bot-routes.ts';
import { registerAttentionRoutes } from './attention-routes.ts';
import { registerCallRoutes } from './call-routes.ts';
import { registerMeetingRoutes } from './meeting-routes.ts';
import { registerPeopleRoutes } from './people-routes.ts';
import { registerOutboundPhoneRoutes } from './outbound-phone-routes.ts';
import { registerMemoryRoutes } from './memory-routes.ts';
import { registerWorkRoutes } from './work-routes.ts';
import { registerWebhookRoutes } from './webhook-routes.ts';
import { registerHeartbeatRoutes } from './heartbeat-routes.ts';
import { registerRoutineScriptRoutes } from './routine-script-routes.ts';
import { registerComputerRoutes } from './computer-routes.ts';
import { registerTrustRoutes } from './trust-routes.ts';
const statusOf = {
  invalid_input: 400,
  not_found: 404,
  operation_denied: 403,
  idempotency_conflict: 409,
  stale_cursor: 409,
  outcome_unknown: 503,
  unavailable: 503,
  unknown_bundle: 422,
} as const;
export function createHttpApp(
  application: Application,
  {
    sse = {},
    appleMinimumBuild,
  }: { sse?: { pingMs?: number; backlogBytes?: number }; appleMinimumBuild?: number } = {},
) {
  const app = new Hono<Environment>();
  app.use('*', async (c, next) => {
    c.set('requestId', randomUUID());
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    if (!c.env?.principal)
      return c.json(
        {
          error: {
            code: 'auth_required',
            message: 'Sign in to Botroom to continue.',
            retryable: false,
            requestId: c.get('requestId'),
            outcome: 'not_accepted',
          },
        },
        401,
      );
    if (!['GET', 'POST'].includes(c.req.method))
      return c.json(
        {
          error: {
            code: 'method_not_allowed',
            message: 'Method not allowed.',
            retryable: false,
            requestId: c.get('requestId'),
            outcome: 'not_accepted',
          },
        },
        405,
      );
    await next();
  });
  app.onError((error, c) => {
    const requestId = c.get('requestId');
    if (error instanceof ApplicationFailure)
      return c.json(
        {
          error: {
            code: error.code,
            message: error.message,
            retryable: false,
            requestId,
            outcome: error.outcome,
            ...(error.reason ? { reason: error.reason } : {}),
          },
        },
        statusOf[error.code],
      );
    if (error instanceof HTTPException && error.status === 413)
      return c.json(
        {
          error: {
            code: 'payload_too_large',
            message: 'The request is larger than this operation accepts.',
            retryable: false,
            requestId,
            outcome: 'not_accepted',
          },
        },
        413,
      );
    if (error instanceof HTTPException && error.status === 415)
      return c.json(
        {
          error: {
            code: 'unsupported_media',
            message: 'Expected application/json.',
            retryable: false,
            requestId,
            outcome: 'not_accepted',
          },
        },
        415,
      );
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.error(`[http] 500 ${c.req.method} ${c.req.path} requestId=${requestId} ${detail}`);
    return c.json(
      {
        error: {
          code: 'internal',
          message:
            'Botroom could not complete this request. Recover the operation before sending work again.',
          retryable: false,
          requestId,
          outcome: 'unknown',
        },
      },
      500,
    );
  });
  app.notFound((c) =>
    c.json(
      {
        error: {
          code: 'not_found',
          message: 'Operation not found.',
          retryable: false,
          requestId: c.get('requestId'),
          outcome: 'not_accepted',
        },
      },
      404,
    ),
  );
  const ctx = createRouteContext(application);
  const { meta, principal, reply, noQuery, uniqueQuery, jsonBody } = ctx;
  registerCoreRoutes(app, ctx, { sse, appleMinimumBuild });
  registerConversationRoutes(app, ctx);
  registerBotRoutes(app, ctx);
  registerAttentionRoutes(app, ctx);
  registerCallRoutes(app, ctx);
  registerMeetingRoutes(app, ctx);
  registerPeopleRoutes(app, ctx);
  registerOutboundPhoneRoutes(app, ctx);
  registerMemoryRoutes(app, ctx);
  registerWorkRoutes(app, ctx);
  registerWebhookRoutes(app, ctx);
  registerHeartbeatRoutes(app, ctx);
  registerRoutineScriptRoutes(app, ctx);
  registerComputerRoutes(app, ctx);
  registerTrustRoutes(app, ctx);
  registerProviderRoutes(app, { application, principal, reply, noQuery, uniqueQuery, jsonBody });
  registerSurfaceRoutes(app, { application, principal, reply, noQuery, uniqueQuery, jsonBody });
  registerMessageInteractionRoutes(app, { application, principal, reply, noQuery, jsonBody });
  registerSettingsRoutes(app, { application, principal, reply, noQuery, uniqueQuery, jsonBody });
  app.post('/api/v1/chats/:chatId/messages', bodyLimit({ maxSize: 65536 }), async (c) => {
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported message query.');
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
    const chatId = c.req.param('chatId');
    const surface = c.req.header('x-botroom-surface');
    if (surface) application.noteClientSurface?.(chatId, surface);
    return c.json(
      {
        data: await application.submit(principal(c.env.principal), chatId, input),
        meta: meta(c.get('requestId')),
      },
      202,
    );
  });
  return app;
}
