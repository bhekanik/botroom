import type { PiConversation } from '../pi-boundary.ts';
import type { PiViewState } from '../../conversation/index.ts';
import type { Recaps, Constraints } from '../../memory/index.ts';
import { createVoiceCallRuns } from './voice-call-runs.ts';
import { createScheduleRunner, createScriptRuns, ScriptRunStore } from '../../work/index.ts';
import { createInnerTools } from '../../tools/index.ts';
import { codeModeCallable, codeModeDirectOnlyReason } from '../../policy/index.ts';
import type { WorkItems, createWakeRuns } from '../../work/index.ts';
import {
  LiveStatusNarrator,
  RequestAcknowledgements,
  createAcknowledgement,
  createStatusNarrator,
} from '../../conversation/index.ts';
import type {
  createConversationRecord,
  createRunState,
  StopEpochs,
  createChats,
} from '../../conversation/index.ts';
import {
  selectUtilityModel,
  createAcknowledgementGenerator,
  createStatusNarrationGenerator,
} from '../../models/index.ts';
import type { BackgroundModels } from '../../models/index.ts';
import type { EventBus, LiveUpdates } from '../../notifications/index.ts';
import type { ModelChoiceRef, Requester } from '../../models/index.ts';
import type { Late } from './late.ts';
import type { ConversationInput } from './conversation-options.ts';

type Extra = Pick<
  ReturnType<typeof createRunState>,
  'preparations' | 'requestBriefs' | 'failedBriefs'
> & {
  constraints: Constraints;
  workItems: WorkItems;
  stopEpochs: StopEpochs;
  record: ReturnType<typeof createConversationRecord>;
  startTaskChat: ReturnType<typeof createChats>['startTaskChat'];
  conversation(id: string): Promise<PiConversation>;
  monitor(id: string): Promise<PiViewState['value']>;
  assistantText: ReturnType<typeof createWakeRuns>['assistantText'];
  backgroundModels: BackgroundModels;
  recaps: Recaps;
  live: LiveUpdates;
  events: EventBus;
};

