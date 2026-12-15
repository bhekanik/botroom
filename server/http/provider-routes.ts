import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { providers as contract } from '../../contracts/index.ts';
import { envelope } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { ProviderApplication } from '../application/index.ts';
import type { Environment } from './route-context.ts';

export const PROVIDER_OUTPUTS = {
  Usage: contract.Usage,
  OpenRouterView: contract.OpenRouterView,
  CustomProvider: contract.CustomProvider,
  CustomProviders: contract.CustomProviders,
  CustomProviderTested: contract.CustomProviderTested,
  SubscriptionView: contract.SubscriptionView,
  SubscriptionStep: contract.SubscriptionStep,
  SubscriptionLogin: contract.SubscriptionLogin,
  SubscriptionSubmitted: contract.SubscriptionSubmitted,
  SubscriptionModels: contract.SubscriptionModels,
  ModelSettingSaved: contract.ModelSettingSaved,
  BackgroundModelSaved: contract.BackgroundModelSaved,
  BackgroundModelUndone: contract.BackgroundModelUndone,
  ModelFallbackSaved: contract.ModelFallbackSaved,
  HouseholdShared: contract.HouseholdShared,
};
export const PROVIDER_INPUTS = {
  BudgetSet: contract.BudgetSet,
  FixedCostAdd: contract.FixedCostAdd,
  NoBody: contract.NoBody,
  OpenRouterKey: contract.OpenRouterKey,
  ModelEnable: contract.ModelEnable,
  CustomProviderInput: contract.CustomProviderInput,
  CustomFilter: contract.CustomFilter,
  CustomModelEnable: contract.CustomModelEnable,
  CustomModelAdd: contract.CustomModelAdd,
  SubscriptionRespond: contract.SubscriptionRespond,
  ModelSettingSet: contract.ModelSettingSet,
  ModelSettingUndo: contract.ModelSettingUndo,
  BackgroundModelSet: contract.BackgroundModelSet,
  ModelFallbackSet: contract.ModelFallbackSet,
  ModelFallbackUndo: contract.ModelFallbackUndo,
  ModelFallbackSameModel: contract.ModelFallbackSameModel,
  HouseholdShare: contract.HouseholdShare,
};
export const PROVIDER_ENVELOPES = Object.fromEntries(
  Object.entries(PROVIDER_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);

type OperationBuilder = (
  operationId: string,
  description: string,
  response: string,
  options?: { parameters?: unknown[]; body?: string; status?: string; refusals?: string[] },
) => unknown;
type Parameter = (name: string) => unknown;

export function providerPaths(operation: OperationBuilder, parameter: Parameter, query: Parameter) {
  const providerId = parameter('providerId'),
    flowId = parameter('flowId'),
    job = parameter('job');
  return {
    '/api/v1/usage': {
      get: operation(
        'usage.read',
        "One month's usage and cost for the signed-in account (this month when `month` is left out); the owner also sees the workspace total",
        'Usage',
        { parameters: [query('month')] },
      ),
    },
    '/api/v1/budgets': {
      post: operation(
        'budget.set',
        "A monthly limit set or, with null, removed, for OpenRouter, cloud computers, speech, web search or everything; answers with the month's usage",
        'Usage',
        { body: 'BudgetSet' },
      ),
    },
    '/api/v1/fixed-costs': {
      post: operation(
        'fixed_cost.add',
        'A fixed monthly cost (a server, a domain), for the owner',
        'Usage',
        { body: 'FixedCostAdd' },
      ),
    },
    '/api/v1/fixed-costs/{fixedCostId}/remove': {
      post: operation('fixed_cost.remove', 'A fixed cost removed from today on', 'Usage', {
        parameters: [parameter('fixedCostId')],
        body: 'NoBody',
      }),
    },
    '/api/v1/providers/openrouter': {
      get: operation(
        'openrouter.read',
        "The account's OpenRouter settings and model list; the key itself never comes back, only its last four characters",
        'OpenRouterView',
      ),
    },
    '/api/v1/providers/openrouter/key': {
      post: operation(
        'openrouter.key.set',
        "The account's OpenRouter key saved, or replaced",
        'OpenRouterView',
        { body: 'OpenRouterKey' },
      ),
    },
    '/api/v1/providers/openrouter/key/remove': {
      post: operation(
        'openrouter.key.remove',
        "The account's OpenRouter key removed",
        'OpenRouterView',
        { body: 'NoBody' },
      ),
    },
    '/api/v1/providers/openrouter/models/enabled': {
      post: operation(
        'openrouter.model.enable',
        "An OpenRouter model shown in, or hidden from, the account's pickers",
        'OpenRouterView',
        { body: 'ModelEnable' },
      ),
    },
    '/api/v1/providers/openrouter/refresh': {
      post: operation(
        'openrouter.refresh',
        "The account's OpenRouter model list fetched again",
        'OpenRouterView',
        { body: 'NoBody' },
      ),
    },
    '/api/v1/providers/openrouter/rankings/key': {
      post: operation(
        'rankings.key.set',
        'The Artificial Analysis key that ranks the models for the workspace, for the owner',
        'OpenRouterView',
        { body: 'OpenRouterKey' },
      ),
    },
    '/api/v1/providers/openrouter/rankings/key/remove': {
      post: operation(
        'rankings.key.remove',
        'The Artificial Analysis key removed, for the owner',
        'OpenRouterView',
        { body: 'NoBody' },
      ),
    },
    '/api/v1/providers/custom': {
      get: operation(
        'custom_provider.list',
        "The OpenAI-compatible providers the account may use; the owner's show a member no address or key",
        'CustomProviders',
      ),
      post: operation(
        'custom_provider.create',
        'A provider tested, then saved with its key; a name already used is refused',
        'CustomProvider',
        { body: 'CustomProviderInput', status: '201' },
      ),
    },
    '/api/v1/providers/custom/test': {
      post: operation(
        'custom_provider.test',
        "A provider's address and key tried, saving nothing",
        'CustomProviderTested',
        { body: 'CustomProviderInput' },
      ),
    },
    '/api/v1/providers/custom/{providerId}/refresh': {
      post: operation(
        'custom_provider.refresh',
        "The provider's model list fetched again",
        'CustomProvider',
        { parameters: [providerId], body: 'NoBody' },
      ),
    },
    '/api/v1/providers/custom/{providerId}/filter': {
      post: operation(
        'custom_provider.filter',
        'The patterns that limit which models the provider may offer',
        'CustomProvider',
        { parameters: [providerId], body: 'CustomFilter' },
      ),
    },
    '/api/v1/providers/custom/{providerId}/models/enabled': {
      post: operation(
        'custom_provider.model.enable',
        'A provider model shown in, or hidden from, the pickers',
        'CustomProvider',
        { parameters: [providerId], body: 'CustomModelEnable' },
      ),
    },
    '/api/v1/providers/custom/{providerId}/models': {
      post: operation(
        'custom_provider.model.add',
        'A model the provider does not list, added by hand',
        'CustomProvider',
        { parameters: [providerId], body: 'CustomModelAdd' },
      ),
    },
    '/api/v1/providers/custom/{providerId}/remove': {
      post: operation(
        'custom_provider.remove',
        'The provider and its key removed; answers with the providers left',
        'CustomProviders',
        { parameters: [providerId], body: 'NoBody' },
      ),
    },
    '/api/v1/providers/subscription': {
      get: operation(
        'subscription.read',
        'The ChatGPT sign-in: whether it is connected, and the flow in progress',
        'SubscriptionView',
      ),
    },
    '/api/v1/providers/subscription/flows': {
      post: operation(
        'subscription.start',
        'A ChatGPT sign-in started; one person signs in at a time',
        'SubscriptionLogin',
        { body: 'NoBody', status: '202' },
      ),
    },
    '/api/v1/providers/subscription/flows/{flowId}/respond': {
      post: operation(
        'subscription.respond',
        'The callback address pasted back to finish a sign-in',
        'SubscriptionSubmitted',
        { parameters: [flowId], body: 'SubscriptionRespond' },
      ),
    },
    '/api/v1/providers/subscription/flows/{flowId}/cancel': {
      post: operation(
        'subscription.cancel',
        'A sign-in in progress cancelled',
        'SubscriptionLogin',
        { parameters: [flowId], body: 'NoBody' },
      ),
    },
    '/api/v1/providers/subscription/sign-out': {
      post: operation(
        'subscription.sign_out',
        'The stored ChatGPT sign-in removed',
        'SubscriptionModels',
        { body: 'NoBody' },
      ),
    },
    '/api/v1/providers/subscription/refresh': {
      post: operation(
        'subscription.refresh',
        'The models the sign-in unlocks, loaded again',
        'SubscriptionModels',
        { body: 'NoBody' },
      ),
    },
    '/api/v1/model-settings/{job}': {
      post: operation(
        'model_setting.set',
        "The workspace's model for a job, or what its pickers list, against the revision the owner saw",
        'ModelSettingSaved',
        { parameters: [job], body: 'ModelSettingSet' },
      ),
    },
    '/api/v1/model-settings/{job}/undo': {
      post: operation(
        'model_setting.undo',
        'The last model choice for a job put back, if nothing newer exists',
        'ModelSettingSaved',
        { parameters: [job], body: 'ModelSettingUndo' },
      ),
    },
    '/api/v1/background-models/{job}': {
      post: operation(
        'background_model.set',
        "The model the account's own background job uses, or null to turn it off",
        'BackgroundModelSaved',
        { parameters: [job], body: 'BackgroundModelSet' },
      ),
    },
    '/api/v1/background-models/{job}/undo': {
      post: operation(
        'background_model.undo',
        'The last background-model choice put back, if nothing newer exists',
        'BackgroundModelUndone',
        { parameters: [job], body: 'ModelSettingUndo' },
      ),
    },
    '/api/v1/model-fallback': {
      post: operation(
        'model_fallback.set',
        'The models to try, in order, when the chosen one cannot run',
        'ModelFallbackSaved',
        { body: 'ModelFallbackSet' },
      ),
    },
    '/api/v1/model-fallback/undo': {
      post: operation(
        'model_fallback.undo',
        'The last fallback change put back, if nothing newer exists',
        'ModelFallbackSaved',
        { body: 'ModelFallbackUndo' },
      ),
    },
    '/api/v1/model-fallback/same-model': {
      post: operation(
        'model_fallback.same_model',
        "Whether to try the same model through the account's other providers first",
        'ModelFallbackSaved',
        { body: 'ModelFallbackSameModel' },
      ),
    },
    '/api/v1/household/sharing': {
      post: operation(
        'household.share',
        'The owner lends, or takes back, their key for one service to the household',
        'HouseholdShared',
        { body: 'HouseholdShare' },
      ),
    },
  };
}

export type ProviderRouteContext = {
  application: Partial<ProviderApplication>;
  principal: (value: Principal | undefined) => Principal;
  reply: (c: Context<Environment>, data: unknown, status?: 200 | 201 | 202) => Response;
  noQuery: (url: string) => void;
  uniqueQuery: (url: string, allowed: readonly string[]) => Record<string, string>;
  jsonBody: (c: Context<Environment>) => Promise<unknown>;
};

export function registerProviderRoutes(app: Hono<Environment>, ctx: ProviderRouteContext) {
  const { application, principal, reply, noQuery, uniqueQuery, jsonBody } = ctx;
  const providers = () => {
    if (!application.readUsage || !application.shareWithHousehold)
      throw new ApplicationFailure('unavailable', 'Providers and budgets are unavailable.');
    return application as Required<ProviderApplication>;
  };
  const small = bodyLimit({ maxSize: 65536 });
  const who = (c: Context<Environment>) => principal(c.env.principal);
  const read = (
    path: string,
    run: (ops: Required<ProviderApplication>, who: Principal) => Promise<unknown>,
  ) =>
    app.get(path, async (c) => {
      const ops = providers();
      noQuery(c.req.url);
      return reply(c, await run(ops, who(c)));
    });
  const write = (
    path: string,
    run: (
      ops: Required<ProviderApplication>,
      who: Principal,
      params: Record<string, string>,
      body: unknown,
    ) => Promise<unknown>,
    status: 200 | 201 | 202 = 200,
  ) =>
    app.post(path, small, async (c) => {
      const ops = providers();
      noQuery(c.req.url);
      return reply(c, await run(ops, who(c), c.req.param(), await jsonBody(c)), status);
    });

  app.get('/api/v1/usage', async (c) => {
    const ops = providers();
    return reply(c, await ops.readUsage(who(c), uniqueQuery(c.req.url, ['month'])));
  });
  write('/api/v1/budgets', (ops, p, _, body) => ops.setBudget(p, body));
  write('/api/v1/fixed-costs', (ops, p, _, body) => ops.addFixedCost(p, body));
  write('/api/v1/fixed-costs/:fixedCostId/remove', (ops, p, a, body) =>
    ops.removeFixedCost(p, a.fixedCostId!, body),
  );
  read('/api/v1/providers/openrouter', (ops, p) => ops.readOpenrouter(p));
  write('/api/v1/providers/openrouter/key', (ops, p, _, body) => ops.setOpenrouterKey(p, body));
  write('/api/v1/providers/openrouter/key/remove', (ops, p, _, body) =>
    ops.removeOpenrouterKey(p, body),
  );
  write('/api/v1/providers/openrouter/models/enabled', (ops, p, _, body) =>
    ops.enableOpenrouterModel(p, body),
  );
  write('/api/v1/providers/openrouter/refresh', (ops, p, _, body) =>
    ops.refreshOpenrouter(p, body),
  );
  write('/api/v1/providers/openrouter/rankings/key', (ops, p, _, body) =>
    ops.setRankingsKey(p, body),
  );
  write('/api/v1/providers/openrouter/rankings/key/remove', (ops, p, _, body) =>
    ops.removeRankingsKey(p, body),
  );
  read('/api/v1/providers/custom', (ops, p) => ops.listCustomProviders(p));
  write('/api/v1/providers/custom', (ops, p, _, body) => ops.createCustomProvider(p, body), 201);
  write('/api/v1/providers/custom/test', (ops, p, _, body) => ops.testCustomProvider(p, body));
  write('/api/v1/providers/custom/:providerId/refresh', (ops, p, a, body) =>
    ops.refreshCustomProvider(p, a.providerId!, body),
  );
  write('/api/v1/providers/custom/:providerId/filter', (ops, p, a, body) =>
    ops.filterCustomProvider(p, a.providerId!, body),
  );
  write('/api/v1/providers/custom/:providerId/models/enabled', (ops, p, a, body) =>
    ops.enableCustomModel(p, a.providerId!, body),
  );
  write('/api/v1/providers/custom/:providerId/models', (ops, p, a, body) =>
    ops.addCustomModel(p, a.providerId!, body),
  );
  write('/api/v1/providers/custom/:providerId/remove', (ops, p, a, body) =>
    ops.removeCustomProvider(p, a.providerId!, body),
  );
  read('/api/v1/providers/subscription', (ops, p) => ops.readSubscription(p));
  write(
    '/api/v1/providers/subscription/flows',
    (ops, p, _, body) => ops.startSubscription(p, body),
    202,
  );
  write('/api/v1/providers/subscription/flows/:flowId/respond', (ops, p, a, body) =>
    ops.respondSubscription(p, a.flowId!, body),
  );
  write('/api/v1/providers/subscription/flows/:flowId/cancel', (ops, p, a, body) =>
    ops.cancelSubscription(p, a.flowId!, body),
  );
  write('/api/v1/providers/subscription/sign-out', (ops, p, _, body) =>
    ops.signOutSubscription(p, body),
  );
  write('/api/v1/providers/subscription/refresh', (ops, p, _, body) =>
    ops.refreshSubscription(p, body),
  );
  write('/api/v1/model-settings/:job', (ops, p, a, body) => ops.setModelSetting(p, a.job!, body));
  write('/api/v1/model-settings/:job/undo', (ops, p, a, body) =>
    ops.undoModelSetting(p, a.job!, body),
  );
  write('/api/v1/background-models/:job', (ops, p, a, body) =>
    ops.setBackgroundModel(p, a.job!, body),
  );
  write('/api/v1/background-models/:job/undo', (ops, p, a, body) =>
    ops.undoBackgroundModel(p, a.job!, body),
  );
  write('/api/v1/model-fallback', (ops, p, _, body) => ops.setModelFallback(p, body));
  write('/api/v1/model-fallback/undo', (ops, p, _, body) => ops.undoModelFallback(p, body));
  write('/api/v1/model-fallback/same-model', (ops, p, _, body) => ops.setSameModel(p, body));
  write('/api/v1/household/sharing', (ops, p, _, body) => ops.shareWithHousehold(p, body));
}
