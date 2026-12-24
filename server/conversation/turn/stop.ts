import { CompactionTask } from '@earendil-works/pi-durable';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { runStop } from './stop-tree.ts';
import { policyForAudience } from '../../policy/index.ts';
import { WORKSPACE_OWNER } from '../../access/index.ts';
import type { ChatRow, Store } from '../../store/index.ts';
import type { PiContext } from './pi-turn.ts';

type Cancels = { cancelChat(chatId: string): unknown };
type Everyone = (test: (account: string) => boolean) => boolean;
type AuditRow = { setting: string };
type PolicyForAudience = (
  snapshot: unknown,
  everyone: Everyone,
  canSeeBot: (botId: string) => boolean,
) => unknown;
type FileGrant = { botId: string; workerId: string };
type PausedSchedule = { id: string; chatId: string };
export type StopDeps = {
  store: Pick<Store, 'run' | 'latestRun' | 'chats' | 'finishRun' | 'log'> & {
    runById?: Store['runById'];
  };
  privacy: {
    isGroupChat?(chatId: string): boolean;
    everyoneIn(chatId: string): Everyone;
    canSeeChat(account: string, chatId: string): boolean;
    canSeeBot(account: string, botId: string): boolean;
    auditSettingVisible(account: string, setting: string): boolean;
    audit(
      actor: string,
      subject: string,
      subjectId: string,
      action: string,
      account: string,
      detail: { reason: string; chatId: string },
    ): unknown;
  };
  policy: Cancels & { snapshot(botId: string): unknown };
  execution: Cancels & {
    activeJobs(chatId: string): readonly { created: number; direct?: number }[];
    access?: { account(workerId: string): string | null | undefined } | null;
  };
  cloud: Cancels & { hasNewBinding(chatId: string, since: number): boolean };
  preferences: { inspect(botId: string, chatId: string): { audit: AuditRow[] } };
  accessReviews: { status(): { fileGrants: FileGrant[] } };
  requesters: { root(rootRunId: string): string };
  conversationGoals: { pause(chatId: string, account: string): unknown };
  preparations: { cancel(runId: string): unknown };
  activeRuns: { delete(chatId: string): unknown };
  stopEpochs: { bump(chatId: string): unknown };
  helpers: {
    dropUndelivered(chatId: string, rootRunId: string): unknown;
    runningFor(chatId: string, rootRunId: string): string[];
  };
  delegatedRuns?: { cancelChat(chatId: string): string[] };
  publicResearch: { children(chatId: string): Array<{ chatId: string }> };
  timers: Map<string, NodeJS.Timeout>;
  todoOperations: Cancels;
  t3Code?: Cancels;
  skillProposals: Cancels;
  interactions: Cancels;
  credentialRequests: Cancels;
  scheduleRuns: { cancelChat(chatId: string, keep?: readonly string[]): unknown };
  readonly scriptRuns?: {
    openIn(chatId: string): { occurrenceId: string; taskChatId: string }[];
  } | null;
  scheduleAuthorityChanged: () => unknown;
  inspectHarness: () => Promise<{
    tasks: Array<{ conversationId?: string; record: { kind: string } }>;
    submissions: Array<{ conversationId?: string; type?: string }>;
  }>;
  conversation: (chatId: string) => Promise<{ abort(context: PiContext): unknown }>;
  readonly acknowledgements: { cancel(runId: string): unknown };
  readonly dream?: { stopChat(chatId: string): unknown } | null;
  readonly continuations?: Cancels | null;
  readonly settingCards?: Cancels | null;
  readonly reminderRequests?: Cancels | null;
  readonly conversationRequests: Cancels;
  readonly automation: {
    disableFor(account: string, chatIds: string[]): PausedSchedule[];
    mayRun?: (account: string, chatId: string) => boolean;
  };
};

