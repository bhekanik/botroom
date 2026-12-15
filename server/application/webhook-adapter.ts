import { ApplicationFailure, type Principal, type Privacy } from '../access/index.ts';
import type { AvailableComposioTrigger } from '../connectors/index.ts';
import type {
  WebhookDeliveryRow,
  WebhookRunner,
  WebhookStore,
  WebhookTrigger,
} from '../work/index.ts';
import { createWebhookApplication } from './webhooks.ts';

export type WebhookAppConnections = {
  availableTriggers(owner: string): AvailableComposioTrigger[];
  upsertAppTrigger(
    owner: string,
    connectionId: string,
    slug: string,
    config?: Record<string, unknown>,
  ): Promise<{
    triggerId: string;
    status: string;
    remoteAccountId: string;
    identity: string | null;
    toolkit: string;
  }>;
  setAppTriggerEnabled(triggerId: string, enabled: boolean): Promise<void>;
  deleteAppTrigger(triggerId: string): Promise<void>;
};

export type WebhookAdapterDeps = {
  runtime: {
    store: {
      bot(id: string): { id: string };
      chat(id: string): { id: string; botId: string; parentId?: string | null };
    };
    webhooks: WebhookStore;
    webhookRunner: WebhookRunner;
    appConnections?: WebhookAppConnections | null;
    composioWebhookConfigured?: () => boolean;
    webhookOrigin: () => string;
    primaryOrigin: () => string;
    live?: { touch(reason?: string): void };
  };
  privacy: Privacy;
  assertPrincipal: (principal: Principal) => Promise<void>;
};

