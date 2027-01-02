import { researchTurn, reviewResearch } from './research-review.ts';
import { createMeteredRouting } from './metered-routing.ts';
import { lazyStream } from '@earendil-works/pi-ai';

import { OPENROUTER } from './openrouter.ts';

import { WORKSPACE_OWNER, SELF } from '../access/index.ts';

import { OWN_SIGN_IN } from './subscriptions.ts';

import { viaMeta, isCustomProvider } from '../vault/index.ts';

import type { AssistantMessageEvent, Context, Usage } from '@earendil-works/pi-ai';

import type { CostMeta, Costs } from '../spend/index.ts';

import type { ModelCallOptions, ModelRef, ModelResponse, ModelSet, PiModel } from './model-ref.ts';

import type {
  ModelUsage,
  MeteredOptions,
  MeteredModels,
  CostOwner,
  Begun,
  Requester,
  AttemptLedger,
  FailedRoute,
  RouteCheck,
  Forwarded,
  UtilityJobModels,
  Attempt,
} from './metered-types.ts';

import { reasonOf } from './model-route-reasons.ts';

export type { CostOwner } from './metered-types.ts';

export type { Requester } from './metered-types.ts';

export type { ModelUsage } from './metered-types.ts';

export type { SkipReason } from './metered-types.ts';

export type { RouteCheck } from './metered-types.ts';

export type { AttemptLedger } from './metered-types.ts';

export type { FallbackRouting } from './metered-types.ts';

export type { MeteredOptions } from './metered-types.ts';

export type { UtilityJobModels } from './metered-types.ts';

export type { MeteredModels } from './metered-types.ts';

export { reasonOf } from './model-route-reasons.ts';

export { SKIP_REASONS } from './model-route-reasons.ts';

export function recordModelUsage(
  costs: Pick<Costs, 'record'>,
  {
    who,
    model,
    message,
    kind,
    extra = null,
    via = SELF,
    runUsage = null,
    report = () => {},
  }: ModelUsage,
): boolean {
  if (!model) return true;
  const usage: Partial<Usage> = message?.usage || {};
  const quantity = {
    inputTokens: usage.input || 0,
    outputTokens: usage.output || 0,
    cacheRead: usage.cacheRead || 0,
    cacheWrite: usage.cacheWrite || 0,
  };
  const sent = Object.values(quantity).some(Boolean);
  if (!extra && !sent) return true;
  const paid = model.provider === OPENROUTER,
    custom = isCustomProvider(model.provider);
  const amount = Math.max(0, Math.round((usage.cost?.total || 0) * 1_000_000));
  const pricing = paid ? 'metered' : custom ? 'free' : 'included_in_subscription';
  const meta = {
    stopReason: String(message?.stopReason ?? 'unknown').slice(0, 40),
    ...(extra || {}),
    ...viaMeta(via),
  } as CostMeta;
  if (paid && ['error', 'aborted'].includes(message?.stopReason as string))
    meta.usageIncomplete = true;
  try {
    costs.record({
      account: who?.account ?? WORKSPACE_OWNER,
      botId: who?.botId ?? null,
      chatId: who?.chatId ?? null,
      runId: who?.runId ?? null,
      source: paid ? 'openrouter' : custom ? 'custom_model' : 'subscription_model',
      kind,
      resource: `${model.provider}/${model.id}`,
      quantity,
      amountMicros: pricing === 'metered' ? amount : null,
      pricing,
      meta,
    });
  } catch (error) {
    report(error);
    return false;
  }
  if (runUsage && kind === 'conversation' && who?.runId && sent) {
    try {
      runUsage(who.runId, quantity);
    } catch (error) {
      report(error);
    }
  }
  return true;
}

