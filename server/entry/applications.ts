import {
  createAccountApplications,
  createComputerApplications,
  createDreamApplications,
  createMemoryApplications,
  createProviderApplications,
  createScheduleApplications,
  createWebhookApplications,
  createHeartbeatApplications,
  createRoutineScriptsApplication,
  createSettingsApplications,
  createSurfaceApplications,
  createTrustApplications,
  createVaultApplications,
  createWorkControlApplication,
} from '../application/index.ts';
import { requireBot, ApplicationFailure } from '../access/index.ts';
import type { DecisionApplication } from '../application/index.ts';
import { findCard } from '../conversation/index.ts';
import type { Access, Principal, Privacy } from '../access/index.ts';
import { createAccessChecks } from './access-checks.ts';
import { composeChatApplications } from './chat-applications.ts';
import type { HttpRuntime, Thrown } from './http-runtime.ts';
import { composePersonalApplications } from './personal-applications.ts';
import { createWorkspaceReads } from './workspace-reads.ts';

type Rest<Method> = Method extends (first: never, ...rest: infer Others) => unknown
  ? Others
  : never;
type ApplicationOptions = {
  runtime: HttpRuntime;
  privacy: Privacy;
  access: Access | undefined;
  principalChecks: WeakMap<Principal, () => Promise<boolean>>;
};

