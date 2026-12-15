import type { RunningComputer, UsageChunk } from './manager.ts';
import { OverallLimitError } from '../spend/index.ts';
import type { Cloud } from './cloud.ts';
import type { BindingRow } from './cloud-bindings.ts';

export function accountOf(cloud: Cloud, jobId: string | null): string {
  const botId =
    typeof jobId === 'string'
      ? (
          cloud.db.prepare('SELECT botId FROM cloud_bindings WHERE id=?').get(jobId) as
            | Pick<BindingRow, 'botId'>
            | undefined
        )?.botId
      : null;
  const owner = botId ? cloud.ownerOf(botId) : null;
  if (owner) return owner;
  const saved =
    typeof jobId === 'string'
      ? (
          cloud.db.prepare('SELECT account FROM cloud_binding_requesters WHERE id=?').get(jobId) as
            | { account: string }
            | undefined
        )?.account
      : null;
  if (saved) return saved;
  const binding =
    typeof jobId === 'string'
      ? (cloud.db.prepare('SELECT rootId FROM cloud_bindings WHERE id=?').get(jobId) as
          | Pick<BindingRow, 'rootId'>
          | undefined)
      : null;
  return binding ? cloud.accountOfRoot(binding.rootId) : 'owner';
}

export function monthUsage(
  cloud: Cloud,
  { jobId, running }: { jobId: string | null; running: RunningComputer[] },
) {
  if (!cloud.costs) return null;
  const account = cloud.accountOf(jobId);
  const seconds = cloud.monthSeconds(account);
  const theirs = running.filter((item) => cloud.accountOf(item.jobId) === account);
  return {
    usedMs: seconds * 1000 + theirs.reduce((sum, item) => sum + item.unbilledMs, 0),
    reservedMs: theirs
      .filter((item) => item.jobId !== jobId)
      .reduce((sum, item) => sum + item.remainingMs, 0),
  };
}

export function monthSeconds(cloud: Cloud, account: string, from = cloud.periodStart()): number {
  if (!cloud.costs) return 0;
  return (
    cloud.db
      .prepare(
        `SELECT COALESCE(SUM(json_extract(quantity,'$.seconds')),0) AS s FROM cost_events WHERE account=? AND kind='computer_time' AND at>=?`,
      )
      .get(account, from) as { s: number }
  ).s;
}

export function botMonthSeconds(
  cloud: Cloud,
  botIds: string[],
  from = cloud.periodStart(),
): Map<string, number> {
  if (!cloud.costs || !botIds.length) return new Map();
  return new Map(
    (
      cloud.db
        .prepare(
          `SELECT b.value AS botId, (SELECT COALESCE(SUM(json_extract(quantity,'$.seconds')),0) FROM cost_events WHERE botId=b.value AND kind='computer_time' AND at>=?1) AS s FROM json_each(?2) b`,
        )
        .all(from, JSON.stringify(botIds)) as { botId: string; s: number }[]
    ).map((row) => [row.botId, row.s]),
  );
}

export function recordUsage(cloud: Cloud, { id, jobId, ms }: UsageChunk): boolean {
  const billing = cloud.billing;
  if (!billing) return true;
  if (!cloud.costs) return false;
  const binding = jobId
    ? (cloud.db.prepare('SELECT chatId,botId,created FROM cloud_bindings WHERE id=?').get(jobId) as
        | Pick<BindingRow, 'chatId' | 'botId' | 'created'>
        | undefined)
    : null;
  const runId = binding
    ? ((
        cloud.db
          .prepare(
            'SELECT id FROM runs WHERE chatId=? AND created<=? ORDER BY created DESC, rowid DESC LIMIT 1',
          )
          .get(binding.chatId, binding.created) as { id: string } | undefined
      )?.id ?? null)
    : null;
  const metered = billing.microsPerSecond > 0;
  try {
    cloud.costs.record({
      id: `computer:${id}`,
      account: cloud.accountOf(jobId),
      botId: binding?.botId ?? null,
      chatId: binding?.chatId ?? null,
      runId,
      source: billing.source,
      kind: 'computer_time',
      resource: billing.source === 'cloud_computer' ? 'e2b/desktop' : 'worker/desktop',
      quantity: { seconds: Math.round(ms) / 1000 },
      amountMicros: metered ? Math.round((ms / 1000) * billing.microsPerSecond) : null,
      pricing: metered ? 'metered' : 'free',
    });
  } catch (error) {
    cloud.costFault(error);
  }
  return true;
}

export function admit(
  cloud: Cloud,
  { jobId, durationMs, running }: { jobId: string; durationMs: number; running: RunningComputer[] },
): string | null {
  const billing = cloud.billing;
  if (!cloud.costs || !cloud.budgets || !billing || billing.microsPerSecond <= 0) return null;
  const account = cloud.accountOf(jobId),
    cap = cloud.budgets.cap(account, billing.source);
  const pending = cloud.pendingMicros(account, running, jobId),
    estimate = (durationMs / 1000) * billing.microsPerSecond;
  if (
    cap !== null &&
    cloud.costs.summary({ account, from: cloud.periodStart(), source: billing.source })
      .amountMicros +
      pending +
      estimate >
      cap
  ) {
    return 'Monthly cloud computer limit reached. Raise it in Settings → Usage & limits, or wait for next month.';
  }
  try {
    cloud.budgets.assertOverall(account, estimate, { pending: { [billing.source]: pending } });
  } catch (error) {
    if (error instanceof OverallLimitError) return error.message;
    throw error;
  }
  return null;
}

export function pendingMicros(
  cloud: Cloud,
  account: string,
  running = cloud.manager.running(),
  exceptJob: string | null = null,
): number {
  const billing = cloud.billing;
  if (!billing || billing.microsPerSecond <= 0) return 0;
  return running
    .filter(
      (item) =>
        (exceptJob === null || item.jobId !== exceptJob) && cloud.accountOf(item.jobId) === account,
    )
    .reduce(
      (sum, item) => sum + ((item.unbilledMs + item.remainingMs) / 1000) * billing.microsPerSecond,
      0,
    );
}
