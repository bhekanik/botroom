import type { DatabaseSync } from 'node:sqlite';

export type ToolChangeRow = {
  id: number;
  workerId: string;
  account: string;
  before: string;
  after: string;
  actor: string;
  created: number;
};
type ToolWorker = {
  id: string;
  name: string;
  revoked?: unknown;
  account: string;
  capabilities: string[];
  inventory?: { capabilities?: string[] } | null;
};
type ToolExecution = {
  workers(): ToolWorker[];
  tick(): void;
  access: {
    record(entry: {
      event: string;
      workerId: string;
      workerName: string;
      command: string;
      decision: string;
      reason: string;
      actor: string;
    }): void;
  };
};
export type ComputerToolList = { offered: string[]; on: string[]; revision: number };
export type ComputerToolsView = { id: string; tools: ComputerToolList };
export type ToolChangeResult =
  | { changed: false; worker: ComputerToolsView | null }
  | {
      changed: true;
      id: number;
      before: string[];
      after: string[];
      worker: ComputerToolsView | null;
    };
type ToolCommandFacts = {
  set: { revision: number; expectedRevision: unknown };
  undo: { row: ToolChangeRow | undefined; revision: number };
};
type ToolCommand = keyof ToolCommandFacts;
type ToolCommandRule<Facts> = {
  reason: string;
  status: number;
  message: string;
  refuses: (facts: Facts) => boolean;
};
type ToolCommandError = Error & { status: number; reason: string };
type ToolSetInput =
  | { workerId?: unknown; tools?: unknown; expectedRevision?: unknown }
  | null
  | undefined;
type ToolUndoInput = { workerId?: unknown; id: number } | null | undefined;

const PERSONAL_WORKSPACE = 'workspace:personal';
const personalTools = new Set(['ms-todo']);
const TOOL = /^tool:([a-zA-Z0-9_.-]{1,120})$/;
const toolNames = (capabilities: readonly string[] | null | undefined) =>
  [
    ...new Set((capabilities || []).map((c) => TOOL.exec(c)?.[1]).filter(Boolean)),
  ].sort() as string[];

export const TOOL_COMMAND_RULES: {
  readonly [Command in ToolCommand]: readonly ToolCommandRule<ToolCommandFacts[Command]>[];
} = Object.freeze({
  set: Object.freeze([
    {
      reason: 'stale_revision',
      status: 409,
      message: 'This computer’s tools changed since you opened them. Look again and retry.',
      refuses: ({ revision, expectedRevision }: ToolCommandFacts['set']) =>
        revision !== expectedRevision,
    },
  ]),
  undo: Object.freeze([
    {
      reason: 'unrecorded_change',
      status: 404,
      message: 'That change isn’t on record.',
      refuses: ({ row }: ToolCommandFacts['undo']) => !row,
    },
    {
      reason: 'superseded_change',
      status: 409,
      message: 'A newer change exists; undo skipped.',
      refuses: ({ row, revision }: ToolCommandFacts['undo']) =>
        revision !== (row as ToolChangeRow).id,
    },
  ]),
});

function toolCommandRefusal<Command extends ToolCommand>(
  command: Command,
  facts: ToolCommandFacts[Command],
): ToolCommandError | null {
  const rule = TOOL_COMMAND_RULES[command].find((candidate) => candidate.refuses(facts));
  return rule
    ? Object.assign(new Error(rule.message), { status: rule.status, reason: rule.reason })
    : null;
}

export class ComputerTools {
  declare db: DatabaseSync;
  declare execution: ToolExecution;
  declare now: () => number;

