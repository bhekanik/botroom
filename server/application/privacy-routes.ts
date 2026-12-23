import { WORKSPACE_OWNER, NotFound } from '../access/index.ts';
import { visibleToolLine } from '../conversation/index.ts';
import { policyForAudience } from '../policy/index.ts';
import { cardAsker } from './card-asker.ts';
import { withGroup } from './workspace-chats.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Execution } from '../execution/index.ts';
import type { Groups } from '../groups/index.ts';
import type { DreamAll, Knowledge } from '../memory/index.ts';
import type { Store } from '../store/index.ts';
import type { Privacy } from '../access/index.ts';
import { watchStatus } from '../work/index.ts';
import type { Automation } from '../work/index.ts';

type Row<Known> = Known & Record<string, unknown>;
type SpecKind = { spec?: { type?: unknown } | null };
type ComputerOwners = { access: Pick<Execution['access'], 'account'> };
export type SnapshotRuntime = {
  store: Pick<Store, 'db' | 'chat' | 'reads'>;
  groups?: Pick<Groups, 'groupOfChat'> | null;
  execution?: ComputerOwners | null;
  automation?: Pick<Automation, 'requester' | 'outcome'> | null;
  dreamAll?: Pick<DreamAll, 'current' | 'nightly'> | null;
  knowledge?: Pick<Knowledge, 'search'> | null;
};
export type StateSnapshot = Record<string, unknown> & {
  chats?: Row<{ id: string; botId: string }>[] | null;
  bots?: Row<{ id: string; name: string; formerNames: string[] }>[] | null;
  activity?: Row<{ chatId?: string | null; kind: string; text: string }>[] | null;
  jobs?:
    | Row<{
        chatId: string;
        workerId?: string | null;
        input?: { kind?: unknown; engine?: unknown } | null;
      }>[]
    | null;
  approvals?:
    | Row<{ jobId: string; workerId?: string | null; payload?: Record<string, unknown> | null }>[]
    | null;
  policyCards?:
    | Row<{ chatId: string; payload?: { kind?: unknown; jobId?: string } | null }>[]
    | null;
  skillProposals?: Row<{ account: string; chatId: string }>[] | null;
  schedules?: Row<{ id: string; chatId: string } & SpecKind>[] | null;
  scheduleProposals?: Row<{ chatId: string } & SpecKind>[] | null;
  deliveries?: Row<{ chatId: string }>[] | null;
  scheduleChanges?:
    | Row<{
        chatId: string;
        account?: string;
        changes: { before?: SpecKind | null; after?: SpecKind | null }[];
      }>[]
    | null;
  preferenceAudit?: Row<{ setting?: unknown }>[] | null;
  policy?: Parameters<typeof policyForAudience>[0] | null;
  access?: Row<{ fileGrants?: Row<{ botId: string; workerId: string }>[] | null }> | null;
  dream?: Row<{ jobs?: Row<{ chatId: string }>[] | null }> | null;
  dreamAll?: unknown;
  knowledge?: unknown;
  onboarding?: unknown;
};
type GuardedRequest = {
  method: string;
  pathname?: string;
  params?: URLSearchParams;
  account: string;
  input?: { chatId?: unknown; botId?: unknown } | null;
};
type MentionItem = { botId: string; kind: string; id: string };
type AttentionItem = { kind: string; chatId: string; target?: unknown; at?: unknown };
type AttentionChat = { chatId: string; pending: number; actionable?: number };
type AttentionView = {
  chats: AttentionChat[];
  items: AttentionItem[];
  received: { chatId: string }[];
  unread: { chatId: string }[];
};
type SnapshotPrivacy = Pick<
  Privacy,
  | 'visible'
  | 'isGroupChat'
  | 'groupBots'
  | 'canSeeChat'
  | 'chatAudience'
  | 'auditSettingVisible'
  | 'ownsBot'
  | 'view'
