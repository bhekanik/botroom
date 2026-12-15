import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';

const [database, days = '30'] = process.argv.slice(2);
if (!database || !/^\d+$/.test(days) || Number(days) < 1 || Number(days) > 365)
  throw new Error('Usage: node scripts/spikes/s100-blocked-requests.ts <app.sqlite> [days:1-365]');
const db = new DatabaseSync(database, { readOnly: true });
try {
  const until = Date.now(),
    since = until - Number(days) * 86400_000;
  db.exec('BEGIN');
  const count = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).get(...params)!.n;
  const distribution = (values: number[]) => {
    const sorted = values.sort((a, b) => a - b);
    const percentile = (p: number) =>
      sorted.length ? sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] : null;
    return {
      count: sorted.length,
      minMs: sorted[0] ?? null,
      medianMs: percentile(0.5),
      p90Ms: percentile(0.9),
      maxMs: sorted.at(-1) ?? null,
      withinHour: sorted.filter((ms) => ms <= 3600_000).length,
      afterDay: sorted.filter((ms) => ms > 86400_000).length,
      afterSevenDays: sorted.filter((ms) => ms > 7 * 86400_000).length,
    };
  };
  const waits = db
    .prepare(`SELECT c.status, s.settled-c.created AS waitMs FROM policy_cards c
    JOIN policy_card_settled s ON s.cardId=c.id
    WHERE c.created>=? AND c.created<=? AND s.settled>=c.created AND s.settled<=?`)
    .all(since, until, until) as { status: string; waitMs: number }[];
  const accepted = waits.filter((row) => ['approved', 'applied'].includes(row.status));
  const resumed = db
    .prepare(`SELECT r.created-s.settled AS delayMs FROM action_continuations a
    JOIN policy_cards c ON c.id=a.referenceId JOIN policy_card_settled s ON s.cardId=c.id
    JOIN runs r ON r.chatId=a.chatId AND r.rootRunId=a.rootRunId AND r.requestId='action-result-decision-'||c.id
    WHERE a.kind='decision' AND c.created>=? AND c.created<=? AND r.created>=s.settled AND r.created<=?
      AND c.status IN ('approved','applied')`)
    .all(since, until, until) as { delayMs: number }[];
  const result = {
    recordedAt: new Date(until).toISOString(),
    node: process.version,
    readOnly: true,
    window: {
      since: new Date(since).toISOString(),
      until: new Date(until).toISOString(),
      days: Number(days),
    },
    runs: count('SELECT COUNT(*) AS n FROM runs WHERE created BETWEEN ? AND ?', since, until),
    declaredBlockedOrAsk: count(
      "SELECT COUNT(*) AS n FROM run_outcomes WHERE outcome IN ('blocked','ask') AND created BETWEEN ? AND ?",
      since,
      until,
    ),
    rootsDeclaredBlockedOrAsk: count(
      "SELECT COUNT(DISTINCT r.rootRunId) AS n FROM run_outcomes o JOIN runs r ON r.id=o.runId WHERE o.outcome IN ('blocked','ask') AND o.created BETWEEN ? AND ?",
      since,
      until,
    ),
    pendingPolicyCards: count(
      "SELECT COUNT(*) AS n FROM policy_cards WHERE status='pending' AND created BETWEEN ? AND ?",
      since,
      until,
    ),
    settledPolicyCards: distribution(waits.map((row) => row.waitMs)),
    acceptedPolicyCards: distribution(accepted.map((row) => row.waitMs)),
    acceptedCardAutomaticAdmissionDelay: distribution(resumed.map((row) => row.delayMs)),
    connectorLatestRows: count('SELECT COUNT(*) AS n FROM connector_checks'),
    connectorCurrentFailures: count(
      "SELECT COUNT(*) AS n FROM connector_checks WHERE code NOT IN ('ok','not_checked')",
    ),
    limits: [
      'Policy-card waits are a proxy for some blocks, not a complete blocked-request history.',
      'Connector checks retain only the latest result, so they cannot reconstruct clearance delays.',
      'Automatic admission timing does not prove a result, continued interest or consent.',
      'No message contents or account, chat, bot, card or run identifiers leave this probe.',
      'Wantedness remains unmeasured. These aggregates do not justify changing the seven-day window.',
    ],
  };
  db.exec('ROLLBACK');
  console.log(JSON.stringify(result));
} finally {
  db.close();
}
