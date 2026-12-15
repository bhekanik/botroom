import type { TrustRead } from '../../../contracts/generated/api-types.generated.ts';
import { WHO, type Visibility } from '@/bot-pages';
import { auditWords, stepEnding, stepWords, type AuditRow as ComputerAuditRow } from '@/trust';
import type { Policy } from '@/data';
import { auditLine, type AuditRow as VaultAuditRow } from './secrets-data';

export type AuditKind =
  | 'commands'
  | 'network'
  | 'pages'
  | 'rules'
  | 'secrets'
  | 'computers'
  | 'standing';
export type AuditEntry = {
  key: string;
  kind: AuditKind;
  at: number;
  botId: string | null;
  botName: string | null;
  text: string;
  outcome: string | null;
  exact: string | null;
  note: string | null;
  raw: string[];
  undoId?: string | null;
};

export const KIND_LABEL: Record<AuditKind, string> = {
  commands: 'Commands',
  network: 'Reads and sends',
  pages: 'Pages',
  rules: 'Rules and grants',
  secrets: 'Keys and passwords',
  computers: 'Computers',
  standing: 'Done on its own',
};

const outcomeWords = (decision: string) =>
  (
    {
      allowed: 'Allowed',
      approved: 'Allowed',
      applied: 'Allowed',
      completed: 'Finished',
      denied: 'Denied',
      blocked: 'Blocked',
      cancelled: 'Cancelled',
      failed: 'Failed',
      asked: 'Asked',
      expired: 'Expired',
    } as Record<string, string>
  )[decision] ?? auditWords(decision);

const RULE_EVENTS: Record<string, string> = {
  rule_saved: 'You saved a rule',
  rule_revoked: 'You removed a rule',
  auto_review_changed: 'You changed auto-review',
  capability_revoked: 'You revoked an allowed destination',
  file_grant_revoked: 'You revoked file access',
  access_review_applied: 'A computer’s access was reviewed',
  connector_grants_scoped: 'Botroom narrowed app grants',
  trust_cutover: 'Botroom moved old grants to Allowed',
};

type TrustAudit = TrustRead['audit'][number];
type StandingRow = NonNullable<TrustRead['standing']>[number];
type PageAudit = TrustRead['pageAudit'][number];

const pageEntry = (row: PageAudit, botName: string | null): AuditEntry => {
  const at = row.version === null ? '' : ` (version ${row.version})`;
  const who = (row.detail && WHO[row.detail as Visibility]?.label) || row.detail;
  const text =
    (
      {
        publish: `Published a page${at}${row.detail ? ` · ${row.detail}` : ''}`,
        visibility: `Changed who can open a page · ${who ?? ''}`.trim(),
        scripts_on: `Turned scripts on for a page${at}`,
        scripts_off: `Turned scripts off for a page${at}`,
        delete: 'Deleted a page',
        expire: 'A page expired',
      } as Record<string, string>
    )[row.event] ?? `Page ${row.event.replaceAll('_', ' ')}`;
  return {
    key: `page:${row.id}`,
    kind: 'pages',
    at: row.createdAt,
    botId: row.botId,
    botName,
    text,
    outcome: row.event === 'expire' ? 'Expired' : null,
    exact: null,
    note: null,
    raw: [
      `Page: ${row.pageId}`,
      `Done by: ${row.actor === 'bot' ? 'the bot' : row.actor === 'system' ? 'Botroom' : 'you'}`,
    ],
  };
};

export const standingEntry = (row: StandingRow, botName: string | null): AuditEntry => ({
  key: `standing:${row.id}`,
  kind: 'standing',
  at: row.created,
  botId: row.botId,
  botName,
  text: row.words,
  outcome: row.undoneAt ? 'Undone' : null,
  exact: null,
  note: null,
  raw: [],
  undoId: row.undoable && !row.undoneAt ? row.id : null,
});

const trustEntry = (row: TrustAudit): AuditEntry => {
  const counts = new Map<string, number>();
  for (const source of row.sources) counts.set(source.name, (counts.get(source.name) ?? 0) + 1);
  const read = [...counts].map(([name, count]) => `${name} ${count}`).join(' · ');
  return {
    key: `${row.kind}:${row.id}`,
    kind: row.kind === 'command' ? 'commands' : 'network',
    at: row.createdAt,
    botId: row.botId,
    botName: row.botName,
    text: row.text,
    outcome: outcomeWords(row.decision),
    exact: row.command,
    note: null,
    raw: [
      read ? `Source: ${read}` : null,
      row.capabilityId ? `Allowed destination: ${row.capabilityId}` : null,
      row.jobId ? `Job: ${row.jobId}` : null,
    ].filter((line): line is string => !!line),
  };
};

export function auditEntries({
  trust,
  computerRows,
  rules,
  vault,
  botName,
}: {
  trust: TrustRead | null;
  computerRows: ComputerAuditRow[];
  rules: Policy['audit'] | undefined;
  vault: VaultAuditRow[];
  botName: (id: string | null) => string | null;
}): AuditEntry[] {
  const commandIds = new Set(
    (trust?.audit ?? []).filter((row) => row.kind === 'command').map((row) => row.id),
  );
  const entries: AuditEntry[] = [
    ...(trust?.audit ?? []).map(trustEntry),
    ...(trust?.pageAudit ?? []).map((row) => pageEntry(row, botName(row.botId))),
    ...(trust?.computerActions ?? []).map((row): AuditEntry => ({
      key: `action:${row.id}`,
      kind: 'computers',
      at: row.at,
      botId: row.botId,
      botName: botName(row.botId),
      text: stepWords(row),
      outcome: stepEnding(row),
      exact: row.url,
      note: null,
      raw: [
        `Job: ${row.jobId}`,
        `Computer: ${row.computerId}`,
        row.reason ? `Reason: ${row.reason}` : null,
      ].filter((line): line is string => !!line),
    })),
    ...(trust?.standing ?? []).map((row) => standingEntry(row, botName(row.botId))),
    ...computerRows
      .filter((row) => !commandIds.has(row.id))
      .map((row): AuditEntry => ({
        key: `computer:${row.id}`,
        kind: 'computers',
        at: row.created ?? 0,
        botId: row.botId,
        botName: botName(row.botId),
        text: [auditWords(row.decision), row.workerName].filter(Boolean).join(' · '),
        outcome: null,
        exact: row.command,
        note: null,
        raw: row.jobId ? [`Job: ${row.jobId}`] : [],
      })),
    ...(rules ?? []).map((row): AuditEntry => ({
      key: `rule:${row.id}`,
      kind: 'rules',
      at: row.created ?? 0,
      botId: null,
      botName: null,
      text: RULE_EVENTS[row.event] ?? row.event.replaceAll('_', ' '),
      outcome: null,
      exact: null,
      note: null,
      raw: [`Revision #${row.revision}`, row.payload],
    })),
    ...vault.map((row): AuditEntry => ({
      key: `secret:${row.id}`,
      kind: 'secrets',
      at: row.created,
      botId: row.botId,
      botName: row.botName,
      text: auditLine(row),
      outcome: null,
      exact: null,
      note: row.detail || null,
      raw: [],
    })),
  ];
  return entries.sort((a, b) => b.at - a.at);
}