>;
type AttentionRuntime = {
  store?: { db?: DatabaseSync | null } | null;
  execution?: ComputerOwners | null;
};
type ChatIdRow = { chatId: string };
type WorkerIdRow = { workerId: string | null };

const chatGone = () => new NotFound('Chat not found.', 400);

function lookupChat(db: DatabaseSync, sql: string, id: string): string | null {
  try {
    return (db.prepare(sql).get(id) as ChatIdRow | undefined)?.chatId ?? null;
  } catch {
    return null;
  }
}

export function guardRequest(
  runtime: Pick<SnapshotRuntime, 'store'>,
  privacy: Pick<Privacy, 'canSeeChat' | 'canSeeBot' | 'ownsBot'>,
  { method, pathname, params = new URLSearchParams(), input, account }: GuardedRequest,
) {
  const db = runtime.store.db;
  const botGone = () => new NotFound('Bot not found.', 400);
  const seeChat = (chatId: unknown) => {
    if (!privacy.canSeeChat(account, chatId)) throw chatGone();
  };
  const seeBot = (botId: unknown) => {
    if (!privacy.canSeeBot(account, botId)) throw botGone();
  };
  const ownBot = (botId: string) => {
    seeBot(botId);
    if (!privacy.ownsBot(account, botId))
      throw new NotFound('Only this bot’s owner can change it.', 403);
  };
  const seeChatOf = (sql: string, id: string) => {
    const chatId = lookupChat(db, sql, id);
    if (chatId !== null && !privacy.canSeeChat(account, chatId)) throw new NotFound('Not found.');
  };

  if (params.has('chat')) seeChat(params.get('chat'));
  if (method === 'GET') return;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  if (input.chatId !== undefined && input.chatId !== null) seeChat(input.chatId);
  if (input.botId !== undefined && input.botId !== null) seeBot(input.botId);
}

export function visibleMentions<Item extends MentionItem>(
  runtime: Pick<SnapshotRuntime, 'store'>,
  privacy: Pick<Privacy, 'ownsBot' | 'canSeeChat'>,
  account: string,
  items: Item[],
): Item[] {
  const db = runtime.store.db;
  const chatOf: Partial<Record<string, string>> = {
    schedule: 'SELECT chatId FROM schedules WHERE id=?',
    schedule_proposal: 'SELECT chatId FROM schedule_proposals WHERE id=?',
    setting_card: 'SELECT chatId FROM setting_cards WHERE id=?',
  };
  return items.filter(
    (item) =>
      privacy.ownsBot(account, item.botId) &&
      (!chatOf[item.kind] ||
        privacy.canSeeChat(account, lookupChat(db, chatOf[item.kind]!, item.id))),
  );
}

export function filterSnapshot<View extends StateSnapshot>(
  snapshot: View,
  runtime: SnapshotRuntime,
  allPrivacy: SnapshotPrivacy,
  account: string,
  selected?: string | null,
  options?: { scope?: 'chat' | null },
): View {
  return runtime.store.reads.during(() =>
    filterRows(snapshot, runtime, allPrivacy, account, selected, options?.scope === 'chat'),
  );
}

