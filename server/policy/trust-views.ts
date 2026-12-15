import { WORKSPACE_OWNER } from '../access/index.ts';
import { fatigueMetrics } from './trust-metrics.ts';
import { grantWords } from './tool-sinks.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { ComputerAccess } from '../computers/index.ts';
import type { BotRow } from '../store/index.ts';
import type { LabelSource } from '../trust/index.ts';
import type { Privacy } from '../access/index.ts';
import type { Policy } from './policy.ts';
import type { CapabilityRow, CardPayload } from './policy-records.ts';

type WorkerView = {
  id: string;
  name: string;
  revoked?: unknown;
  online?: unknown;
  inventory?: {
    capabilities?: string[];
    boundary?: { checkedAt: number };
    containment?: { checkedAt: number };
  };
};
export type TrustRuntime = {
  store: { db: DatabaseSync; bots(): BotRow[] };
  policy: Pick<Policy, 'capabilitiesFor' | 'egressAudit'>;
  execution?: {
    access: Pick<ComputerAccess, 'audit' | 'account' | 'level'>;
    workers(): WorkerView[];
  } | null;
};
type JobCardRow = {
  id: string;
  status: string;
  created: number;
  payload: CardPayload | null;
  settled: number | null;
  requester: string | null;
  botId: string;
};
type ReadCount = { reads: number; lastAt: number | null };
type BotReads = { privateData: ReadCount; untrustedContent: ReadCount };
type WordedCapability = CapabilityRow & { words?: string | null };

