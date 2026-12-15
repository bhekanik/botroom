import {
  parseAppTriggerCreated,
  parseBotWebhooks,
  parseWebhookCreated,
  parseWebhookDeleted,
  parseWebhookDeliveries,
  parseWebhookReplayed,
  parseWebhookSecretRotated,
  parseWebhookTriggerView,
} from '../../../contracts/generated/client.generated.mjs';
import { getV1, postV1 } from '@/data/api';
import type {
  AppTriggerCreate,
  AppTriggerCreated,
  BotWebhooks,
  WebhookCreate,
  WebhookCreated,
  WebhookDelete,
  WebhookDeliveries,
  WebhookDeliveryReplay,
  WebhookDeliveryView,
  WebhookEdit,
  WebhookEnable,
  WebhookSecretRotated,
  WebhookTestCapture,
  WebhookTriggerView,
} from '../../../contracts/generated/api-types.generated.ts';

export type AvailableComposioTriggerView = NonNullable<BotWebhooks['composioCatalog']>[number];

export type {
  AppTriggerCreate,
  AppTriggerCreated,
  BotWebhooks,
  WebhookCreate,
  WebhookCreated,
  WebhookDeliveries,
  WebhookDeliveryView,
  WebhookEdit,
  WebhookSecretRotated,
  WebhookTriggerView,
};

const part = encodeURIComponent;
const hook = (triggerId: string) => `/api/v1/webhooks/${part(triggerId)}`;

export const readBotWebhooks = async (botId: string): Promise<BotWebhooks> =>
  parseBotWebhooks(await getV1(`/api/v1/bots/${part(botId)}/webhooks`));

export const createWebhook = async (
  chatId: string,
  input: Omit<WebhookCreate, 'confirmed'>,
): Promise<WebhookCreated> =>
  parseWebhookCreated(
    await postV1(`/api/v1/chats/${part(chatId)}/webhooks`, {
      ...input,
      confirmed: true,
    } satisfies WebhookCreate),
  );

export const createAppTrigger = async (
  chatId: string,
  input: Omit<AppTriggerCreate, 'confirmed'>,
): Promise<AppTriggerCreated> =>
  parseAppTriggerCreated(
    await postV1(`/api/v1/chats/${part(chatId)}/app-triggers`, {
      ...input,
      confirmed: true,
    } satisfies AppTriggerCreate),
  );

export const editWebhook = async (
  triggerId: string,
  input: WebhookEdit,
): Promise<WebhookTriggerView> =>
  parseWebhookTriggerView(await postV1(`${hook(triggerId)}/edit`, input));

export const enableWebhook = async (
  triggerId: string,
  enabled: boolean,
): Promise<WebhookTriggerView> =>
  parseWebhookTriggerView(
    await postV1(`${hook(triggerId)}/enabled`, { enabled } satisfies WebhookEnable),
  );

export const deleteWebhook = async (triggerId: string, expectedRevision?: number) =>
  parseWebhookDeleted(
    await postV1(`${hook(triggerId)}/delete`, {
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    } satisfies WebhookDelete),
  );

export const rotateWebhookSecret = async (triggerId: string): Promise<WebhookSecretRotated> =>
  parseWebhookSecretRotated(await postV1(`${hook(triggerId)}/rotate-secret`, {}));

export const setWebhookTestCapture = async (
  triggerId: string,
  durationSeconds = 300,
): Promise<WebhookTriggerView> =>
  parseWebhookTriggerView(
    await postV1(`${hook(triggerId)}/test-capture`, {
      durationSeconds,
    } satisfies WebhookTestCapture),
  );

export const readWebhookDeliveries = async (triggerId: string): Promise<WebhookDeliveries> =>
  parseWebhookDeliveries(await getV1(`${hook(triggerId)}/deliveries`));

export const replayWebhookDelivery = async (deliveryId: string, operationId: string) =>
  parseWebhookReplayed(
    await postV1(`/api/v1/webhook-deliveries/${part(deliveryId)}/replay`, {
      operationId,
    } satisfies WebhookDeliveryReplay),
  );