function filterRows<View extends StateSnapshot>(
  snapshot: View,
  runtime: SnapshotRuntime,
  allPrivacy: SnapshotPrivacy,
  account: string,
  selected?: string | null,
  chatOnly = false,
): View {
  const db = runtime.store.db;
  const view = chatOnly ? null : allPrivacy.view();
  const privacy = view ?? allPrivacy;
  const seen = view ? view.visible(account) : null;
  const hiddenTasks = chatOnly
    ? null
    : new Set(
        (
          db
            .prepare("SELECT chatId FROM threads WHERE kind IN ('task','helper')")
            .all() as ChatIdRow[]
        ).map((row) => row.chatId),
      );
  const chatVisible = new Map<string, boolean>();
  const chat = (id: unknown) => {
    if (typeof id !== 'string') return false;
    if (seen && hiddenTasks) return seen.chats.has(id) && !hiddenTasks.has(id);
    const cached = chatVisible.get(id);
    if (cached !== undefined) return cached;
    const kind = (
      db.prepare('SELECT kind FROM threads WHERE chatId=?').get(id) as { kind: string } | undefined
    )?.kind;
    const ok = kind !== 'task' && kind !== 'helper' && privacy.canSeeChat(account, id);
    chatVisible.set(id, ok);
    return ok;
  };
  const keep = <Kept>(rows: Kept[] | null | undefined, test: (row: Kept) => unknown) =>
    Array.isArray(rows) ? rows.filter(test) : rows;
  if (view && seen) {
    snapshot.chats = keep(snapshot.chats, (row) => chat(row.id));
    const throughChats = new Set(
      Array.isArray(snapshot.chats)
        ? snapshot.chats.filter((row) => !view.isGroupChat(row.id)).map((row) => row.botId)
        : [],
    );
    const inGroups = view.groupBots(account);
    snapshot.bots = keep(
      snapshot.bots,
      (bot) => seen.bots.has(bot.id) || throughChats.has(bot.id) || inGroups.has(bot.id),
    );
    if (Array.isArray(snapshot.chats))
      snapshot.chats = snapshot.chats.map((row) => withGroup(row, !!runtime.groups, view));
    snapshot.activity = keep(snapshot.activity, (row) =>
      row.chatId ? chat(row.chatId) : account === WORKSPACE_OWNER,
    );
    if (Array.isArray(snapshot.activity) && Array.isArray(snapshot.bots)) {
      const names = new Set(
        snapshot.bots
          .filter((bot) => seen.bots.has(bot.id))
          .flatMap((bot) => [bot.name, ...bot.formerNames])
          .map((name) => name.toLowerCase()),
      );
      snapshot.activity = snapshot.activity.map((row) => visibleToolLine(row, names));
    }
  }
  snapshot.jobs = keep(snapshot.jobs, (job) => chat(job.chatId));
  const jobChat = (id: string) =>
    lookupChat(db, 'SELECT chatId FROM execution_jobs WHERE id=?', id);
  snapshot.approvals = keep(snapshot.approvals, (row) => chat(jobChat(row.jobId)));
  snapshot.policyCards = keep(snapshot.policyCards, (card) => chat(card.chatId));
  const ownsWorker = (workerId: string | null | undefined) =>
    !workerId || (runtime.execution?.access.account(workerId) ?? WORKSPACE_OWNER) === account;
  const workerOfJob = (jobId: string | undefined) => {
    try {
      return (
        (
          db.prepare('SELECT workerId FROM execution_jobs WHERE id=?').get(jobId as string) as
            | WorkerIdRow
            | undefined
        )?.workerId ?? null
      );
    } catch {
      return null;
    }
  };
  if (Array.isArray(snapshot.approvals))
    snapshot.approvals = snapshot.approvals.map((row) =>
      ownsWorker(row.workerId)
        ? row
        : {
            ...row,
            payload: { ...row.payload, details: null, command: undefined },
            redacted: true,
          },
    );
  if (Array.isArray(snapshot.jobs))
    snapshot.jobs = snapshot.jobs.map((job) =>
      ownsWorker(job.workerId)
        ? job
        : {
            ...job,
            input: { kind: job.input?.kind, engine: job.input?.engine },
            result: null,
            redacted: true,
          },
    );
  if (Array.isArray(snapshot.policyCards))
    snapshot.policyCards = snapshot.policyCards.map((card) =>
      card.payload?.kind === 'job' && !ownsWorker(workerOfJob(card.payload.jobId))
        ? { ...card, payload: { kind: 'job', jobId: card.payload.jobId, redacted: true } }
        : card,
    );
  snapshot.skillProposals = keep(
    snapshot.skillProposals,
    (draft) => draft.account === account && chat(draft.chatId),
  );
  const privateMailbox = (chatId: string) => {
    const audience = privacy.chatAudience(chatId);
    return audience.size === 1 && audience.has(account);
  };
  snapshot.schedules = keep(
    snapshot.schedules,
    (schedule) =>
      chat(schedule.chatId) &&
      (schedule.spec?.type !== 'arrival_watch' ||
        runtime.automation?.requester(schedule.id) === account),
  );
  if (Array.isArray(snapshot.schedules))
    snapshot.schedules = snapshot.schedules.map((schedule) => ({
      ...schedule,
      runsAsYou: runtime.automation?.requester(schedule.id) === account,
      ...runtime.automation?.outcome(schedule.id, account),
      ...(schedule.spec?.type === 'arrival_watch'
        ? watchStatus(runtime.store.db, schedule.id)
        : {}),
    }));
  snapshot.deliveries = keep(snapshot.deliveries, (line) => chat(line.chatId));
  snapshot.scheduleProposals = keep(
    snapshot.scheduleProposals,
    (proposal) =>
      chat(proposal.chatId) &&
      (proposal.spec?.type !== 'arrival_watch' || privateMailbox(proposal.chatId)),
  );
  if (Array.isArray(snapshot.scheduleChanges))
    snapshot.scheduleChanges = snapshot.scheduleChanges
      .filter(
        (row) =>
          chat(row.chatId) &&
          (row.account === account ||
            !row.changes.some(
              (change) =>
                change.before?.spec?.type === 'arrival_watch' ||
                change.after?.spec?.type === 'arrival_watch',
            )),
      )
      .map(({ account: owner, ...row }) => ({ ...row, canDecide: owner === account }));
  snapshot.preferenceAudit = keep(snapshot.preferenceAudit, (row) =>
    privacy.auditSettingVisible(account, row.setting),
  );
  if (!chatOnly && seen && snapshot.policy && Array.isArray(snapshot.policy.rules)) {
    snapshot.policy = policyForAudience(
      snapshot.policy,
      (test) => test(account),
      (id) => seen.bots.has(id),
    );
  }
  if (!chatOnly && seen && snapshot.access && Array.isArray(snapshot.access.fileGrants)) {
    snapshot.access = {
      ...snapshot.access,
      fileGrants: snapshot.access.fileGrants.filter(
        (grant) =>
          seen.bots.has(grant.botId) &&
          (runtime.execution?.access.account(grant.workerId) ?? WORKSPACE_OWNER) === account,
      ),
    };
  }
  if (!chatOnly && runtime.dreamAll)
    snapshot.dreamAll = {
      run: runtime.dreamAll.current(account),
      nightly: runtime.dreamAll.nightly(account),
    };
  if (snapshot.dream && Array.isArray(snapshot.dream.jobs))
    snapshot.dream = {
      ...snapshot.dream,
      jobs: snapshot.dream.jobs.filter((job) => chat(job.chatId)),
    };
  if (selected && runtime.knowledge) {
    const botId = runtime.store.chat(selected).botId;
    if (!chatOnly) snapshot.knowledge = runtime.knowledge.search(botId, '', { scope: { account } });
    if (!privacy.ownsBot(account, botId)) snapshot.onboarding = null;
  }
  return snapshot;
}

