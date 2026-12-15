import { randomUUID } from 'node:crypto';
import { ensureDeliveryReceipts, writeDeliveryReceipt } from './delivery-receipts.ts';
import { initializeDelegatedRuns } from './delegated-run-schema.ts';
import { blockHelper, stallHelper, traceHelper } from './helper-block.ts';
import { initializeHelperRuns } from './helper-run-schema.ts';
import { HELPER_LIMITS, OVERFLOW_FILE, helperReportFile } from '../tools/index.ts';
import {
  InvalidReport,
  helperReport,
  heldTools,
  fitReport,
  reportFits,
  reasonOf,
} from './helper-reports.ts';
import type { HelperEnvelope } from './helper-reports.ts';
import { DELIVERY_KEY_SQL, HELPER_MODES, deliveryKeyOf } from './helper-run-records.ts';
import { resumeHelper, roundOf } from './helper-rounds.ts';
import type { ResumedAuthority } from './helper-rounds.ts';
import type {
  HelperModel,
  HelperMode,
  HelperStart,
  HelperRunStatus,
  HelperRunRow,
  TrailStep,
  UndeliveredHelperRow,
} from './helper-run-records.ts';
import type { DatabaseSync } from 'node:sqlite';
import {
  CHILD_RUNS_OF_ROOT,
  DelegationBackstopError,
  MAX_CHILD_RUNS_PER_ROOT,
} from './delegated-run-records.ts';
import type { DelegatedAuthority } from './delegated-run-records.ts';
import type { DeliveryEnding } from './delivery-reasons.ts';
import type { Clock } from './units.ts';
import type { ItemExecutions } from './item-executions.ts';

export { HELPER_MODES } from './helper-run-records.ts';
export type {
  HelperMode,
  HelperModel,
  HelperStart,
  TrailStep,
  HelperRunStatus,
  HelperRunRow,
  UndeliveredHelperRow,
} from './helper-run-records.ts';
export { assertReportTypes, helperReport, fitReport } from './helper-reports.ts';
export { helperResultMessage, helperSteer } from './helper-context.ts';
export type {
  HelperReportStatus,
  HelperFinding,
  HelperArtifact,
  HelperProposal,
  HelperReport,
  HelperEnvelope,
} from './helper-reports.ts';
type HelperEnd = { status: HelperRunStatus; errorCode: string | null };
type HelperFiles = {
  artifacts(chatId: string): { id: unknown }[];
  putReportFile(
    key: string,
    name: string,
    content: string,
  ): { id: string; name: string; bytes: number };
  removeReportFile(key: string): void;
};
export type HelperProposalSink = (
  owner: { botId: string; account: string; askingChatId: string },
  proposals: { kind: string; change: string; source: string }[],
) => void;
type HelperStore = {
  db: DatabaseSync;
  chat(id: string): { id: string; botId: string };
  thread(chatId: string): { kind: string } | null;
};

const SILENT_END: Readonly<Record<string, HelperEnd>> = Object.freeze({
  cancelled: { status: 'stopped', errorCode: null },
  interrupted: { status: 'failed', errorCode: 'crash' },
  unsent: { status: 'failed', errorCode: 'crash' },
  refused: { status: 'failed', errorCode: null },
});
const NO_REPORT: Readonly<HelperEnd> = Object.freeze({ status: 'no_report', errorCode: null });

export const MAX_PARALLEL_TEAMMATES = 4;
export const PARALLEL_TOOLS = Object.freeze(
  new Set([
    'message_bot',
    'web_search',
    'job_search',
    'drive_search',
    'calendar_read',
    'sheet_read',
    'list_secrets',
    'list_bots',
    'list_models',
    'app_status',
    'user_requests',
    'computer_inventory',
    'job_status',
    'knowledge_search',
    'journal_search',
    'journal_read',
    'result_read',
    'knowledge_read',
    'knowledge_source',
    'skill_load',
    'skill_file',
    'datetime',
    'calculate',
    'convert_currency',
    'weather',
    'work_catalog',
  ]),
);
export const isParallelTool = (name: string) => PARALLEL_TOOLS.has(name);
export const teammateSlotKey = (chat: { rootId: string; lineage: string[] }) =>
  `${chat.rootId}\u0000${chat.lineage.length}`;

const SCHEMA_FAILURE: Readonly<HelperEnvelope> = Object.freeze({
  status: 'failed',
  reason: 'schema',
  summary: 'The helper returned a report Botroom could not read, so nothing from it was used.',
  findings: [],
  limitations: [],
  artifacts: [],
  proposals: [],
  nextAction: null,
});

