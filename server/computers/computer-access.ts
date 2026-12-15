import { posix } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { NativePayload, ReviewReason, UnreadableNote } from './computer-review.ts';
import { nativeReviewCommand } from './computer-review.ts';
import { WORKSPACE_OWNER } from '../access/index.ts';
import {
  normalizeCommand,
  namesNetwork,
  reachesNetwork,
  reviewLine,
} from './computer-crossings.ts';
import type { LineSegment } from './computer-crossings.ts';

export {
  commandReachesNetwork,
  localReadTarget,
  readOnlyCliTarget,
  sendTarget,
  shellCrossing,
  nativeCrossing,
} from './computer-crossings.ts';
export type { Sink, Crossing } from './computer-crossings.ts';

export const ACCESS_LEVELS = Object.freeze(['full', 'ask', 'off'] as const);
export const GENERAL_EXECUTION = 'exec:general';

export type AccessLevel = (typeof ACCESS_LEVELS)[number];
export type ComputerRule = {
  decision?: string;
  program?: string;
  command?: string;
  hostPath?: string;
  exact?: boolean;
  hosts?: unknown;
};
export type RulePatternInput = {
  program?: unknown;
  command?: unknown;
  hostPath?: unknown;
  hosts?: unknown;
  methods?: unknown;
  account?: unknown;
  exact?: unknown;
};
export type RuleRow = { id: string | number; rule: ComputerRule };
export type ComputerRunDecision = {
  decision: 'allow' | 'ask' | 'deny';
  reason: string;
  ruleId?: string | number | null;
  flagged?: string[];
  namesNetwork?: true;
  reasons: string[];
  categories: string[];
  command?: string;
};
type RunInput = {
  command: unknown;
  cwd?: string | null;
  level: unknown;
  autoReview?: boolean;
  rules?: RuleRow[];
};
export type ComputerAuditEntry = {
  event: string;
  workerId?: string | null;
  workerName?: string | null;
  botId?: string | null;
  chatId?: string | null;
  jobId?: string | null;
  command?: string | null;
  decision: string;
  reason?: string;
  exitCode?: number | null;
  actor?: string;
};
type SettingsRow = { workerId: string; account: string; access: string };
export type ComputerAuditRow = {
  id: number;
  created: number;
  event: string;
  workerId: string | null;
  workerName: string | null;
  botId: string | null;
  chatId: string | null;
  jobId: string | null;
  command: string | null;
  decision: string;
  reason: string;
  exitCode: number | null;
  actor: string;
};

const startsWithWords = (text: string, prefix: string) =>
  text === prefix || text.startsWith(`${prefix} `);
function hostPath(value: unknown) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 1000 ||
    value.includes('\0') ||
    /[*?\[\]{}]/.test(value)
  )
    throw new Error('Use an absolute or ~/ folder path without wildcards.');
  if (!(value.startsWith('/') || value === '~' || value.startsWith('~/')))
    throw new Error('Use an absolute or ~/ folder path without wildcards.');
  return posix.normalize(value).replace(/(.)\/+$/, '$1');
}
export function validateRulePattern(rule: ComputerRule, input: RulePatternInput) {
  if (input.program !== undefined) {
    if (typeof input.program !== 'string' || !/^[A-Za-z0-9_.+-]{1,120}$/.test(input.program))
      throw new Error('A program is one name, such as git or gh.');
    rule.program = input.program;
  }
  if (input.command !== undefined) {
    if (
      typeof input.command !== 'string' ||
      !input.command.trim() ||
      input.command.length > 500 ||
      /[\r\n\0]/.test(input.command)
    )
      throw new Error(
        'A command pattern is the start of one command line, at most 500 characters.',
      );
    rule.command = normalizeCommand(input.command);
  }
  if (input.hostPath !== undefined) rule.hostPath = hostPath(input.hostPath);
  if (input.hosts !== undefined || input.methods !== undefined || input.account !== undefined)
    throw new Error(
      'Host permissions are now grants. Grant the read from its card or in Settings → Safety.',
    );
  if (input.exact !== undefined) {
    if (
      input.exact !== true ||
      rule.program ||
      rule.hostPath ||
      !rule.command ||
      rule.decision !== 'allow'
    )
      throw new Error('An exact rule is an Allow rule for one whole command line.');
    rule.exact = true;
  }
  return rule;
}
const within = (path: string, prefix: string) =>
  path === prefix || path.startsWith(prefix === '/' ? '/' : `${prefix}/`);

