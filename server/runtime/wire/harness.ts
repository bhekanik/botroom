import {
  createRecovery,
  SettingCards,
  ConversationRequests,
  UserRequests,
  heartbeatRunOf,
} from '../../conversation/index.ts';
import type { InputReceiptRow } from '../../conversation/index.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { Harness } from '@earendil-works/pi-durable';
import {
  Continuations,
  Automation,
  ReminderRequests,
  isScriptRequest,
  migrateInboxWatches,
} from '../../work/index.ts';
import { isCustomProvider } from '../../vault/index.ts';
import { createGatedModels, OPENROUTER } from '../../models/index.ts';
import type { RunRow } from '../../store/index.ts';
import type { SqliteStorage, PiModels, PiHarness } from '../pi-boundary.ts';
import type { Late } from './late.ts';
import type { Supplied } from './options.ts';
import type { StoresStage } from './stores.ts';
import type { ComputersStage } from './computers.ts';
import type { ProvidersStage } from './providers.ts';
import type { ArrivalWatchCheck, Schedule } from '../../work/index.ts';
import type { UtilityModelsStage } from './utility-models.ts';
import type { ConversationStage } from './conversation.ts';
import type { AdmissionStage } from './admission.ts';
import { wireQuestionResumptions } from './question-resumptions.ts';

type Before = Pick<Supplied, 'compactionOptions' | 'generationRetries'> &
  Pick<
    StoresStage,
    | 'store'
    | 'execution'
    | 'policy'
    | 'requesters'
    | 'privacy'
    | 'groups'
    | 'preferences'
    | 'attachments'
    | 'piStorage'
    | 'skillProposals'
    | 'interactions'
  > &
  Pick<ComputersStage, 'todoOperations' | 'connectors' | 't3Code' | 'scheduleRuns'> &
  Pick<ProvidersStage, 'credentialRequests' | 'modelFallback'> &
  Pick<
    UtilityModelsStage,
    'metered' | 'inputGate' | 'privateOwner' | 'contextScope' | 'delegatedRuns'
  > &
  Pick<
    ConversationStage,
    | 'workItems'
    | 'workControls'
    | 'helpers'
    | 'followThroughs'
    | 'record'
    | 'followThroughScopes'
    | 'trackedRuns'
    | 'constraints'
    | 'desks'
    | 'registry'
    | 'inspectHarness'
    | 'steering'
    | 'activeRuns'
    | 'endedSlices'
    | 'submissionStarts'
    | 'stopEpochs'
    | 'live'
    | 'scheduleEligible'
    | 'submitSchedule'
    | 'deliverSchedule'
    | 'scheduleAuthorityChanged'
    | 'withdrawScheduleWrites'
    | 'isBusy'
    | 'transcript'
  > &
  Pick<
    AdmissionStage,
    | 'submit'
    | 'recordFailure'
    | 'isTaskRoot'
    | 'armTimer'
    | 'trackRun'
    | 'recoverCompleted'
    | 'continuesAtSliceEnd'
    | 'startNextSlice'
    | 'deliverHelperResults'
    | 'originOf'
  >;

