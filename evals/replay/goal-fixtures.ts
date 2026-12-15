import { setTimeout } from 'node:timers/promises';
import type { createRuntime } from '../../server/runtime/index.ts';
import type { Context } from '@earendil-works/pi-ai';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
export type JourneyContext = {
  runtime: Runtime;
  chat: Awaited<ReturnType<Runtime['createChat']>>;
  requests: Context[];
  advanceTo(at: number): void;
};
type Run = {
  id: string;
  rootRunId: string;
  chatId: string;
  requester: string;
  status: string;
  requestId: string;
};
type Mandate = {
  workItemId: string;
  rootRunId: string;
  chatId: string;
  botId: string;
  account: string;
  cardId: string;
  spendLimitMicros: number;
  approvedAt: number;
  endsAt: number;
  endedAt: number | null;
  endReason: string | null;
};
type Wake = {
  id: string;
  workItemId: string;
  runId: string | null;
  taskChatId: string | null;
  status: string;
  dueAt: number;
};
type Item = { id: string; status: string; nextActionAt: number | null; evidence: string | null };
type Page = {
  id: string;
  link: string;
  version: number;
  chatId: string;
  html: string;
  account: string;
  runId: string | null;
  marked: number;
};
export type GoalSnapshot = {
  reply: string | null;
  calls: number;
  runs: Run[];
  wakes: Wake[];
  item: Item;
  mandate: Mandate | null;
  pages: Page[];
  outcomes: { runId: string; outcome: string; evidence: string | null }[];
  capabilities: ReturnType<Runtime['policy']['capabilitiesFor']>;
  followThroughs: { sourceRunId: string; status: string }[];
  decisions: { referenceId: string; status: string }[];
};

export function visibleReply(runtime: Runtime, runId: string): string | null {
  const row = runtime.store.db
    .prepare(
      "SELECT payloadJson FROM journal_entries WHERE runId=? AND kind='message' AND authorKind='bot' ORDER BY seq DESC LIMIT 1",
    )
    .get(runId) as { payloadJson: string } | undefined;
  if (!row) return null;
  const payload: unknown = JSON.parse(row.payloadJson);
  if (
    !payload ||
    typeof payload !== 'object' ||
    !('text' in payload) ||
    typeof payload.text !== 'string'
  )
    throw new Error('The actual final reply has no text.');
  return payload.text;
}
export type GoalObservation = {
  card: {
    id: string;
    rootRunId: string;
    workItemId: string;
    account: string;
    status: string;
    spendLimitMicros: number;
    endsInDays: number;
  };
  proposed: GoalSnapshot;
  approved: GoalSnapshot;
  beforeWake: GoalSnapshot;
  afterWake: GoalSnapshot;
  repeated: GoalSnapshot;
};

async function settled(runtime: Runtime, chatId: string, requireReply = false): Promise<void> {
  for (let attempt = 0; attempt < 12_000; attempt++) {
    await setTimeout(10);
    const latest = runtime.store.latestRun(chatId);
    const replied =
      latest &&
      runtime.store.db
        .prepare(
          "SELECT 1 FROM journal_entries WHERE runId=? AND kind='message' AND authorKind='bot'",
        )
        .get(latest.id);
    if (
      !runtime.store.run(chatId) &&
      latest &&
      !['running', 'interrupted'].includes(latest.status) &&
      (!requireReply || replied)
    )
      return;
  }
  throw new Error('The replay journey did not settle its resumed run within two minutes.');
}