function covers(rule: ComputerRule, segment: LineSegment, cwd: string, all: boolean) {
  if (rule.exact || rule.hosts) return false;
  if (rule.program && !segment.programs.includes(rule.program)) return false;
  if (rule.command && !startsWithWords(normalizeCommand(segment.text), rule.command)) return false;
  if (rule.hostPath) {
    const paths = [cwd, ...segment.paths];
    if (
      all
        ? !paths.every((path) => within(path, rule.hostPath!))
        : !paths.some((path) => within(path, rule.hostPath!))
    )
      return false;
  }
  return true;
}

export function decideComputerRun({
  command,
  cwd = null,
  level,
  autoReview = true,
  rules = [],
}: RunInput): ComputerRunDecision {
  const { workdir, review, whole, segments } = reviewLine(command, cwd);
  const summary = {
    reasons: review.reasons.map((r) => r.text),
    categories: [...new Set(review.reasons.map((r) => r.category))],
  };
  if (!(ACCESS_LEVELS as readonly unknown[]).includes(level) || level === 'off')
    return { decision: 'deny', reason: 'General execution is off for this computer.', ...summary };
  const matching = (decision: string) =>
    rules.filter(
      (row) =>
        row.rule.decision === decision &&
        segments.some((segment) => covers(row.rule, segment, workdir, decision === 'allow')),
    );
  const deny = matching('deny')[0];
  if (deny)
    return {
      decision: 'deny',
      ruleId: deny.id,
      reason: 'A Deny rule matches this command.',
      ...summary,
    };
  const ask = matching('ask')[0];
  if (ask)
    return {
      decision: 'ask',
      ruleId: ask.id,
      reason: 'Your “Always ask” rule matches this command.',
      ...summary,
    };
  if (level === 'ask')
    return { decision: 'ask', reason: 'This computer is set to ask every time.', ...summary };
  if (!autoReview)
    return {
      decision: 'allow',
      ruleId: null,
      reason: 'Auto-review is off; this computer has full access.',
      ...summary,
    };
  const allows = rules.filter((row) => row.rule.decision === 'allow');
  const named = namesNetwork(segments, whole);
  const nonClearable = new Set(['message', 'payment']);
  const clearing = allows;
  const exact =
    !named &&
    !segments.some((s) => s.reasons.some((r) => nonClearable.has(r.category))) &&
    allows.find(
      (row) =>
        row.rule.command && !row.rule.program && !row.rule.hostPath && row.rule.command === whole,
    );
  if (exact)
    return {
      decision: 'allow',
      ruleId: exact.id,
      reason: 'You chose to always allow this exact command.',
      ...summary,
    };
  const flaggedIn = (segment: LineSegment): (ReviewReason | UnreadableNote)[] => [
    ...segment.reasons,
    ...(segment.unreadable ?? []),
  ];
  const uncovered: (ReviewReason | UnreadableNote)[] = [];
  for (const segment of segments) {
    if (!flaggedIn(segment).length) continue;
    const locked =
      segment.reasons.some((r) => nonClearable.has(r.category)) ||
      Boolean(segment.unreadable?.length);
    if (locked || !clearing.some((row) => covers(row.rule, segment, workdir, true)))
      uncovered.push(...flaggedIn(segment));
  }
  const unparsed = review.reasons.filter(
    (r) => r.category === 'unparsed' && !segments.some((s) => s.reasons.includes(r)),
  );
  if (
    unparsed.length &&
    !clearing.some(
      (row) =>
        row.rule.command &&
        !row.rule.exact &&
        !row.rule.program &&
        !row.rule.hostPath &&
        startsWithWords(whole, row.rule.command),
    )
  )
    uncovered.push(...unparsed);
  const used = clearing.find((row) =>
    segments.some(
      (segment) => flaggedIn(segment).length && covers(row.rule, segment, workdir, true),
    ),
  );
  if (uncovered.length) {
    const texts = [...new Set(uncovered.map((r) => r.text))];
    return {
      decision: 'ask',
      reason: `Auto-review flagged it: ${texts.join('; ')}.`,
      flagged: texts,
      ...(named ? { namesNetwork: true } : {}),
      ...summary,
    };
  }
  return {
    decision: 'allow',
    ruleId: used?.id ?? null,
    reason: used
      ? 'An “Allow without asking” rule covers the flagged part.'
      : 'Auto-review found nothing risky.',
    ...summary,
  };
}