  constructor(
    db: DatabaseSync,
    execution: ToolExecution,
    { now = Date.now }: { now?: () => number } = {},
  ) {
    this.db = db;
    this.execution = execution;
    this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS computer_tool_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, workerId TEXT NOT NULL, account TEXT NOT NULL,
      before TEXT NOT NULL, after TEXT NOT NULL, actor TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS computer_tool_changes_worker ON computer_tool_changes(workerId, id);`);
    if (
      !db
        .prepare('PRAGMA table_info(computer_tool_changes)')
        .all()
        .some((row) => row.name === 'managedPersonal')
    )
      db.exec(
        'ALTER TABLE computer_tool_changes ADD COLUMN managedPersonal INTEGER NOT NULL DEFAULT 0',
      );
  }

  private managedPersonal(workerId: string, beforeId?: number) {
    return (
      this.db
        .prepare(
          'SELECT managedPersonal FROM computer_tool_changes WHERE workerId=? AND (? IS NULL OR id<?) ORDER BY id DESC LIMIT 1',
        )
        .get(workerId, beforeId ?? null, beforeId ?? null)?.managedPersonal === 1
    );
  }

  revision(workerId: string): number {
    return (
      (
        this.db
          .prepare('SELECT MAX(id) AS id FROM computer_tool_changes WHERE workerId=?')
          .get(workerId) as { id: number | null } | undefined
      )?.id ?? 0
    );
  }

  of(worker: ToolWorker): ComputerToolList {
    const offered = toolNames([...(worker.inventory?.capabilities || []), ...worker.capabilities]);
    return { offered, on: toolNames(worker.capabilities), revision: this.revision(worker.id) };
  }

  owned(account: string, workerId: string): ToolWorker {
    const worker = this.execution.workers().find((w) => w.id === workerId);
    if (!worker || worker.revoked || worker.account !== account)
      throw Object.assign(new Error('Computer not found or revoked.'), { status: 404 });
    return worker;
  }

  set(account: string, input: ToolSetInput): ToolChangeResult {
    if (
      !input ||
      typeof input !== 'object' ||
      Object.keys(input).some((key) => !['workerId', 'tools', 'expectedRevision'].includes(key))
    )
      throw new Error('Send {workerId, tools, expectedRevision}.');
    const { workerId, tools, expectedRevision } = input;
    if (
      typeof workerId !== 'string' ||
      !Array.isArray(tools) ||
      tools.length > 100 ||
      tools.some((t) => typeof t !== 'string') ||
      !Number.isSafeInteger(expectedRevision)
    )
      throw new Error('Send {workerId, tools, expectedRevision}.');
    const worker = this.owned(account, workerId);
    const current = this.of(worker);
    const stale = toolCommandRefusal('set', { revision: current.revision, expectedRevision });
    if (stale) throw stale;
    const wanted: string[] = [...new Set(tools)].sort();
    const unknown = wanted.filter((t) => !current.offered.includes(t));
    if (unknown.length)
      throw new Error(
        `${worker.name} doesn’t offer ${unknown.join(', ')}. Only tools it detected or was paired with can be turned on.`,
      );
    return this.apply(account, worker, current.on, wanted, 'owner');
  }

  undo(account: string, input: ToolUndoInput): ToolChangeResult {
    if (
      !input ||
      typeof input !== 'object' ||
      typeof input.workerId !== 'string' ||
      !Number.isSafeInteger(input.id)
    )
      throw new Error('Send {workerId, id}.');
    const worker = this.owned(account, input.workerId);
    const row = this.db
      .prepare('SELECT * FROM computer_tool_changes WHERE id=? AND workerId=?')
      .get(input.id, worker.id) as ToolChangeRow | undefined;
    const refused = toolCommandRefusal('undo', { row, revision: this.revision(worker.id) });
    if (refused) throw refused;
    return this.apply(
      account,
      worker,
      this.of(worker).on,
      JSON.parse((row as ToolChangeRow).before) as string[],
      'undo',
      this.managedPersonal(worker.id, input.id),
    );
  }

  apply(
    account: string,
    worker: ToolWorker,
    before: string[],
    after: string[],
    actor: 'owner' | 'undo',
    restorePersonal?: boolean,
  ): ToolChangeResult {
    const managed = this.managedPersonal(worker.id);
    const needsPersonal = after.some((tool) => personalTools.has(tool));
    const hasPersonal = worker.capabilities.includes(PERSONAL_WORKSPACE);
    const managePersonal =
      restorePersonal ??
      (needsPersonal &&
        (managed ||
          (!hasPersonal && worker.inventory?.capabilities?.includes(PERSONAL_WORKSPACE) === true)));
    if (JSON.stringify(before) === JSON.stringify(after) && managed === managePersonal)
      return { changed: false, worker: this.view(worker.id) };
    const removed = before.filter((t) => !after.includes(t)),
      added = after.filter((t) => !before.includes(t));
    const kept = worker.capabilities.filter((c) => {
      if (c === PERSONAL_WORKSPACE && managed && !managePersonal) return false;
      return !removed.some((tool) => c === `tool:${tool}` || c === `auth:${tool}`);
    });
    const capabilities = [
      ...new Set([
        ...kept,
        ...(managePersonal ? [PERSONAL_WORKSPACE] : []),
        ...added.flatMap((t) => [`tool:${t}`, `auth:${t}`]),
      ]),
    ];
    let id: number;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('UPDATE execution_workers SET capabilities=? WHERE id=?')
        .run(JSON.stringify(capabilities), worker.id);
      id = Number(
        this.db
          .prepare(
            'INSERT INTO computer_tool_changes(workerId,account,before,after,actor,created,managedPersonal) VALUES (?,?,?,?,?,?,?)',
          )
          .run(
            worker.id,
            account,
            JSON.stringify(before),
            JSON.stringify(after),
            actor,
            this.now(),
            Number(managePersonal),
          ).lastInsertRowid,
      );
      this.execution.access.record({
        event: 'tools',
        workerId: worker.id,
        workerName: worker.name,
        command: [...added.map((t) => `+${t}`), ...removed.map((t) => `-${t}`)].join(' '),
        decision: actor === 'undo' ? 'tools_undone' : 'tools_changed',
        reason: `Tools on: ${after.join(', ') || 'none'}`,
        actor: account,
      });
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.execution.tick();
    return { changed: true, id, before, after, worker: this.view(worker.id) };
  }

  view(workerId: string): ComputerToolsView | null {
    const worker = this.execution.workers().find((w) => w.id === workerId);
    return worker ? { id: worker.id, tools: this.of(worker) } : null;
  }
}