export class Helpers {
  itemExecutions?: ItemExecutions;
  declare store: HelperStore;
  declare db: DatabaseSync;
  declare now: Clock;
  declare execution: HelperFiles | undefined;
  declare proposals: HelperProposalSink | undefined;
  constructor(
    store: HelperStore,
    {
      now = Date.now,
      execution,
      proposals,
    }: { now?: Clock; execution?: HelperFiles; proposals?: HelperProposalSink } = {},
  ) {
    this.store = store;
    this.db = store.db;
    this.now = now;
    this.execution = execution;
    this.proposals = proposals;
    initializeDelegatedRuns(this.db);
    initializeHelperRuns(this.db);
    ensureDeliveryReceipts(this.db);
  }

  open({
    childChatId,
    deskChatId,
    parentRunId,
    rootRunId,
    goal,
    requester,
    mode = 'inline',
    authority = null,
    model = null,
    startedBy = 'bot',
  }: {
    childChatId: string;
    deskChatId: string;
    parentRunId: string;
    rootRunId: string;
    goal: string;
    requester: string;
    mode?: HelperMode;
    authority?: DelegatedAuthority | null;
    model?: HelperModel | null;
    startedBy?: HelperStart;
  }): string {
    this.itemExecutions?.assert(this.itemExecutions.forRun(parentRunId));
    if (!HELPER_MODES.includes(mode)) throw new Error(`Unknown helper mode: ${mode}.`);
    const at = this.now();
    this.db
      .prepare(`INSERT INTO helper_runs (id, deskChatId, childChatId, parentRunId, rootRunId, goal, toolsJson, authority, authorityJson, labelsJson, requester, mode, status, startedAt, createdAt, modelJson, startedBy)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'running',?,?,?,? WHERE ${CHILD_RUNS_OF_ROOT} < ? ON CONFLICT(childChatId) DO NOTHING`)
      .run(
        randomUUID(),
        deskChatId,
        childChatId,
        parentRunId,
        rootRunId,
        goal,
        authority ? JSON.stringify(Object.keys(authority.tools)) : null,
        authority?.authority ?? 'read',
        authority ? JSON.stringify(authority) : null,
        authority ? JSON.stringify(authority.labels) : null,
        requester,
        mode,
        at,
        at,
        model ? JSON.stringify(model) : null,
        startedBy,
        rootRunId,
        rootRunId,
        MAX_CHILD_RUNS_PER_ROOT,
      );
    const row = this.db
      .prepare('SELECT id FROM helper_runs WHERE childChatId=?')
      .get(childChatId) as { id: string } | undefined;
    if (!row) throw new DelegationBackstopError();
    return row.id;
  }

  hasRoom(rootRunId: string): boolean {
    const { n } = this.db
      .prepare(`SELECT ${CHILD_RUNS_OF_ROOT} AS n`)
      .get(rootRunId, rootRunId) as { n: number };
    return n < MAX_CHILD_RUNS_PER_ROOT;
  }

  authorityFor(childChatId: string): string | null {
    return (
      (
        this.db
          .prepare('SELECT authorityJson FROM helper_runs WHERE childChatId=?')
          .get(childChatId) as Pick<HelperRunRow, 'authorityJson'> | undefined
      )?.authorityJson ?? null
    );
  }

  continueInBackground(childChatId: string): void {
    this.db
      .prepare(
        "UPDATE helper_runs SET mode='background' WHERE childChatId=? AND status='running' AND mode<>'work_held'",
      )
      .run(childChatId);
  }

  settle(childChatId: string, runStatus: string): void {
    const end = SILENT_END[runStatus] ?? NO_REPORT;
    this.db
      .prepare(
        "UPDATE helper_runs SET status=?, errorCode=?, endedAt=? WHERE childChatId=? AND status='running'",
      )
      .run(end.status, end.errorCode, this.now(), childChatId);
  }

  running(): string[] {
    return (
      this.db.prepare("SELECT childChatId FROM helper_runs WHERE status='running'").all() as Pick<
        HelperRunRow,
        'childChatId'
      >[]
    ).map((row) => row.childChatId);
  }