export function createStop(deps: StopDeps) {
  const {
    store,
    privacy,
    policy,
    execution,
    cloud,
    preferences,
    accessReviews,
    requesters,
    conversationGoals,
    preparations,
    activeRuns,
    stopEpochs,
    helpers,
    publicResearch,
    timers,
    todoOperations,
    skillProposals,
    interactions,
    credentialRequests,
    scheduleRuns,
    scheduleAuthorityChanged,
    inspectHarness,
    conversation,
  } = deps;
  async function isBusy(id: string): Promise<boolean> {
    const inspection = await inspectHarness();
    return (
      inspection.tasks.some(
        (t) => t.conversationId === id && t.record.kind !== CompactionTask.definition.name,
      ) || inspection.submissions.some((s) => s.conversationId === id && s.type !== 'write')
    );
  }
  function stopChildren(id: string, request: string | undefined, chats = store.chats()) {
    return [
      ...chats.filter((chat) => chat.parentId === id).map((chat) => chat.id),
      ...publicResearch
        .children(id)
        .filter((chat) => store.run(chat.chatId))
        .map((chat) => chat.chatId),
      ...(request ? helpers.runningFor(id, request) : []),
    ];
  }
  function stopWorkSuperseded(chatId: string, runId: string, started: number): boolean {
    const chats = store.chats();
    const kept = new Set(
      (deps.scriptRuns?.openIn(chatId) ?? []).map((script) => script.taskChatId),
    );
    const byId = new Map(chats.map((chat) => [chat.id, chat]));
    const parentRoot = store.runById?.(runId)?.rootRunId ?? store.latestRun(chatId)?.rootRunId;
    const visited = new Set<string>();
    function hasNewWork(id: string): boolean {
      if (visited.has(id)) return false;
      visited.add(id);
      const run = store.latestRun(id);
      const chat = byId.get(id);
      const childCancelled = id !== chatId && run?.status === 'cancelled';
      const sameRootCancelled = childCancelled && !!parentRoot && run?.rootRunId === parentRoot;
      if (
        run &&
        run.id !== runId &&
        !sameRootCancelled &&
        (childCancelled ? run.created > started : run.created >= started)
      )
        return true;
      if (
        id !== chatId &&
        chat &&
        !sameRootCancelled &&
        (childCancelled ? Date.parse(chat.created) > started : Date.parse(chat.created) >= started)
      )
        return true;
      if (execution.activeJobs(id).some((job) => job.direct === 1 && job.created >= started))
        return true;
      if (cloud.hasNewBinding(id, started)) return true;
      return stopChildren(id, run?.rootRunId, chats)
        .filter((child) => !kept.has(child))
        .some(hasNewWork);
    }
    return hasNewWork(chatId);
  }
  async function stopTree(
    id: string,
    { scripts = false }: { scripts?: boolean } = {},
  ): Promise<void> {
    const kept = scripts ? [] : (deps.scriptRuns?.openIn(id) ?? []);
    const keptChats = new Set(kept.map((script) => script.taskChatId));
    let childrenStopped = Promise.resolve<PromiseSettledResult<void>[]>([]);
    await runStop(
      id,
      {
        schedules: () => {
          scheduleRuns.cancelChat(
            id,
            kept.map((script) => script.occurrenceId),
          );
          scheduleAuthorityChanged();
        },
        goals: (scope) => {
          scope.stoppedRun = store.run(id);
          if (scope.stoppedRun)
            conversationGoals.pause(id, requesters.root(scope.stoppedRun.rootRunId));
        },
        acknowledgement: (scope) => {
          if (scope.stoppedRun) deps.acknowledgements.cancel(scope.stoppedRun.id);
        },
        preparation: (scope) => {
          if (scope.stoppedRun) preparations.cancel(scope.stoppedRun.id);
        },
        dream: () => deps.dream?.stopChat(id),
        activeRun: () => {
          activeRuns.delete(id);
        },
        epoch: () => {
          stopEpochs.bump(id);
          deps.delegatedRuns?.cancelChat(id);
        },
        children: (scope) => {
          const request = store.latestRun(id)?.rootRunId;
          if (request) helpers.dropUndelivered(id, request);
          scope.children = stopChildren(id, request)
            .filter((child) => !keptChats.has(child))
            .map((id) => ({ id }));
          childrenStopped = Promise.allSettled(
            scope.children.map((child) => stopTree(child.id, { scripts })),
          );
        },
        timer: () => {
          clearTimeout(timers.get(id));
          timers.delete(id);
        },
        execution: () => {
          execution.cancelChat(id);
          deps.t3Code?.cancelChat(id);
        },
        continuations: () => deps.continuations?.cancelChat(id),
        todo: () => todoOperations.cancelChat(id),
        settings: () => deps.settingCards?.cancelChat(id),
        skills: () => skillProposals.cancelChat(id),
        reminders: () => deps.reminderRequests?.cancelChat(id),
        interactions: () => interactions.cancelChat(id),
        requests: () => deps.conversationRequests.cancelChat(id),
        credentials: () => credentialRequests.cancelChat(id),
        policy: () => policy.cancelChat(id),
        run: () => {
          const run = store.run(id);
          if (run) store.finishRun(run.id, 'cancelled');
        },
      },
      async () => {
        await Promise.all([
          conversation(id).then((current) => current.abort(ctx)),
          cloud.cancelChat(id),
          childrenStopped.then((results) => {
            const rejected = results.find((result) => result.status === 'rejected');
            if (rejected?.status === 'rejected') throw rejected.reason;
          }),
        ]);
      },
    );
  }
  async function stopRequestsOf(
    account: string,
    { botId, chatId }: { botId?: string; chatId?: string | null },
  ) {
    const chats = store
      .chats()
      .filter((c) =>
        chatId ? c.rootId === chatId : c.botId === botId && !privacy.isGroupChat?.(c.id),
      );
    for (const c of chats) {
      const run = store.run(c.id);
      if (run && requesters.root(run.rootRunId) === account)
        await stopTree(c.id).catch(() =>
          store.log(c.id, 'error', 'Could not stop work after sharing changed.'),
        );
    }
    pauseSchedulesOf(
      account,
      chats.map((c) => c.id),
      chatId ? 'the chat was unshared' : 'the bot was unshared',
    );
  }
  function visibleIn(chat: Pick<ChatRow, 'id'>) {
    const everyone = privacy.everyoneIn(chat.id);
    const workerOwner = (workerId: string) =>
      execution.access?.account(workerId) ?? WORKSPACE_OWNER;
    const inChats = <Row extends { chatId: string }>(rows: Row[]) =>
      rows.filter((row) => everyone((account) => privacy.canSeeChat(account, row.chatId)));
    return {
      schedules: inChats,
      proposals: inChats,
      preferences(botId: string) {
        const inspected = preferences.inspect(botId, chat.id);
        return {
          ...inspected,
          audit: inspected.audit.filter((row) =>
            everyone((account) => privacy.auditSettingVisible(account, row.setting)),
          ),
        };
      },
      access() {
        const status = accessReviews.status();
        return {
          ...status,
          fileGrants: status.fileGrants.filter((grant) =>
            everyone(
              (account) =>
                privacy.canSeeBot(account, grant.botId) && workerOwner(grant.workerId) === account,
            ),
          ),
        };
      },
      policy(botId: string) {
        return (policyForAudience as PolicyForAudience)(policy.snapshot(botId), everyone, (id) =>
          everyone((account) => privacy.canSeeBot(account, id)),
        );
      },
    };
  }
  function pauseSchedulesOf(account: string, chatIds: string[], reason: string) {
    for (const schedule of deps.automation.disableFor(
      account,
      chatIds.filter((id) => !deps.automation.mayRun!(account, id)),
    )) {
      privacy.audit('system', 'schedule', schedule.id, 'paused', account, {
        reason,
        chatId: schedule.chatId,
      });
      store.log(schedule.chatId, 'schedule', `Paused a schedule: ${reason}.`);
    }
  }
  return { isBusy, stopTree, stopWorkSuperseded, stopRequestsOf, visibleIn, pauseSchedulesOf };
}
