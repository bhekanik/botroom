import type { RunTrackingDeps, ScheduledTask } from './run-tracking-deps.ts';
export type { RunTrackingDeps } from './run-tracking-deps.ts';
import { selectTurnReply } from '../record/reply-text.ts';
import { createRunSlices } from './run-slices.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { TASK_CARD_WINDOW_MS } from '../../store/index.ts';
import { classifyModelFailure } from '../../models/index.ts';
import { filesGiven } from '../library-links.ts';
import { RESULT_SUFFIX } from './request-end.ts';

import type { RunRow } from '../../store/index.ts';
import type { PiMessage } from '../record/pi-entry.ts';
import type { PiSubmission, SubmissionResult } from './pi-turn.ts';

export function createRunTracking<Scheduled extends ScheduledTask>(
  deps: RunTrackingDeps<Scheduled>,
) {
  const {
    store,
    steering,
    closingRuns,
    endedSlices,
    followThroughScopes,
    timers,
    trackedRuns,
    activeRuns,
    stopEpochs,
    monitor,
    modelFallback,
    requesters,
    privacy,
    libraryLinks,
    resultLinks,
    record,
    privateOwner,
    contextScope,
    requestDispatches,
    workItems,
    ownWords,
    followThroughs,
    helpers,
    deliverHelperResults,
    advanceFollowThroughs,
    checkResultLinks,
    publicResearch,
    transcript,
    deliverSchedule,
    originOf,
    scheduleRuns,
    scheduleEligible,
    submit,
    isBusy,
    policy,
  } = deps;
  const {
    quietCards,
    repairedBefore,
    finishMissingOutcome,
    recoverCompleted,
    isTaskRoot,
    continuesAtSliceEnd,
    isPersonRequestRun,
    latestOfRequest,
    resumesAtSettle,
    recordFollowThrough,
    startNextSlice,
    armTimer,
  } = createRunSlices(deps);
  async function runOutcome(run: RunRow, result: SubmissionResult): Promise<SubmissionResult> {
    let count = 0;
    for (;;) {
      const pending = [...(steering.get(run.id)?.values() ?? [])];
      if (count === pending.length) {
        closingRuns.add(run.id);
        return result;
      }
      for (const accepted of pending.slice(count)) {
        try {
          result = await (await accepted).wait(ctx);
        } catch (error) {
          result = { status: 'unanswered', reason: (error as { message?: string }).message };
        }
        count++;
      }
    }
  }
  async function recordFailure(chatId: string, run: RunRow) {
    try {
      const last = (await monitor(chatId)).entries
        .flatMap((e) => e.model || [])
        .findLast((m) => m.role === 'assistant');
      if (last?.stopReason === 'error' && (last.timestamp as number) >= run.created)
        modelFallback.recordFailure(run.id, {
          kind: classifyModelFailure(last as Parameters<typeof classifyModelFailure>[0]).kind,
          provider: last.provider,
        });
    } catch {}
  }
  const libraryPending = new Map<string, Promise<void>>();
  async function collectLibraryFiles(chatId: string, run: RunRow) {
    try {
      const account = requesters.root(run.rootRunId),
        chat = store.chat(chatId);
      if (!account || privacy.isGroupChat(chatId)) return;
      const entries = (await monitor(chatId)).entries || [];
      const start = entries.findLastIndex(
        (entry) => entry.kind === 'botroom.input' && entry.data?.runId === run.id,
      );
      if (start < 0) return;
      const turn = entries.slice(start + 1);
      const textOf = (message: PiMessage) =>
        (Array.isArray(message.content)
          ? message.content
          : [{ type: 'text', text: message.content }]
        )
          .filter((part) => part?.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('\n');
      const toolOutputs = turn
        .flatMap((entry) => entry.model || [])
        .filter((message) => message.role === 'toolResult' && !message.isError)
        .map(textOf);
      const replyEntry = turn.findLast((entry) =>
        (entry.model || []).some(
          (message) =>
            message.role === 'assistant' && !message.errorMessage && textOf(message).trim(),
        ),
      );
      if (!replyEntry || !toolOutputs.length) return;
      const reply = replyEntry
        .model!.filter((message) => message.role === 'assistant' && !message.errorMessage)
        .map(textOf)
        .join('\n');
      for (const file of filesGiven({ reply, toolOutputs }))
        libraryLinks.addLink({
          account,
          botId: chat.botId,
          chatId,
          entryId: replyEntry.id,
          ...file,
        });
    } catch (error) {
      if (!deps.closing)
        store.log(
          chatId,
          'error',
          `Couldn’t add this reply’s files to the Library: ${(error as { message?: string }).message}`,
        );
    }
  }
  async function recordBotReply(chatId: string, run: RunRow) {
    if (store.thread(chatId)?.kind !== 'desk') return;
    try {
      const entries = (await monitor(chatId)).entries ?? [];
      const start = entries.findLastIndex(
        (entry) => entry.kind === 'botroom.input' && entry.data?.runId === run.id,
      );
      if (start < 0) return;
      const next = entries.findIndex(
        (entry, index) => index > start && entry.kind === 'botroom.input',
      );
      const turn = entries.slice(start + 1, next < 0 ? undefined : next);
      const selected = selectTurnReply(turn, resultLinks.removals(chatId));
      if (!selected) return;
      const request = String(run.requestId ?? '');
      const origin = /^(?:native|action)-result-/.test(request)
        ? 'result'
        : request.startsWith('schedule-')
          ? 'schedule'
          : /^(?:wake|watch)-/.test(request)
            ? 'wake'
            : 'message';
      record.reply(chatId, run, { text: selected.text, piEntryId: selected.piEntryId, origin });
    } catch (error) {
      if (!deps.closing)
        store.log(
          chatId,
          'journal',
          `Journal write failed: ${(error as { message?: string }).message}`,
        );
    }
  }
  function trackRun(id: string, run: RunRow, submission: PiSubmission) {
    const admitted = followThroughs.snapshot(run.id);
    const epoch = admitted?.stopEpoch ?? (stopEpochs.get(id) || 0);
    const requester = admitted?.account ?? requesters.root(run.rootRunId);
    const privateScope =
      admitted?.scope ?? (requester && privateOwner(id) === requester ? contextScope(id) : null);
    let privacyCancelled = false;
    const settled = submission
      .wait(ctx)
      .then(async (result) => {
        if (
          admitted &&
          ((stopEpochs.get(id) || 0) !== epoch ||
            requesters.root(run.rootRunId) !== requester ||
            privateOwner(id) !== requester ||
            contextScope(id) !== privateScope ||
            !privacy.canSendIn(requester, id))
        ) {
          privacyCancelled = true;
          store.tx(() => {
            store.finishRun(run.id, 'cancelled');
            followThroughs.settleObserved(run.id);
          });
          endedSlices.delete(run.id);
          return;
        }
        if (
          result.status !== 'done' &&
          !endedSlices.has(run.id) &&
          requestDispatches.hasUncertainty(run.id) &&
          !deps.closing &&
          (stopEpochs.get(id) || 0) === epoch &&
          continuesAtSliceEnd(store.chat(id), run)
        )
          endedSlices.set(run.id, 'restart');
        else if (
          result.status !== 'done' &&
          !endedSlices.has(run.id) &&
          run.deadline <= Date.now() &&
          !deps.closing &&
          (stopEpochs.get(id) || 0) === epoch &&
          continuesAtSliceEnd(store.chat(id), run)
        )
          endedSlices.set(run.id, 'deadline');
        if (endedSlices.get(run.id) === 'budget' && (stopEpochs.get(id) || 0) !== epoch)
          endedSlices.delete(run.id);
        if (steering.has(run.id)) result = await runOutcome(run, result);
        else closingRuns.add(run.id);
        const outcome = workItems.outcomeFor(run.id);
        if (
          result.status === 'done' &&
          !endedSlices.has(run.id) &&
          outcome?.outcome === 'continue' &&
          !outcome.wakeAt &&
          deps.delegatedRuns?.childTask(id, run.rootRunId) &&
          !deps.closing &&
          (stopEpochs.get(id) || 0) === epoch
        )
          endedSlices.set(run.id, 'task_continue');
        if (
          result.status === 'done' &&
          !endedSlices.has(run.id) &&
          admitted &&
          privateScope &&
          !deps.closing &&
          (stopEpochs.get(id) || 0) === epoch &&
          ownWords(run.rootRunId) &&
          continuesAtSliceEnd(store.chat(id), run) &&
          contextScope(id) === privateScope &&
          outcome?.outcome === 'continue' &&
          !outcome.wakeAt &&
          !outcome.workItemId &&
          !deps.continuations.open(run.rootRunId) &&
          !store.db
            .prepare(
              "SELECT 1 FROM conversation_requests WHERE runId IN (SELECT id FROM runs WHERE rootRunId=?) AND status IN ('draft','pending')",
            )
            .get(run.rootRunId)
        ) {
          endedSlices.set(run.id, 'continue');
        }
        if (
          result.status === 'done' &&
          !endedSlices.has(run.id) &&
          privateScope &&
          !deps.closing &&
          (stopEpochs.get(id) || 0) === epoch &&
          contextScope(id) === privateScope &&
          resumesAtSettle(id, run, requester)
        )
          endedSlices.set(run.id, 'nudge');
        let missingOutcome = false;
        if (
          result.status === 'done' &&
          !endedSlices.has(run.id) &&
          !outcome &&
          (deps.doneWhen.get(run.rootRunId) || followThroughs.completionExpected(run.rootRunId)) &&
          admitted &&
          privateScope &&
          !deps.closing &&
          (stopEpochs.get(id) || 0) === epoch &&
          ownWords(run.rootRunId) &&
          isTaskRoot(store.chat(id), run.rootRunId) &&
          contextScope(id) === privateScope &&
          privateOwner(id) === requester &&
          requesters.root(run.rootRunId) === requester &&
          privacy.canSendIn(requester, id) &&
          !deps.continuations.open(run.rootRunId) &&
          !deps.delegatedRuns?.open(run.rootRunId) &&
          !helpers.waitingFor(id, run.rootRunId, run.id) &&
          !store.db
            .prepare(
              "SELECT 1 FROM conversation_requests WHERE runId IN (SELECT id FROM runs WHERE rootRunId=?) AND status IN ('draft','pending')",
            )
            .get(run.rootRunId)
        ) {
          missingOutcome = repairedBefore(run);
          if (!missingOutcome) endedSlices.set(run.id, 'missing_outcome');
        }
        const sliceEnd = endedSlices.get(run.id);
        if (result.status !== 'done' && !sliceEnd) await recordFailure(id, run);
        if (sliceEnd === 'continue' || sliceEnd === 'missing_outcome' || sliceEnd === 'nudge')
          recordFollowThrough(id, run, sliceEnd, requester, privateScope, epoch);
        else if (sliceEnd)
          store.tx(() => {
            deps.delegatedRuns?.continueAfter(id, run.rootRunId, run.id);
            store.finishSlice(run.id);
            if (admitted) followThroughs.recordSlice(run.id, sliceEnd);
            followThroughs.settleObserved(run.id);
          });
        else if (missingOutcome) finishMissingOutcome(run);
        else
          store.tx(() => {
            store.finishRun(run.id, result.status === 'done' ? 'completed' : 'failed');
            followThroughs.settleObserved(run.id);
          });
        if (!deps.closing && store.thread(id)?.kind === 'helper' && !sliceEnd) {
          helpers.settle(
            id,
            (
              store.db.prepare('SELECT status FROM runs WHERE id=?').get(run.id) as
                | Pick<RunRow, 'status'>
                | undefined
            )?.status,
          );
          void deliverHelperResults();
        }
        if (result.status === 'done') await checkResultLinks(id, run);
        if (result.status === 'done' && (!sliceEnd || sliceEnd === 'nudge') && !missingOutcome) {
          if (outcome?.outcome === 'done')
            for (const earlier of store.slicesOf(run.rootRunId)) {
              const obligation = followThroughs.snapshot(earlier.id);
              if (
                earlier.id !== run.id &&
                earlier.chatId === id &&
                obligation?.reason === 'missing_outcome' &&
                ['pending', 'started'].includes(obligation.status)
              )
                await recordBotReply(id, earlier);
            }
          await recordBotReply(id, run);
        }
        if (
          !sliceEnd &&
          !publicResearch.get(id) &&
          store.db
            .prepare(
              "SELECT 1 FROM conversation_requests WHERE chatId=? AND runId=? AND status='draft'",
            )
            .get(id, run.id)
        ) {
          deps.conversationRequests.bindRun(id, run, (await transcript(id)).entries ?? []);
        }
        if (!sliceEnd)
          await deliverSchedule(
            store.db.prepare('SELECT * FROM runs WHERE id=?').get(run.id) as RunRow,
          );
        if (result.status === 'done' && !publicResearch.get(id)) deps.contextFlush?.afterRun(id);
        if (!sliceEnd && !publicResearch.get(id))
          void deps.requestEnd?.ended(id, run, { resultRecorded: missingOutcome });
        const resultDelivery =
          /^(?:native-result-|action-result-|helper-result-|delegate-|slice-)/.test(
            String(run.requestId),
          ) || String(run.requestId).endsWith(RESULT_SUFFIX);
        if (
          !sliceEnd &&
          originOf(run.id) === 'internal' &&
          !resultDelivery &&
          !run.requestId.startsWith('heartbeat-') &&
          store.thread(id)?.kind !== 'helper' &&
          !workItems.outcomeFor(run.id)
        ) {
          store.log(
            id,
            'error',
            'Scheduled run ended without run_outcome. It may have stopped after a summary.',
          );
          if (
            result.status === 'done' &&
            run.id === run.rootRunId &&
            /^(?:schedule|wake|mail-watch)-/.test(run.requestId) &&
            !String(run.requestId).endsWith('-outcome') &&
            !deps.closing
          ) {
            const requester = requesters.root(run.rootRunId);
            setTimeout(() => {
              if (
                deps.closing ||
                (stopEpochs.get(id) || 0) !== epoch ||
                workItems.executions?.held(run.id)
              )
                return;
              const scheduled = scheduleRuns.forTask(id);
              if (scheduled && !scheduleEligible(scheduled)) return;
              void submit(
                id,
                'This scheduled run ended without run_outcome. End it now with exactly one outcome: done with evidence, continue with the next action, wait with wakeAt, ask with the decision you need, or blocked with what is missing. Do not repeat the work already done.',
                `${run.requestId}-outcome`,
                scheduled ? { rootRunId: run.rootRunId, deadline: run.deadline } : null,
                { source: 'internal', account: requester, workParentRunId: run.id },
              ).catch((error: Error) => {
                if (!scheduled || deps.closing || (stopEpochs.get(id) || 0) !== epoch) return;
                store.log(id, 'error', `Could not confirm the scheduled outcome: ${error.message}`);
                void deliverSchedule({ ...run, status: 'completed' }).catch((failure: Error) =>
                  store.log(id, 'error', failure.message),
                );
              });
            }, 100).unref?.();
          }
        }
        if (result.status === 'done' && !publicResearch.get(id)) {
          const pending = collectLibraryFiles(id, run).finally(() => {
            if (libraryPending.get(id) === pending) libraryPending.delete(id);
          });
          libraryPending.set(id, pending);
        }
        if (result.status !== 'done' && !sliceEnd)
          store.log(id, 'error', `Run ${result.status}: ${result.reason || 'interrupted'}`);
      })
      .catch((error: { message: string }) => {
        if (!deps.closing) store.log(id, 'error', error.message);
      })
      .finally(async () => {
        steering.delete(run.id);
        closingRuns.delete(run.id);
        if (followThroughScopes.get(run.requestId)?.chatId === id)
          followThroughScopes.delete(run.requestId);
        if (activeRuns.get(id) === run.id) activeRuns.delete(id);
        try {
          if (!(await isBusy(id)) && store.latestRun(id)?.id === run.id) {
            clearTimeout(timers.get(id));
            timers.delete(id);
          }
        } catch {}
        if (!publicResearch.get(id)) void deps.doctor?.runEnded(id);
        try {
          if (isTaskRoot(store.chat(id), run.rootRunId)) {
            const until = Date.now() + TASK_CARD_WINDOW_MS;
            policy.carry(id, run.deadline, until);
          }
        } catch {}
        if (!deps.closing) void deliverHelperResults();
        if (!deps.closing)
          void deps.conversationRequests
            .advance()
            .catch((error: Error) => store.log(id, 'error', error.message));
        if (privacyCancelled) {
          endedSlices.delete(run.id);
          return;
        }
        if (
          endedSlices.get(run.id) === 'continue' ||
          endedSlices.get(run.id) === 'missing_outcome' ||
          endedSlices.get(run.id) === 'nudge'
        ) {
          endedSlices.delete(run.id);
          void advanceFollowThroughs().catch((error: { message?: string }) => {
            if (!deps.closing)
              store.log(id, 'error', `Unfinished work could not continue: ${error.message}`);
          });
        } else if (endedSlices.has(run.id)) void startNextSlice(id, run, epoch);
      });
    trackedRuns.set(run.id, settled);
    void settled.finally(() => {
      if (trackedRuns.get(run.id) === settled) trackedRuns.delete(run.id);
    });
  }
  return {
    recordFailure,
    libraryPending,
    trackRun,
    recoverCompleted,
    quietCards,
    isTaskRoot,
    continuesAtSliceEnd,
    isPersonRequestRun,
    latestOfRequest,
    startNextSlice,
    armTimer,
  };
}