export function createTrustViews({
  runtime,
  privacy,
}: {
  runtime: TrustRuntime;
  privacy?: Privacy | null;
}) {
  function trustMetrics(
    runtime: TrustRuntime,
    privacy: Privacy | null | undefined,
    account: string,
  ) {
    const rows = (
      runtime.store.db
        .prepare(`SELECT c.id,c.status,c.created,c.payload,s.settled,j.requester,j.botId FROM policy_cards c
      JOIN execution_jobs j ON j.id=json_extract(c.payload,'$.jobId') LEFT JOIN policy_card_settled s ON s.cardId=c.id`)
        .all() as (Omit<JobCardRow, 'payload'> & { payload: string })[]
    )
      .filter(
        (row) =>
          (row.requester ?? WORKSPACE_OWNER) === account &&
          (!privacy || privacy.canSeeBot(account, row.botId)),
      )
      .map((row): JobCardRow => {
        let payload = null;
        try {
          payload = JSON.parse(row.payload);
        } catch {
          payload = null;
        }
        return { ...row, payload };
      })
      .filter((row) => !row.payload?.blocked);
    const allowed = rows.filter((row) => ['approved', 'applied'].includes(row.status)).length;
    const denied = rows.filter((row) => row.status === 'denied').length;
    const granted = rows.filter(
      (row) =>
        ['approved', 'applied'].includes(row.status) &&
        (row.payload?.granted === true ||
          (row.payload?.remembered === true && !!row.payload.hostOffer)),
    ).length;
    const durations = rows
      .filter((row) => Number.isFinite(row.settled) && row.settled! >= row.created)
      .map((row) => row.settled! - row.created)
      .sort((a, b) => a - b);
    const middle = Math.floor(durations.length / 2);
    return {
      shown: rows.length,
      allowed,
      denied,
      granted,
      expired: rows.filter((row) => row.status === 'expired').length,
      approvalRate: allowed + denied ? allowed / (allowed + denied) : null,
      medianDecisionMs: durations.length
        ? durations.length % 2
          ? durations[middle]
          : (durations[middle - 1]! + durations[middle]!) / 2
        : null,
      ...fatigueMetrics(runtime.store.db, {
        account,
        canSeeBot: (botId) => !privacy || privacy.canSeeBot(account, botId),
      }),
    };
  }

  const trustCapabilities = (account: string): WordedCapability[] =>
    runtime.policy
      .capabilitiesFor(account)
      .filter((row) => !privacy || privacy.canSeeBot(account, row.botId))
      .map((row) => (grantWords(row.scope) ? { ...row, words: grantWords(row.scope) } : row));
  const jobSources = (jobIds: unknown[]): Map<string | null, LabelSource[]> => {
    const ids = [...new Set(jobIds.filter((id) => typeof id === 'string'))];
    if (!ids.length) return new Map();
    const rows = runtime.store.db
      .prepare(
        `SELECT id, labels FROM execution_jobs WHERE id IN (${ids.map(() => '?').join(',')})`,
      )
      .all(...ids) as { id: string; labels: string | null }[];
    return new Map<string | null, LabelSource[]>(
      rows.map((row): [string, LabelSource[]] => {
        let sources: LabelSource[] = [];
        try {
          sources = row.labels ? (JSON.parse(row.labels).sources ?? []) : [];
        } catch {
          sources = [];
        }
        return [
          row.id,
          Array.isArray(sources)
            ? sources.map(({ kind, id, name, at, url }) => ({
                kind,
                id,
                name,
                at,
                ...(typeof url === 'string' ? { url } : {}),
              }))
            : [],
        ];
      }),
    );
  };
  const botReads = (botIds: string[]): Map<string, BotReads> => {
    const reads = new Map(
      botIds.map((id): [string, BotReads] => [
        id,
        { privateData: { reads: 0, lastAt: null }, untrustedContent: { reads: 0, lastAt: null } },
      ]),
    );
    if (!botIds.length) return reads;
    const marks = (placeholders: unknown[]) => `(${placeholders.map(() => '?').join(',')})`;
    const labelled = runtime.store.db
      .prepare(`SELECT c.botId, l.confidentiality, l.integrity, MAX(l.markedAt) AS lastAt, COUNT(DISTINCT l.rootRunId) AS reads
      FROM run_labels l JOIN runs r ON r.id=l.rootRunId JOIN chats c ON c.id=r.chatId WHERE c.botId IN ${marks(botIds)} GROUP BY c.botId, l.confidentiality, l.integrity`)
      .all(...botIds) as {
      botId: string;
      confidentiality: string;
      integrity: string;
      lastAt: number;
      reads: number;
    }[];
    for (const row of labelled) {
      const entry = reads.get(row.botId);
      if (!entry) continue;
      if (['private', 'secret'].includes(row.confidentiality)) {
        entry.privateData.reads += row.reads;
        entry.privateData.lastAt = Math.max(entry.privateData.lastAt ?? 0, row.lastAt);
      }
      if (row.integrity === 'untrusted') {
        entry.untrustedContent.reads += row.reads;
        entry.untrustedContent.lastAt = Math.max(entry.untrustedContent.lastAt ?? 0, row.lastAt);
      }
    }
    return reads;
  };
  const trustLedger = (account: string) => {
    const names = new Map<string | null, string>(
      runtime.store.bots().map((bot) => [bot.id, bot.name]),
    );
    const visible = (row: { botId?: string | null }) =>
      row.botId && (!privacy || privacy.canSeeBot(account, row.botId));
    const commandRows = (runtime.execution?.access.audit(account, 100) ?? []).filter(
      (row) =>
        visible(row) &&
        !['computer_sandbox_refused', 'computer_image_recreated'].includes(row.event),
    );
    const egressRows = runtime.policy.egressAudit(account, { limit: 100 }).filter(visible);
    const sources = jobSources([...commandRows, ...egressRows].map((row) => row.jobId));
    const commands = commandRows.map((row) => ({
      id: row.id,
      kind: 'command',
      createdAt: row.created,
      botId: row.botId,
      botName: names.get(row.botId) ?? 'Unknown bot',
      text: row.command ?? row.event,
      destination: null,
      dataClass: null,
      decision: row.decision,
      capabilityId: null,
      jobId: row.jobId,
      command: row.command ?? null,
      sources: sources.get(row.jobId) ?? [],
    }));
    const egress = egressRows.map((row) => ({
      id: row.id,
      kind: 'egress',
      createdAt: row.createdAt,
      botId: row.botId,
      botName: names.get(row.botId) ?? row.botName,
      text: `${row.decision === 'blocked' ? '' : row.sink === 'net.send' ? 'Send to ' : 'Read from '}${row.host ?? 'external destination'}`,
      destination: row.host ?? null,
      dataClass: row.dataClass ?? null,
      decision: row.decision,
      capabilityId: row.capabilityId ?? null,
      jobId: row.jobId ?? null,
      command: null,
      sources: sources.get(row.jobId) ?? [],
    }));
    const audit = [...commands, ...egress]
      .sort(
        (a, b) =>
          b.createdAt - a.createdAt || String(b.kind).localeCompare(String(a.kind)) || b.id - a.id,
      )
      .slice(0, 100);
    const capabilities = trustCapabilities(account);
    const owned = runtime.store
      .bots()
      .map((bot) => bot.id)
      .filter((id) => !privacy || privacy.ownsBot(account, id));
    const botIds = [
      ...new Set([
        ...owned,
        ...capabilities.map((row) => row.botId),
        ...audit.map((row) => row.botId),
      ]),
    ].filter((id) => names.has(id)) as string[];
    const reads = botReads(botIds);
    const status = botIds.map((botId) => ({
      botId,
      botName: names.get(botId) ?? 'Unknown bot',
      ...reads.get(botId),
      egress: capabilities
        .filter((row) => row.botId === botId || row.botId === '*')
        .map((row) => ({
          id: row.id,
          sink: row.sink,
          accountWide: row.botId === '*',
          ...(row.words ? { words: row.words } : {}),
          destination: (row.sink === 'net.send' && row.scope.recipients?.length
            ? row.scope.recipients
            : (row.scope.hosts ?? [])
          ).join(', '),
          expiresAt: row.expiresAt,
        })),
    }));
    return { audit, status, metrics: trustMetrics(runtime, privacy, account) };
  };
  const trustStatus = (account: string) => ({
    computers: (runtime.execution?.workers() ?? [])
      .filter(
        (worker) => !worker.revoked && runtime.execution!.access.account(worker.id) === account,
      )
      .map((worker) => {
        const advertised = worker.inventory?.capabilities ?? [];
        const level = runtime.execution!.access.level(worker.id);
        const host = advertised.includes('computer:host');
        const boundaries: string[] = [];
        const checks: (number | undefined)[] = [];
        if (level !== 'off' && advertised.includes('exec:general')) {
          boundaries.push('approval-only');
          checks.push(worker.inventory?.boundary?.checkedAt);
        }
        if (host) {
          boundaries.push(advertised.includes('egress:proxy') ? 'hard' : 'open');
          checks.push(worker.inventory?.containment?.checkedAt);
        }
        const verifiedAt =
          checks.length && checks.every((at) => Number.isFinite(at) && at! > 0)
            ? Math.min(...(checks as number[]))
            : null;
        return {
          id: worker.id,
          name: worker.name,
          online: !!worker.online,
          boundaries,
          verifiedAt,
        };
      }),
  });
  return { capabilities: trustCapabilities, ledger: trustLedger, status: trustStatus };
}