function deliveryView(row: WebhookDeliveryRow) {
  let headers: Record<string, string> = {};
  try {
    const parsed = JSON.parse(row.headersJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      headers = parsed as Record<string, string>;
  } catch {}
  return {
    id: row.id,
    triggerId: row.triggerId,
    deliveryKey: row.deliveryKey,
    entityKey: row.entityKey,
    status: row.status,
    httpStatus: row.httpStatus,
    headers,
    payloadPreview: row.payloadPreview,
    payloadJson: row.payloadJson,
    matchReason: row.matchReason,
    runId: row.runId,
    wakeId: row.wakeId,
    error: row.error,
    receivedAt: row.receivedAt,
    processedAt: row.processedAt,
  };
}

export function createWebhookApplications({
  runtime,
  privacy,
  assertPrincipal,
}: WebhookAdapterDeps) {
  const seeBot = (principal: Principal, botId: string) => {
    try {
      runtime.store.bot(botId);
    } catch {
      throw new ApplicationFailure('not_found', 'Bot not found.');
    }
    if (!privacy.canSeeBot(principal.account, botId))
      throw new ApplicationFailure('not_found', 'Bot not found.');
  };

  const viewOf = (trigger: WebhookTrigger, principal: Principal) => {
    const configured = runtime.webhookOrigin();
    const base = (configured || runtime.primaryOrigin()).replace(/\/$/, '');
    return {
      id: trigger.id,
      botId: trigger.botId,
      chatId: trigger.chatId,
      label: trigger.label,
      prompt: trigger.prompt,
      authMode: trigger.authMode,
      headerName: trigger.headerName,
      sourceKind: trigger.sourceKind,
      composioSlug: trigger.composioSlug,
      composioConnectionId: trigger.composioConnectionId,
      composioTriggerId: trigger.composioTriggerId,
      composioConfig: trigger.composioConfig,
      filter: trigger.filter,
      debounceSeconds: trigger.debounceSeconds,
      trustedSource: trigger.trustedSource,
      enabled: trigger.enabled,
      revision: trigger.revision,
      url:
        trigger.sourceKind === 'composio'
          ? `${base}/api/webhooks/composio`
          : `${base}/api/webhooks/${trigger.id}`,
      publicUrlConfigured: Boolean(configured),
      runsAsYou: trigger.account === principal.account,
      testCaptureUntil: trigger.testCaptureUntil,
      lastDeliveryAt: trigger.lastDeliveryAt,
      lastWakeAt: trigger.lastWakeAt,
      created: trigger.created,
      updated: trigger.updated,
    };
  };

  const requireVisible = (principal: Principal, triggerId: string): WebhookTrigger => {
    const found = runtime.webhooks.get(triggerId);
    if (!found || !privacy.canSeeChat(principal.account, found.chatId))
      throw new ApplicationFailure('not_found', 'Webhook trigger not found.');
    return found;
  };

  const requireOwner = (principal: Principal, triggerId: string): WebhookTrigger => {
    const found = requireVisible(principal, triggerId);
    if (found.account !== principal.account)
      throw new ApplicationFailure(
        'operation_denied',
        'Only the owner of this webhook trigger can change it.',
      );
    return found;
  };

  const mapError = (error: unknown): never => {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg === 'not_found')
      throw new ApplicationFailure('not_found', 'Webhook trigger not found.');
    if (msg === 'stale_revision')
      throw new ApplicationFailure(
        'stale_cursor',
        'This webhook trigger changed elsewhere. Reload and try again.',
      );
    if (msg === 'idempotency_conflict')
      throw new ApplicationFailure(
        'idempotency_conflict',
        'This request id already created a different webhook trigger.',
      );
    throw error;
  };

  return createWebhookApplication({
    assertPrincipal,
    seeBot,
    list: (principal, botId) => {
      const configured = runtime.webhookOrigin();
      const base = (configured || runtime.primaryOrigin()).replace(/\/$/, '');
      const webhooks = runtime.webhooks
        .listForBot(botId)
        .filter((trigger) => privacy.canSeeChat(principal.account, trigger.chatId))
        .map((trigger) => viewOf(trigger, principal));
      return {
        webhooks,
        webhookOrigin: configured || null,
        composioWebhookUrl: `${base}/api/webhooks/composio`,
        composioWebhookConfigured: runtime.composioWebhookConfigured?.() ?? false,
        composioCatalog: runtime.appConnections?.availableTriggers(principal.account) ?? [],
      };
    },
    create: (principal, chatId, input) => {
      let chat: { id: string; botId: string; parentId?: string | null };
      try {
        chat = runtime.store.chat(chatId);
      } catch {
        throw new ApplicationFailure('not_found', 'Conversation not found.');
      }
      if (!privacy.canSendIn(principal.account, chat.id))
        throw new ApplicationFailure(
          'operation_denied',
          'You cannot add triggers to this conversation.',
        );
      try {
        const created = runtime.webhooks.createOnce({
          botId: chat.botId,
          chatId: chat.id,
          account: principal.account,
          label: input.label,
          prompt: input.prompt,
          authMode: input.authMode,
          headerName: input.headerName ?? null,
          filter: input.filter ?? null,
          debounceSeconds: input.debounceSeconds ?? 0,
          trustedSource: input.trustedSource ?? false,
          requestId: input.requestId,
        });
        runtime.live?.touch('webhooks');
        return {
          webhook: viewOf(created.trigger, principal),
          secret: created.secret,
          replayed: created.replayed,
        };
      } catch (error) {
        return mapError(error);
      }
    },
    createAppTrigger: async (principal, chatId, input) => {
      if (!runtime.appConnections)
        throw new ApplicationFailure('unavailable', 'App connections are unavailable.');
      let chat: { id: string; botId: string; parentId?: string | null };
      try {
        chat = runtime.store.chat(chatId);
      } catch {
        throw new ApplicationFailure('not_found', 'Conversation not found.');
      }
      if (!privacy.canSendIn(principal.account, chat.id))
        throw new ApplicationFailure(
          'operation_denied',
          'You cannot add triggers to this conversation.',
        );
      let remote: Awaited<ReturnType<WebhookAppConnections['upsertAppTrigger']>>;
      try {
        remote = await runtime.appConnections.upsertAppTrigger(
          principal.account,
          input.connectionId,
          input.slug,
          input.config,
        );
      } catch (error) {
        if (error instanceof ApplicationFailure) throw error;
        throw new ApplicationFailure(
          'invalid_input',
          error instanceof Error ? error.message : 'Could not set up this app trigger.',
        );
      }
      try {
        const created = runtime.webhooks.createAppTriggerOnce({
          botId: chat.botId,
          chatId: chat.id,
          account: principal.account,
          label: input.label,
          prompt: input.prompt,
          composioSlug: input.slug,
          composioConnectionId: input.connectionId,
          composioRemoteAccountId: remote.remoteAccountId,
          composioTriggerId: remote.triggerId,
          composioConfig: input.config ?? null,
          filter: input.filter ?? null,
          debounceSeconds: input.debounceSeconds ?? 0,
          requestId: input.requestId,
        });
        runtime.live?.touch('webhooks');
        return {
          webhook: viewOf(created.trigger, principal),
          replayed: created.replayed,
        };
      } catch (error) {
        return mapError(error);
      }
    },
    edit: (principal, triggerId, input) => {
      requireOwner(principal, triggerId);
      try {
        const updated = runtime.webhooks.edit(triggerId, input);
        runtime.live?.touch('webhooks');
        return viewOf(updated, principal);
      } catch (error) {
        return mapError(error);
      }
    },
    enable: async (principal, triggerId, enabled) => {
      const current = requireVisible(principal, triggerId);
      if (enabled && current.account !== principal.account)
        throw new ApplicationFailure(
          'operation_denied',
          'Only the owner of this webhook trigger can resume it.',
        );
      if (
        current.sourceKind === 'composio' &&
        current.composioTriggerId &&
        runtime.appConnections
      ) {
        await runtime.appConnections.setAppTriggerEnabled(current.composioTriggerId, enabled);
      }
      const updated = runtime.webhooks.setEnabled(triggerId, enabled);
      runtime.live?.touch('webhooks');
      return viewOf(updated, principal);
    },
    remove: async (principal, triggerId, input) => {
      const current = requireVisible(principal, triggerId);
      if (
        current.account !== principal.account &&
        !privacy.ownsBot(principal.account, current.botId)
      )
        throw new ApplicationFailure(
          'operation_denied',
          'Only the trigger owner or bot owner can delete it.',
        );
      if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision)
        throw new ApplicationFailure(
          'stale_cursor',
          'This webhook trigger changed elsewhere. Reload and try again.',
        );
      if (
        current.sourceKind === 'composio' &&
        current.composioTriggerId &&
        runtime.appConnections
      ) {
        try {
          await runtime.appConnections.deleteAppTrigger(current.composioTriggerId);
        } catch {}
      }
      const deleted = runtime.webhooks.delete(triggerId);
      runtime.live?.touch('webhooks');
      return { id: triggerId, deleted };
    },
    rotateSecret: (principal, triggerId) => {
      requireOwner(principal, triggerId);
      const rotated = runtime.webhooks.rotateSecret(triggerId);
      runtime.live?.touch('webhooks');
      return { webhook: viewOf(rotated.trigger, principal), secret: rotated.secret };
    },
    setTestCapture: (principal, triggerId, durationSeconds) => {
      requireOwner(principal, triggerId);
      const updated = runtime.webhooks.setTestCapture(triggerId, durationSeconds);
      runtime.live?.touch('webhooks');
      return viewOf(updated, principal);
    },
    deliveries: (principal, triggerId) => {
      requireVisible(principal, triggerId);
      const rows = runtime.webhooks.listDeliveries(triggerId, 50);
      return { deliveries: rows.map(deliveryView) };
    },
    replay: (principal, deliveryId, operationId) => {
      const delivery = runtime.webhooks.getDelivery(deliveryId);
      if (!delivery) throw new ApplicationFailure('not_found', 'Webhook delivery not found.');
      requireOwner(principal, delivery.triggerId);
      const replayed = runtime.webhookRunner.replay(deliveryId, operationId);
      runtime.live?.touch('webhooks');
      return { delivery: deliveryView(replayed) };
    },
  });
}
