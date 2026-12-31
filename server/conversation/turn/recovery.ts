import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import type { ChatRow, RunRow, Store } from '../../store/index.ts';
import type { AcceptedInput } from '../attachment-rows.ts';
import type {
  AcceptedSubmission,
  PiContext,
  PiStorage,
  PiSubmission,
  SliceEnd,
  SteeringInputs,
} from './pi-turn.ts';

type ScheduledTask = { requestId: string; account: string };
type PendingSchedule = {
  deliveryChatId: string;
  prompt: string;
  requestId: string;
  account: string;
  scheduleId: string;
};
type ResumedRun = { run: RunRow; submissionId: string };
export type BootRecovery = {
  resumedRuns: ResumedRun[];
  activeChats: Set<string>;
  endedByRestart: RunRow[];
};
export type RecoveryDeps<Scheduled extends ScheduledTask = ScheduledTask> = {
  store: Pick<
    Store,
    'db' | 'runningRuns' | 'finishRun' | 'reconcileRuns' | 'chats' | 'latestRun' | 'chat' | 'log'
  >;
  piStorage: PiStorage;
  attachments: { acceptedInput(chatId: string, requestId: string): AcceptedInput | null };
  steering: SteeringInputs;
  modelFallback: { failure(runId: string): unknown };
  live: { touch(): unknown };
  inspectHarness: () => Promise<{
    tasks: Array<{ conversationId?: unknown }>;
    submissions: Array<{ conversationId?: unknown }>;
  }>;
  originOf: (runId: string) => string | undefined;
  recordFailure: (chatId: string, run: RunRow) => Promise<unknown>;
  requesters: { root(rootRunId: string): string };
  scheduleRuns: {
    forTask(chatId: string): Scheduled | null | undefined;
    hasStartedAfter(requestId: string): boolean;
    pending(): PendingSchedule[];
    pendingDeliveries(): RunRow[];
  };
  scheduleEligible: (scheduled: Scheduled) => boolean;
  isTaskRoot: (chat: ChatRow, rootRunId: string) => boolean;
  privateOwner: (chatId: string) => string | null | undefined;
  privacy: { canSendIn(account: string, chatId: string): boolean };
  contextScope: (chatId: string) => string;
  armTimer: (chatId: string) => void;
  activeRuns: Map<string, string>;
  trackRun: (chatId: string, run: RunRow, submission: PiSubmission) => void;
  recoverCompleted: (run: RunRow) => boolean;
  followThroughs: { settleTerminalObservations(ownsRun?: (runId: string) => boolean): void };
  ownsRun: (requestId: string) => boolean;
  originalResumerOwns?: (requestId: string) => boolean;
  helpers: { running(): Iterable<string>; settle(chatId: string, status: string): unknown };
  deliverHelperResults: () => unknown;
  continuesAtSliceEnd: (chat: ChatRow, run: RunRow) => boolean;
  endedSlices: Map<string, SliceEnd>;
  startNextSlice: (chatId: string, run: RunRow, epoch: number) => Promise<unknown>;
  stopEpochs: { get(chatId: string): number | undefined };
  submitSchedule: (
    chatId: string,
    prompt: string,
    requestId: string,
    account: string,
    options: { scheduleId: string },
  ) => Promise<unknown>;
  deliverSchedule: (run: RunRow) => Promise<unknown>;
  readonly harness: {
    submission(id: string, context: PiContext): Promise<PiSubmission | null | undefined>;
    resume(): unknown;
  };
};

