import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  AppTriggerCreate,
  AppTriggerCreated,
  BotWebhooks,
  WebhookCreate,
  WebhookCreated,
  WebhookDelete,
  WebhookDeleted,
  WebhookDeliveries,
  WebhookDeliveryReplay,
  WebhookDeliveryView,
  WebhookEdit,
  WebhookEnable,
  WebhookReplayed,
  WebhookSecretRotated,
  WebhookTestCapture,
  WebhookTriggerView,
  envelope,
} from '../../contracts/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { WebhookApplication } from '../application/index.ts';
import { operationBuilder, pathParameter } from './openapi-operation.ts';
import type { Environment, HttpRouteContext } from './route-context.ts';

export const WEBHOOK_INPUTS = {
  WebhookCreate,
  AppTriggerCreate,
  WebhookEdit,
  WebhookEnable,
  WebhookDelete,
  WebhookTestCapture,
  WebhookDeliveryReplay,
};

export const WEBHOOK_OUTPUTS = {
  BotWebhooks,
  WebhookTriggerView,
  WebhookDeliveryView,
  WebhookCreated,
  AppTriggerCreated,
  WebhookDeleted,
  WebhookSecretRotated,
  WebhookDeliveries,
  WebhookReplayed,
};

export const WEBHOOK_ENVELOPES = Object.fromEntries(
  Object.entries(WEBHOOK_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);

export function webhookPaths(json: (name: string) => unknown) {
  const operation = operationBuilder(json);
  const botId = pathParameter('botId');
  const chatId = pathParameter('chatId');
  const triggerId = pathParameter('triggerId');
  const deliveryId = pathParameter('deliveryId');
  return {
    '/api/v1/bots/{botId}/webhooks': {
      get: operation('webhooks.read', "List the bot's visible webhook triggers", 'BotWebhooks', {
        parameters: [botId],
      }),
    },
    '/api/v1/chats/{chatId}/webhooks': {
      post: operation(
        'webhooks.create',
        'Create an inbound webhook trigger for a bot',
        'WebhookCreated',
        {
          parameters: [chatId],
          body: 'WebhookCreate',
          status: '201',
        },
      ),
    },
    '/api/v1/chats/{chatId}/app-triggers': {
      post: operation(
        'webhooks.createAppTrigger',
        'Create a Composio-backed connected app event trigger for a bot',
        'AppTriggerCreated',
        {
          parameters: [chatId],
          body: 'AppTriggerCreate',
          status: '201',
        },
      ),
    },
    '/api/v1/webhooks/{triggerId}/edit': {
      post: operation(
        'webhooks.edit',
        'Update a webhook trigger configuration',
        'WebhookTriggerView',
        {
          parameters: [triggerId],
          body: 'WebhookEdit',
        },
      ),
    },
    '/api/v1/webhooks/{triggerId}/enabled': {
      post: operation(
        'webhooks.enable',
        'Pause or resume a webhook trigger',
        'WebhookTriggerView',
        {
          parameters: [triggerId],
          body: 'WebhookEnable',
        },
      ),
    },
    '/api/v1/webhooks/{triggerId}/delete': {
      post: operation(
        'webhooks.delete',
        'Delete a webhook trigger and its secret',
        'WebhookDeleted',
        {
          parameters: [triggerId],
          body: 'WebhookDelete',
        },
      ),
    },
    '/api/v1/webhooks/{triggerId}/rotate-secret': {
      post: operation(
        'webhooks.rotateSecret',
        'Generate a new signing secret for a webhook trigger',
        'WebhookSecretRotated',
        { parameters: [triggerId] },
      ),
    },
    '/api/v1/webhooks/{triggerId}/test-capture': {
      post: operation(
        'webhooks.testCapture',
        'Arm or cancel test-event capture mode on a webhook trigger',
        'WebhookTriggerView',
        { parameters: [triggerId], body: 'WebhookTestCapture' },
      ),
    },
    '/api/v1/webhooks/{triggerId}/deliveries': {
      get: operation(
        'webhooks.deliveries',
        'Read recent webhook deliveries and filter outcomes',
        'WebhookDeliveries',
        { parameters: [triggerId] },
      ),
    },
    '/api/v1/webhook-deliveries/{deliveryId}/replay': {
      post: operation(
        'webhooks.replay',
        'Replay a stored webhook delivery through the bot runner',
        'WebhookReplayed',
        { parameters: [deliveryId], body: 'WebhookDeliveryReplay' },
      ),
    },
  };
}

export function registerWebhookRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, principal, noQuery, jsonBody, reply } = ctx;
  const webhooks = () => {
    if (!application.readWebhooks || !application.createWebhook)
      throw new ApplicationFailure('unavailable', 'Webhook triggers are unavailable.');
    return application as typeof application & Required<WebhookApplication>;
  };

  app.get('/api/v1/bots/:botId/webhooks', async (c) => {
    const ops = webhooks();
    noQuery(c.req.url);
    return reply(c, await ops.readWebhooks(principal(c.env.principal), c.req.param('botId')));
  });
  app.post('/api/v1/chats/:chatId/webhooks', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = webhooks();
    noQuery(c.req.url);
    const created = await ops.createWebhook(
      principal(c.env.principal),
      c.req.param('chatId'),
      await jsonBody(c),
    );
    return reply(c, created, created.replayed ? 200 : 201);
  });
  app.post('/api/v1/chats/:chatId/app-triggers', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = webhooks();
    noQuery(c.req.url);
    const created = await ops.createAppTrigger(
      principal(c.env.principal),
      c.req.param('chatId'),
      await jsonBody(c),
    );
    return reply(c, created, created.replayed ? 200 : 201);
  });
  app.post('/api/v1/webhooks/:triggerId/edit', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = webhooks();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.editWebhook(
        principal(c.env.principal),
        c.req.param('triggerId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/webhooks/:triggerId/enabled', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = webhooks();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.enableWebhook(
        principal(c.env.principal),
        c.req.param('triggerId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/webhooks/:triggerId/delete', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = webhooks();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.deleteWebhook(
        principal(c.env.principal),
        c.req.param('triggerId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/webhooks/:triggerId/rotate-secret', async (c) => {
    const ops = webhooks();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.rotateWebhookSecret(principal(c.env.principal), c.req.param('triggerId')),
    );
  });
  app.post('/api/v1/webhooks/:triggerId/test-capture', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = webhooks();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.setWebhookTestCapture(
        principal(c.env.principal),
        c.req.param('triggerId'),
        await jsonBody(c),
      ),
    );
  });
  app.get('/api/v1/webhooks/:triggerId/deliveries', async (c) => {
    const ops = webhooks();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.readWebhookDeliveries(principal(c.env.principal), c.req.param('triggerId')),
    );
  });
  app.post(
    '/api/v1/webhook-deliveries/:deliveryId/replay',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = webhooks();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.replayWebhookDelivery(
          principal(c.env.principal),
          c.req.param('deliveryId'),
          await jsonBody(c),
        ),
      );
    },
  );
}