  runningFor(askingChatId: string, rootRunId: string): string[] {
    return (
      this.db
        .prepare(`SELECT h.childChatId FROM helper_runs h JOIN runs r ON r.id=h.parentRunId
      WHERE h.rootRunId=? AND r.chatId=? AND h.status='running' ORDER BY h.createdAt, h.rowid`)
        .all(rootRunId, askingChatId) as Pick<HelperRunRow, 'childChatId'>[]
    ).map((row) => row.childChatId);
  }
  waitingFor(
    askingChatId: string,
    rootRunId: string,
    receivingRunId: string | null = null,
  ): boolean {
    return !!this.db
      .prepare(`SELECT 1 FROM helper_runs h JOIN runs r ON r.id=h.parentRunId
      WHERE h.rootRunId=? AND r.chatId=?
      AND (h.status='running' OR (h.mode='background' AND h.status<>'stopped'
        AND NOT EXISTS (SELECT 1 FROM delivery_receipts d WHERE d.source='helper' AND d.sourceId=${DELIVERY_KEY_SQL})))
      AND NOT EXISTS (SELECT 1 FROM runs receiving WHERE receiving.id=? AND receiving.requestId=${DELIVERY_KEY_SQL}) LIMIT 1`)
      .get(rootRunId, askingChatId, receivingRunId);
  }

  static deliveryKey(rowId: string, round = 0): string {
    return deliveryKeyOf(rowId, round);
  }

  resume(rowId: string, next: ResumedAuthority): boolean {
    return resumeHelper(this.db, rowId, next);
  }

  receipt(
    rowId: string,
    {
      chatId = null,
      targetEntryId = null,
      result = null,
      failure = null,
      error = null,
    }: { chatId?: string | null; targetEntryId?: string | null } & DeliveryEnding,
  ): void {
    if (this.db.prepare("SELECT 1 FROM helper_runs WHERE id=? AND mode='work_held'").get(rowId))
      return;
    writeDeliveryReceipt(this.db, {
      source: 'helper',
      sourceId: Helpers.deliveryKey(rowId, roundOf(this.db, rowId)),
      chatId,
      targetEntryId,
      result,
      failure,
      error,
      now: this.now(),
    });
  }

  dropUndelivered(askingChatId: string, rootRunId: string): void {
    for (const { id } of this.db
      .prepare(
        `SELECT h.id FROM helper_runs h JOIN runs r ON r.id=h.parentRunId WHERE h.rootRunId=? AND r.chatId=?`,
      )
      .all(rootRunId, askingChatId) as Pick<HelperRunRow, 'id'>[]) {
      this.receipt(id, { chatId: askingChatId, failure: 'stopped' });
    }
  }