export function meteredModels<Models extends ModelSet>(
  models: Models,
  {
    db,
    requestOf,
    openrouter,
    custom = null,
    costs,
    runUsage = null,
    fallback = null,
    subscriptionFor = null,
    onConversationStart = () => {},
    report = () => {},
  }: MeteredOptions,
): Models & MeteredModels {
  db.exec(
    'CREATE TABLE IF NOT EXISTS provider_sessions (sessionId TEXT PRIMARY KEY, chatId TEXT NOT NULL)',
  );
  const bindSession = (sessionId: unknown, chatId: unknown) => {
    if (
      typeof sessionId === 'string' &&
      sessionId &&
      (typeof chatId === 'string' || typeof chatId === 'number')
    )
      db.prepare('INSERT OR IGNORE INTO provider_sessions VALUES (?,?)').run(sessionId, chatId);
  };
  const chatOf = (sessionId: unknown) =>
    typeof sessionId === 'string'
      ? (
          db.prepare('SELECT chatId FROM provider_sessions WHERE sessionId=?').get(sessionId) as
            | { chatId: string }
            | undefined
        )?.chatId
      : undefined;

  const record = (
    who: CostOwner | null | undefined,
    begun: Begun,
    message: ModelResponse | undefined,
    kind: string,
    extra: CostMeta | null = null,
  ) => {
    const save = () =>
      recordModelUsage(costs, {
        who,
        model: begun.model,
        message,
        kind,
        extra,
        via: begun.via,
        runUsage,
        report,
      });
    if (!begun.hold) return save();
    const usage = message?.usage;
    const observed = [usage?.input, usage?.output, usage?.cacheRead, usage?.cacheWrite].some(
      (value) => value! > 0,
    );
    begun.hold.finish({
      complete: observed && ['stop', 'toolUse', 'length'].includes(message?.stopReason as string),
      record: save,
    });
  };
  const started = (who: Requester | null | undefined, model: PiModel, kind: string) => {
    if (!['conversation', 'attachment_reading'].includes(kind) || !who?.runId) return;
    try {
      onConversationStart(who, model);
    } catch (error) {
      report(error);
    }
  };

  function start(
    who: Requester | null | undefined,
    model: PiModel,
    context: Context,
    rest: ModelCallOptions,
  ): Begun {
    if (who?.valid && !who.valid())
      throw new Error('Background job ownership changed. Nothing was sent.');
    rest.signal?.throwIfAborted();
    if (isCustomProvider(model.provider)) {
      if (!who || !custom)
        throw new Error(
          'Botroom couldn’t tell which account this request is for. Nothing was sent.',
        );
      return {
        stream: custom.stream(who.account, model, context, rest),
        model,
        via: custom.via(who.account, model.provider) ?? SELF,
      };
    }
    if (model.provider !== OPENROUTER) {
      if (!subscriptionFor) return { stream: models.streamSimple(model, context, rest), model };
      if (!who?.account)
        throw new Error(
          'Botroom couldn’t tell which account this ChatGPT request is for. Nothing was sent.',
        );
      const own = subscriptionFor(who.account);
      if (!own) throw new Error(OWN_SIGN_IN);
      const via = own.via(model);
      return { stream: own.streamSimple(model, context, rest), model, via };
    }
    if (!who)
      throw new Error(
        'Botroom couldn’t tell which account this OpenRouter request is for. Nothing was sent.',
      );
    const begun = openrouter.begin({ account: who.account, model, context });
    let stream: Begun['stream'];
    try {
      stream = models.streamSimple(begun.model, context, {
        ...rest,
        apiKey: begun.apiKey,
        maxRetries: 0,
        fetch: begun.hold.fetch(rest.fetch ?? globalThis.fetch),
      });
    } catch (error) {
      begun.hold.finish();
      throw error;
    }
    return { stream, model: begun.model, via: begun.via, hold: begun.hold };
  }

  const metered =
    (baseKind: string) =>
    (model: PiModel, context: Context, options: ModelCallOptions = {}) =>
      lazyStream(model, async () => {
        const { apiKey: _caller, costKind, assertCurrent, neverSent, ...rest } = options ?? {};
        const kind =
          baseKind === 'conversation' && costKind === 'attachment_reading' ? costKind : baseKind;
        const chatId = chatOf(rest.sessionId);
        const request = chatId ? requestOf(chatId) : null;
        const who = assertCurrent
          ? ({
              ...request,
              valid: () => {
                assertCurrent();
                return !!request && (request.valid?.() ?? true);
              },
            } as Requester)
          : request;
        const callRest =
          kind === 'conversation' && who?.reasoning ? { ...rest, reasoning: who.reasoning } : rest;
        const turn = kind === 'conversation' && who?.runId ? researchTurn(context) : null;
        const checked = (stream: Begun['stream']) =>
          turn
            ? reviewResearch(turn, stream, model, utility(who, 'conversation'), rest.signal)
            : stream;
        if (fallback && who?.runId)
          return checked(routed(who, model, context, callRest, kind, { neverSent }));
        let begun: Begun;
        try {
          begun = start(who, model, context, callRest);
        } catch (error) {
          neverSent?.();
          throw error;
        }
        started(who, begun.model, kind);
        void begun.stream.result().then(
          (message) => record(who, begun, message, kind),
          () => begun.hold?.finish(),
        );
        return checked(begun.stream);
      });

  const routed = createMeteredRouting({ fallback, start, started, record });

  const utility = (
    who: (CostOwner & Pick<Requester, 'valid'>) | null | undefined,
    kind: string,
  ): UtilityJobModels => ({
    getModel: (provider, id) => proxy.getModel(provider, id),
    plan: (selected) =>
      who?.account && fallback?.plan ? fallback.plan(who.account, selected) : null,
    streamSimple: (model, context, options = {}) => {
      if (!model) throw new Error('No model available for utility call.');
      return lazyStream(model, async () => {
        const { apiKey: _caller, costKind: _hint, ...rest } = options ?? {};
        const job = {
          account: who?.account ?? null,
          chatId: who?.chatId ?? null,
          botId: who?.botId ?? null,
          runId: who?.runId ?? null,
          valid: who?.valid,
        };
        if (!fallback || !job.account) {
          const begun = start(job.account ? (job as Requester) : null, model, context, rest);
          void begun.stream.result().then(
            (message) => record(job, begun, message, kind),
            () => begun.hold?.finish(),
          );
          return begun.stream;
        }
        const rows: Attempt[] = [];
        return routed(job as Requester, model, context, rest, kind, {
          ledger: {
            attempts: () => rows.slice(),
            record: (_runId, row) => rows.push({ failure: null, ...row }),
          },
        });
      });
    },
  });

  const conversation = metered('conversation'),
    compaction = metered('compaction');
  const proxy = new Proxy(models, {
    get(target, key) {
      if (key === 'streamSimple') return conversation;
      if (key === 'completeSimple')
        return (model: PiModel, context: Context, options?: ModelCallOptions) =>
          compaction(model, context, options).result();
      if (key === 'bindSession') return bindSession;
      if (key === 'utility') return utility;
      if (key === 'getModel')
        return (provider: string, id: string) =>
          isCustomProvider(provider)
            ? custom?.resolverModel(provider, id)
            : (target.getModel(provider, id) ??
              (provider === OPENROUTER ? openrouter.resolverModel?.(id) : undefined));
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return proxy as Models & MeteredModels;
}
