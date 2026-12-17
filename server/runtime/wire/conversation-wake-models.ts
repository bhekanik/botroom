import { WORKSPACE_OWNER } from '../../access/index.ts';
import type { PiViewState } from '../../conversation/index.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createRegistry } from '@earendil-works/pi-durable';
import {
  createArrivalAccess,
  createArrivalReaders,
  createArrivalRunner,
  createInboxOffer,
  createStandingReady,
  createStandingRun,
  createWakeRuns,
  createWebhookRunner,
  createHeartbeatRunner,
  siblingRhythm,
  fingerprintSnapshot,
  HeartbeatStore,
  readWatchedItem,
  Wake,
  wakeReply,
  WebhookStore,
  createGoalRuns,
} from '../../work/index.ts';
import type { WorkItems, WorkWatches, Helpers, Mandates } from '../../work/index.ts';
import type { PublicResearch } from '../../tools/index.ts';
import type { createConversationRecord, createChats } from '../../conversation/index.ts';
import type { createDesks } from '../../bots/index.ts';
import { ModelSettings, BackgroundModels, strongDefault } from '../../models/index.ts';
import type { Late } from './late.ts';
import type { ConversationInput } from './conversation-options.ts';

type Extra = {
  workItems: WorkItems;
  helpers: Helpers;
  publicResearch: PublicResearch;
  desks: ReturnType<typeof createDesks>;
  record: ReturnType<typeof createConversationRecord>;
  recording: <Written>(chatId: string, write: () => Written) => Written | null;
  mandates: Mandates;
  watches: WorkWatches;
  startChat: ReturnType<typeof createChats>['startChat'];
  startTaskChat: ReturnType<typeof createChats>['startTaskChat'];
  monitor(id: string): Promise<PiViewState['value']>;
};

