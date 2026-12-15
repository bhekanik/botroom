import type { PiConversation } from '../pi-boundary.ts';
import { nativeGoalAuthority } from './native-lease-authority.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import {
  Recaps,
  createRecapGenerator,
  helperProfileProposals,
  SWEEP_MS as RECAP_SWEEP_MS,
} from '../../memory/index.ts';
import {
  ConversationGoals,
  createWorkScope,
  DoneWhen,
  WorkItems,
  WorkWatches,
  createWatchProbe,
  Helpers,
  Mandates,
} from '../../work/index.ts';
import type { createScheduleRunner } from '../../work/index.ts';
import { PublicResearch } from '../../tools/index.ts';
import type { createConversationRecord, StopEpochs } from '../../conversation/index.ts';
import type { Late } from './late.ts';
import type { ConversationInput } from './conversation-options.ts';

type Extra = {
  conversation(id: string): Promise<PiConversation>;
  isClearing(chatId: string): boolean;
  readonly stopEpochs: StopEpochs;
  readonly record: ReturnType<typeof createConversationRecord>;
  recording: <Written>(chatId: string, write: () => Written) => Written | null;
  scheduleEligible: ReturnType<typeof createScheduleRunner>['scheduleEligible'];
};

export function wireConversationWork(before: ConversationInput, late: Late, extra: Extra) {
  const {
    recapGenerate,
    recapTimeoutMs,
    watchOptions,
    watchSources,
    clock,
    store,
    knowledge,
    execution,
    policy,
    requesters,
    privacy,
    aboutYou,
    memoryProposals,
    attachments,
    scheduleRuns,
    jobOf,
    utilityModels,
    runnableTarget,
    dreamingModel,
    jobChoices,
    chatOwner,
    botOwner,
    privateOwner,
    contextScope,
  } = before;
  const { conversation, isClearing, recording, scheduleEligible } = extra;
  const recaps = new Recaps(store, {
    entries: async (id, query, limit) =>
      (await conversation(id)).entries(query, limit, undefined, ctx),
    ownerOf: (chatId) => (isClearing(chatId) ? null : privateOwner(chatId)),
    scopeOf: (chatId) => (privateOwner(chatId) ? contextScope(chatId) : null),
    runCurrent: (chatId, runId, account) => {
      const run = store.latestRun(chatId);
      return (
        run?.id === runId &&
        run.status === 'running' &&
        run.deadline > Date.now() &&
        requesters.root(run.rootRunId) === account
      );
    },
    model: (chatId) => {
      const { account } = jobOf({ chatId }, chatOwner);
      if (!account) return null;
      const target = runnableTarget(account, dreamingModel(account));
      return target ? { provider: target.provider, model: target.id } : null;
    },
    generate:
      recapGenerate ||
      createRecapGenerator(utilityModels('dreaming', chatOwner), jobChoices(chatOwner)),
    memories: (botId, chatId) => {
      const chat = store.chat(chatId);
      if (
        policy.decide({ action: 'inspect', resource: 'knowledge_search' }, [...chat.lineage, botId])
          .decision !== 'allow'
      )
        return [];
      return knowledge
        .search(botId, '', { limit: 30, scope: { chatId } })
        .filter((n) => n.type === 'project' || n.type === 'synthesis')
        .map((n) => ({ id: n.id, revision: n.revision, title: n.title, text: n.body }));
    },
    now: clock,
    ...(recapTimeoutMs === undefined ? {} : { timeoutMs: recapTimeoutMs }),
  });
  const recapSweep = setInterval(() => {
    void recaps
      .sweep()
      .catch(() =>
        store.log(null, 'recaps', 'Recapping idle conversations didn’t finish; it will try again.'),
      );
  }, RECAP_SWEEP_MS);
  recapSweep.unref();
  const goalScope = (chatId: string, account: string) => {
    let chat;
    try {
      chat = store.chat(chatId);
    } catch {
      return null;
    }
    if (!account || privacy.isGroupChat(chat.id) || privacy.chatOwner(chat.id) !== account)
      return null;
    const audience = privacy.chatAudience(chat.id);
    return audience.size === 1 && audience.has(account)
      ? JSON.stringify([chat.botId, privacy.botOwner(chat.botId), account])
      : null;
  };
  const conversationGoals = new ConversationGoals(store, {
    scopeOf: goalScope,
    assertCurrent: (capture) => {
      const run = store.latestRun(capture.chatId);
      const charge = store.db
        .prepare('SELECT rootRunId FROM run_tools WHERE taskId=?')
        .get(capture.taskId);
      const budget = store.sliceToolCalls(capture.runId);
      const chat = store.chat(capture.chatId);
      if (
        !run ||
        run.id !== capture.runId ||
        run.rootRunId !== capture.rootRunId ||
        run.deadline !== capture.deadline ||
        run.status !== 'running' ||
        run.deadline <= Date.now() ||
        store.db.prepare('SELECT account FROM run_requesters WHERE rootRunId=?').get(run.rootRunId)
          ?.account !== capture.account ||
        charge?.rootRunId !== run.rootRunId ||
        budget > 50 ||
        (extra.stopEpochs.get(chat.id) ?? 0) !== capture.stopEpoch ||
        contextScope(chat.id) !== capture.version ||
        attachments.steeringVersion(chat.id, run.id) !== capture.steeringVersion ||
        !goalScope(chat.id, capture.account) ||
        policy.decide({ action: 'inspect', resource: 'todo' }, [...chat.lineage, chat.botId])
          .decision !== 'allow'
      )
        throw new Error(
          'Original checklist request stopped, changed or lost its authority. Nothing was saved.',
        );
    },
    active: (rootRunId) =>
      !!store.db
        .prepare("SELECT 1 FROM runs WHERE status='running' AND rootRunId=? AND deadline>? LIMIT 1")
        .get(rootRunId, Date.now()),
    now: clock,
  });
  const { workScope } = createWorkScope({ store, privacy });
  const capturedChat = (capture: { chatId?: string; account?: string }, refusal: string) => {
    if (!capture.chatId || !capture.account) throw new Error(refusal);
    return { chatId: capture.chatId, account: capture.account };
  };
  const doneWhen = new DoneWhen(store);
  const mandates = new Mandates(store.db, { endTask: (rootRunId) => policy.endTask(rootRunId) });
  policy.goalLive = (rootRunId) => mandates.liveRoot(rootRunId);
  policy.goalState = (workItemId) => mandates.view(workItemId);
  policy.applyGoal = ({ goal, rootRunId, botId, account, cardId }) => {
    const chatId = policy.card(cardId)?.chatId;
    if (!chatId) throw new Error('This goal card is gone, so nothing was approved.');
    mandates.create({
      workItemId: goal.workItemId,
      rootRunId,
      chatId,
      botId,
      account,
      cardId,
      spendLimitMicros: goal.spendLimitMicros,
      endsAt: goal.endsAt,
    });
    workItems.executions.rememberOrigin(goal.workItemId, rootRunId, true);
  };
  const closeItemWatch = (itemId: string) => {
    const watch = watchSources.forItem(itemId);
    if (!watch) return;
    late.automation.setState(watch.watchId, null);
    watchSources.remove(watch.watchId);
  };
  const workItems = new WorkItems(store, {
    scopeOf: workScope,
    onItemClosed: (id) => {
      watches?.removeForItem(id);
      closeItemWatch(id);
      mandates.end(id, 'done');
    },
    outcomeScopeOf: (chatId, account) => {
      const row = scheduleRuns.forTask(chatId);
      return row
        ? row.account === account && scheduleEligible(row)
          ? { botId: store.chat(chatId).botId, account }
          : null
        : workScope(chatId, account);
    },
    assertOutcomeCurrent: (capture) => {
      workItems.executions.assert(workItems.executions.forRun(capture.runId));
      const { chatId } = capturedChat(
        capture,
        'Original work request stopped, changed or lost its authority. Nothing was saved.',
      );
      const row = scheduleRuns.forTask(chatId);
      const run = store.latestRun(chatId);
      if (row) {
        if (
          !scheduleEligible(row) ||
          !run ||
          run.id !== capture.runId ||
          run.status !== 'running' ||
          run.deadline <= Date.now() ||
          (extra.stopEpochs.get(chatId) ?? 0) !== capture.stopEpoch
        )
          throw new Error('The scheduled occurrence stopped or lost its authority.');
      } else workItems.assertCurrent(capture);
    },
    onStalled: (item, chatId) => {
      const desk = extra.record.deskOf(chatId);
      if (desk)
        recording(desk, () =>
          extra.record.result(desk, {
            id: `stalled-${item.id}-${item.revision}`,
            title: item.title,
            origin: 'wake',
            workItemId: item.id,
            text: `I stopped working on “${item.title}”: three rounds in a row ended with the same next action and nothing new. Tell me what to change, or say continue to try again.`,
          }),
        );
    },
    assertCurrent: (capture) => {
      const { chatId, account } = capturedChat(
        capture,
        'Original work request stopped, changed or lost its authority. Nothing was saved.',
      );
      workItems.executions.assert(workItems.executions.forRun(capture.runId));
      const run = store.latestRun(chatId);
      const chat = store.chat(chatId);
      if (
        !run ||
        run.id !== capture.runId ||
        run.status !== 'running' ||
        run.deadline <= Date.now() ||
        (extra.stopEpochs.get(chat.id) ?? 0) !== capture.stopEpoch ||
        !workScope(chat.id, account) ||
        policy.decide({ action: 'memory', resource: 'work' }, [...chat.lineage, chat.botId])
          .decision === 'deny'
      ) {
        throw new Error(
          'Original work request stopped, changed or lost its authority. Nothing was saved.',
        );
      }
    },
    now: clock,
  });
  workItems.executions.originFor = (workItemId, runId) => {
    const item = store.db.prepare('SELECT * FROM work_items WHERE id=?').get(workItemId) as {
      chatId: string;
      account: string;
      botId: string;
    };
    const run = store.db.prepare('SELECT rootRunId FROM runs WHERE id=?').get(runId) as {
      rootRunId: string;
    };
    return {
      rootRunId: run.rootRunId,
      sourceRunId: runId,
      chatId: item.chatId,
      account: item.account,
      botId: item.botId,
      scope: before.contextScope(item.chatId),
      stopEpoch: extra.stopEpochs.get(item.chatId) ?? 0,
    };
  };
  late.itemExecutions = workItems.executions;
  execution.bindWork = (id) => workItems.executions.bindResource('job', id);
  execution.workCurrent = (id) => {
    try {
      workItems.executions.assert(workItems.executions.resource('job', id));
      return true;
    } catch {
      return false;
    }
  };
  execution.nativeAuthority = (job) =>
    nativeGoalAuthority(
      {
        mandates,
        bindingOf: (id) => workItems.executions.resource('job', id),
        originOf: (id) => workItems.executions.origin(id),
        scopeOf: workScope,
        contextScope: before.contextScope,
        stopEpoch: (chatId) => extra.stopEpochs.get(chatId) ?? 0,
        current: (id) => execution.workCurrent?.(id) === true,
        now: Date.now,
      },
      job,
    );
  before.cloud.bindWork = (id, created) => {
    if (
      !created &&
      workItems.executions.current.getStore() &&
      !workItems.executions.resource('computer', id)
    )
      throw new Error('This computer request belongs to other work. Use a new request key.');
    workItems.executions.bindResource('computer', id);
  };
  before.cloud.assertWork = (id) =>
    workItems.executions.assert(workItems.executions.resource('computer', id));
  const watches = new WorkWatches(store, {
    work: workItems,
    probe: watchOptions.probe ?? createWatchProbe(watchOptions.probeOptions ?? {}),
    assertCurrent: (capture) => {
      const { chatId, account } = capturedChat(
        capture,
        'Original watch request stopped, changed or lost its authority. Nothing was saved.',
      );
      const run = store.latestRun(chatId);
      const chat = store.chat(chatId);
      if (
        !run ||
        run.id !== capture.runId ||
        run.status !== 'running' ||
        run.deadline <= Date.now() ||
        (extra.stopEpochs.get(chat.id) ?? 0) !== capture.stopEpoch ||
        !workScope(chat.id, account) ||
        policy.decide({ action: 'memory', resource: 'work' }, [...chat.lineage, chat.botId])
          .decision === 'deny'
      ) {
        throw new Error(
          'Original watch request stopped, changed or lost its authority. Nothing was saved.',
        );
      }
    },
    now: clock,
    hasArrival: (itemId) => watchSources.forItem(itemId) !== null,
  });
  const helpers = new Helpers(store, {
    now: clock,
    execution,
    proposals: helperProfileProposals({ proposals: memoryProposals, aboutYou }),
  });
  const publicResearch = new PublicResearch(store, {
    requester: (root) => requesters.root(root),
    canUse: (account, chatId, botId) =>
      privacy.canSendIn(account, chatId) && privacy.ownsBot(account, botId),
  });
  policy.reviewedPublicBrief = ({ id, chatId, rootRunId, botId, account, brief }) => {
    const parent = store.run(chatId);
    return (
      parent?.rootRunId === rootRunId &&
      store.chat(chatId).botId === botId &&
      publicResearch.reviewed(id, parent, account, brief)
    );
  };
  return {
    recaps,
    recapSweep,
    conversationGoals,
    workScope,
    capturedChat,
    doneWhen,
    mandates,
    workItems,
    watches,
    helpers,
    publicResearch,
  };
}
