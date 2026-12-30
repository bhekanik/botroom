import {
  chatLabel,
  clearedAt,
  RETRY_BY_PERSON,
  stopNotice,
  workWaitOnly,
} from '../../conversation/index.ts';
import { WORKSPACE_OWNER } from '../../access/index.ts';
import { resolveFace } from '../../bots/index.ts';
import { allChatThinking } from '../../identity/index.ts';
import {
  LATEST_RUN_IDS,
  latestRunsByChat,
  runUsageByLatestRun,
  threadsByChat,
} from '../../store/index.ts';
import type { RunRow, StoredChatRow } from '../../store/index.ts';
import { deliveryHistory, helperGroups } from '../../work/index.ts';
import type { Late } from './late.ts';
import type { StoresStage } from './stores.ts';
import type { SurfaceInput } from './surface-options.ts';

type Extra = {
  trustForChat(
    chatId: unknown,
    account?: string,
  ): {
    enabled: boolean;
    labels: ReturnType<StoresStage['store']['readLabels']> | null;
    capabilities: Pick<
      ReturnType<StoresStage['policy']['capabilitiesFor']>[number],
      'id' | 'sink' | 'scope' | 'dataClass' | 'expiresAt' | 'lastUsedAt'
    >[];
    flags: { approvalOnlyComputer: boolean };
  };
};