export async function wireHarness(before: Before, late: Late) {
  const {
    compactionOptions,
    generationRetries,
    store,
    execution,
    policy,
    requesters,
    privacy,
    groups,
    preferences,
    attachments,
    piStorage,
    skillProposals,
    interactions,
    todoOperations,
    connectors,
    t3Code,
    scheduleRuns,
    credentialRequests,
    modelFallback,
    metered,
    inputGate,
    privateOwner,
    contextScope,
    helpers,
    constraints,
    desks,
    registry,
    inspectHarness,
    steering,
    activeRuns,
    endedSlices,
    submissionStarts,
    stopEpochs,
    live,
    scheduleEligible,
    submitSchedule,
    deliverSchedule,
    scheduleAuthorityChanged,
    withdrawScheduleWrites,
    isBusy,
    transcript,
    submit,
    recordFailure,
    isTaskRoot,
    armTimer,
    trackRun,
    continuesAtSliceEnd,
    startNextSlice,
    deliverHelperResults,
    originOf,
  } = before;
  late.harness = (await Harness.open(
    piStorage as unknown as SqliteStorage,
    {
      models: createGatedModels(metered, inputGate.release) as typeof metered & PiModels,
      registry,
      settings: {
        contextRetentionMs: 0,
        stream: { timeoutMs: 120000 },
        retry: { maxRetries: generationRetries },
        toolExecution: 'parallel',
        steeringMode: 'all',
        afterFailedRun: 'continue',
        ...(compactionOptions ? { compaction: compactionOptions } : {}),
      },
      onReport: (report) => {
        console.error(
          `[pi:${report.kind}] ${(report.error as Error)?.message || 'runtime report'}`,
        );
      },
    },
    ctx,
  )) as Harness & PiHarness;
  for (const bot of store.bots()) {
    if (bot.provider === OPENROUTER || isCustomProvider(bot.provider)) continue;
    if (late.choices.some((m) => m.provider === bot.provider && m.id === bot.model)) continue;
    const alternative = late.choices.find((m) => m.id === bot.model);
    if (!alternative) continue;
    store.db.prepare('UPDATE bots SET provider = ? WHERE id = ?').run(alternative.provider, bot.id);
    store.log(
      null,
      'auth',
      `${bot.name}: replaced expired ${bot.provider} login with the existing ${alternative.provider} subscription. Model unchanged: ${bot.model}.`,
    );
  }
  const conversationRequests = new ConversationRequests(store, { privacy, policy });
  const { recoveryContext, settleAtBoot, resumeAtBoot } = createRecovery({
    store,
    piStorage,
    attachments,
    steering,
    modelFallback,
    live,
    inspectHarness,
    originOf,
    recordFailure,
    requesters,
    scheduleRuns,
    scheduleEligible,
    isTaskRoot,
    privateOwner,
    privacy,
    contextScope,
    armTimer,
    activeRuns,
    trackRun,
    recoverCompleted: before.recoverCompleted,
    followThroughs: before.followThroughs,
    ownsRun: isScriptRequest,
    originalResumerOwns: (requestId) => conversationRequests.resumptions.ownsAttempt(requestId),
    helpers,
    deliverHelperResults,
    continuesAtSliceEnd,
    endedSlices,
    startNextSlice,
    stopEpochs,
    submitSchedule,
    deliverSchedule,
    get harness() {
      return late.harness;
    },
  });
  const boot = await settleAtBoot();
  late.continuations = new Continuations(store, execution, {
    itemExecutions: before.workItems.executions,
    busy: async (id) => submissionStarts.has(id) || (await isBusy(id)),
    submit: (chatId, content, requestId, parent) => {
      if (requestId.startsWith('action-result-blocked-')) {
        const blocked = late.blockedRequests.row(requestId.slice('action-result-blocked-'.length));
        if (blocked && JSON.parse(blocked.target).kind === 'search-key') {
          const model = store.db
            .prepare('SELECT provider,model FROM input_receipts WHERE runId=?')
            .get(blocked.rootRunId) as Pick<InputReceiptRow, 'provider' | 'model'> | undefined;
          if (!model) throw new Error('The original search request has no admitted model.');
          return submit(chatId, content, requestId, parent, { model });
        }
      }
      return submit(chatId, content, requestId, parent);
    },
    isTask: (rootRunId, chatId) =>
      isTaskRoot(store.chat(chatId), rootRunId) ||
      !!before.delegatedRuns.childTask(chatId, rootRunId),
    isUnattended: (rootRunId, chatId) =>
      originOf(rootRunId) === 'internal' && store.thread(chatId)?.kind === 'task',
    describe: (job) =>
      job.input.kind === 'connector' && job.input.preview
        ? {
            id: job.id,
            status: job.status,
            outcome: connectors.outcome(job as Parameters<typeof connectors.outcome>[0]),
          }
        : null,
  });
  t3Code.startWatcher({
    busy: async (id) => submissionStarts.has(id) || (await isBusy(id)),
    submit: (chatId, content, requestId, parent) => submit(chatId, content, requestId, parent),
    chatExists: (chatId) => {
      try {
        store.chat(chatId);
        return true;
      } catch {
        return false;
      }
    },
  });
  late.continuations.resolveExternal = (kind, id) => {
    if (kind === 'blocked') return late.blockedRequests.resolve(id);
    if (kind === 'intent') {
      const card = interactions.question(id);
      if (!card || card.status !== 'answered') {
        if (card && card.status !== 'pending') late.continuations.cancelExternal(kind, id);
        return { settled: false };
      }
      return { settled: true, result: interactions.release(id, card.chatId) };
    }
    if (kind === 'credential') {
      if (credentialRequests.isAutoFilling(id)) return { settled: false };
      const row = credentialRequests.row(id);
      if (!row || row.status !== 'saved') {
        if (row && row.status !== 'pending') late.continuations.cancelExternal(kind, id);
        return { settled: false };
      }
      return { settled: true, result: credentialRequests.release(id, row.chatId) };
    }
    if (kind === 'decision') {
      const card = policy.card(id);
      if (card?.payload.kind === 'secret_fill' && ['expired', 'cancelled'].includes(card.status)) {
        late.continuations.cancelExternal(kind, id);
        return { settled: false };
      }
      const originalAction =
        card?.payload.kind === 'knowledge'
          ? {
              kind: 'knowledge',
              id: card.payload.id,
              expectedRevision: card.payload.expectedRevision,
              scope: card.payload.scope,
            }
          : card?.payload;
      return {
        settled: !!card && card.status !== 'pending',
        result: { cardId: id, status: card?.status, outcome: policy.outcome(id), originalAction },
      };
    }
    const op = todoOperations.release(id);
    return {
      settled: !!op && ['completed', 'failed', 'cancelled', 'expired'].includes(op.status),
      result: { operationId: id, status: op?.status, result: op?.result },
    };
  };
  interactions.continuations = late.continuations;
  credentialRequests.continuations = late.continuations;
  todoOperations.onRevoked = (id) => late.continuations.cancelSubmittingExternal('todo', id);
  todoOperations.onStart = (op, run) =>
    late.continuations.watchExternal('todo', op.id, op.chatId, run);
  await before.workControls.recover();
  migrateInboxWatches(store.db);
  late.automation = new Automation(store, submitSchedule, {
    rehearsal: process.env.BOTROOM_REHEARSAL === '1',
  });
  late.automation.requesters = requesters;
  late.automation.mayRun = (account, chatId) => {
    const groupId = groups.groupOfChat(chatId);
    return groupId
      ? groups.isMember(account, groupId) && !groups.get(groupId)?.archivedAt
      : privacy.canSendIn(account, chatId);
  };
  late.automation.policy = policy;
  const automation = Object.assign(late.automation, {
    checkArrivalWatch: ((chatId, spec, account, scheduleId) =>
      late.arrivals.access.check(chatId, spec, account, scheduleId)) satisfies ArrivalWatchCheck,
  });
  late.automation.suppressedBy = (scheduleId) => constraints.suppressor('schedule', scheduleId);
  const trackArrival = (schedule: Schedule) => {
    if (schedule.spec.type !== 'arrival_watch') return;
    const sources = late.arrivals.sources;
    const { source, everyMinutes, workItemId } = schedule.spec;
    if (!sources.get(schedule.id))
      sources.ensure({
        watchId: schedule.id,
        workItemId: workItemId ?? null,
        botId: schedule.botId,
        account: late.automation.requester(schedule.id) as string,
        chatId: schedule.chatId,
        tool: source.tool,
        args: source.args,
        everyMinutes,
      });
    else if (!schedule.enabled) sources.restart(schedule.id);
  };
  const closeSchedule = (id: string) => {
    scheduleRuns.cancelSchedule(id);
    for (const chatId of scheduleRuns.tasksOfSchedule(id)) interactions.closePending(chatId);
  };
  late.automation.onChanged = (schedule, removedId) => {
    if (removedId) {
      closeSchedule(removedId);
      late.arrivals.sources.remove(removedId);
    } else {
      if (!schedule!.enabled) closeSchedule(schedule!.id);
      trackArrival(schedule!);
    }
    scheduleAuthorityChanged();
  };
  for (const schedule of late.automation.list()) trackArrival(schedule);
  const retired = (
    store.db
      .prepare("SELECT COUNT(*) AS n FROM schedules WHERE json_extract(spec,'$.type')='watch'")
      .get() as { n: number }
  ).n;
  if (retired)
    store.log(
      null,
      'schedule',
      `Skipped ${retired} page-watch schedule(s): that shape was removed. Watch a page from a work item instead.`,
    );
  preferences.schedules = late.automation;
  late.reminderRequests = new ReminderRequests(store, late.automation);
  policy.tokenOf = (rootRunId) => late.reminderRequests.tokenOf(rootRunId);
  late.settingCards = new SettingCards(store, late.automation, {
    reminders: late.reminderRequests,
  });
  late.conversationRequests = conversationRequests;
  wireQuestionResumptions({
    store,
    requests: conversationRequests,
    admissions: before.followThroughs,
    piStorage,
    trackedRuns: before.trackedRuns,
    submissionStarts,
    isBusy,
    followThroughScopes: before.followThroughScopes,
    executions: before.workItems.executions,
    submit,
    closing: () => late.closing,
    record: before.record,
    modelFallback,
  });
  const userRequests = new UserRequests(store, {
    constraintScope: (id, account) => constraints.scope(id, account, 'proposal'),
    privacy,
    policy,
    credentials: credentialRequests,
    interactions,
    settings: late.settingCards,
    automation: late.automation,
    skills: skillProposals,
  });
  late.userRequests = userRequests;
  await withdrawScheduleWrites();
  for (const write of (await inspectHarness()).submissions) {
    const sent = write.type === 'write' && write.status === 'queued' && heartbeatRunOf(write);
    if (sent) late.heartbeats.runs.countAsSent(sent);
  }
  for (const row of store.db
    .prepare(
      "SELECT DISTINCT q.chatId,q.runId FROM conversation_requests q JOIN runs r ON r.id=q.runId WHERE q.status='draft' AND r.status<>'running'",
    )
    .all() as { chatId: string; runId: string }[]) {
    const run = store.db.prepare('SELECT * FROM runs WHERE id=?').get(row.runId) as RunRow;
    conversationRequests.bindRun(row.chatId, run, (await transcript(row.chatId)).entries ?? []);
  }
  boot.endedByRestart = boot.endedByRestart.filter(
    (run) => !conversationRequests.resumptions.ownsAttempt(run.requestId),
  );
  await resumeAtBoot(boot);
  return { recoveryContext, automation, conversationRequests, userRequests };
}

export type HarnessStage = Awaited<ReturnType<typeof wireHarness>>;