export function wireConversationWakeModels(before: ConversationInput, late: Late, extra: Extra) {
  const {
    watchOptions,
    store,
    policy,
    privacy,
    preferences,
    openrouter,
    customProviders,
    usableModels,
    delegatedRuns,
    modelFallback,
    watchSources,
    standingActions,
    standingGrants,
    mail,
    appConnections,
    execution,
    providerKeys,
    groups,
    clock,
    budgets,
  } = before;
  const {
    workItems,
    helpers,
    publicResearch,
    desks,
    record,
    recording,
    mandates,
    watches,
    startChat,
    startTaskChat,
    monitor,
  } = extra;
  const {
    startHelperChat,
    childAuthority,
    attenuateFor,
    runWorkItemWake,
    runWorkItemChangeWake,
    runArrivalWake,
    runWebhookWake,
    runHeartbeatWake,
    assistantText,
  } = createWakeRuns({
    store,
    startChat: (...args) => startChat(...args),
    startTaskChat: (...args) => startTaskChat(...args),
    submit: (...a) => late.submit(...a),
    monitor,
    desks,
    workItems,
    helpers,
    delegatedRuns,
    publicResearch,
    standingGrants,
    policy,
    privacy,
    initiativeRoot: (rootRunId) => late.initiativeRoot(rootRunId),
    get toolDefinitions() {
      return late.toolDefinitions;
    },
  });
  const goalRuns = createGoalRuns({
    db: store.db,
    mandates,
    workItems,
    submit: (...a) => late.submit(...a),
    tell: (chatId, key, text, workItemId) =>
      recording(chatId, () =>
        record.result(chatId, { id: key, text, origin: 'goal', runId: null, workItemId }),
      ),
    botName: (botId) => store.bot(botId).name,
    zone: () => store.settings().timezone ?? undefined,
    cardLines: (cardId) => policy.card(cardId)?.payload.lines ?? [],
    log: (text) => store.log(null, 'goal', text),
  });
  const webhooks = new WebhookStore(store.db, providerKeys, clock);
  webhooks.recoverInterrupted();
  const webhookRunner = createWebhookRunner({
    store: webhooks,
    runWebhookWake: (target, requestId, prompt) =>
      runWebhookWake(target, requestId, prompt, (taskChatId) => {
        if (target.trustedSource)
          webhooks.markTrustedTask(taskChatId, target.triggerId, target.chatId);
      }),
    deliver: (deliveryId, target, content, result) =>
      recording(result.deskChatId ?? target.chatId, () =>
        record.result(result.deskChatId ?? target.chatId, {
          id: `webhook-${deliveryId}`,
          title: target.label,
          text: content,
          origin: 'wake',
          runId: result.runId,
        }),
      ),
    mayRun: (account, chatId) => {
      const groupId = groups.groupOfChat(chatId);
      return groupId
        ? groups.isMember(account, groupId) && !groups.get(groupId)?.archivedAt
        : privacy.canSendIn(account, chatId);
    },
    closing: () => late.closing,
    composioWebhookSecret: () => process.env.BOTROOM_COMPOSIO_WEBHOOK_SECRET ?? null,
    connectionEmail: (account, connectionId) =>
      appConnections.identityForConnection(account, connectionId),
    onChange: () => late.live?.touch(),
    now: clock,
    log: (text) => store.log(null, 'webhook', text),
  });
  late.webhooks = webhooks;
  late.webhookRunner = webhookRunner;
  const heartbeats = new HeartbeatStore(store.db, {
    now: clock,
    timezone: () => store.settings().timezone,
  });
  heartbeats.recoverInterrupted();
  heartbeats.seedOrientation(
    store
      .bots()
      .map((bot) => ({ id: bot.id, account: privacy.botOwner(bot.id) ?? WORKSPACE_OWNER })),
  );
  const botInfo = (botId: string) => {
    try {
      const bot = store.bot(botId);
      const owner = privacy.botOwner(botId) ?? WORKSPACE_OWNER;
      const payPerUse =
        usableModels(owner).find((m) => m.provider === bot.provider && m.id === bot.model)
          ?.payPerUse ?? bot.provider === 'openrouter';
      return { id: bot.id, name: bot.name, instructions: bot.instructions, payPerUse };
    } catch {
      return null;
    }
  };
  const spendBlocked = (account: string, botId: string, dailyCapMicros: number | null) => {
    if (budgets.overallReached(account) || openrouter.capReached(account)) return true;
    if (dailyCapMicros === null) return false;
    const dayStart = clock() - 24 * 3_600_000;
    const spent =
      (
        store.db
          .prepare(
            'SELECT COALESCE(SUM(amountMicros), 0) AS total FROM cost_events WHERE account=? AND botId=? AND at>=?',
          )
          .get(account, botId, dayStart) as { total: number } | undefined
      )?.total ?? 0;
    return spent >= dailyCapMicros;
  };
  const heartbeatRunner = createHeartbeatRunner({
    store: heartbeats,
    runHeartbeat: runHeartbeatWake,
    isTaintedRun: (runId) => Boolean(execution.trustOfRoot?.(runId).untrusted),
    deliver: async (heartbeatRunId, who, content, result) => {
      const deskChatId = result.deskChatId ?? (await desks.ensure(who.botId, who.account)).id;
      await late.deskMessage(deskChatId, {
        id: `heartbeat-${heartbeatRunId}`,
        text: content,
        origin: 'wake',
        runId: result.runId,
        taskChatId: result.taskChatId,
      });
    },
    botInfo,
    isDeskBusy: (botId, account) => {
      const desk = desks.current(botId, account);
      return Boolean(desk && store.run(desk.id));
    },
    spendBlocked,
    snapshotOf: (botId, account, since) => {
      const bot = store.bot(botId);
      const staleBefore = clock() - 24 * 3_600_000;
      const openWork = store.db
        .prepare(
          `SELECT COUNT(*) AS n, MAX(updated) AS maxUp FROM work_items
             WHERE botId=? AND account=? AND status IN ('open','waiting','blocked')`,
        )
        .get(botId, account) as { n: number; maxUp: number | null };
      const staleWork = (
        store.db
          .prepare(
            `SELECT COUNT(*) AS n FROM work_items
             WHERE botId=? AND account=? AND status IN ('open','waiting','blocked') AND updated<=?`,
          )
          .get(botId, account, staleBefore) as { n: number }
      ).n;
      const desk = desks.current(botId, account);
      const pendingCards = desk
        ? (
            store.db
              .prepare(`SELECT COUNT(*) AS n FROM policy_cards WHERE chatId=? AND status='pending'`)
              .get(desk.id) as { n: number }
          ).n
        : 0;
      const recentDesk = desk
        ? (
            store.db
              .prepare(
                `SELECT COUNT(*) AS n FROM runs
                 WHERE chatId=? AND created>? AND requestId NOT LIKE 'heartbeat-%'`,
              )
              .get(desk.id, since ?? 0) as { n: number }
          ).n
        : 0;
      const roster = store
        .bots()
        .filter((b) => privacy.ownsBot(account, b.id))
        .map((b) => ({ id: b.id, name: b.name }));
      return {
        botName: bot.name,
        openWorkCount: openWork.n,
        staleWorkCount: staleWork,
        pendingCardsCount: pendingCards,
        recentDeskMessages: recentDesk,
        rosterSummary: roster,
        fingerprint: fingerprintSnapshot({
          open: openWork.n,
          maxUp: openWork.maxUp,
          staleWork,
          pendingCards,
          recentDesk,
          rosterCount: roster.length,
        }),
      };
    },
    closing: () => late.closing,
    onChanged: () => late.live?.touch(),
    now: clock,
    log: (text) => store.log(null, 'heartbeat', text),
  });
  late.heartbeats = heartbeats;
  preferences.heartbeats = siblingRhythm(store, heartbeats);
  late.heartbeatRunner = heartbeatRunner;
  const wake = new Wake(store, workItems, {
    runWake: async (item) => (await goalRuns.run(item)) ?? runWorkItemWake(item),
    watches,
    runWatchWake: runWorkItemChangeWake,
    arrivals: { tick: () => late.arrivals.runner.tick() },
    webhooks: { tick: () => webhookRunner.tick() },
    heartbeats: { tick: () => heartbeatRunner.tick() },
    quietDefer: (botId, account, at) => heartbeats.nextAllowedForBot(botId, account, at),
    spendBlocked: (botId, account) =>
      spendBlocked(account, botId, botInfo(botId)?.payPerUse ? 1_000_000 : null),
    delivered: (wakeId, item, content, result) =>
      recording(result.deskChatId!, () =>
        record.result(result.deskChatId!, {
          id: `wake-${wakeId}`,
          title: item.title,
          text: wakeReply(result) ?? content,
          origin: 'wake',
          runId: result.runId,
          workItemId: item.id,
        }),
      ),
    runFailure: (runId) => modelFallback.failure(runId),
    now: () => Date.now(),
    intervalMs: watchOptions.intervalMs ?? 60_000,
    log: (text) => store.log(null, 'wake', text),
  });
  const arrivalReaders = createArrivalReaders({ mail, appConnections, execution, clock });
  const arrivalAccess = createArrivalAccess({
    store,
    privacy,
    policy,
    readers: arrivalReaders,
    standingReady: createStandingReady({ mail, appConnections }),
    sources: watchSources,
    item: (chatId, account, itemId) => {
      watches.activeItem(watches.activeScope(chatId, account), itemId);
      if (watches.rowForItem(itemId))
        throw new Error('This item already watches a page. Remove that watch first.');
    },
  });
  late.arrivals = {
    sources: watchSources,
    access: arrivalAccess,
    actions: standingActions,
    grants: standingGrants,
    offer: createInboxOffer({
      db: store.db,
      now: clock,
      automation: () => late.automation,
      access: arrivalAccess,
      store,
    }),
    standing: createStandingRun({
      apps: appConnections,
      mail,
      actions: standingActions,
      grants: standingGrants,
    }),
    runner: createArrivalRunner({
      sources: watchSources,
      readers: arrivalReaders,
      authorize: arrivalAccess.authorize,
      wake,
      runArrivalWake,
      deliver: (wakeId, target, content, result) =>
        recording(result.deskChatId!, () =>
          record.result(result.deskChatId!, {
            id: `wake-${wakeId}`,
            title: target.title,
            text: wakeReply(result) ?? content,
            origin: 'wake',
            runId: result.runId,
            workItemId: target.workItemId ?? undefined,
          }),
        ),
      get automation() {
        return late.automation;
      },
      standingDone: (watchId, key) => standingActions.inWake(watchId, key),
      suppressed: (scheduleId) => late.automation.suppressedBy(scheduleId) !== null,
      needsReconnect: (target) => {
        const pending = appConnections.reconnects
          .open()
          .some((item) => item.account === target.account);
        if (!pending) return false;
        if (target.tool === 'mail_search') {
          const hasLocal = execution
            .workers()
            .some(
              (worker) =>
                worker.account === target.account &&
                !worker.revoked &&
                (worker.inventory?.connectors?.mxr?.accounts?.length ?? 0) > 0,
            );
          return !hasLocal && !appConnections.connected(target.account, 'gmail_search');
        }
        if (target.tool === 'calendar_read') {
          const hasLocal = execution
            .workers()
            .some(
              (worker) =>
                worker.account === target.account &&
                !worker.revoked &&
                ((worker.inventory?.connectors?.gog?.accounts?.length ?? 0) > 0 ||
                  (worker.inventory?.connectors?.gws?.accounts?.length ?? 0) > 0),
            );
          return !hasLocal && !appConnections.connected(target.account, 'google_calendar_events');
        }
        return false;
      },
      watchedItem: (itemId) => readWatchedItem(store.db, itemId),
      closing: () => late.closing,
      now: clock,
      log: (text) => store.log(null, 'wake', text),
    }),
  };
  const modelSettings = new ModelSettings(store, () => late.choices);
  const backgroundModels = new BackgroundModels(store, {
    usable: usableModels,
    workspaceDream: () => modelSettings.job('dream'),
  });
  late.backgroundModels = backgroundModels;
  openrouter.rankings.mode = () => modelSettings.ranking();
  preferences.choices = () => late.choices;
  preferences.paid = { knows: (account, id) => openrouter.knows(account, id) };
  preferences.modelInfo = (account, provider, id) => {
    if (provider !== 'openrouter') return null;
    const found = openrouter.choices(account).find((choice) => choice.id === id);
    return found ? { tier: found.tier, intelligence: found.intelligence } : null;
  };
  preferences.custom = {
    knows: (account, provider, id) => customProviders.knows(account, provider, id),
  };
  preferences.newBots = {
    read: () => modelSettings.job('new_bot'),
    validate: (value) => {
      modelSettings.validate('new_bot', value);
    },
    set: (value, { actor }) => modelSettings.set('new_bot', value, { actor }),
  };
  const builtInDefault = (choices = late.choices) =>
    strongDefault(choices) ||
    choices.find((m) => m.provider === 'openai' && m.id === 'gpt-6-luna') ||
    choices.find((m) => m.id === 'gpt-6-luna') ||
    choices[0];
  const defaultModel = (account = WORKSPACE_OWNER) => {
    const chosen = modelSettings.job('new_bot');
    const subscriptions = before.subscriptions.choicesOf(account);
    const included = builtInDefault(subscriptions);
    if (!chosen && included) return included;
    const strong = strongDefault(late.choices);
    const candidates = chosen
      ? [chosen]
      : [
          ...(strong ? [{ provider: strong.provider, model: strong.id }] : []),
          { provider: 'openai', model: 'gpt-6-luna' },
        ];
    for (const primary of candidates) {
      const direct = subscriptions.find(
        (m) => m.provider === primary.provider && m.id === primary.model,
      );
      if (direct) return direct;
      const alternate = before
        .routesNow(account, primary)
        .find((ref) => !before.fallback.resolve(account, ref, null).skip);
      if (alternate)
        return {
          provider: primary.provider,
          id: primary.model,
          name:
            usableModels(account).find(
              (m) => m.provider === alternate.provider && m.id === alternate.model,
            )?.name ?? primary.model,
          viaSameModel: true,
        };
    }
    return chosen
      ? late.choices.find((m) => m.provider === chosen.provider && m.id === chosen.model)
      : builtInDefault();
  };
  const registry = createRegistry();
  async function inspectHarness() {
    const result = await late.harness.inspect(ctx);
    const appId = (value: string | number | null | undefined) =>
      value == null
        ? undefined
        : (
            store.db.prepare('SELECT id FROM chats WHERE id=?').get(value) as
              | { id: string }
              | undefined
          )?.id;
    return {
      ...result,
      tasks: result.tasks.map((task) => ({
        ...task,
        conversationId: appId(task.record.conversationId),
      })),
      submissions: result.submissions.map((submission) => ({
        ...submission,
        conversationId: appId(submission.conversationId),
      })),
    };
  }
  return {
    startHelperChat,
    childAuthority,
    attenuateFor,
    assistantText,
    goalRuns,
    wake,
    modelSettings,
    backgroundModels,
    builtInDefault,
    defaultModel,
    registry,
    inspectHarness,
  };
}
