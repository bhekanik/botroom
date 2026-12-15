import type { DatabaseSync } from 'node:sqlite';
import { capabilityMatches } from '../trust/index.ts';
import type { Capability, CapabilityScope } from '../trust/index.ts';
import { TOOL_SINKS } from './tool-sinks.ts';
import type { CardPayload } from './policy-records.ts';

type MetricCard = {
  id: string;
  status: string;
  created: number;
  payload: CardPayload | null;
  settled: number | null;
  botId: string;
  requester: string;
  dwellMs?: number | null;
  chatId?: string;
  requestKey?: string;
  kind?: string | null;
};
type StoredMetricCard = Omit<MetricCard, 'payload'> & { payload: string };
type CapabilityRow = Omit<Capability, 'scope'> & {
  scope: string;
  createdAt: number;
  revokedAt: number | null;
};
type OfferTuple = {
  key: string;
  sink: string;
  recipients: string[];
  hosts: string[];
  methods: string[];
  dataClass: string;
  tool: string | null;
};
export type FatigueOptions = {
  account?: string;
  canSeeBot?: (botId: string) => boolean;
  now?: number;
  windowMs?: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const METRICS_WINDOW_MS = 30 * DAY_MS;
export const REVERSAL_MS = DAY_MS;
export const DWELL_FLOOR_MS = 1500;
export const CARD_RATE_TARGET = 0.2;
export const FALSE_POSITIVE_TARGET = 0.1;
const OWNER = 'owner';
const ALLOWED = ['approved', 'applied'];
const TASK_PREFIX =
  /^(?:computer-run|connector-write|connector|command|agent|file|tool|skill|setting)-(.+)$/;

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const tableExists = (db: DatabaseSync, name: string): boolean =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const ratio = (part: number, whole: number): number | null => (whole ? part / whole : null);
const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b),
    middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

function requestOf(db: DatabaseSync, job: MetricCard): string | null {
  const head = `${job.chatId}:`;
  if (typeof job.requestKey !== 'string' || !job.requestKey.startsWith(head)) return null;
  const rest = TASK_PREFIX.exec(job.requestKey.slice(head.length))?.[1];
  if (!rest) return null;
  const candidates = [rest];
  for (let at = rest.indexOf('-'); at > 0; at = rest.indexOf('-', at + 1))
    candidates.push(rest.slice(0, at));
  const keys = candidates.flatMap((candidate) =>
    /^\d+$/.test(candidate) && Number.isSafeInteger(Number(candidate))
      ? [candidate, Number(candidate)]
      : [candidate],
  );
  const rows = db
    .prepare(
      `SELECT taskId, rootRunId FROM run_tools WHERE taskId IN (${keys.map(() => '?').join(',')})`,
    )
    .all(...keys) as { taskId: string; rootRunId: string }[];
  return rows.sort((a, b) => b.taskId.length - a.taskId.length)[0]?.rootRunId ?? null;
}

function tupleOf(card: MetricCard): OfferTuple | null {
  const offer = card.payload?.capabilityOffer;
  if (
    !offer ||
    !['net.read', 'net.send'].includes(offer.sink) ||
    typeof offer.dataClass !== 'string' ||
    !offer.scope
  )
    return null;
  const recipients = Array.isArray(offer.scope.recipients) ? offer.scope.recipients : [];
  const hosts = Array.isArray(offer.scope.hosts) ? offer.scope.hosts : [];
  const methods = Array.isArray(offer.scope.methods) ? offer.scope.methods : [];
  if (!recipients.length && !hosts.length) return null;
  const tool =
    card.payload!.kind === 'tool' && TOOL_SINKS[card.payload!.tool!]?.ownAccount === true
      ? card.payload!.tool!
      : null;
  const key = JSON.stringify([
    card.botId,
    offer.sink,
    [...recipients].sort(),
    [...hosts].sort(),
    offer.dataClass,
    ...(tool ? [tool] : []),
  ]);
  return { key, sink: offer.sink, recipients, hosts, methods, dataClass: offer.dataClass, tool };
}

function capabilityAt(row: CapabilityRow, at: number): Capability | null {
  if (row.createdAt > at) return null;
  return {
    ...row,
    scope: parse(row.scope) ?? {},
    revokedAt: row.revokedAt !== null && row.revokedAt <= at ? row.revokedAt : null,
  };
}

