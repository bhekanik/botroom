import { isCustomProvider } from '../vault/index.ts';
import { LATEST_RUN_IDS, latestRunsByChat } from '../store/index.ts';
import { dreamMarksByBot } from './live-dream-marks.ts';
import { resolveLiveWorkStatus, type LiveStatusTracker } from './live-status.ts';
import type { LiveSources, ViewValue, WatchedView } from './live-view.ts';

type ModelChoice = { provider: string; model: string };
type RunningRow = { id: string; chatId: string; rootRunId: string; created: number };
type DreamJobRow = { botId: string; chatId: string; created: number };
type RevisionRow = { chatId: string; revision: number };
type AliasRow = { botId: string; name: string };

export function buildLiveWorld(
  sources: LiveSources,
  views: ReadonlyMap<string, WatchedView>,
  statusTracker: LiveStatusTracker,
  now: number,
) {
  const {
    store,
    execution,
    cloud = null,
    attention,
    choices,
    paidReady = () => false,
    customReady = () => false,
    tools,
    runningTools = null,
    statusNarrator = null,
    redactForChat = null,
    privacy = null,
    failures = () => null,
  } = sources;
  const db = store.db;
  const chats = store.chats();
  const bots = store.bots();
  const latestRun = latestRunsByChat(db);
  let attemptCounts = new Map<string, number>();
  try {
    attemptCounts = new Map(
      (
        db
          .prepare(
            `SELECT runId, COUNT(*) AS n FROM run_model_attempts WHERE runId IN (${LATEST_RUN_IDS}) GROUP BY runId`,
          )
          .all() as { runId: string; n: number }[]
      ).map((row) => [row.runId, row.n]),
    );
  } catch {}
  const running = new Map(
    (
      db
        .prepare(
          "SELECT id,chatId,rootRunId,created FROM runs WHERE status='running' AND deadline>? ORDER BY created",
        )
        .all(now) as RunningRow[]
    ).map((run) => [run.chatId, run]),
  );
  const toolEntries = new Map(tools);
  const groupThreads = new Set(
    (db.prepare("SELECT chatId FROM threads WHERE kind='group'").all() as { chatId: string }[]).map(
      (row) => row.chatId,
    ),
  );
  const isPrivateChat = (chatId: string) => {
    if (groupThreads.has(chatId)) return false;
    if (!privacy) return true;
    let count = 0;
    for (const _ of privacy.chatAudience(chatId)) {
      count += 1;
      if (count > 1) return false;
    }
    return count === 1;
  };
  const { toolLabels, thinkingHints } = resolveLiveWorkStatus({
    db,
    running,
    tools: toolEntries,
    runningTools,
    views,
    tracker: statusTracker,
    statusNarrator,
    redactForChat,
    isPrivateChat,
    now,
  });
  return {
    now,
    chats,
    bots: new Map(bots.map((bot) => [bot.id, bot])),
    running,
    latestRun,
    tools: new Map([...toolEntries].map(([chatId, progress]) => [chatId, progress.tool])),
    toolLabels,
    thinkingHints,
    writing: new Set([...views].filter(([, view]) => view.writing).map(([chatId]) => chatId)),
    jobs: execution.activeJobs(),
    cloudJobs: cloud ? cloud.liveJobs() : [],
    pending: attention.pending().filter((item) => item.kind === 'input'),
    groupThreads,
    answered: db
      .prepare(
        "SELECT i.chatId FROM intent_questions i JOIN action_continuations a ON a.kind='intent' AND a.referenceId=i.id WHERE i.status='answered' AND a.status IN ('pending','submitting')",
      )
      .all() as { chatId: string }[],
    dreams: new Map(
      (
        db
          .prepare(
            "SELECT botId,chatId,created FROM dream_jobs WHERE status IN ('running','recovery_waiting') ORDER BY created DESC",
          )
          .all() as DreamJobRow[]
      ).map((job) => [job.botId, job]),
    ),
    dreamMarks: dreamMarksByBot(
      db,
      bots.map((bot) => bot.id),
    ),
    lifeRevisions: new Map(
      (db.prepare('SELECT chatId,revision FROM conversation_life').all() as RevisionRow[]).map(
        (row) => [row.chatId, row.revision],
      ),
    ),
    workers: execution.workers().map((worker) => [worker.id, worker.online, !!worker.revoked]),
    settings: {
      timezone: store.settings().timezone,
      names: bots
        .map((bot) => [bot.id, bot.name])
        .concat(
          (
            db.prepare('SELECT botId,name FROM bot_aliases ORDER BY botId,name').all() as AliasRow[]
          ).map((row) => [row.botId, `~${row.name}`]),
        ),
    },
    modelAvailable: (bot: ModelChoice, account: string): boolean =>
      choices(account).some((model) => model.provider === bot.provider && model.id === bot.model) ||
      (bot.provider === 'openrouter' && paidReady()) ||
      (isCustomProvider(bot.provider) && customReady(account, bot.provider, bot.model)),
    attempts: (runId: string): number => attemptCounts.get(runId) ?? 0,
    jobChat: (jobId: string) => execution.job(jobId)?.chatId,
    seen: (account: string, runId: string) => attention.failureSeen(account, runId),
    index: (chatId: string, view: ViewValue, settled: boolean) =>
      attention.index?.(chatId, view, { settled }) ?? 0,
    failure: (runId: string) => failures(runId),
    unconfirmed: (runId: string) => !!store.journalEntry(`result-missing-outcome-${runId}`),
    privacy,
  };
}