export function decideNativeAction(
  payload: NativePayload,
  { level, autoReview = true, rules = [] }: Omit<RunInput, 'command' | 'cwd'>,
): ComputerRunDecision {
  const mapped = nativeReviewCommand(payload);
  if (mapped.unknown) {
    if (level === 'off')
      return {
        decision: 'deny',
        reason: 'General execution is off for this computer.',
        reasons: [mapped.unknown],
        categories: ['unparsed'],
      };
    return {
      decision: 'ask',
      reason: `${mapped.unknown}; it needs your review.`,
      reasons: [mapped.unknown],
      categories: ['unparsed'],
      flagged: [mapped.unknown],
    };
  }
  return {
    ...decideComputerRun({
      command: mapped.command,
      cwd: mapped.cwd,
      level,
      autoReview,
      rules: rules.filter((row) => !row.rule.hosts),
    }),
    command: mapped.command,
  };
}

export function ownsAllHosts(
  workers: { revoked?: unknown; capabilities: string[]; account?: unknown }[],
  account: unknown,
) {
  return workers
    .filter((w) => !w.revoked && w.capabilities.includes('computer:host'))
    .every((w) => w.account === account);
}
const validKey = (value: unknown) =>
  value === WORKSPACE_OWNER || (typeof value === 'string' && /^account:.{1,200}$/.test(value));

