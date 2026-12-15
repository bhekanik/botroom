import { createProviderApplication } from './providers.ts';
import type { ProviderDependencies } from './providers.ts';
import { ApplicationFailure, WORKSPACE_OWNER } from '../access/index.ts';
import { createGuards, denied } from './application-guards.ts';
import type { GuardPrivacy, GuardRuntime } from './application-guards.ts';
import type { Cloud } from '../computers/index.ts';
import type { Person, Principal } from '../access/index.ts';
import type {
  BackgroundModels,
  CustomProviders,
  ModelSettings,
  OpenRouter,
  SubscriptionAccounts,
  createModelRouting,
} from '../models/index.ts';
import type { EventBus } from '../notifications/index.ts';
import type { CostBudgets, Costs } from '../spend/index.ts';
import type { Store } from '../store/index.ts';
import type { WebSearch } from '../tools/index.ts';
import type { Credentials } from '../vault/index.ts';
import type { Voice } from '../voice/index.ts';
import { usageReport, validMonth, todayStart } from '../spend/index.ts';

type ModelFallback = ReturnType<typeof createModelRouting>['modelFallback'];
type ProviderRuntime = GuardRuntime & {
  store: Pick<Store, 'chat' | 'settings'>;
  people?: (() => Person[]) | null;
  costs?: Costs | null;
  budgets: CostBudgets;
  credentials: Pick<Credentials, 'forAccount' | 'setShared' | 'shared'>;
  voice?: Pick<Voice, 'hasKeys'> | null;
  webSearch?: Pick<WebSearch, 'hasKey'> | null;
  openrouter: OpenRouter;
  cloud?: Pick<Cloud, 'manager' | 'billing'> | null;
  modelSettings: Pick<ModelSettings, 'revision' | 'set' | 'undo'>;
  events?: Pick<EventBus, 'publish'> | null;
  customProviders?: Pick<
    CustomProviders,
    | 'status'
    | 'test'
    | 'create'
    | 'refresh'
    | 'setFilter'
    | 'addModel'
    | 'setModelEnabled'
    | 'remove'
  > | null;
  subscriptions: Pick<
    SubscriptionAccounts,
    'status' | 'start' | 'respond' | 'cancel' | 'signOut' | 'refresh'
  >;
  backgroundModels: Pick<BackgroundModels, 'set' | 'undo'>;
  modelFallback: Pick<ModelFallback, 'set' | 'undo' | 'setSameModel'>;
};

function usageView(runtime: ProviderRuntime, account: string, month: string | undefined) {
  const people = runtime.people?.() ?? [];
  return usageReport({
    costs: runtime.costs as Costs,
    budgets: runtime.budgets,
    account,
    owner: account === WORKSPACE_OWNER,
    month,
    timezone: runtime.store.settings().timezone,
    nameOf: (key) => people.find((person) => person.key === key)?.name ?? null,
    caps: {
      speech: runtime.voice?.hasKeys(account) === true,
      webSearch: runtime.webSearch?.hasKey(account) === true,
      openrouterCap: runtime.credentials.forAccount(account, 'openrouter').credential
        ? (key) => runtime.openrouter.cap(key)
        : undefined,
      cloudMetered:
        (runtime.cloud?.manager.enabled &&
          (runtime.cloud.billing?.microsPerSecond as number) > 0) === true,
    },
  });
}

function openRouterView(runtime: ProviderRuntime, account: string, modelsError: string | null) {
  const status = runtime.openrouter.status(account);
  const rankings = runtime.openrouter.rankings.status();
  return {
    ...status,
    models: runtime.openrouter.pickerModels(account),
    modelsError: modelsError ?? status.models.error ?? null,
    fetched: status.models.fetched,
    rankings: {
      ...(account === WORKSPACE_OWNER
        ? rankings
        : { mode: rankings.mode, fetched: rankings.fetched }),
      revision: runtime.modelSettings?.revision('ranking') ?? 0,
    },
  };
}