function covers(
  row: CapabilityRow,
  tuple: OfferTuple,
  { account, botId, at }: { account: string; botId: string; at: number },
): boolean {
  const capability = capabilityAt(row, at);
  if (!capability) return false;
  const action = {
    account,
    botId,
    sink: tuple.sink,
    now: at,
    ...(tuple.recipients.length ? { recipients: tuple.recipients } : {}),
    ...(tuple.hosts.length ? { hosts: tuple.hosts } : {}),
    ...(tuple.methods.length ? { methods: tuple.methods } : {}),
    ...(tuple.tool ? { tool: tuple.tool } : {}),
  };
  return capabilityMatches(capability, action, {
    integrity: 'untrusted',
    confidentiality: tuple.dataClass,
  });
}

export function fatigueMetrics(
  db: DatabaseSync,
  {
    account = OWNER,
    canSeeBot = () => true,
    now = Date.now(),
    windowMs = METRICS_WINDOW_MS,
  }: FatigueOptions = {},
) {
  const since = now - windowMs;
  const window = { since, until: now, days: Math.round(windowMs / DAY_MS) };
  const notes: string[] = [];
  const hasJobs = tableExists(db, 'execution_jobs') && tableExists(db, 'policy_cards');
  const cards: MetricCard[] = !hasJobs
    ? []
    : (
        db
          .prepare(`SELECT c.id, c.status, c.created, c.payload, s.settled, d.dwellMs, j.chatId, j.requestKey, j.botId,
      json_extract(j.input,'$.kind') AS kind, COALESCE(j.requester, ?) AS requester
    FROM policy_cards c JOIN execution_jobs j ON j.id=json_extract(c.payload,'$.jobId')
    LEFT JOIN policy_card_settled s ON s.cardId=c.id LEFT JOIN policy_card_dwell d ON d.cardId=c.id
    WHERE c.created>=? AND c.created<=?`)
          .all(OWNER, since, now) as StoredMetricCard[]
      )
        .filter((row) => row.requester === account && canSeeBot(row.botId))
        .map((row) => ({ ...row, payload: parse(row.payload) as CardPayload | null }))
        .filter((row) => !row.payload?.blocked);
  const settledAt = (card: MetricCard): number =>
    Number.isFinite(card.settled) ? card.settled! : card.created;

  const hasRequesters = tableExists(db, 'run_requesters');
  const marked = new Set(
    (
      db
        .prepare(`SELECT r.id, c.botId, ${hasRequesters ? 'COALESCE(q.account, ?)' : '?'} AS account
    FROM runs r JOIN run_labels l ON l.rootRunId=r.id JOIN chats c ON c.id=r.chatId ${hasRequesters ? 'LEFT JOIN run_requesters q ON q.rootRunId=r.id' : ''}
    WHERE r.id=r.rootRunId AND l.integrity='untrusted' AND r.created>=? AND r.created<=?`)
        .all(OWNER, since, now) as { id: string; botId: string; account: string }[]
    )
      .filter((row) => row.account === account && canSeeBot(row.botId))
      .map((row) => row.id),
  );
  let inMarked = 0,
    untied = 0;
  for (const card of cards) {
    const root = requestOf(db, card);
    if (root === null) untied++;
    else if (marked.has(root)) inMarked++;
  }
  if (untied)
    notes.push(
      `${untied} ${untied === 1 ? 'card' : 'cards'} could not be tied to a request and ${untied === 1 ? 'is' : 'are'} counted as in a marked reply.`,
    );
  const cardsPerMarkedReply = {
    cards: inMarked + untied,
    markedReplies: marked.size,
    rate: ratio(inMarked + untied, marked.size),
    target: CARD_RATE_TARGET,
    untied,
  };

  const decided = cards.filter((card) => ALLOWED.includes(card.status) || card.status === 'denied');
  const kinds = new Map<string, { kind: string; allowed: number; denied: number }>();
  for (const card of decided) {
    const entry = kinds.get(card.kind ?? 'unknown') ?? {
      kind: card.kind ?? 'unknown',
      allowed: 0,
      denied: 0,
    };
    if (card.status === 'denied') entry.denied++;
    else entry.allowed++;
    kinds.set(entry.kind, entry);
  }
  const approval = [...kinds.values()]
    .sort((a, b) => a.kind.localeCompare(b.kind))
    .map((entry) => ({ ...entry, rate: ratio(entry.allowed, entry.allowed + entry.denied) }));

  const capabilities = tableExists(db, 'capabilities')
    ? (
        db.prepare('SELECT * FROM capabilities WHERE account=?').all(account) as CapabilityRow[]
      ).filter((row) => row.botId === '*' || canSeeBot(row.botId))
    : [];

  const later: MetricCard[] = !hasJobs
    ? []
    : (
        db
          .prepare(`SELECT c.id, c.status, c.created, c.payload, s.settled, j.botId, COALESCE(j.requester, ?) AS requester
    FROM policy_cards c JOIN execution_jobs j ON j.id=json_extract(c.payload,'$.jobId') LEFT JOIN policy_card_settled s ON s.cardId=c.id
    WHERE c.created>=? AND c.status IN ('approved','applied')`)
          .all(OWNER, since) as StoredMetricCard[]
      )
        .filter((row) => row.requester === account)
        .map((row) => ({ ...row, payload: parse(row.payload) as CardPayload | null }));
  let reversedDenials = 0,
    untyped = 0;
  for (const card of decided.filter((row) => row.status === 'denied')) {
    const tuple = tupleOf(card);
    if (!tuple) {
      untyped++;
      continue;
    }
    const deniedAt = settledAt(card),
      until = deniedAt + REVERSAL_MS;
    const allowedAgain = later.some(
      (row) =>
        row.id !== card.id &&
        settledAt(row) > deniedAt &&
        settledAt(row) <= until &&
        tupleOf(row)?.key === tuple.key,
    );
    const grantedAgain = capabilities.some(
      (row) =>
        row.createdAt > deniedAt &&
        row.createdAt <= until &&
        covers(row, tuple, { account, botId: card.botId, at: row.createdAt }),
    );
    if (allowedAgain || grantedAgain) reversedDenials++;
  }
  if (untyped)
    notes.push(
      `${untyped} ${untyped === 1 ? 'denial has' : 'denials have'} no typed destination, so a reversal cannot be checked.`,
    );
  const endedTasks = new Set(
    tableExists(db, 'policy_cards')
      ? (
          db
            .prepare(
              "SELECT json_extract(payload,'$.rootRunId') AS root FROM policy_cards WHERE json_extract(payload,'$.kind')='task' AND json_extract(payload,'$.taskEnded')=1",
            )
            .all() as { root: string | null }[]
        ).map((row) => row.root)
      : [],
  );
  const endedWithTask = (row: CapabilityRow): boolean => {
    const workItem = (parse(row.scope) as CapabilityScope | null)?.workItem;
    return typeof workItem === 'string' && endedTasks.has(workItem);
  };
  const revokedGrants = capabilities.filter(
    (row) =>
      row.createdAt >= since &&
      row.createdAt <= now &&
      row.revokedAt !== null &&
      row.revokedAt - row.createdAt <= REVERSAL_MS &&
      !endedWithTask(row),
  ).length;
  const falsePositiveCount = reversedDenials + revokedGrants;
  const falsePositives = {
    count: falsePositiveCount,
    reversedDenials,
    revokedGrants,
    decided: decided.length,
    rate: ratio(falsePositiveCount, decided.length),
    target: FALSE_POSITIVE_TARGET,
  };

  const dwells = decided
    .filter((card) => Number.isFinite(card.dwellMs))
    .map((card) => card.dwellMs!);
  const under = dwells.filter((value) => value < DWELL_FLOOR_MS).length;
  const dwell = {
    measured: dwells.length,
    medianMs: median(dwells),
    underFloor: under,
    shareUnderFloor: ratio(under, dwells.length),
    floorMs: DWELL_FLOOR_MS,
    withoutDwell: decided.length - dwells.length,
  };

  const repeats = cards
    .filter((card) => {
      const tuple = tupleOf(card);
      return (
        tuple &&
        capabilities.some((row) =>
          covers(row, tuple, { account, botId: card.botId, at: card.created }),
        )
      );
    })
    .map((card) => card.id);

  return {
    window,
    cardsPerMarkedReply,
    approval,
    falsePositives,
    dwell,
    repeatAsks: { count: repeats.length, shown: cards.length, cardIds: repeats },
    notes,
  };
}
