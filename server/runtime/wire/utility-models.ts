import {
  DelegatedModels,
  meteredModels,
  OPENROUTER,
  BACKGROUND_JOBS,
  createNarrationGenerator,
  selectUtilityModel,
} from '../../models/index.ts';
import { parseNarrationResponse } from '../../voice/index.ts';
import { DelegatedRuns } from '../../work/index.ts';
import { createInputGate, ConversationLife } from '../../conversation/index.ts';
import type { BackgroundJob, ModelChoiceRef, ModelRef } from '../../models/index.ts';
import type { Late } from './late.ts';
import type { Supplied, JobCost, OwnerOf } from './options.ts';
import type { StoresStage } from './stores.ts';
import type { ProvidersStage } from './providers.ts';

type Before = Pick<
  Supplied,
  'acknowledgementOptions' | 'understandingOptions' | 'prepareRequests'
> &
  Pick<StoresStage, 'store' | 'requestDispatches' | 'policy' | 'privacy' | 'attachments'> &
  Pick<
    ProvidersStage,
    | 'subscriptions'
    | 'guardedModels'
    | 'costs'
    | 'budgets'
    | 'openrouter'
    | 'customProviders'
    | 'voice'
    | 'requestOf'
    | 'fallback'
    | 'routesNow'
    | 'modelFallback'
    | 'modelName'
  >;