  undelivered(): UndeliveredHelperRow[] {
    return this.db
      .prepare(`SELECT h.*, r.chatId AS askingChatId FROM helper_runs h JOIN runs r ON r.id=h.parentRunId
      WHERE h.mode='background' AND h.status NOT IN ('running','stopped')
      AND NOT EXISTS (SELECT 1 FROM delivery_receipts d WHERE d.source='helper' AND d.sourceId=${DELIVERY_KEY_SQL})
      ORDER BY h.endedAt, h.rowid`)
      .all() as UndeliveredHelperRow[];
  }
  deliverable(rowId: string): boolean {
    return !!this.db
      .prepare(
        "SELECT 1 FROM helper_runs h WHERE h.id=? AND h.mode<>'work_held' AND NOT EXISTS (SELECT 1 FROM delivery_receipts WHERE source='helper' AND sourceId=?)",
      )
      .get(rowId, Helpers.deliveryKey(rowId, roundOf(this.db, rowId)));
  }
  report(chatId: string, { runId, account }: { runId: string; account: string }, args: unknown) {
    const chat = this.store.chat(chatId);
    const run = this.db
      .prepare('SELECT status, errorCode, resultJson FROM helper_runs WHERE childChatId=?')
      .get(chat.id) as Pick<HelperRunRow, 'status' | 'errorCode' | 'resultJson'> | undefined;
    if (this.store.thread(chat.id)?.kind !== 'helper' || !run)
      throw new Error('helper_report is only for a bounded helper run.');
    if (run.status !== 'running' || run.resultJson)
      return {
        recorded: false,
        status: run.status,
        ...(run.errorCode ? { reason: run.errorCode } : {}),
        notice: 'This helper has already reported. The first report stands.',
      };
    const raw = JSON.stringify(args ?? null);
    let report = null;
    try {
      report = helperReport(args, {
        artifactKnown: (id) =>
          this.execution?.artifacts(chat.id).some((file) => file.id === id) ?? false,
        toolHeld: (name) => heldTools(this.authorityFor(chat.id)).has(name),
      });
    } catch (error) {
      if (!(error instanceof InvalidReport)) throw error;
    }
    const overflow = !!report && !reportFits(report);
    const own = !this.db.isTransaction;
    if (own) this.db.exec('BEGIN IMMEDIATE');
    try {
      let envelope: HelperEnvelope = SCHEMA_FAILURE;
      if (report)
        envelope = overflow
          ? fitReport(
              report,
              (this.execution as HelperFiles).putReportFile(
                helperReportFile(chat.id),
                OVERFLOW_FILE,
                raw,
              ),
            )
          : { ...report, ...reasonOf(report.status) };
      this.db
        .prepare('INSERT OR REPLACE INTO helper_reports VALUES (?,?,?,?,?,?,?,?)')
        .run(
          chat.id,
          runId,
          chat.botId,
          account,
          report ? envelope.summary : raw,
          JSON.stringify(report ? envelope.findings : []),
          JSON.stringify(report ? envelope.limitations : []),
          this.now(),
        );
      this.db
        .prepare(
          "UPDATE helper_runs SET status=?, resultJson=?, artifactIdsJson=?, errorCode=?, endedAt=? WHERE childChatId=? AND status='running'",
        )
        .run(
          envelope.status,
          JSON.stringify(envelope),
          JSON.stringify(envelope.artifacts.map((artifact) => artifact.artifactId)),
          envelope.reason ?? null,
          this.now(),
          chat.id,
        );
      const asking = this.db
        .prepare(
          'SELECT r.chatId FROM helper_runs h JOIN runs r ON r.id=h.parentRunId WHERE h.childChatId=?',
        )
        .get(chat.id) as { chatId: string } | undefined;
      if (report && asking && envelope.proposals.length)
        this.proposals?.(
          { botId: chat.botId, account, askingChatId: asking.chatId },
          envelope.proposals,
        );
      if (own) this.db.exec('COMMIT');
      return {
        recorded: true,
        status: envelope.status,
        ...(envelope.reason ? { reason: envelope.reason } : {}),
        notice: overflow
          ? 'Part of this report was too long and was stored as a file for the main bot.'
          : 'The main bot receives this report. Nothing else leaves this context.',
      };
    } catch (error) {
      if (own && this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  block(
    childChatId: string,
    input: { tool: string; destination?: string | null; reason?: string | null },
  ): boolean {
    return blockHelper(this.db, this.now(), childChatId, input);
  }

  stall(childChatId: string, input: { why: string; trail: readonly TrailStep[] }): boolean {
    return stallHelper(this.db, this.now(), childChatId, input);
  }

  trace(childChatId: string, trail: readonly TrailStep[]): void {
    traceHelper(this.db, childChatId, trail);
  }

  ended(childChatId: string): boolean {
    return (
      ((
        this.db.prepare('SELECT status FROM helper_runs WHERE childChatId=?').get(childChatId) as
          | Pick<HelperRunRow, 'status'>
          | undefined
      )?.status ?? 'running') !== 'running'
    );
  }

  steerable(childChatId: string, account: string): boolean {
    return !!this.db
      .prepare(
        "SELECT 1 FROM helper_runs WHERE childChatId=? AND requester=? AND status='running' AND mode<>'work_held'",
      )
      .get(childChatId, account);
  }

  closeUnreported(chatId: string): void {
    this.db
      .prepare(
        "UPDATE helper_runs SET status='no_report', endedAt=? WHERE childChatId=? AND status='running'",
      )
      .run(this.now(), chatId);
  }

  forChat(chatId: string): HelperEnvelope | null {
    const row = this.db
      .prepare('SELECT resultJson FROM helper_runs WHERE childChatId=?')
      .get(chatId) as Pick<HelperRunRow, 'resultJson'> | undefined;
    return row?.resultJson ? JSON.parse(row.resultJson) : null;
  }

  trim(): void {
    const before = this.now() - HELPER_LIMITS.keepMs;
    this.db.prepare('DELETE FROM helper_reports WHERE created<?').run(before);
    const old = this.db
      .prepare(`SELECT id, childChatId FROM helper_runs h WHERE status<>'running' AND createdAt<?
      AND NOT (mode='background' AND status<>'stopped' AND NOT EXISTS (SELECT 1 FROM delivery_receipts d WHERE d.source='helper' AND d.sourceId=${DELIVERY_KEY_SQL}))`)
      .all(before) as Pick<HelperRunRow, 'id' | 'childChatId'>[];
    for (const { id, childChatId } of old) {
      this.execution?.removeReportFile(helperReportFile(childChatId));
      this.db.prepare('DELETE FROM helper_runs WHERE childChatId=?').run(childChatId);
      this.db
        .prepare(
          "DELETE FROM delivery_receipts WHERE source='helper' AND (sourceId=? OR sourceId LIKE ?)",
        )
        .run(Helpers.deliveryKey(id), `${Helpers.deliveryKey(id)}-%`);
    }
  }
}
