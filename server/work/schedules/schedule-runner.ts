import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { scheduleRunEligible } from './schedule-runs.ts';
import {
  isDuplicateBlocker,
  isMetaOnlyReply,
  needsPerson,
  silentOk,
  scheduledMessagePrompt,
  withDeskContext,
  withReport,
  withoutHandoffTail,
} from '../silent-ok.ts';
import { recentDeskContext } from './desk-context.ts';
import { blockedSourcesNotice } from './blocked-sources.ts';
import { deliveredMessage, deliverySource } from './delivery-source.ts';
import type { RunRow } from '../../store/index.ts';
import type { ScheduleState } from './schedule-records.ts';
import type { ScheduleRunnerDeps, WriteSubmission } from './schedule-runner-contracts.ts';
import type { ScheduleDeliveryRow, ScheduleRunRow, ScheduleRunStatus } from './schedule-runs.ts';

export function createScheduleRunner(deps: ScheduleRunnerDeps) {
  const {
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
    startTaskChat,
    submit,
    monitor,
    conversation,
    assistantText,
  } = deps;
  const scheduleStarts = new Map<string, Promise<unknown>>();
  const scheduleDeliveries = new Map<string, Promise<void>>();
  const scheduleDeliveryQueues = new Map<string, Promise<void>>();
  const scheduleWriteSubmissions = new Map<string, WriteSubmission>();

  function scheduleEligible(row: ScheduleRunRow | null | undefined): boolean {
    const chat = () => store.chat((row as ScheduleRunRow).deliveryChatId);
    return scheduleRunEligible(row, deps.closing, {
      requester: () =>
        deps.automation.requester((row as ScheduleRunRow).scheduleId) ===
        (row as ScheduleRunRow).account,
      mayRun: () => deps.automation.mayRun!((row as ScheduleRunRow).account, chat().id),
      notSuppressed: () => !constraints.suppresses('schedule', (row as ScheduleRunRow).scheduleId),
      sameScope: () => contextScope(chat().id) === (row as ScheduleRunRow).scope,
      sameSchedule: () =>
        JSON.stringify(deps.automation.state((row as ScheduleRunRow).scheduleId)) ===
        (row as ScheduleRunRow).scheduleState,
      policyAllows: () =>
        policy.decide({ action: 'schedule' }, [...chat().lineage, chat().botId]).decision ===
        'allow',
    });
  }

  function scriptOf(row: ScheduleRunRow) {
    const state = JSON.parse(row.scheduleState) as ScheduleState | null;
    return state && state.spec.type !== 'arrival_watch' ? state.spec.script : undefined;
  }

  function recurringMessage(row: ScheduleRunRow, reminder: boolean, manual: boolean) {
    if (reminder || manual) return false;
    const spec = deps.automation.state(row.scheduleId)?.spec;
    return (
      spec && spec.type !== 'once' && spec.type !== 'arrival_watch' && spec.delivery !== 'call'
    );
  }

  function submitSchedule(
    id: string,
    content: string,
    requestId: string,
    account: string,
    { scheduleId }: { scheduleId: string },
  ) {
    if (scheduleStarts.has(requestId)) return scheduleStarts.get(requestId)!;
    const pending = startSchedule(id, content, requestId, account, scheduleId).finally(() =>
      scheduleStarts.delete(requestId),
    );
    scheduleStarts.set(requestId, pending);
    return pending;
  }

  async function startSchedule(
    id: string,
    content: string,
    requestId: string,
    account: string,
    scheduleId: string,
  ) {
    if (deps.rehearsal) return { id: requestId };
    let row = scheduleRuns.get(requestId);
    if (!row) {
      const original = store.chat(id),
        scope = contextScope(id);
      const scheduleState = JSON.stringify(deps.automation.state(scheduleId));
      const epoch = stopEpochs.get(id) ?? 0;
      const model = preferences.chatModel(id).effective;
      const task = await startTaskChat(original.botId, account, 'Scheduled responsibility');
      store.db
        .prepare('UPDATE chats SET parentId=?,rootId=?,lineage=? WHERE id=?')
        .run(id, original.rootId, JSON.stringify(original.lineage), task.id);
      store.setThread(
        task.id,
        original.botId,
        'task',
        store.thread(id)?.audience ?? `schedule:${requestId}`,
      );
      row = scheduleRuns.prepare({
        requestId,
        scheduleId,
        deliveryChatId: id,
        taskChatId: task.id,
        account,
        scope,
        scheduleState,
        prompt: content,
        model,
      });
      if ((stopEpochs.get(id) ?? 0) !== epoch) scheduleRuns.finish(requestId, 'cancelled');
    }
    if (!['prepared', 'running'].includes(row.status)) return { id: row.requestId };
    if (!scheduleEligible(scheduleRuns.get(requestId))) {
      scheduleRuns.finish(requestId, 'cancelled');
      return { id: requestId };
    }
    const run = store.db
      .prepare('SELECT * FROM runs WHERE chatId=? AND requestId=?')
      .get(row.taskChatId, row.requestId) as RunRow | undefined;
    if (run && run.status !== 'running') {
      await deliverSchedule(run);
      return { id: requestId };
    }
    const reminder = deps.reminderRequests.isOccurrence(row.requestId);
    const manual = requestId.startsWith(`schedule-${row.scheduleId}-run-`);
    const script = run ? undefined : scriptOf(row);
    const step = script && deps.scripts.step(row, script);
    if (step?.kind === 'open') return { id: requestId };
    if (step?.kind === 'quiet' || step?.kind === 'cancelled') {
      scheduleRuns.finish(requestId, step.kind);
      live.touch();
      return { id: requestId };
    }
    const activeDeskRun = reminder ? undefined : store.run(row.deliveryChatId);
    const activeDeskRunId = activeDeskRun?.status === 'running' ? activeDeskRun.id : null;
    const desk = reminder
      ? []
      : recentDeskContext(
          await monitor(row.deliveryChatId)
            .then((view) => view.entries ?? [])
            .catch(() => []),
          Date.now(),
          activeDeskRunId,
        );
    const promptFor = (task: string) =>
      recurringMessage(row, reminder, manual)
        ? scheduledMessagePrompt(task, scheduleRuns.recentReplies(row), desk)
        : withDeskContext(task, desk);
    const prompt = step ? withReport(row.prompt, step.report, promptFor) : promptFor(row.prompt);
    return submit(row.taskChatId, prompt, requestId, null, {
      source: reminder ? 'reminder' : 'internal',
      account: row.account,
      model: JSON.parse(row.model),
      ...(step?.runId ? { labelsOf: step.runId } : {}),
      onAdmitted: (admitted) => {
        if (admitted.runId) scheduleRuns.admitted(requestId, admitted.runId);
      },
    });
  }

  function deliverSchedule(run: RunRow) {
    const row = scheduleRuns.forTask(run.chatId),
      delivery = scheduleRuns.delivery(run.id);
    if (!row || !delivery) return Promise.resolve();
    const unfinishedRepair =
      delivery.status === 'awaiting_outcome' &&
      row.status === 'awaiting_outcome' &&
      row.runId === run.id;
    if (!unfinishedRepair && !['running', 'ready'].includes(delivery.status))
      return Promise.resolve();
    if (scheduleDeliveries.has(run.id)) return scheduleDeliveries.get(run.id)!;
    const before = scheduleDeliveryQueues.get(row.requestId) ?? Promise.resolve();
    const pending = before
      .catch(() => {})
      .then(() => finishSchedule(row, run))
      .finally(() => {
        scheduleDeliveries.delete(run.id);
        if (scheduleDeliveryQueues.get(row.requestId) === pending)
          scheduleDeliveryQueues.delete(row.requestId);
      });
    scheduleDeliveries.set(run.id, pending);
    scheduleDeliveryQueues.set(row.requestId, pending);
    return pending;
  }

  function scheduleAuthorityChanged() {
    void withdrawScheduleWrites().catch((error: Error) => {
      if (!deps.closing)
        store.log(null, 'schedule', `Could not withdraw a queued schedule reply: ${error.message}`);
    });
  }

  async function withdrawScheduleWrites(): Promise<void> {
    for (const delivery of scheduleRuns.queued()) {
      const row = scheduleRuns.get(delivery.requestId);
      if (delivery.status !== 'cancelled' && scheduleEligible(row)) continue;
      let submission = scheduleWriteSubmissions.get(delivery.runId);
      if (!submission) {
        const id = delivery.submissionId
          ? JSON.parse(delivery.submissionId)
          : (await piStorage.submissionByRequest(delivery.chatId, delivery.piRequestId, ctx))?.id;
        if (id !== undefined) submission = await deps.harness.submission(id, ctx);
      }
      if (submission) await submission.abort(ctx);
      scheduleRuns.finish(delivery.requestId, 'cancelled', null, delivery.runId);
    }
  }

  async function finishSchedule(row: ScheduleRunRow, run: RunRow): Promise<void> {
    if (deps.closing) return;
    const finish = (status: ScheduleRunStatus, entryId: unknown = null, failure?: string) =>
      scheduleRuns.finish(row.requestId, status, entryId, run.id, failure);
    if (!scheduleEligible(scheduleRuns.get(row.requestId)) || run.status === 'cancelled') {
      finish('cancelled');
      return;
    }
    let delivery = scheduleRuns.delivery(run.id) as ScheduleDeliveryRow;
    const outcome = workItems.outcomeFor(run.id);
    const reminder = deps.reminderRequests.isOccurrence(row.requestId);
    const explicitRun = row.requestId.startsWith(`schedule-${row.scheduleId}-run-`);
    const entries = (await monitor(row.taskChatId)).entries ?? [];
    const start = entries.findIndex(
      (entry) => entry.kind === 'botroom.input' && entry.data?.runId === run.id,
    );
    const next = entries.findIndex(
      (entry, index) => index > start && entry.kind === 'botroom.input',
    );
    const turn = start < 0 ? [] : entries.slice(start + 1, next < 0 ? undefined : next);
    const reply = assistantText(turn);
    const recurring = Boolean(recurringMessage(row, reminder, explicitRun));
    const said =
      run.status === 'completed' && outcome && recurring ? withoutHandoffTail(reply) : reply;
    const token = silentOk(said);
    const missingOutcome = !reminder && !outcome && run.status === 'completed';
    const failedRun = run.status !== 'completed' || missingOutcome;
    const failure = failedRun
      ? missingOutcome
        ? 'missing_outcome'
        : (deps.runFailure(run.id)?.kind ?? 'run_failed')
      : undefined;
    const spec = deps.automation.state(row.scheduleId)?.spec;
    const call = spec && spec.type !== 'arrival_watch' && spec.delivery === 'call';
    const suppressDuplicateBlocker =
      recurring &&
      token &&
      outcome?.outcome === 'blocked' &&
      (isMetaOnlyReply(outcome.reason) ||
        isDuplicateBlocker(outcome.reason, scheduleRuns.recentReplies(row)));
    const blockedNotice = blockedSourcesNotice(turn.flatMap((entry) => entry.model ?? []));
    const alertBlocked =
      blockedNotice !== null &&
      !scheduleRuns.recentReplies(row).some((recent) => recent.text.includes(blockedNotice));
    const suppressMetaReply = recurring && !token && isMetaOnlyReply(said);
    const silent =
      suppressDuplicateBlocker ||
      suppressMetaReply ||
      (token
        ? !needsPerson(outcome)
        : !said && ['wait', 'continue'].includes(outcome?.outcome ?? ''));
    if (
      !alertBlocked &&
      !failedRun &&
      delivery.status !== 'ready' &&
      !reminder &&
      !explicitRun &&
      outcome &&
      silent
    ) {
      finish('quiet');
      return;
    }
    if (!delivery.message) {
      if (
        missingOutcome &&
        delivery.status === 'running' &&
        run.id === run.rootRunId &&
        run.deadline > Date.now() + 100
      ) {
        finish('awaiting_outcome');
        return;
      }
      const explicitWait = explicitRun && outcome?.outcome === 'wait';
      if (failedRun && !delivery.reply) {
        const recentFailure = store.db
          .prepare(
            "SELECT 1 FROM schedule_runs s JOIN delivery_receipts r ON r.source='schedule' AND r.sourceId=s.requestId WHERE s.scheduleId=? AND s.requestId<>? AND s.status IN ('delivered','failed') AND r.failure IS NOT NULL AND r.targetEntryId IS NOT NULL AND r.createdAt>? LIMIT 1",
          )
          .get(row.scheduleId, row.requestId, Date.now() - 10 * 60_000);
        if (recentFailure) {
          finish('failed', null, failure);
          return;
        }
      }
      const notice = call
        ? 'I couldn’t prepare your scheduled call, so I didn’t ring.'
        : 'I couldn’t finish your scheduled task.';
      const reason =
        run.status === 'expired' || run.deadline <= Date.now()
          ? 'I ran out of time.'
          : missingOutcome
            ? 'I couldn’t confirm the result.'
            : 'The run stopped before I could confirm the result.';
      const answer =
        delivery.reply ??
        (failedRun
          ? `${notice} ${reason} Check the activity before retrying to avoid repeating any completed steps.`
          : explicitWait
            ? outcome.reason || 'Checked: nothing new.'
            : alertBlocked && silent
              ? ''
              : (token ? '' : said) || outcome?.reason);
      const text =
        alertBlocked && !delivery.reply
          ? [answer, blockedNotice].filter(Boolean).join('\n\n')
          : answer;
      if (!text) {
        finish('quiet');
        return;
      }
      const selected = JSON.parse(row.model);
      const source = deliverySource(
        turn.flatMap((entry) => entry.model ?? []),
        (provider, model) => guardedModels.getModel(provider, model),
        selected,
      );
      delivery = scheduleRuns.reply(
        run.id,
        deliveredMessage(source, text, delivery.replyAt ?? Date.now()),
      );
    }
    const target = await conversation(row.deliveryChatId);
    if (!scheduleEligible(scheduleRuns.get(row.requestId))) {
      finish('cancelled');
      return;
    }
    const message = JSON.parse(delivery.message as string);
    const data = {
      runId: run.id,
      text: delivery.reply,
      at: delivery.replyAt,
      taskChatId: row.taskChatId,
    };
    const entry = { kind: 'botroom.schedule-reply', data, model: [message] };
    const submission = await target.submit(
      { type: 'write', requestId: delivery.piRequestId, entry },
      ctx,
    );
    scheduleWriteSubmissions.set(run.id, submission);
    let placed;
    try {
      try {
        scheduleRuns.submitted(run.id, submission.id);
      } catch (error) {
        await submission.abort(ctx);
        throw error;
      }
      if (!scheduleEligible(scheduleRuns.get(row.requestId))) await submission.abort(ctx);
      placed = await submission.wait(ctx);
    } finally {
      scheduleWriteSubmissions.delete(run.id);
    }
    if (placed.status !== 'done' || placed.entry === undefined) {
      if (!scheduleEligible(scheduleRuns.get(row.requestId))) {
        finish('cancelled');
        return;
      }
      throw new Error('The scheduled reply did not reach its conversation.');
    }
    scheduleRuns.placed(run.id, placed.entry);
    record.reply(row.deliveryChatId, run, {
      text: delivery.reply,
      piEntryId: String(placed.entry),
      origin: 'schedule',
    });
    finish(failedRun ? 'failed' : 'delivered', placed.entry, failure);
    if (!failedRun && call && deps.onScheduleCall) {
      try {
        const deliveryChat = store.chat(row.deliveryChatId);
        const deliveryBot = store.bot(deliveryChat.botId);
        void deps
          .onScheduleCall({
            account: row.account,
            botId: deliveryBot.id,
            botName: deliveryBot.name,
            chatId: row.deliveryChatId,
            scheduleId: row.scheduleId,
            occurrenceId: row.requestId,
            reason: delivery.reply ?? 'Here is your scheduled update.',
          })
          .catch(() => {});
      } catch {}
    }
    live.touch();
  }

  return {
    scheduleEligible,
    submitSchedule,
    startSchedule,
    deliverSchedule,
    scheduleAuthorityChanged,
    withdrawScheduleWrites,
    finishSchedule,
  };
}