export function composeApplication({
  runtime,
  privacy,
  access,
  principalChecks,
}: ApplicationOptions) {
  const { trustOf, withMedia, readTranscriptPage, accountAttention, chatAttention } =
    createWorkspaceReads(runtime, privacy);
  const { soleAudience, botOfChat, assertChat, assertPrincipal, eventFeed, ownerEffect } =
    createAccessChecks({ runtime, privacy, principalChecks });
  const {
    applicationReceipts,
    chatApplication,
    decisionApplication,
    messageInteractionApplication,
    conversationApplication,
  } = composeChatApplications({
    runtime,
    privacy,
    access,
    eventFeed,
    soleAudience,
    assertChat,
    assertPrincipal,
    readTranscriptPage,
    accountAttention,
  });
  const searchFailure = (error: Thrown) =>
    error?.name === 'SearchError' && ['invalid_input', 'unavailable'].includes(error.code as string)
      ? new ApplicationFailure(
          error.code as 'invalid_input' | 'unavailable',
          error.message as string,
        )
      : error;
  const {
    botApplication,
    attentionApplication,
    pushApplication,
    botRosterApplication,
    botNotificationsApplication,
    deviceApplication,
    callsApplication,
    meetingsApplication,
    peopleApplication,
    outboundPhoneApplication,
  } = composePersonalApplications({
    runtime,
    privacy,
    access,
    applicationReceipts,
    assertPrincipal,
    ownerEffect,
    botOfChat,
    accountAttention,
  });
  const memoryApplications = privacy
    ? createMemoryApplications({ runtime, privacy, assertPrincipal })
    : null;
  const workControlApplication = runtime.workControls
    ? createWorkControlApplication({ assertPrincipal, workControls: runtime.workControls })
    : null;
  const computerApplications =
    privacy && runtime.execution && runtime.cloud && runtime.computerTools
      ? createComputerApplications({ runtime, privacy, assertPrincipal })
      : null;
  const settingsApplications = privacy
    ? createSettingsApplications({ runtime, privacy, assertPrincipal, trustOf })
    : null;
  const trustApplications =
    privacy && runtime.policy
      ? createTrustApplications({ runtime, privacy, assertPrincipal })
      : null;
  const vaultApplications =
    privacy && runtime.vault
      ? createVaultApplications({ runtime, privacy, assertPrincipal })
      : null;
  const accountApplications = access
    ? createAccountApplications({
        access,
        assertPrincipal,
        pushContexts: (account) => [
          ...(runtime.devices?.rows(account).map((row) => row.sessionContext) ?? []),
          ...(runtime.push?.sessionContexts(account) ?? []),
        ],
      })
    : null;
  const scheduleApplications =
    privacy && runtime.automation
      ? createScheduleApplications({ runtime, privacy, assertPrincipal })
      : null;
  const webhookApplications =
    privacy && runtime.webhooks && runtime.webhookRunner
      ? createWebhookApplications({
          runtime: {
            store: runtime.store,
            webhooks: runtime.webhooks,
            webhookRunner: runtime.webhookRunner,
            appConnections: runtime.appConnections,
            composioWebhookConfigured: () =>
              Boolean(process.env.BOTROOM_COMPOSIO_WEBHOOK_SECRET?.trim()),
            webhookOrigin: () => runtime.connections?.inspect().webhookOrigin ?? '',
            primaryOrigin: () => runtime.connections?.inspect().origin ?? '',
            live: runtime.live,
          },
          privacy,
          assertPrincipal,
        })
      : null;
  const heartbeatApplications =
    privacy && runtime.heartbeats && runtime.heartbeatRunner
      ? createHeartbeatApplications({
          runtime: {
            store: runtime.store,
            heartbeats: runtime.heartbeats,
            heartbeatRunner: runtime.heartbeatRunner,
            live: runtime.live,
          },
          privacy,
          assertPrincipal,
        })
      : null;
  const routineScriptsApplication =
    privacy && runtime.routineScripts
      ? createRoutineScriptsApplication({
          runtime: {
            store: runtime.store,
            routineScripts: runtime.routineScripts,
            scriptRuns: runtime.scriptRuns,
            live: runtime.live,
          },
          privacy,
          assertPrincipal,
        })
      : null;
  const dreamApplications =
    privacy && runtime.dream && runtime.dreamAll
      ? createDreamApplications({ runtime, privacy, assertPrincipal })
      : null;
  const providerApplications =
    privacy && runtime.budgets && runtime.credentials && runtime.subscriptions
      ? createProviderApplications({ runtime, privacy, assertPrincipal })
      : null;
  const surfaceApplications =
    privacy && runtime.store?.db
      ? createSurfaceApplications({
          runtime,
          privacy,
          access,
          assertPrincipal,
          readerDependencies: {
            accountAttention,
            chatAttention,
            withMedia,
            isStopInFlight: decisionApplication?.isStopInFlight,
          },
          card: async (principal: Principal, chatId: string, callId: string) => {
            const entries = (await runtime.transcript(chatId)).entries;
            const found = findCard(entries, callId, {
              redact: runtime.vault.redactor(principal.account),
            });
            return found
              ? {
                  title: found.title,
                  html: found.html,
                  marked: trustOf(entries).marked(found.entry),
                }
              : null;
          },
        })
      : null;
  const searchRefusedToNarrowed = (principal: Principal) => {
    if (principal.token?.bots)
      throw new ApplicationFailure('operation_denied', 'A token for named bots cannot search.');
  };
  const searchApplication = runtime.search
    ? {
        async search(principal: Principal, query: Record<string, string | undefined>) {
          searchRefusedToNarrowed(principal);
          await assertPrincipal(principal);
          try {
            return runtime.search.query(principal.account, query);
          } catch (error) {
            throw searchFailure(error as Thrown);
          }
        },
        async searchEvent(principal: Principal, input: unknown) {
          searchRefusedToNarrowed(principal);
          await assertPrincipal(principal);
          try {
            return runtime.search.event(principal.account, input);
          } catch (error) {
            throw searchFailure(error as Thrown);
          }
        },
      }
    : null;
  const botOfApproval = (id: string) => {
    const approval = runtime.execution?.approval(id);
    return approval ? (runtime.execution.job(approval.jobId)?.botId ?? null) : null;
  };
  const botOfRun = (id: string) => {
    const run = runtime.store.db.prepare('SELECT chatId FROM runs WHERE id=?').get(id) as
      | { chatId: string }
      | undefined;
    return run ? botOfChat(run.chatId) : null;
  };
  const decisions = decisionApplication
    ? {
        ...decisionApplication,
        decideApproval(principal: Principal, ...rest: Rest<DecisionApplication['decideApproval']>) {
          if (principal.token)
            throw new ApplicationFailure(
              'operation_denied',
              'A token cannot decide a card. Decide it in the app.',
            );
          return decisionApplication.decideApproval(principal, ...rest);
        },
        recheckApproval(principal: Principal, id: string, input: unknown) {
          if (principal.token)
            throw new ApplicationFailure(
              'operation_denied',
              'A token cannot check a card. Check it in the app.',
            );
          requireBot(principal, 'read', botOfApproval(id), 'Approval');
          return decisionApplication.recheckApproval(principal, id, input);
        },
        approvalView(principal: Principal, id: string) {
          requireBot(principal, 'read', botOfApproval(id), 'Approval');
          return decisionApplication.approvalView(principal, id);
        },
        async stopRun(principal: Principal, id: string, input: unknown) {
          requireBot(principal, 'chat', botOfRun(id), 'Run');
          const receipt = await decisionApplication.stopRun(principal, id, input);
          if (principal.token && typeof receipt?.operationId === 'string')
            access!.recordTokenOperation(principal.token.id, receipt.operationId);
          return receipt;
        },
      }
    : null;
  const application = chatApplication
    ? {
        ...chatApplication,
        ...(decisions ?? {}),
        ...(searchApplication ?? {}),
        ...(conversationApplication ?? {}),
        ...(messageInteractionApplication ?? {}),
        ...(botApplication ?? {}),
        ...(attentionApplication ?? {}),
        ...(pushApplication ?? {}),
        ...(deviceApplication ?? {}),
        ...(callsApplication ?? {}),
        ...(meetingsApplication ?? {}),
        ...(peopleApplication ?? {}),
        ...(outboundPhoneApplication ?? {}),
        ...(botNotificationsApplication ?? {}),
        ...(botRosterApplication ?? {}),
        connectPresence: (principal: Principal, mode: string) =>
          runtime.presence?.connected(principal.account, { mode, context: principal.context }) ??
          (() => {}),
        ...(memoryApplications ?? {}),
        ...(workControlApplication ?? {}),
        ...(computerApplications ?? {}),
        ...(settingsApplications ?? {}),
        ...(trustApplications ?? {}),
        ...(vaultApplications ?? {}),
        ...(accountApplications ?? {}),
        ...(scheduleApplications ?? {}),
        ...(webhookApplications ?? {}),
        ...(heartbeatApplications ?? {}),
        ...(routineScriptsApplication ?? {}),
        ...(dreamApplications ?? {}),
        ...(providerApplications ?? {}),
        ...(surfaceApplications ?? {}),
        async receipt(principal: Principal, operationId: string) {
          try {
            return await chatApplication.operation(principal, operationId);
          } catch (error) {
            if ((error as Thrown)?.code !== 'not_found' || !decisionApplication) throw error;
            const token = principal.token;
            if (
              token &&
              !(token.bots === null && token.scopes.includes('read')) &&
              !access!.tokenMadeOperation(token.id, operationId)
            )
              throw error;
            return decisionApplication.receipt(principal, operationId);
          }
        },
      }
    : null;
  return application;
}