export function createProviderApplications({
  runtime,
  privacy,
  assertPrincipal,
}: {
  runtime: ProviderRuntime;
  privacy: GuardPrivacy;
  assertPrincipal: ProviderDependencies['assertPrincipal'];
}) {
  const { effect } = createGuards({ runtime, privacy });
  const unavailable = (what: string) =>
    new ApplicationFailure('unavailable', `${what} isn’t available here.`);
  const need = <Service>(service: Service | null | undefined, what: string): Service =>
    service ??
    (() => {
      throw unavailable(what);
    })();
  const isOwner = (principal: Principal) => principal.account === WORKSPACE_OWNER;
  const ownerOnly = (principal: Principal, words: string) => {
    if (!isOwner(principal)) throw denied(words);
  };
  const policy = (action: string, resource?: string) => effect(action, resource, ['owner']);
  const changed = () => runtime.events?.publish('settings.changed', { key: 'household' }, {});

  async function openRouter(principal: Principal, { refresh = false } = {}) {
    let modelsError: string | null = null;
    try {
      await runtime.openrouter.catalog(principal.account, { refresh });
    } catch (error) {
      modelsError = (error as Error).message;
    }
    return openRouterView(runtime, principal.account, modelsError);
  }
  const loadOpenRouter = (principal: Principal) =>
    runtime.openrouter?.catalog(principal.account).catch(() => null);
  const usage = (principal: Principal) => usageView(runtime, principal.account, undefined);

  return createProviderApplication({
    assertPrincipal,
    usage: (principal, month) => {
      if (month !== undefined && !validMonth(month))
        throw new Error('Choose a month like 2026-11.');
      if (!runtime.costs) throw unavailable('Usage');
      return usageView(runtime, principal.account, month);
    },
    setBudget: (principal, { source, monthlyUsd }) => {
      policy('human_decision');
      const usd = monthlyUsd ?? null;
      if (source === 'openrouter')
        need(runtime.openrouter, 'OpenRouter').setCap(principal.account, usd);
      else if (source === 'overall') runtime.budgets.setOverall(principal.account, usd);
      else runtime.budgets.setCap(principal.account, source, usd);
      return usage(principal);
    },
    addFixedCost: (principal, change) => {
      ownerOnly(principal, 'Only the workspace owner can add fixed costs.');
      policy('human_decision');
      runtime.budgets.addFixed(
        principal.account,
        change,
        todayStart(Date.now(), runtime.store.settings().timezone),
      );
      return usage(principal);
    },
    removeFixedCost: (principal, id) => {
      ownerOnly(principal, 'Only the workspace owner can add fixed costs.');
      policy('human_decision');
      runtime.budgets.removeFixed(
        principal.account,
        id,
        todayStart(Date.now(), runtime.store.settings().timezone),
      );
      return usage(principal);
    },

    openrouter: async (principal, action) => {
      need(runtime.openrouter, 'OpenRouter');
      if (action === 'read') return openRouter(principal);
      if (action.startsWith('rankings')) {
        ownerOnly(principal, 'Only the workspace owner can manage the Artificial Analysis key.');
        policy('authority_reduction');
        runtime.openrouter.rankings.removeKey();
        return openRouter(principal);
      }
      if (action === 'key.remove') {
        policy('authority_reduction');
        runtime.openrouter.removeKey(principal.account);
        return openRouter(principal);
      }
      policy('inspect');
      return openRouter(principal, { refresh: true });
    },
    setOpenrouterKey: async (principal, key, kind) => {
      need(runtime.openrouter, 'OpenRouter');
      if (kind === 'rankings')
        ownerOnly(principal, 'Only the workspace owner can manage the Artificial Analysis key.');
      policy('account');
      if (kind === 'rankings') await runtime.openrouter.rankings.addKey(key);
      else await runtime.openrouter.addKey(principal.account, key);
      return openRouter(principal);
    },
    enableOpenrouterModel: async (principal, { id, enabled }) => {
      need(runtime.openrouter, 'OpenRouter');
      policy('human_decision');
      runtime.openrouter.setModelEnabled(principal.account, id, enabled);
      return openRouter(principal);
    },

    customProviders: (principal) =>
      need(runtime.customProviders, 'Providers').status(principal.account),
    testCustomProvider: async (principal, input) => {
      policy('account');
      return need(runtime.customProviders, 'Providers').test(input);
    },
    createCustomProvider: async (principal, input) => {
      policy('account');
      const result = await need(runtime.customProviders, 'Providers').create(
        principal.account,
        input,
      );
      changed();
      return result;
    },
    changeCustomProvider: async (principal, id, change) => {
      const custom = need(runtime.customProviders, 'Providers');
      const account = principal.account;
      let result;
      if ('refresh' in change) {
        policy('inspect');
        result = await custom.refresh(account, id);
      } else if ('filter' in change) {
        policy('human_decision');
        result = custom.setFilter(account, id, change.filter);
      } else if ('addModel' in change) {
        policy('human_decision');
        result = custom.addModel(account, id, change.addModel);
      } else if ('model' in change) {
        policy('human_decision');
        result = custom.setModelEnabled(account, id, change.model, change.enabled);
      } else {
        policy('authority_reduction');
        result = custom.remove(account, id);
      }
      changed();
      return result;
    },

    subscription: (principal) => runtime.subscriptions.status(principal.account),
    startSubscription: async (principal) => {
      policy('account');
      return runtime.subscriptions.start(principal.account);
    },
    respondSubscription: (principal, id, { promptId, value }) => {
      policy('account');
      return runtime.subscriptions.respond(principal.account, { id, promptId, value });
    },
    cancelSubscription: (principal, id) => {
      policy('cancel');
      return runtime.subscriptions.cancel(principal.account, id);
    },
    signOutSubscription: async (principal) => {
      policy('authority_reduction');
      try {
        return await runtime.subscriptions.signOut(principal.account);
      } catch {
        throw new Error('Couldn’t sign out of ChatGPT. Try again.');
      }
    },
    refreshSubscription: async (principal) => {
      policy('inspect');
      try {
        return await runtime.subscriptions.refresh(principal.account);
      } catch {
        throw new Error('Could not refresh subscription models. Try signing in again.');
      }
    },

    setModelSetting: (principal, job, { value, expectedRevision }) => {
      ownerOnly(principal, 'Only the workspace owner can change which models are used.');
      policy('preference', 'model');
      const result = runtime.modelSettings.set(job, value as Parameters<ModelSettings['set']>[1], {
        expectedRevision,
      });
      return { ...result, revision: result.auditId };
    },
    undoModelSetting: (principal, job, { id, expectedRevision }) => {
      ownerOnly(principal, 'Only the workspace owner can change which models are used.');
      policy('preference', 'model');
      const result = runtime.modelSettings.undo({ job, id, expectedRevision });
      return { ...result, revision: result.auditId ?? expectedRevision };
    },
    setBackgroundModel: (principal, job, { value, expectedRevision }) => {
      policy('preference', 'model');
      return {
        revision: runtime.backgroundModels.set(principal.account, job, value, { expectedRevision })
          .auditId,
      };
    },
    undoBackgroundModel: (principal, job, { id, expectedRevision }) => {
      policy('preference', 'model');
      runtime.backgroundModels.undo(principal.account, { job, id, expectedRevision });
      return { ok: true };
    },
    setModelFallback: async (principal, { models, expectedRevision }) => {
      policy('preference', 'model');
      await loadOpenRouter(principal);
      return runtime.modelFallback.set(principal.account, models, { expectedRevision });
    },
    undoModelFallback: async (principal, { id, expectedRevision }) => {
      policy('preference', 'model');
      await loadOpenRouter(principal);
      return runtime.modelFallback.undo(principal.account, { id, expectedRevision });
    },
    setSameModel: (principal, { sameModel, expectedRevision }) => {
      policy('preference', 'model');
      return runtime.modelFallback.setSameModel(principal.account, sameModel, { expectedRevision });
    },

    shareWithHousehold: (principal, { service, enabled }) => {
      ownerOnly(principal, 'Only the workspace owner can share their keys with the household.');
      policy('human_decision');
      runtime.credentials.setShared(service, enabled);
      changed();
      return { service, enabled: runtime.credentials.shared(service) };
    },
  });
}