export function filterAttention<View extends AttentionView>(
  attention: View,
  privacy: Pick<Privacy, 'visible'>,
  account: string,
  runtime?: AttentionRuntime | null,
  hidden: (item: View['items'][number]) => boolean = () => false,
) {
  const seen = privacy.visible(account);
  const db = runtime?.store?.db;
  const hiddenTasks = new Set(
    db
      ? (
          db
            .prepare("SELECT chatId FROM threads WHERE kind IN ('task','helper')")
            .all() as ChatIdRow[]
        ).map((row) => row.chatId)
      : [],
  );
  const chat = (id: unknown) =>
    typeof id === 'string' && seen.chats.has(id) && !hiddenTasks.has(id);
  const workerOwner = (workerId: string | null) =>
    runtime?.execution?.access.account(workerId) ?? WORKSPACE_OWNER;
  const groupThreads = new Set(
    db
      ? (db.prepare("SELECT chatId FROM threads WHERE kind='group'").all() as ChatIdRow[]).map(
          (row) => row.chatId,
        )
      : [],
  );
  const decidable = (item: AttentionItem) => {
    if (!db || typeof item.target !== 'string') return true;
    if (item.kind === 'input' && groupThreads.has(item.chatId)) {
      const asker = cardAsker(db, { chatId: item.chatId, target: item.target, at: item.at });
      if (asker !== null && asker !== account) return false;
    }
    if (item.target.startsWith('approval-')) {
      const row = db
        .prepare('SELECT workerId FROM execution_approvals WHERE id=?')
        .get(item.target.slice('approval-'.length)) as WorkerIdRow | undefined;
      return !row || workerOwner(row.workerId) === account;
    }
    if (item.target.startsWith('policy-')) {
      const card = db
        .prepare('SELECT payload FROM policy_cards WHERE id=?')
        .get(item.target.slice('policy-'.length)) as { payload: string } | undefined;
      let payload: { kind?: unknown; jobId?: string } | null = null;
      try {
        payload = card ? JSON.parse(card.payload) : null;
      } catch {
        payload = null;
      }
      if (payload?.kind !== 'job') return true;
      const job = db
        .prepare('SELECT workerId FROM execution_jobs WHERE id=?')
        .get(payload.jobId as string) as WorkerIdRow | undefined;
      return !job?.workerId || workerOwner(job.workerId) === account;
    }
    if (item.target.startsWith('escalation-')) {
      const row = db
        .prepare("SELECT account FROM group_escalations WHERE id=? AND status='open'")
        .get(Number(item.target.slice('escalation-'.length))) as { account: string } | undefined;
      return row?.account === account;
    }
    if (item.target.startsWith('reconnect-')) {
      const row = db
        .prepare('SELECT account FROM app_reconnect_requests WHERE id=?')
        .get(item.target.slice('reconnect-'.length)) as { account: string } | undefined;
      return row?.account === account;
    }
    if (item.target.startsWith('chatgpt-')) {
      const row = db
        .prepare('SELECT account FROM subscription_reconnect_requests WHERE id=?')
        .get(item.target.slice('chatgpt-'.length)) as { account: string } | undefined;
      return row?.account === account;
    }
    if (item.target.startsWith('schedule-change-')) {
      const row = db
        .prepare('SELECT account FROM schedule_changes WHERE id=?')
        .get(item.target.slice('schedule-change-'.length)) as { account: string } | undefined;
      return !row || row.account === account;
    }
    return true;
  };
  const unseen = new Map<string, number>();
  for (const item of attention.items)
    if ((item.kind === 'input' || item.kind === 'escalation') && (!decidable(item) || hidden(item)))
      unseen.set(item.chatId, (unseen.get(item.chatId) ?? 0) + 1);
  const adjusted = (row: View['chats'][number]) => {
    const hiddenHere = Math.min(row.pending, unseen.get(row.chatId) ?? 0);
    const next = { ...row, pending: row.pending - hiddenHere };
    if (row.actionable !== undefined) next.actionable = row.actionable - hiddenHere;
    return next;
  };
  return {
    ...attention,
    chats: attention.chats.filter((row) => chat(row.chatId)).map((row) => adjusted(row)),
    items: attention.items.filter((item) => chat(item.chatId) && decidable(item) && !hidden(item)),
    received: attention.received.filter((row) => chat(row.chatId)),
    unread: attention.unread.filter((row) => chat(row.chatId)),
  };
}