export function wireSnapshot(before: SurfaceInput, late: Late, extra: Extra) {
  const {
    store,
    knowledge,
    execution,
    policy,
    privacy,
    groups,
    doctor,
    automation,
    preferences,
    attachments,
    skillProposals,
    interactions,
    cloud,
    accessReviews,
    todoOperations,
    computerTools,
    localTools,
    scheduleRuns,
    costs,
    vault,
    modelFallback,
    elsewhere,
    delegatedModels,
    backgroundView,
    conversationLife,
    workItems,
    goalRuns,
    watches,
    compactions,
    contextOf,
    constraints,
    citations,
    search,
    wake,
    modelSettings,
    backgroundModels,
    builtInDefault,
    defaultModel,
    inspectHarness,
    activeRuns,
    activeTools,
    events,
    live,
    transcript,
    outsideTools,
    retryView,
    userRequests,
    connectorChecks,
  } = before;
  const { trustForChat } = extra;
  function ruleProposals(chatId: string, account: string, since: number) {
    return constraints.dreamProposals(chatId, account, since).map((rule) => {
      const from = late.dream.proposalSource(rule.source);
      const entryId = from ? String(from.entryId) : '';
      const message =
        from && privacy.canSeeChat(account, from.chatId) && citations.original(from.chatId, entryId)
          ? { chatId: from.chatId, entryId }
          : null;
      return {
        id: rule.id,
        text: rule.text,
        kind: rule.kind,
        quote: rule.quote ?? null,
        status: rule.status,
        created: rule.created,
        decided: rule.status === 'pending' ? null : rule.updated,
        message,
      };
    });
  }
  function taskCards<Id extends string | null | undefined, Row extends object>(
    chatId: Id,
    read: (chatId: Id | string) => Row[],
  ) {
    const own = read(chatId);
    if (!chatId) return own;
    const taskChats = () => [...scheduleRuns.tasksFor(chatId), ...wake.tasksFor(chatId)];
    const tasks = store.reads.memo(`tasks:${chatId}`, taskChats) ?? taskChats();
    return [...own, ...tasks.flatMap((task) => read(task).map((row) => ({ ...row, chatId })))];
  }
  function delegatedCardChats(chatId: string, account: string): string[] {
    const readChildren = () =>
      (
        store.db.prepare('SELECT id FROM chats WHERE rootId=? AND id<>?').all(chatId, chatId) as {
          id: string;
        }[]
      )
        .map((row) => row.id)
        .filter((childId) => {
          const kind = store.thread(childId)?.kind;
          return kind !== 'desk' && kind !== 'helper' && privacy.canSeeChat(account, childId);
        });
    const known = new Set([...scheduleRuns.tasksFor(chatId), ...wake.tasksFor(chatId)]);
    const children =
      store.reads.memo(`delegated-cards:${chatId}:${account}`, readChildren) ?? readChildren();
    return children.filter((childId) => !known.has(childId));
  }
  function surfacedCards<Id extends string | null | undefined, Row extends object>(
    chatId: Id,
    account: string,
    read: (chatId: Id | string) => Row[],
  ) {
    const base = taskCards(chatId, read);
    if (!chatId) return base;
    const delegated = delegatedCardChats(chatId, account);
    if (!delegated.length) return base;
    return [
      ...base,
      ...delegated.flatMap((child) => read(child).map((row) => ({ ...row, chatId }))),
    ];
  }
  async function busyChats() {
    const inspection = await inspectHarness();
    return new Set([
      ...inspection.tasks.map((t) => t.conversationId),
      ...inspection.submissions.filter((s) => s.type !== 'write').map((s) => s.conversationId),
    ]);
  }
  function chatLookups(busy: ReadonlySet<string | undefined>, desks: string[]) {
    const botsById = new Map(store.bots().map((bot) => [bot.id, bot]));
    const labelStore = { bot: (id: string) => botsById.get(id) ?? store.bot(id) };
    let backing: Map<string, string> | undefined;
    const backingOf = (rootId: string) =>
      (backing ??= groups?.backingChats() ?? new Map<string, string>()).get(rootId) ?? null;
    const previews = store.lastMessageLines(desks);
    const chatModels = preferences.chatModels();
    const thinking = allChatThinking(store);
    const attemptsByRun = modelFallback.attemptsByLatestRun();
    let doctorCases: ReturnType<typeof late.doctor.casesByLatestRun> | undefined;
    const requestedModels = delegatedModels.all();
    const lives = conversationLife.rows();
    const costByRun = costs.runCostsByLatestRun(LATEST_RUN_IDS);
    const usageByRun = runUsageByLatestRun(store.db);
    const pendingTeammate = before.delegatedRuns.pendingTeammates();
    return (c: StoredChatRow, account: string, run: RunRow | undefined, kind: string | null) => {
      const requested = requestedModels.get(c.id);
      return {
        ...c,
        title: chatLabel(
          labelStore,
          groups && { groupOfChat: () => backingOf(c.rootId), get: (id) => groups.get(id) },
          c,
        ),
        kind,
        preview:
          kind === 'desk'
            ? (previews.get(c.id) ??
              stopNotice(store, c.id)?.text ??
              (run && RETRY_BY_PERSON.includes(run.status) ? 'Couldn’t finish' : null))
            : null,
        conversationModel: preferences.chatModel(c.id, {
          rows: chatModels,
          chat: c,
          bot: botsById.get(c.botId),
        }),
        conversationThinking: thinking(c.id),
        modelAttempts: (run ? (attemptsByRun.get(run.id) ?? []) : []).map(
          ({ at: _at, ...row }) => row,
        ),
        retry: retryView(c, account, run ?? null),
        ...(account === WORKSPACE_OWNER
          ? {
              doctor: late.doctor.view(
                c,
                account,
                run ?? null,
                (doctorCases ??= late.doctor.casesByLatestRun()),
              ),
            }
          : {}),
        lastRunId: run?.id ?? null,
        requestedModel: requested ? { provider: requested.provider, model: requested.model } : null,
        lifecycle: conversationLife.metadata(c.id, lives),
        busy:
          busy.has(c.id) ||
          (activeRuns.get(c.id) === run?.id &&
            run?.status === 'running' &&
            run.deadline > Date.now()),
        acknowledgement: run?.status === 'running' ? late.acknowledgements.view(run.id) : null,
        runStarted: run?.created,
        runDeadline: run?.deadline,
        lastRunStatus: run?.status,
        lastRunCost: (run && costByRun.get(run.id)) || null,
        lastRunUsage: (run && usageByRun.get(run.id)) || null,
        pendingTeammateTask: pendingTeammate(c.id),
      };
    };
  }
  const listed = (kind: string | null) => !(['task', 'helper'] as (string | null)[]).includes(kind);
  return {
    async chatRows(chatId: string) {
      const busy = await busyChats();
      return () => {
        const chat = store.db.prepare('SELECT * FROM chats WHERE id=?').get(chatId) as
          | StoredChatRow
          | undefined;
        const kind = store.thread(chatId)?.kind ?? null;
        if (!chat || !listed(kind)) return null;
        const run = store.latestRun(chatId);
        const row = chatLookups(busy, kind === 'desk' ? [chatId] : []);
        return (account: string) => row(chat, account, run, kind);
      };
    },
    async chatSnapshot(
      id: string,
      account = WORKSPACE_OWNER,
      { view = true }: { view?: boolean } = {},
    ) {
      const snapshot = store.reads.during(() => {
        const clearedSince = clearedAt(store.db, id);
        const sinceClear = <Row extends { created: number }>(rows: Row[]) =>
          clearedSince ? rows.filter((row) => row.created >= clearedSince) : rows;
        const chatRow = store.chat(id);
        const seesSelected = !privacy.isGroupChat(id) && privacy.canSeeChat(account, id);
        const deliveredWakes = wake.deliveredEntries(id);
        return {
          dream:
            privacy.botOwner(chatRow.botId) === account
              ? {
                  jobs: late.dream.list(chatRow.botId),
                  settings: late.dream.settings(chatRow.botId),
                }
              : null,
          jobs: taskCards(id, (chatId) => execution.jobs(chatId, { includeActive: true })),
          attachments: attachments.list(id),
          artifacts: taskCards(id, (chatId) =>
            execution
              .artifacts(chatId)
              .filter((file) => execution.artifactVisibleTo(file.id, account)),
          ),
          approvals: surfacedCards(id, account, (chatId) => execution.approvals(chatId)),
          teammateTasks: seesSelected
            ? before.delegatedRuns
                .backgroundExchanges(id, account, clearedSince)
                .filter(
                  (task) =>
                    privacy.canSeeBot(account, task.targetBotId) &&
                    (!task.childChatId || privacy.canSeeChat(account, task.childChatId)),
                )
            : [],
          helperRuns: seesSelected ? helperGroups(store.db, id, account) : [],
          taskNotifications: late.continuations.notifications(id),
          wakeResults: deliveredWakes.map((entry) => entry.content),
          goalNotices: goalRuns.notices(id),
          stopNotice: stopNotice(store, id, clearedSince) ?? undefined,
          wakeReplies: deliveredWakes.map((entry) =>
            entry.reply && !workWaitOnly(entry.reply) ? entry.reply : null,
          ),
          wakeResultIds: deliveredWakes.map((entry) => {
            const key = `result-wake-${entry.id}`;
            return store.journalEntry(key) ? key : null;
          }),
          wakeResultTimes: deliveredWakes.map((entry) => entry.at),
          compactions: compactions.recent(id),
          context: contextOf(chatRow),
          todoOperations: taskCards(id, (chatId) => todoOperations.list(chatId)),
          policyCards: surfacedCards(id, account, (chatId) => sinceClear(policy.cards(chatId))),
          preferenceAudit: preferences.inspect(chatRow.botId, id).audit,
          progress: activeTools.has(id) ? { tool: activeTools.get(id)!.tool } : null,
          settingCards: surfacedCards(id, account, (chatId) => late.settingCards.list(chatId)),
          skillProposals: skillProposals.all(id),
          onboarding: !chatRow.parentId ? interactions.setup(chatRow.botId) : null,
          intentQuestions: taskCards(id, (chatId) => interactions.list(chatId)),
          reminderRequests: sinceClear(late.reminderRequests.list(id)),
          scheduleProposals: late.automation
            .proposals({ history: true })
            .filter((p) => p.chatId === id)
            .map((p) => ({
              ...p,
              occurrences: p.status === 'pending' ? late.automation.preview(p.spec) : [],
            })),
          scheduleChanges: late.automation.changeProposals(id),
          cloud: cloud.status(id, account ?? 'owner'),
          knowledge: knowledge.search(chatRow.botId, '', { scope: { account } }),
          work: [] as ReturnType<typeof workItems.forChat>,
          userRequests: userRequests.list(id, account, { limit: 40 }),
          constraints: constraints.forChat(id, account),
          constraintProposals: ruleProposals(id, account, clearedSince),
          trust: trustForChat(id, account ?? WORKSPACE_OWNER),
          view: null as Awaited<ReturnType<typeof transcript>> | null,
        };
      });
      snapshot.view = view ? await transcript(id) : null;
      return snapshot;
    },
    async snapshot(
      id?: string | null,
      account = WORKSPACE_OWNER,
      { view = true }: { view?: boolean } = {},
    ) {
      const activityCursor = String(events.lastId);
      const busy = await busyChats();
      const snapshot = store.reads.during(() => {
        const activity = live.refresh(account),
          faces = store.faces();
        const aliases = store.aliases();
        const bots = store.bots().map((bot) => ({
          ...bot,
          ...resolveFace(bot.id, faces.get(bot.id)),
          formerNames: aliases.get(bot.id) ?? [],
          activity: activity.get(bot.id),
        }));
        const latestRuns = latestRunsByChat(store.db);
        const threads = threadsByChat(store.db);
        const allChats = store.chats();
        const row = chatLookups(
          busy,
          allChats.filter((c) => threads.get(c.id)?.kind === 'desk').map((c) => c.id),
        );
        const chats = allChats
          .map((c) => row(c, account, latestRuns.get(c.id), threads.get(c.id)?.kind ?? null))
          .filter((c) => listed(c.kind));
        const clearedSince = id ? clearedAt(store.db, id) : 0;
        const sinceClear = <Row extends { created: number }>(rows: Row[]) =>
          clearedSince ? rows.filter((row) => row.created >= clearedSince) : rows;
        const jobSettings = modelSettings.snapshot({ defaultModel: builtInDefault() });
        jobSettings.jobs.dream.elsewhere = elsewhere(account, jobSettings.jobs.dream.chosen);
        const preferred = defaultModel(account);
        if (preferred && 'viaSameModel' in preferred) jobSettings.jobs.new_bot.elsewhere = 'route';
        const deliveredWakes = id ? wake.deliveredEntries(id) : [];
        return {
          bots,
          chats,
          activityCursor,
          models: modelSettings.curated(),
          modelSettings: jobSettings,
          backgroundModels: backgroundView(account),
          preferred: preferred ?? null,
          activity: store.activity(),
          dreamAll: { run: late.dreamAll.current(), nightly: late.dreamAll.nightly() },
          dream:
            id && privacy.botOwner(store.chat(id).botId) === account
              ? {
                  jobs: late.dream.list(store.chat(id).botId),
                  settings: late.dream.settings(store.chat(id).botId),
                }
              : null,
          localTools: localTools.status(),
          outsideTools: outsideTools(account),
          workers: execution
            .workers()
            .map((worker) => ({ ...worker, tools: computerTools.of(worker) })),
          connectorChecks: connectorChecks.problems(account),
          jobs: taskCards(id, (chatId) => execution.jobs(chatId, { includeActive: true })),
          schedules: late.automation.list(),
          attachments: id ? attachments.list(id) : [],
          artifacts: id
            ? taskCards(id, (chatId) =>
                execution
                  .artifacts(chatId)
                  .filter((file) => execution.artifactVisibleTo(file.id, account)),
              )
            : [],
          approvals: surfacedCards(id, account, (chatId) => execution.approvals(chatId)),
          teammateTasks:
            id && !privacy.isGroupChat(id) && privacy.canSeeChat(account, id)
              ? before.delegatedRuns
                  .backgroundExchanges(id, account, clearedSince)
                  .filter(
                    (task) =>
                      privacy.canSeeBot(account, task.targetBotId) &&
                      (!task.childChatId || privacy.canSeeChat(account, task.childChatId)),
                  )
              : [],
          helperRuns:
            id && !privacy.isGroupChat(id) && privacy.canSeeChat(account, id)
              ? helperGroups(store.db, id, account)
              : [],
          taskNotifications: late.continuations.notifications(id),
          wakeResults: deliveredWakes.map((entry) => entry.content),
          goalNotices: id ? goalRuns.notices(id) : [],
          stopNotice: id ? (stopNotice(store, id, clearedSince) ?? undefined) : undefined,
          wakeReplies: deliveredWakes.map((entry) =>
            entry.reply && !workWaitOnly(entry.reply) ? entry.reply : null,
          ),
          wakeResultIds: deliveredWakes.map((entry) => {
            const key = `result-wake-${entry.id}`;
            return store.journalEntry(key) ? key : null;
          }),
          wakeResultTimes: deliveredWakes.map((entry) => entry.at),
          compactions: id ? compactions.recent(id) : [],
          context: id ? contextOf(store.chat(id)) : null,
          todoOperations: taskCards(id, (chatId) => todoOperations.list(chatId)),
          settings: store.settings(),
          policy: policy.snapshot(),
          access: accessReviews.status(),
          policyCards: surfacedCards(id, account ?? WORKSPACE_OWNER, (chatId) =>
            sinceClear(policy.cards(chatId)),
          ),
          preferenceAudit: id
            ? preferences.inspect(store.chat(id).botId, id).audit
            : store.workspacePreferenceHistory(),
          progress: id && activeTools.has(id) ? { tool: activeTools.get(id)!.tool } : null,
          settingCards: surfacedCards(id, account ?? WORKSPACE_OWNER, (chatId) =>
            late.settingCards.list(chatId),
          ),
          skillProposals: id ? skillProposals.all(id) : [],
          onboarding:
            id && !store.chat(id).parentId ? interactions.setup(store.chat(id).botId) : null,
          intentQuestions: taskCards(id, (chatId) => interactions.list(chatId)),
          reminderRequests: sinceClear(late.reminderRequests.list(id)),
          scheduleProposals: late.automation
            .proposals({ history: true })
            .filter((p) => p.chatId === id)
            .map((p) => ({
              ...p,
              occurrences: p.status === 'pending' ? late.automation.preview(p.spec) : [],
            })),
          scheduleChanges: id ? late.automation.changeProposals(id) : [],
          cloud: cloud.status(id, account ?? 'owner'),
          botComputers: cloud.botComputers(
            account ?? 'owner',
            store.bots().map((bot) => bot.id),
            (botId) => privacy.botOwner(botId),
          ),
          integrations: {
            vault: {
              enabled: vault.available,
              reason: vault.available
                ? 'Credentials a bot asks for are saved to your encrypted vault (Settings → Safety → Keys and passwords). Never type them in chat.'
                : 'The vault needs BETTER_AUTH_SECRET. Never enter secrets in chat.',
            },
          },
          knowledge: id ? knowledge.search(store.chat(id).botId) : [],
          work: id
            ? goalRuns.attach(watches.attach(workItems.forPanel(id, account))).map((item) => ({
                ...item,
                canControl: before.workControls.canControl(account, item.id),
              }))
            : [],
          deliveries: deliveryHistory(store.db),
          userRequests: id ? userRequests.list(id, account, { limit: 40 }) : null,
          constraints: id ? constraints.forChat(id, account) : [],
          constraintProposals: id ? ruleProposals(id, account, clearedSince) : [],
          trust: trustForChat(id ?? null, account ?? WORKSPACE_OWNER),
          view: null as Awaited<ReturnType<typeof transcript>> | null,
        };
      });
      snapshot.view = id && view ? await transcript(id) : null;
      return snapshot;
    },
  };
}
