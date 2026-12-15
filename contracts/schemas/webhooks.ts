import { z } from './schema.ts';

export const WebhookAuthMode = z.enum([
  'standard_webhooks',
  'github',
  'stripe',
  'linear',
  'hmac_sha256',
  'shared_secret',
]);

export const WebhookFilter = z
  .strictObject({
    eventHeader: z.string().trim().min(1).max(120).optional(),
    eventValues: z
      .array(z.string().trim().min(1).max(120))
      .refine((items) => items.length <= 20, 'At most 20 event values are allowed.')
      .optional(),
    jsonField: z.string().trim().min(1).max(160).optional(),
    jsonValues: z
      .array(z.string().trim().min(1).max(160))
      .refine((items) => items.length <= 20, 'At most 20 field values are allowed.')
      .optional(),
    ignoreBotLoops: z.boolean().optional(),
  })
  .nullable();

export const WebhookSourceKind = z.enum(['webhook', 'composio']);

export const ComposioTriggerConfigField = z.looseObject({
  key: z.string().min(1),
  label: z.string().min(1),
  placeholder: z.string(),
  required: z.boolean().optional(),
});

export const AvailableComposioTriggerView = z.looseObject({
  slug: z.string().min(1),
  app: z.string().min(1),
  label: z.string().min(1),
  description: z.string(),
  connectionId: z.string().min(1),
  remoteAccountId: z.string().min(1),
  identity: z.string().nullable(),
  accountLabel: z.string(),
  configFields: z.array(ComposioTriggerConfigField),
});

export const WebhookTriggerView = z.looseObject({
  id: z.string().min(1),
  botId: z.string().min(1),
  chatId: z.string().min(1),
  label: z.string().min(1),
  prompt: z.string().min(1),
  authMode: WebhookAuthMode,
  headerName: z.string().nullable(),
  sourceKind: WebhookSourceKind.optional(),
  composioSlug: z.string().nullable().optional(),
  composioConnectionId: z.string().nullable().optional(),
  composioTriggerId: z.string().nullable().optional(),
  composioConfig: z.record(z.string(), z.unknown()).nullable().optional(),
  filter: WebhookFilter,
  debounceSeconds: z.number().int().nonnegative(),
  trustedSource: z.boolean(),
  enabled: z.boolean(),
  revision: z.number().int().positive(),
  url: z.string().min(1),
  publicUrlConfigured: z.boolean(),
  runsAsYou: z.boolean(),
  testCaptureUntil: z.number().nullable(),
  lastDeliveryAt: z.number().nullable(),
  lastWakeAt: z.number().nullable(),
  created: z.number(),
  updated: z.number(),
});

export const WebhookDeliveryView = z.looseObject({
  id: z.string().min(1),
  triggerId: z.string().min(1),
  deliveryKey: z.string().min(1),
  entityKey: z.string().min(1),
  status: z.enum([
    'accepted',
    'filtered',
    'debounced',
    'dispatched',
    'delivered',
    'quiet',
    'failed',
    'test_captured',
  ]),
  httpStatus: z.number().int(),
  headers: z.record(z.string(), z.string()),
  payloadPreview: z.string(),
  payloadJson: z.string(),
  matchReason: z.string().nullable(),
  runId: z.string().nullable(),
  wakeId: z.string().nullable(),
  error: z.string().nullable(),
  receivedAt: z.number(),
  processedAt: z.number().nullable(),
});

export const BotWebhooks = z.looseObject({
  webhooks: z.array(WebhookTriggerView),
  webhookOrigin: z.string().nullable(),
  composioWebhookUrl: z.string().min(1).optional(),
  composioWebhookConfigured: z.boolean().optional(),
  composioCatalog: z.array(AvailableComposioTriggerView).optional(),
});

export const AppTriggerCreate = z.strictObject({
  label: z.string().trim().min(1).max(160),
  prompt: z.string().trim().min(1).max(4000),
  connectionId: z.string().trim().min(1).max(160),
  slug: z
    .string()
    .trim()
    .regex(/^[A-Z0-9_]{3,120}$/),
  config: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean()])).optional(),
  filter: WebhookFilter.optional(),
  debounceSeconds: z.number().int().min(0).max(300).optional(),
  confirmed: z.literal(true),
  requestId: z.string().trim().min(1).max(160),
});

export const AppTriggerCreated = z.looseObject({
  webhook: WebhookTriggerView,
  replayed: z.boolean(),
});

export const WebhookCreate = z.strictObject({
  label: z.string().trim().min(1).max(160),
  prompt: z.string().trim().min(1).max(4000),
  authMode: WebhookAuthMode,
  headerName: z.string().trim().min(1).max(120).nullable().optional(),
  filter: WebhookFilter.optional(),
  debounceSeconds: z.number().int().min(0).max(300).optional(),
  trustedSource: z.boolean().optional(),
  confirmed: z.literal(true),
  requestId: z.string().trim().min(1).max(160),
});

export const WebhookCreated = z.looseObject({
  webhook: WebhookTriggerView,
  secret: z.string().nullable(),
  replayed: z.boolean(),
});

export const WebhookEdit = z.strictObject({
  label: z.string().trim().min(1).max(160).optional(),
  prompt: z.string().trim().min(1).max(4000).optional(),
  authMode: WebhookAuthMode.optional(),
  headerName: z.string().trim().min(1).max(120).nullable().optional(),
  filter: WebhookFilter.optional(),
  debounceSeconds: z.number().int().min(0).max(300).optional(),
  trustedSource: z.boolean().optional(),
  expectedRevision: z.number().int().positive().optional(),
});

export const WebhookEnable = z.strictObject({
  enabled: z.boolean(),
});

export const WebhookDelete = z.strictObject({
  expectedRevision: z.number().int().positive().optional(),
});

export const WebhookDeleted = z.looseObject({
  id: z.string().min(1),
  deleted: z.boolean(),
});

export const WebhookSecretRotated = z.looseObject({
  webhook: WebhookTriggerView,
  secret: z.string().min(1),
});

export const WebhookTestCapture = z.strictObject({
  durationSeconds: z.number().int().min(0).max(900).optional(),
});

export const WebhookDeliveries = z.looseObject({
  deliveries: z.array(WebhookDeliveryView),
});

export const WebhookDeliveryReplay = z.strictObject({
  operationId: z.string().trim().min(1).max(160),
});

export const WebhookReplayed = z.looseObject({
  delivery: WebhookDeliveryView,
});

export const parseBotWebhooks = (input: unknown) => BotWebhooks.parse(input);
export const parseWebhookTriggerView = (input: unknown) => WebhookTriggerView.parse(input);
export const parseWebhookCreated = (input: unknown) => WebhookCreated.parse(input);
export const parseWebhookDeleted = (input: unknown) => WebhookDeleted.parse(input);
export const parseWebhookSecretRotated = (input: unknown) => WebhookSecretRotated.parse(input);
export const parseWebhookDeliveries = (input: unknown) => WebhookDeliveries.parse(input);
export const parseWebhookReplayed = (input: unknown) => WebhookReplayed.parse(input);
export const parseAppTriggerCreated = (input: unknown) => AppTriggerCreated.parse(input);
