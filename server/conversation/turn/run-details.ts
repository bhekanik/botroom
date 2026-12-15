import { botIntent } from '../../../contracts/index.ts';
import { RECORD_COPY, recordNamesWhat, settledKind } from '../../../contracts/index.ts';
import { toolName } from '../../../contracts/index.ts';
import type { Store } from '../../store/index.ts';
import type { PiEntry, PiMessage, PiPart } from '../record/pi-entry.ts';

type RequestCard = {
  id: string;
  status: string;
  created: number;
  payload?: { details?: unknown; kind?: unknown; granted?: unknown; remembered?: unknown } | null;
};
type ReadSource = { kind: string; id: string; name: string; url?: string | null };
export type RunDetailsRuntime = {
  store: Pick<Store, 'db' | 'slicesOf' | 'runLabels'>;
  execution: { approvals(chatId: string): RequestCard[] };
  policy: { cards(chatId: string): RequestCard[] };
  costs?: {
    chatRuns(scope: {
      account: string;
      chatId: string;
    }): Array<{ runId: string; amountMicros: number | null; tokens: number; local: boolean }>;
  } | null;
  transcript(chatId: string): Promise<{ entries?: PiEntry[] | null }>;
};

const asText = (value: unknown) => (typeof value === 'string' ? value : '');
const genericAction = (kind: unknown) =>
  `One ${asText(kind).replace(/_/g, ' ') || 'computer'} action`;

export const runChat = (store: Pick<Store, 'db'>, runId: unknown): string | null =>
  typeof runId === 'string'
    ? ((
        store.db.prepare('SELECT chatId FROM runs WHERE id=?').get(runId) as
          | { chatId: string }
          | undefined
      )?.chatId ?? null)
    : null;

function requestEntries(entries: PiEntry[], sliceIds: Set<string | undefined>): PiEntry[] {
  const start = entries.findIndex(
    (entry) => entry.kind === 'botroom.input' && sliceIds.has(entry.data?.runId),
  );
  if (start < 0) return [];
  const next = entries.findIndex(
    (entry, index) =>
      index > start &&
      entry.kind === 'botroom.input' &&
      !entry.data?.continues &&
      !sliceIds.has(entry.data?.runId),
  );
  return entries.slice(start, next < 0 ? entries.length : next);
}

function stepsOf(entries: PiEntry[]) {
  const messages: PiMessage[] = entries.flatMap((entry) =>
    Array.isArray(entry.model) ? entry.model : [],
  );
  const results = new Map(
    messages
      .filter((message) => message?.role === 'toolResult' && message.toolCallId)
      .map((message) => [message.toolCallId, message]),
  );
  return messages
    .filter((message) => message?.role === 'assistant' && Array.isArray(message.content))
    .flatMap((message) => (message.content as PiPart[]).filter((part) => part?.type === 'toolCall'))
    .map((call) => {
      const result = results.get(call.id);
      return {
        id: asText(call.id),
        name: asText(call.name),
        label: toolName(call.name) || asText(call.name) || 'Using a tool',
        status: !result ? 'working' : result.isError ? 'failed' : 'done',
      };
    });
}

function approvalsOf(runtime: RunDetailsRuntime, chatId: string, from: number, until: number) {
  const inRequest = (row: RequestCard) => row.created >= from && row.created < until;
  const out: Array<{
    id: string;
    kind: 'approval' | 'policy';
    outcome: NonNullable<ReturnType<typeof settledKind>>;
    at: number;
    what: string;
  }> = [];
  for (const approval of runtime.execution.approvals(chatId).reverse()) {
    const outcome = approval.status === 'pending' ? null : settledKind(approval.status, null);
    if (!outcome || !inRequest(approval)) continue;
    out.push({
      id: approval.id,
      kind: 'approval',
      outcome,
      at: approval.created,
      what: recordNamesWhat(outcome)
        ? botIntent(approval.payload?.details) || genericAction(approval.payload?.kind)
        : '',
    });
  }
  for (const card of runtime.policy.cards(chatId).reverse()) {
    const outcome =
      card.status === 'pending'
        ? null
        : settledKind(card.status, null, {
            granted: card.payload?.granted === true,
            remembered: card.payload?.remembered === true,
          });
    if (!outcome || !inRequest(card)) continue;
    out.push({
      id: card.id,
      kind: 'policy',
      outcome,
      at: card.created,
      what: recordNamesWhat(outcome) ? genericAction(card.payload?.kind) : '',
    });
  }
  return out
    .sort((a, b) => a.at - b.at)
    .map((item) => ({
      ...item,
      verb: RECORD_COPY[item.outcome],
      done: ['allowed', 'granted', 'remembered'].includes(item.outcome),
    }));
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};

function costOf(
  runtime: RunDetailsRuntime,
  account: string,
  chatId: string,
  sliceIds: Set<string | undefined>,
) {
  const costs = (runtime.costs?.chatRuns({ account, chatId }) ?? []).filter((row) =>
    sliceIds.has(row.runId),
  );
  if (!costs.length) return null;
  const metered = costs.flatMap((row) => (row.amountMicros === null ? [] : [row.amountMicros]));
  return {
    amountMicros: metered.length ? metered.reduce((sum, micros) => sum + micros, 0) : null,
    tokens: costs.reduce((sum, row) => sum + row.tokens, 0),
    local: costs.every((row) => row.local === true),
  };
}

function offeredOf(store: Pick<Store, 'db'>, rootRunId: string): string[] | null {
  const row = store.db
    .prepare('SELECT tools FROM run_offered_tools WHERE runId=?')
    .get(rootRunId) as { tools: string } | undefined;
  try {
    return row ? (JSON.parse(row.tools) as string[]) : null;
  } catch {
    return null;
  }
}

export async function buildRunDetails(runtime: RunDetailsRuntime, account: string, runId: string) {
  const { store } = runtime;
  const run = store.db.prepare('SELECT chatId, rootRunId FROM runs WHERE id=?').get(runId) as {
    chatId: string;
    rootRunId: string;
  };
  const root = (store.db.prepare('SELECT id, created FROM runs WHERE id=?').get(run.rootRunId) as
    | { id: string; created: number }
    | undefined) ?? { id: runId, created: 0 };
  const sliceIds = new Set<string | undefined>(store.slicesOf(root.id).map((row) => row.id));
  const until =
    (
      store.db
        .prepare(
          'SELECT MIN(created) AS next FROM runs WHERE chatId=? AND id=rootRunId AND created>?',
        )
        .get(run.chatId, root.created) as { next: number | null } | undefined
    )?.next ?? Infinity;
  const entries = requestEntries((await runtime.transcript(run.chatId)).entries ?? [], sliceIds);
  const sources = (store.runLabels(root.id)?.sources ?? []) as ReadSource[];
  return {
    runId: root.id,
    chatId: run.chatId,
    startedAt: root.created,
    steps: stepsOf(entries),
    approvals: approvalsOf(runtime, run.chatId, root.created, until),
    read: sources.map((source) => ({
      id: `${source.kind}:${source.id}`,
      title: source.name,
      host: source.url ? hostOf(source.url) : null,
      url: source.url ?? null,
    })),
    cost: costOf(runtime, account, run.chatId, sliceIds),
    offeredTools: offeredOf(store, root.id),
  };
}