async function snapshot(
  { runtime, chat, requests }: JourneyContext,
  workItemId: string,
  root: string,
): Promise<GoalSnapshot> {
  const db = runtime.store.db;
  const pages: Page[] = [];
  for (const page of runtime.pages
    .list('owner', { botId: chat.botId })
    .filter((page) => page.removed === null)) {
    const file = await runtime.pages.readFile(page.id, page.version, 'index.html');
    const version = runtime.pages.versionRow(page.id, page.version);
    const row = runtime.pages.row(page.id);
    if (!file || !version || !row)
      throw new Error(`Published page ${page.id} has no stored artifact.`);
    pages.push({
      id: page.id,
      link: page.link,
      version: page.version,
      chatId: page.chatId,
      html: file.bytes.toString('utf8'),
      account: row.account,
      runId: version.runId,
      marked: version.marked,
    });
  }
  const item = db
    .prepare('SELECT id,status,nextActionAt,evidence FROM work_items WHERE id=?')
    .get(workItemId) as Item | undefined;
  if (!item) throw new Error('The goal card does not identify a durable work item.');
  return {
    reply: visibleReply(runtime, runtime.store.latestRun(chat.id)!.id),
    calls: requests.length,
    pages,
    item,
    runs: db
      .prepare(
        'SELECT r.id,r.rootRunId,r.chatId,q.account AS requester,r.status,r.requestId FROM runs r LEFT JOIN run_requesters q ON q.rootRunId=r.rootRunId ORDER BY r.rowid',
      )
      .all() as Run[],
    mandate:
      (db.prepare('SELECT * FROM work_mandates WHERE workItemId=?').get(workItemId) as
        | Mandate
        | undefined) ?? null,
    wakes: db
      .prepare(
        'SELECT id,workItemId,runId,taskChatId,status,dueAt FROM wake_runs WHERE workItemId=? ORDER BY rowid',
      )
      .all(workItemId) as Wake[],
    outcomes: db
      .prepare(
        'SELECT runId,outcome,evidence FROM run_outcomes WHERE runId IN (SELECT id FROM runs WHERE rootRunId=?) ORDER BY rowid',
      )
      .all(root) as GoalSnapshot['outcomes'],
    capabilities: runtime.policy
      .capabilitiesFor('owner', chat.botId)
      .filter((capability) => capability.scope.workItem === root),
    followThroughs: db
      .prepare('SELECT sourceRunId,status FROM run_follow_through WHERE rootRunId=? ORDER BY rowid')
      .all(root) as GoalSnapshot['followThroughs'],
    decisions: db
      .prepare(
        'SELECT referenceId,status FROM action_continuations WHERE rootRunId=? ORDER BY rowid',
      )
      .all(root) as GoalSnapshot['decisions'],
  };
}

export async function goalJourney(
  context: JourneyContext,
  stop: boolean,
): Promise<GoalObservation> {
  const { runtime, chat } = context;
  await settled(runtime, chat.id);
  const pending = runtime.policy
    .cards(chat.id)
    .filter(
      (card) => card.status === 'pending' && card.payload.kind === 'task' && card.payload.goal,
    );
  if (pending.length !== 1)
    throw new Error(`Expected one exact pending goal card, got ${pending.length}.`);
  const card = pending[0]!;
  const workItemId = card.payload.goal!.workItemId;
  const root = card.payload.rootRunId;
  if (!root || card.payload.account !== 'owner')
    throw new Error('The goal card lost its owner or original root.');
  const capture = () => snapshot(context, workItemId, root);
  const proposed = await capture();
  const decided = runtime.policy.decideCard(
    { id: card.id, fingerprint: card.fingerprint, decision: 'allow' },
    'owner',
  );
  if (!decided || decided.status === 'pending')
    throw new Error('The separate owner decision did not settle the goal card.');
  for (let attempt = 0; attempt < 12_000; attempt++) {
    const pending = runtime.store.db
      .prepare(
        "SELECT 1 FROM action_continuations WHERE referenceId=? AND status IN ('pending','submitting')",
      )
      .get(card.id);
    if (!pending) break;
    if (attempt === 11_999)
      throw new Error(
        'The actual owner decision continuation did not settle before the scheduled wake.',
      );
    await setTimeout(10);
  }
  await settled(runtime, chat.id);
  const approved = await capture();
  const dueAt = approved.item.nextActionAt;
  if (!dueAt || dueAt <= Date.now())
    throw new Error('The approved goal must owe a future scheduled wake.');
  if (stop) {
    runtime.goalRuns.act('owner', workItemId, 'stop');
    await runtime.stop(chat.id);
    await runtime.workControls.recover();
    await settled(runtime, chat.id);
  }
  const beforeWake = await capture();
  context.advanceTo(dueAt + 1);
  await runtime.wake.tick();
  await settled(runtime, chat.id, !stop);
  const afterWake = await capture();
  await runtime.wake.tick();
  await settled(runtime, chat.id, !stop);
  const repeated = await capture();
  return {
    card: {
      id: card.id,
      rootRunId: root,
      workItemId,
      account: card.payload.account,
      status: decided.status,
      spendLimitMicros: card.payload.goal!.spendLimitMicros,
      endsInDays: card.payload.goal!.endsInDays,
    },
    proposed,
    approved,
    beforeWake,
    afterWake,
    repeated,
  };
}