export class ComputerAccess {
  declare db: DatabaseSync;
  declare now: () => number;
  constructor(db: DatabaseSync, { now = Date.now }: { now?: () => number } = {}) {
    this.db = db;
    this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS computer_audit (id INTEGER PRIMARY KEY, created INTEGER NOT NULL, event TEXT NOT NULL,
      workerId TEXT, workerName TEXT, botId TEXT, chatId TEXT, jobId TEXT, command TEXT, decision TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
      exitCode INTEGER, actor TEXT NOT NULL DEFAULT 'botroom');
      CREATE TABLE IF NOT EXISTS computer_settings (workerId TEXT PRIMARY KEY, account TEXT NOT NULL, access TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS computer_enrollment_settings (hash TEXT PRIMARY KEY, account TEXT NOT NULL, access TEXT NOT NULL);`);
  }
  settings() {
    return new Map<string, SettingsRow>(
      (this.db.prepare('SELECT * FROM computer_settings').all() as SettingsRow[]).map((row) => [
        row.workerId,
        row,
      ]),
    );
  }
  account(workerId: unknown): string {
    return (
      (typeof workerId === 'string' &&
        (
          this.db
            .prepare('SELECT account FROM computer_settings WHERE workerId=?')
            .get(workerId) as { account: string } | undefined
        )?.account) ||
      WORKSPACE_OWNER
    );
  }
  level(workerId: unknown): string {
    const row =
      typeof workerId === 'string'
        ? (this.db
            .prepare(
              'SELECT w.revoked,s.access FROM execution_workers w LEFT JOIN computer_settings s ON s.workerId=w.id WHERE w.id=?',
            )
            .get(workerId) as { revoked: number; access: string | null } | undefined)
        : null;
    return row && !row.revoked && (ACCESS_LEVELS as readonly unknown[]).includes(row.access)
      ? row.access!
      : 'off';
  }
  name(workerId: unknown): string | null {
    return typeof workerId === 'string'
      ? ((
          this.db.prepare('SELECT name FROM execution_workers WHERE id=?').get(workerId) as
            | { name: string }
            | undefined
        )?.name ?? null)
      : null;
  }
  enrolling(hash: string, { account, access }: { account: string; access: string }) {
    if (!validKey(account)) throw new Error('Enrollment needs the account that adds the computer.');
    this.db
      .prepare('INSERT INTO computer_enrollment_settings VALUES (?,?,?)')
      .run(hash, account, access);
  }
  enrolled(hash: string, workerId: string) {
    const entry = this.db
      .prepare('SELECT * FROM computer_enrollment_settings WHERE hash=?')
      .get(hash) as { account: string; access: string } | undefined;
    this.db
      .prepare('INSERT INTO computer_settings VALUES (?,?,?)')
      .run(workerId, entry?.account ?? WORKSPACE_OWNER, entry?.access ?? 'off');
    this.db.prepare('DELETE FROM computer_enrollment_settings WHERE hash=?').run(hash);
  }
  set(workerId: string, level: string, account: string = WORKSPACE_OWNER) {
    if (!(ACCESS_LEVELS as readonly unknown[]).includes(level))
      throw new Error('Choose Full access, Ask every time or Off.');
    const worker =
      typeof workerId === 'string'
        ? (this.db
            .prepare('SELECT id,name,revoked FROM execution_workers WHERE id=?')
            .get(workerId) as { id: string; name: string; revoked: number } | undefined)
        : null;
    if (!worker || worker.revoked || this.account(workerId) !== account)
      throw new Error('Computer not found or revoked.');
    const before = this.level(workerId);
    if (before === level) return { changed: false, before, after: level };
    this.db
      .prepare(
        'INSERT INTO computer_settings VALUES (?,?,?) ON CONFLICT(workerId) DO UPDATE SET access=excluded.access',
      )
      .run(workerId, account, level);
    this.record({
      event: 'access',
      workerId,
      workerName: worker.name,
      decision: level,
      reason: `Changed from ${before}`,
      actor: account,
    });
    return { changed: true, before, after: level };
  }
  record({
    event,
    workerId = null,
    workerName = null,
    botId = null,
    chatId = null,
    jobId = null,
    command = null,
    decision,
    reason = '',
    exitCode = null,
    actor = 'botroom',
  }: ComputerAuditEntry) {
    this.db
      .prepare(
        'INSERT INTO computer_audit(created,event,workerId,workerName,botId,chatId,jobId,command,decision,reason,exitCode,actor) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      )
      .run(
        this.now(),
        event,
        workerId,
        workerName,
        botId,
        chatId,
        jobId,
        command === null ? null : String(command).slice(0, 2000),
        decision,
        String(reason).slice(0, 600),
        Number.isInteger(exitCode) ? exitCode : null,
        actor,
      );
  }
  recordOnce(entry: ComputerAuditEntry & { jobId: string | null }) {
    if (
      this.db
        .prepare(
          "SELECT 1 FROM computer_audit WHERE jobId=? AND event=? AND decision=? AND COALESCE(command,'')=COALESCE(?,'')",
        )
        .get(entry.jobId, entry.event, entry.decision, entry.command ?? null)
    )
      return;
    this.record(entry);
  }
  decided(jobId: string, decisions: string[]) {
    return decisions.some((decision) =>
      this.db
        .prepare('SELECT 1 FROM computer_audit WHERE jobId=? AND decision=?')
        .get(jobId, decision),
    );
  }
  audit(account: string, limit = 100) {
    const mine = new Set(
      (this.db.prepare('SELECT id FROM execution_workers').all() as { id: string }[])
        .map((row) => row.id)
        .filter((id) => this.account(id) === account),
    );
    return (
      this.db
        .prepare('SELECT * FROM computer_audit ORDER BY id DESC LIMIT 500')
        .all() as ComputerAuditRow[]
    )
      .filter((row) => row.workerId && mine.has(row.workerId))
      .slice(0, limit);
  }
}