export function createRecovery<Scheduled extends ScheduledTask>(deps: RecoveryDeps<Scheduled>) {
  const {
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
    helpers,
    deliverHelperResults,
    continuesAtSliceEnd,
    endedSlices,
    startNextSlice,
    stopEpochs,
    submitSchedule,
    deliverSchedule,
  } = deps;
  const recoveryContext = (
    chatId: string,
    rootRunId: string,
  ): { account: string; scope: string } | null => {
    try {
      const root = store.db.prepare('SELECT * FROM runs WHERE id=?').get(rootRunId) as
        | RunRow
        | undefined;
      const outcome = store.db
        .prepare(
          'SELECT o.outcome FROM run_outcomes o JOIN runs r ON r.id=o.runId WHERE r.rootRunId=? ORDER BY o.created DESC,o.rowid DESC LIMIT 1',
        )
        .get(rootRunId) as { outcome: string } | undefined;
      if (
        !root ||
        root.rootRunId !== root.id ||
        root.chatId !== chatId ||
        ['cancelled', 'stopped'].includes(root.status) ||
        outcome?.outcome === 'done'
      )
        return null;
      const account = requesters.root(root.id),
        scheduled = scheduleRuns.forTask(chatId);
      if (!account) return null;
      if (scheduled) {
        if (
          root.requestId !== scheduled.requestId ||
          scheduled.account !== account ||
          !scheduleEligible(scheduled) ||
          scheduleRuns.hasStartedAfter(scheduled.requestId)
        )
          return null;
      } else if (
        !isTaskRoot(store.chat(chatId), root.id) ||
        privateOwner(chatId) !== account ||
        !privacy.canSendIn(account, chatId)
      )
        return null;
      return { account, scope: contextScope(chatId) };
    } catch {
      return null;
    }
  };
  async function settleAtBoot(): Promise<BootRecovery> {
    const recovery = await inspectHarness();
    const resumedRuns: ResumedRun[] = [];
    for (const run of store.runningRuns()) {
      if (deps.ownsRun(run.requestId)) {
        store.finishRun(run.id, 'interrupted');
        continue;
      }
      const record = await piStorage.submissionByRequest(run.chatId, run.requestId, ctx);
      if (!record) {
        if (
          run.id === run.rootRunId &&
          ((run.requestId.startsWith('retry-') &&
            [undefined, 'owner'].includes(originOf(run.id))) ||
            (run.requestId.startsWith('doctor-delegate-') &&
              [undefined, 'internal'].includes(originOf(run.id))))
        )
          store.finishRun(run.id, 'unsent');
        continue;
      }
      const accepted = store.db
        .prepare('SELECT requestId FROM steering_receipts WHERE runId=? ORDER BY id')
        .all(run.id) as Array<{ requestId: string }>;
      const pending = new Map<string, Promise<AcceptedSubmission>>();
      let final = record,
        missing = false;
      for (const { requestId } of accepted) {
        const receipt = attachments.acceptedInput(run.chatId, requestId);
        const queued = await piStorage.submissionByRequest(run.chatId, receipt!.piRequestId, ctx);
        if (!queued) {
          missing = true;
          break;
        }
        const submission = await deps.harness.submission(queued.id, ctx);
        pending.set(requestId, Promise.resolve(submission!));
        final = queued;
      }
      if (missing) store.finishRun(run.id, 'failed');
      else if (final.status === 'done') {
        if (!deps.recoverCompleted(run)) store.finishRun(run.id, 'completed');
      } else if (final.status === 'unanswered') store.finishRun(run.id, 'failed');
      else {
        if (pending.size) steering.set(run.id, pending);
        resumedRuns.push({ run, submissionId: record.id });
      }
    }
    const activeChats = new Set(
      [...recovery.tasks, ...recovery.submissions]
        .map((task) => task.conversationId)
        .filter((id) => typeof id === 'string'),
    );
    const wasRunning = store.runningRuns().map((run) => run.id);
    store.reconcileRuns(activeChats);
    deps.followThroughs.settleTerminalObservations((runId) => {
      const run = store.db.prepare('SELECT requestId FROM runs WHERE id=?').get(runId);
      return !!run && !!deps.originalResumerOwns?.(String(run.requestId));
    });
    const endedByRestart = wasRunning
      .map(
        (runId) =>
          store.db.prepare('SELECT * FROM runs WHERE id=?').get(runId) as RunRow | undefined,
      )
      .filter((run) => run && ['interrupted', 'expired'].includes(run.status)) as RunRow[];
    void (async () => {
      for (const chat of store.chats()) {
        const run = store.latestRun(chat.id);
        if (run?.status === 'failed' && !modelFallback.failure(run.id))
          await recordFailure(chat.id, run);
      }
      live.touch();
    })().catch(() => {});
    return { resumedRuns, activeChats, endedByRestart };
  }
  async function resumeAtBoot({ resumedRuns, activeChats, endedByRestart }: BootRecovery) {
    deps.harness.resume();
    for (const id of activeChats) armTimer(id);
    for (const { run, submissionId } of resumedRuns) {
      if (
        store.latestRun(run.chatId)?.id !== run.id ||
        store.latestRun(run.chatId)!.status !== 'running'
      )
        continue;
      const submission = await deps.harness.submission(submissionId, ctx);
      if (submission) {
        activeRuns.set(run.chatId, run.id);
        trackRun(run.chatId, run, submission);
      }
    }
    for (const childChatId of helpers.running()) {
      const run = store.latestRun(childChatId);
      if (run?.status === 'running') continue;
      if (
        run &&
        endedByRestart.some((ended) => ended.id === run.id) &&
        continuesAtSliceEnd(store.chat(childChatId), run)
      )
        continue;
      helpers.settle(childChatId, run?.status ?? 'interrupted');
    }
    void deliverHelperResults();
    for (const run of endedByRestart) {
      try {
        if (
          !continuesAtSliceEnd(store.chat(run.chatId), run) ||
          store.db
            .prepare(
              'SELECT id FROM runs WHERE rootRunId=? AND chatId=? ORDER BY created DESC,rowid DESC LIMIT 1',
            )
            .get(run.rootRunId, run.chatId)?.id !== run.id
        )
          continue;
        endedSlices.set(run.id, 'restart');
        const restart = startNextSlice(run.chatId, run, stopEpochs.get(run.chatId) || 0);
        if (scheduleRuns.forTask(run.chatId)) await restart;
        else void restart;
      } catch {}
    }
    for (const row of scheduleRuns.pending()) {
      void submitSchedule(row.deliveryChatId, row.prompt, row.requestId, row.account, {
        scheduleId: row.scheduleId,
      }).catch((error: { message?: string }) =>
        store.log(row.deliveryChatId, 'schedule', `Scheduled recovery failed: ${error.message}`),
      );
    }
    for (const run of scheduleRuns.pendingDeliveries()) {
      if (run.status === 'running') continue;
      void deliverSchedule(run).catch((error: { message?: string }) =>
        store.log(run.chatId, 'schedule', `Scheduled delivery recovery failed: ${error.message}`),
      );
    }
  }
  return { recoveryContext, settleAtBoot, resumeAtBoot };
}