export function wireConversationSchedules(before: ConversationInput, late: Late, extra: Extra) {
  const {
    acknowledgementOptions,
    store,
    policy,
    privacy,
    groups,
    preferences,
    piStorage,
    cloud,
    scheduleRuns,
    guardedModels,
    modelFallback,
    preparationEnabled,
    metered,
    jobOf,
    offeredFor,
    runnableTarget,
    dreamingModel,
    chatOwner,
    contextScope,
    routineScripts,
    requesters,
    appConnections,
    accountOf,
    clock,
  } = before;
  const {
    preparations,
    requestBriefs,
    failedBriefs,
    constraints,
    workItems,
    stopEpochs,
    record,
    startTaskChat,
    conversation,
    monitor,
    assistantText,
    backgroundModels,
    recaps,
    live,
    events,
  } = extra;
  late.scriptRuns = createScriptRuns({
    store,
    runs: new ScriptRunStore(store.db, { now: clock }),
    routineScripts,
    innerTools: createInnerTools({
      callableTool: (name, args) => codeModeCallable(name, args),
      directOnlyReason: (name) => codeModeDirectOnlyReason(name),
      hiddenTools: (chat) => new Set(appConnections.hiddenTools(accountOf(chat))),
      toolDefinitions: () => late.toolDefinitions as never,
    }),
    requesters,
    given: policy.given,
    reminderRequests: () => late.reminderRequests,
    eligible: (row) => scheduleEligible(row),
    scheduleRun: (occurrenceId) => scheduleRuns.get(occurrenceId),
    giveUp: (row) => {
      scheduleRuns.finish(row.requestId, 'cancelled');
      store.log(
        row.deliveryChatId,
        'schedule',
        'A script result could not start your bot for 24 hours, so this scheduled run stopped.',
      );
    },
    resume: (row) =>
      submitSchedule(row.deliveryChatId, row.prompt, row.requestId, row.account, {
        scheduleId: row.scheduleId,
      }),
    changed: () => live.touch(),
    rehearsal: process.env.BOTROOM_REHEARSAL === '1',
    now: clock,
  });
  const {
    scheduleEligible,
    submitSchedule,
    deliverSchedule,
    scheduleAuthorityChanged,
    withdrawScheduleWrites,
  } = createScheduleRunner({
    rehearsal: process.env.BOTROOM_REHEARSAL === '1',
    store,
    live,
    constraints,
    contextScope,
    policy,
    workItems,
    scheduleRuns,
    stopEpochs,
    preferences,
    piStorage,
    guardedModels,
    record,
    startTaskChat: (...args) => startTaskChat(...args),
    submit: (...a) => late.submit(...a),
    monitor,
    conversation,
    assistantText,
    runFailure: (runId) => modelFallback.failure(runId),
    onScheduleCall: async ({ account, botId, botName, chatId, occurrenceId, reason }) => {
      if (!late.calls) return;
      const fallbackPush = {
        kind: 'result' as const,
        botId,
        botName,
        body: reason,
        tag: `schedule:${occurrenceId}`,
        url: `/b/${botId}?chat=${encodeURIComponent(chatId)}`,
      };
      const result = await late.calls.ringCall({
        account,
        botId,
        botName,
        chatId,
        trigger: 'schedule',
        reason,
        target: occurrenceId,
        fallbackPush,
      });
      if (
        !result.ringed &&
        result.status !== 'duplicate' &&
        result.status !== 'calls_off' &&
        result.status !== 'muted'
      ) {
        await late.calls.deliverFallbackPush(account, fallbackPush);
      }
    },
    scripts: late.scriptRuns,
    get closing() {
      return late.closing;
    },
    get automation() {
      return late.automation;
    },
    get reminderRequests() {
      return late.reminderRequests;
    },
    get harness() {
      return late.harness;
    },
  });
  live.after(privacy, 'share', () => {
    scheduleAuthorityChanged();
    late.statusNarrator?.revalidateAll();
    live.clearStatus();
  });
  live.after(policy, 'save', scheduleAuthorityChanged);
  for (const method of ['addMember', 'removeMember', 'settings'] as const)
    live.after(groups, method, () => {
      scheduleAuthorityChanged();
      late.statusNarrator?.revalidateAll();
      live.clearStatus();
    });
  for (const method of ['add', 'addFromDream', 'decide', 'retire'] as const)
    live.after(constraints, method, scheduleAuthorityChanged);
  const acknowledgementModel = (chatId: string) => {
    const { account } = jobOf({ chatId }, chatOwner);
    if (!account) return null;
    const offered = offeredFor(account);
    const target = runnableTarget(
      account,
      offered.length ? selectUtilityModel(offered) : dreamingModel(account),
    );
    const id = target?.id;
    if (!target || !id) return null;
    try {
      return metered.getModel(target.provider, id);
    } catch {
      return null;
    }
  };
  const acknowledgementModels = createAcknowledgementGenerator((scope: Partial<Requester>) =>
    metered.utility(scope, 'acknowledgement'),
  );
  const statusNarrationModels = createStatusNarrationGenerator((scope: Partial<Requester>) =>
    metered.utility(scope, 'acknowledgement'),
  );
  late.acknowledgements = new RequestAcknowledgements({
    generate:
      acknowledgementOptions.generate ??
      (preparationEnabled
        ? (request) =>
            createAcknowledgement(() =>
              acknowledgementModels({
                account: request.account,
                chatId: request.chatId,
                botId: request.botId,
                runId: request.runId,
                valid: () => {
                  request.assertCurrent();
                  return true;
                },
              }),
            )(request)
        : null),
    timeoutMs: acknowledgementOptions.timeoutMs,
    changed: (chatId, botId) =>
      events.publish('chat.updated', { chatId, botId }, { audience: privacy.chatAudience(chatId) }),
    report: (chatId) =>
      store.log(
        chatId,
        'acknowledgement',
        'Quick acknowledgement unavailable; the main task continues.',
      ),
  });
  late.statusNarrator = new LiveStatusNarrator({
    generate: preparationEnabled
      ? (request) =>
          createStatusNarrator(() =>
            statusNarrationModels({
              account: request.account,
              chatId: request.chatId,
              botId: request.botId,
              runId: request.runId,
              valid: () => {
                request.assertCurrent();
                return true;
              },
            }),
          )(request)
      : null,
    modelFor: (chatId) => acknowledgementModel(chatId) ?? null,
    changed: () => live.touch(),
  });
  store.onRunChange = (chatId) => {
    const run = store.latestRun(chatId);
    if (run?.status !== 'running') {
      recaps.cancel(chatId);
      if (run) {
        late.acknowledgements.cancel(run.id);
        late.statusNarrator?.cancel(run.id);
        preparations.cancel(run.id);
        for (const key of requestBriefs.keys())
          if (key.startsWith(`${run.id}|`)) requestBriefs.delete(key);
        for (const key of failedBriefs) if (key.startsWith(`${run.id}|`)) failedBriefs.delete(key);
      }
      try {
        if (policy.given.closeDoors())
          void cloud
            .refreshEgress()
            .catch(() =>
              store.log(
                null,
                'policy',
                'A closed request’s browser door could not be taken from bot computers now. Their next action leaves it out.',
              ),
            );
      } catch {}
    }
    live.touch();
    late.groupRunner?.onRunChange(chatId);
  };
  const voiceCallRuns = createVoiceCallRuns({
    store,
    preferences,
    startTaskChat: (...args) => startTaskChat(...args),
    submit: (...a) => late.submit(...a),
    monitor,
    conversation,
    deskMessage: () => late.deskMessage,
    live,
  });
  const deliverTaskReplies = async (run: Parameters<typeof deliverSchedule>[0]) => {
    await deliverSchedule(run);
    await voiceCallRuns.deliverCallSummary(run);
  };
  return {
    scheduleEligible,
    submitSchedule,
    deliverSchedule: deliverTaskReplies,
    appendVoiceTranscript: voiceCallRuns.appendVoiceTranscript,
    startVoiceCallChat: voiceCallRuns.startVoiceCallChat,
    postCallSummary: voiceCallRuns.postCallSummary,
    scheduleAuthorityChanged,
    withdrawScheduleWrites,
    acknowledgementModel,
  };
}
