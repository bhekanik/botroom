import { createVaultApplication } from './vault.ts';
import type { VaultDependencies } from './vault.ts';
import { createGuards, denied, notFound } from './application-guards.ts';
import type { GuardPrivacy, GuardRuntime } from './application-guards.ts';
import type { EventBus } from '../notifications/index.ts';
import type { Store } from '../store/index.ts';
import type { Cloud } from '../computers/index.ts';
import type {
  CredentialAutoFillResult,
  CredentialRequests,
  Credentials,
  Vault,
} from '../vault/index.ts';
import { savedStarlingView, reviewSavedStarling, SAVED_STARLING } from '../vault/index.ts';
import { WORKSPACE_OWNER } from '../access/index.ts';

type VaultRuntime = GuardRuntime & {
  store: Pick<Store, 'chat' | 'bots' | 'db'>;
  taskThreadsOf?: ((chatId: string) => string[]) | null;
  privacy?: Pick<GuardPrivacy, 'ownsBot'> | null;
  vault: Vault;
  credentialRequests: Pick<CredentialRequests, 'answer' | 'autoFillPlan' | 'finishAutoFill'>;
  cloud?: Pick<Cloud, 'runCredentialAutoFill'> | null;
  clientSurface?: ((chatId: string) => string | null) | null;
  wakeContinuations?: (() => void) | null;
  credentials: Pick<Credentials, 'setShared' | 'shared'>;
  events?: Pick<EventBus, 'publish'> | null;
};

function vaultView(runtime: VaultRuntime, account: string) {
  const bots = new Map(runtime.store.bots().map((bot) => [bot.id, bot.name]));
  const owned = runtime.store
    .bots()
    .filter((bot) => !runtime.privacy || runtime.privacy.ownsBot(account, bot.id))
    .map((bot) => ({ id: bot.id, name: bot.name }));
  return {
    savedStarling:
      account === WORKSPACE_OWNER ? savedStarlingView(runtime.vault, account) : undefined,
    canConnectStarling: account === WORKSPACE_OWNER,
    available: runtime.vault.available,
    bots: owned,
    secrets: runtime.vault.list(account).map(({ botIds, ...secret }) => ({
      ...secret,
      botIds,
      botNames: botIds.map((id) => bots.get(id) ?? 'A deleted bot'),
    })),
    audit: runtime.vault
      .audit(account)
      .map((row) => ({ ...row, botName: row.botId ? (bots.get(row.botId) ?? null) : null })),
  };
}

export function createVaultApplications({
  runtime,
  privacy,
  assertPrincipal,
}: {
  runtime: VaultRuntime;
  privacy: GuardPrivacy;
  assertPrincipal: VaultDependencies['assertPrincipal'];
}) {
  const guards = createGuards({ runtime, privacy });
  const ownedBotIds = (account: string) =>
    runtime.store
      .bots()
      .filter((bot) => privacy.ownsBot(account, bot.id))
      .map((bot) => bot.id);
  const requestChat = (requestId: string) =>
    (
      runtime.store.db
        .prepare('SELECT chatId FROM credential_requests WHERE id=?')
        .get(requestId) as { chatId: string } | undefined
    )?.chatId;
  return createVaultApplication({
    assertPrincipal,
    view: (principal) => vaultView(runtime, principal.account),
    add: (principal, { values, connector, ...meta }) => {
      if (connector) {
        const botId = meta.botIds?.[0];
        if (
          !botId ||
          meta.botIds?.length !== 1 ||
          meta.allBots ||
          meta.name !== 'starling_server_read' ||
          meta.use ||
          meta.fields ||
          !values.value ||
          Object.keys(values).length !== 1
        )
          throw denied('Choose one bot and a dedicated Starling read token.');
        return runtime.vault.connectStarling(principal.account, botId, values.value);
      }
      runtime.vault.add(
        principal.account,
        { ...meta, knownBotIds: ownedBotIds(principal.account) },
        values,
      );
    },
    update: (principal, name, { botIds, allBots, use, starling }) => {
      if (starling) {
        if (
          name !== SAVED_STARLING ||
          botIds !== undefined ||
          allBots !== undefined ||
          use !== undefined
        )
          throw denied('Review Starling access separately from changes to the saved key.');
        return reviewSavedStarling(runtime.vault, principal.account, starling);
      }
      runtime.vault.update(principal.account, name, {
        ...(botIds !== undefined ? { botIds, knownBotIds: ownedBotIds(principal.account) } : {}),
        ...(allBots !== undefined ? { allBots } : {}),
        ...(use !== undefined ? { use } : {}),
      });
    },
    replace: (principal, name, values) => runtime.vault.replace(principal.account, name, values),
    remove: (principal, name) => runtime.vault.remove(principal.account, name),
    answerRequest: async (principal, input) => {
      const requested = requestChat(input.id);
      const chatId =
        requested && runtime.taskThreadsOf?.(input.chatId).includes(requested)
          ? requested
          : input.chatId;
      const card = runtime.credentialRequests.answer({ ...input, chatId }, principal.account);
      const plan =
        card.status === 'saved' ? runtime.credentialRequests.autoFillPlan(card.id) : null;
      let outcome: CredentialAutoFillResult | null = null;
      if (plan) {
        try {
          if (runtime.cloud) {
            outcome = await runtime.cloud.runCredentialAutoFill(plan, {
              surface: runtime.clientSurface?.(chatId) ?? null,
            });
          } else {
            outcome = {
              status: 'unavailable',
              stepsCompleted: 0,
              totalSteps: plan.autoFill.steps.length,
              error: 'Bot computers are not available on this server.',
            };
          }
        } finally {
          runtime.credentialRequests.finishAutoFill(card.id, outcome);
        }
      }
      if (card.status === 'saved') runtime.wakeContinuations?.();
      return {
        id: card.id,
        status: card.status,
        name: card.name,
        ...(outcome
          ? {
              autoFill: {
                status: outcome.status,
                stepsCompleted: outcome.stepsCompleted,
                totalSteps: outcome.totalSteps,
              },
            }
          : {}),
      };
    },
    setSharing: (service, enabled) => {
      runtime.credentials.setShared(service, enabled);
      runtime.events?.publish('settings.changed', { key: 'household' }, {});
      return { service, enabled: runtime.credentials.shared(service) };
    },
    ownBots: (principal, botIds) => {
      for (const id of botIds) guards.ownBot(principal, id);
    },
    seeRequest: (principal, requestId) => {
      const chatId = requestChat(requestId);
      if (!chatId || !privacy.canSeeChat(principal.account, chatId)) throw notFound('Request');
    },
    ownerOnly: (principal, what) => {
      if (principal.account !== WORKSPACE_OWNER)
        throw denied(`Only the workspace owner can ${what}.`);
    },
    effect: (action) => guards.effect(action, undefined, ['owner']),
  });
}
