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
  WebhookEdit,
  WebhookEnable,
  WebhookReplayed,
  WebhookSecretRotated,
  WebhookTestCapture,
  WebhookTriggerView,
} from '../../contracts/index.ts';
import type { z } from 'zod';
import { requireBot, type Principal } from '../access/index.ts';
import { parseInput, runtimeFailure, sessionOnly } from './refusals.ts';

export type WebhookDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  seeBot: (principal: Principal, botId: string) => void;
  list: (principal: Principal, botId: string) => unknown;
  create: (
    principal: Principal,
    chatId: string,
    input: Omit<z.infer<typeof WebhookCreate>, 'confirmed'>,
  ) => unknown;
  createAppTrigger: (
    principal: Principal,
    chatId: string,
    input: Omit<z.infer<typeof AppTriggerCreate>, 'confirmed'>,
  ) => Promise<unknown>;
  edit: (principal: Principal, triggerId: string, input: z.infer<typeof WebhookEdit>) => unknown;
  enable: (principal: Principal, triggerId: string, enabled: boolean) => Promise<unknown> | unknown;
  remove: (
    principal: Principal,
    triggerId: string,
    input: z.infer<typeof WebhookDelete>,
  ) => Promise<unknown> | unknown;
  rotateSecret: (principal: Principal, triggerId: string) => unknown;
  setTestCapture: (principal: Principal, triggerId: string, durationSeconds: number) => unknown;
  deliveries: (principal: Principal, triggerId: string) => unknown;
  replay: (principal: Principal, deliveryId: string, operationId: string) => unknown;
};

export function createWebhookApplication(deps: WebhookDependencies) {
  async function write<T, R>(
    principal: Principal,
    what: string,
    shape: string,
    schema: Parameters<typeof parseInput<T>>[0],
    input: unknown,
    run: (change: T) => unknown,
    out: { parse: (value: unknown) => R },
  ) {
    const change = parseInput(schema, input, shape);
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
    let result: unknown;
    try {
      result = await run(change);
    } catch (error) {
      return runtimeFailure(error);
    }
    await deps.assertPrincipal(principal);
    return out.parse(result);
  }

  return {
    readWebhooks: async (principal: Principal, botId: string) => {
      await deps.assertPrincipal(principal);
      deps.seeBot(principal, botId);
      requireBot(principal, 'read', botId, 'Bot');
      let result: unknown;
      try {
        result = deps.list(principal, botId);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return BotWebhooks.parse(result);
    },
    createWebhook: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'create a webhook trigger',
        '{label, prompt, authMode, confirmed: true, requestId}',
        WebhookCreate,
        input,
        ({ confirmed: _confirmed, ...change }) => deps.create(principal, chatId, change),
        WebhookCreated,
      ),
    createAppTrigger: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'create a connected app trigger',
        '{label, prompt, connectionId, slug, confirmed: true, requestId}',
        AppTriggerCreate,
        input,
        ({ confirmed: _confirmed, ...change }) => deps.createAppTrigger(principal, chatId, change),
        AppTriggerCreated,
      ),
    editWebhook: (principal: Principal, triggerId: string, input: unknown) =>
      write(
        principal,
        'edit a webhook trigger',
        '{label?, prompt?, authMode?, filter?, debounceSeconds?, trustedSource?, expectedRevision?}',
        WebhookEdit,
        input,
        (change) => deps.edit(principal, triggerId, change),
        WebhookTriggerView,
      ),
    enableWebhook: (principal: Principal, triggerId: string, input: unknown) =>
      write(
        principal,
        'pause or resume a webhook trigger',
        '{enabled}',
        WebhookEnable,
        input,
        ({ enabled }) => deps.enable(principal, triggerId, enabled),
        WebhookTriggerView,
      ),
    deleteWebhook: (principal: Principal, triggerId: string, input: unknown) =>
      write(
        principal,
        'delete a webhook trigger',
        '{expectedRevision?}',
        WebhookDelete,
        input,
        (change) => deps.remove(principal, triggerId, change),
        WebhookDeleted,
      ),
    rotateWebhookSecret: async (principal: Principal, triggerId: string) => {
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'rotate a webhook secret');
      let result: unknown;
      try {
        result = deps.rotateSecret(principal, triggerId);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return WebhookSecretRotated.parse(result);
    },
    setWebhookTestCapture: (principal: Principal, triggerId: string, input: unknown) =>
      write(
        principal,
        'capture a test webhook',
        '{durationSeconds?}',
        WebhookTestCapture,
        input,
        ({ durationSeconds = 300 }) => deps.setTestCapture(principal, triggerId, durationSeconds),
        WebhookTriggerView,
      ),
    readWebhookDeliveries: async (principal: Principal, triggerId: string) => {
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'inspect webhook deliveries');
      let result: unknown;
      try {
        result = deps.deliveries(principal, triggerId);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return WebhookDeliveries.parse(result);
    },
    replayWebhookDelivery: (principal: Principal, deliveryId: string, input: unknown) =>
      write(
        principal,
        'replay a webhook delivery',
        '{operationId}',
        WebhookDeliveryReplay,
        input,
        ({ operationId }) => deps.replay(principal, deliveryId, operationId),
        WebhookReplayed,
      ),
  };
}

export type WebhookApplication = ReturnType<typeof createWebhookApplication>;