export function wireUtilityModels(before: Before, late: Late) {
  const {
    acknowledgementOptions,
    understandingOptions,
    prepareRequests,
    store,
    requestDispatches,
    policy,
    privacy,
    attachments,
    subscriptions,
    guardedModels,
    costs,
    budgets,
    openrouter,
    customProviders,
    voice,
    requestOf,
    fallback,
    routesNow,
    modelFallback,
    modelName,
  } = before;
  const delegatedModels = new DelegatedModels(store.db);
  const delegatedRuns = new DelegatedRuns(store.db);
  const preparationEnabled = acknowledgementOptions.enabled ?? prepareRequests;
  const understandingEnabled = understandingOptions.enabled ?? prepareRequests;
  const metered = meteredModels(guardedModels, {
    db: store.db,
    requestOf,
    subscriptionFor: (account) => subscriptions.modelsFor(account),
    openrouter,
    custom: customProviders,
    costs,
    fallback,
    runUsage: (runId, usage) => store.addRunUsage(runId, usage),
    onConversationStart: (who) => late.acknowledgements?.cancel(who.runId!),
    report: () => store.log(null, 'costs', 'A model usage record could not be saved.'),
  });
  const inputGate = createInputGate(attachments, metered, {
    beforeDispatch: (permit) => {
      for (const runId of permit.runs) late.itemExecutions?.assertModel(runId);
      if (permit.hasQuotes)
        for (const runId of permit.runs) {
          const run = store.db.prepare('SELECT rootRunId FROM runs WHERE id=?').get(runId) as
            | { rootRunId: string }
            | undefined;
          if (!run) throw new Error('Quoted context lost its active request.');
          store.markLabels(run.rootRunId, { integrity: 'untrusted', confidentiality: 'private' });
        }
      requestDispatches.claim(permit.runs, permit.generationRequest);
    },
    neverSent: (permit) => requestDispatches.withdraw(permit.runs, permit.generationRequest),
  });
  const jobOf = (cost: JobCost, ownerOf: OwnerOf) => {
    let chat = null;
    try {
      chat = cost?.chatId ? store.chat(cost.chatId) : null;
    } catch {}
    const botId = chat?.botId ?? cost?.botId ?? null;
    const owner = ownerOf({ chat, botId });
    const audience = chat ? privacy.chatAudience(chat.id) : null;
    const exists = botId && store.db.prepare('SELECT 1 FROM bots WHERE id=?').get(botId);
    const account =
      !exists ||
      (cost?.chatId && !chat) ||
      (audience && (audience.size !== 1 || !audience.has(owner!)))
        ? null
        : owner;
    return { account, chatId: chat?.id ?? null, botId };
  };
  const utilityModels = (kind: string, ownerOf: OwnerOf) => (cost: JobCost) => {
    const job = jobOf(cost, ownerOf);
    return metered.utility(
      {
        ...job,
        valid: () => {
          const current = jobOf(cost, ownerOf);
          return (
            !!job.account &&
            current.account === job.account &&
            current.chatId === job.chatId &&
            current.botId === job.botId
          );
        },
      },
      kind,
    );
  };
  const offeredFor = (account: string | null) => (account ? subscriptions.choicesOf(account) : []);
  const runnableTarget = (account: string, selected: ModelChoiceRef | null | undefined) =>
    selected &&
    offeredFor(account).some((m) => m.provider === selected.provider && m.id === selected.id)
      ? selected
      : fallback.plan(account, selected ?? null);
  const smallModel = (account: string) =>
    selectUtilityModel(offeredFor(account)) ?? selectUtilityModel(late.choices);
  const dreamingModel = (account: string) => {
    const chosen = late.backgroundModels.effective(account, 'dream');
    return chosen ? { provider: chosen.provider, id: chosen.model } : smallModel(account);
  };
  const narrationGenerator = createNarrationGenerator(
    (scope: { account: string; chatId: string | null; botId: string | null }) =>
      metered.utility(scope, 'voice_narration'),
  );
  voice.setNarrationResolver(({ account, chatId, botId }) => {
    const offered = offeredFor(account);
    const target = runnableTarget(
      account,
      offered.length ? selectUtilityModel(offered) : dreamingModel(account),
    );
    const id = target?.id;
    if (!target || !id) return null;
    let model;
    try {
      model = metered.getModel(target.provider, id);
    } catch {
      return null;
    }
    if (!model) return null;
    const generate = narrationGenerator({ account, chatId, botId });
    return async ({ systemPrompt, userPrompt, signal }) => {
      const abortSignal = signal ?? new AbortController().signal;
      const result = await generate({
        model,
        systemPrompt,
        messages: [{ role: 'user', content: userPrompt, timestamp: Date.now() }],
        signal: abortSignal,
      });
      const text = result.content
        .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
        .map((part) => part.text)
        .join('');
      return parseNarrationResponse(text);
    };
  });
  const botSuggestGenerator = createNarrationGenerator(
    (scope: { account: string; chatId: null; botId: null }) =>
      metered.utility(scope, 'bot_suggest'),
  );
  const completeBotSuggestion = async (
    account: string,
    systemPrompt: string,
    userPrompt: string,
    signal: AbortSignal,
  ): Promise<string | null> => {
    const offered = offeredFor(account);
    const target = runnableTarget(
      account,
      offered.length ? selectUtilityModel(offered) : dreamingModel(account),
    );
    const id = target?.id;
    if (!target || !id) return null;
    let model;
    try {
      model = metered.getModel(target.provider, id);
    } catch {
      return null;
    }
    if (!model) return null;
    const generate = botSuggestGenerator({ account, chatId: null, botId: null });
    const result = await generate({
      model,
      systemPrompt,
      messages: [{ role: 'user', content: userPrompt, timestamp: Date.now() }],
      signal,
    });
    const text = result.content
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
      .join('');
    return text.trim() || null;
  };
  const jobChoices = (ownerOf: OwnerOf) => (cost: JobCost) =>
    offeredFor(jobOf(cost, ownerOf).account);
  const dreamPreference = (ownerOf: OwnerOf) => (cost: JobCost) => {
    const { account } = jobOf(cost, ownerOf);
    const model = account ? dreamingModel(account) : null;
    return model ? { provider: model.provider, model: model.id } : null;
  };
  const chatOwner: OwnerOf = ({ chat }) => (chat ? privacy.chatOwner(chat.id) : null);
  const botOwner: OwnerOf = ({ botId }) =>
    botId && store.db.prepare('SELECT 1 FROM bots WHERE id=?').get(botId)
      ? privacy.botOwner(botId)
      : null;
  const backgroundView = (account: string) => {
    const view: { subscription: boolean; [job: string]: unknown } = {
      subscription: subscriptions.choicesOf(account).length > 0,
    };
    const status = (ref: ModelRef) => {
      const resolved = fallback.resolve(account, ref, null);
      if (resolved.skip) return resolved.skip;
      if (ref.provider === OPENROUTER) {
        if (openrouter.capReached(account)) return 'cap';
        if (budgets.overallReached(account)) return 'overall_cap';
      }
      return null;
    };
    for (const job of Object.keys(BACKGROUND_JOBS) as BackgroundJob[]) {
      const own = late.backgroundModels.own(account, job),
        ref = late.backgroundModels.effective(account, job);
      const selected =
        job === 'understanding'
          ? ref
            ? { provider: ref.provider, id: ref.model }
            : null
          : dreamingModel(account);
      const chosen = selected ? { provider: selected.provider, model: selected.id } : null;
      const skip = chosen ? status(chosen) : null;
      const start =
        chosen && !skip
          ? chosen
          : job === 'understanding'
            ? null
            : [...(chosen ? routesNow(account, chosen) : []), ...modelFallback.chain(account)].find(
                (candidate) => !status(candidate),
              );
      const named = start
        ? { provider: start.provider, id: start.model, name: modelName(account, start) }
        : null;
      view[job] = {
        chosen: ref,
        inherited: job === 'understanding' ? false : own === undefined,
        skip,
        model: named,
        revision: late.backgroundModels.revision(account, job),
      };
    }
    return view;
  };
  const conversationLife = new ConversationLife(store);
  const privateOwner = (chatId: string) => {
    let chat;
    try {
      chat = store.chat(chatId);
    } catch {
      return null;
    }
    if (chat.parentId || privacy.isGroupChat(chatId)) return null;
    const owner = privacy.chatOwner(chatId),
      audience = privacy.chatAudience(chatId);
    return audience.size === 1 && audience.has(owner) ? owner : null;
  };
  const contextScope = (chatId: string) => {
    const chat = store.chat(chatId);
    const revision =
      (
        store.db
          .prepare(
            "SELECT MAX(id) AS revision FROM sharing_audit WHERE (subject='chat' AND subjectId=?) OR (subject='bot' AND subjectId=?)",
          )
          .get(chat.rootId, chat.botId) as { revision: number | null }
      ).revision ?? 0;
    return JSON.stringify([
      privacy.chatOwner(chat.id),
      privacy.botOwner(chat.botId),
      [...privacy.chatAudience(chat.id)].sort(),
      revision,
    ]);
  };
  return {
    delegatedModels,
    delegatedRuns,
    preparationEnabled,
    understandingEnabled,
    metered,
    inputGate,
    jobOf,
    utilityModels,
    offeredFor,
    runnableTarget,
    dreamingModel,
    jobChoices,
    dreamPreference,
    chatOwner,
    botOwner,
    backgroundView,
    conversationLife,
    privateOwner,
    contextScope,
    completeBotSuggestion,
  };
}

export type UtilityModelsStage = ReturnType<typeof wireUtilityModels>;
