import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { CLEAN_LABEL, accumulateLabels } from '../trust/index.ts';
import { journalText } from './journal-text.ts';
import { required } from '../access/index.ts';
import { runSliceTransitions, type RunSliceVerdict } from './run-slices.ts';
import { ReadScope } from './read-scope.ts';
import { createSchema } from './schema.ts';

import type {
  ActivityRow,
  BotInput,
  BotRow,
  ChatRow,
  EpisodeRow,
  JournalAnchorRow,
  JournalEntryRow,
  JournalMeta,
  JournalPayload,
  PreferenceAuditRow,
  PreferenceChange,
  PreferenceChangeOptions,
  RunLabels,
  RunRow,
  RunUsageRow,
  StoredChatRow,
  StoredJournalEntryRow,
  ThreadRow,
} from './rows.ts';

import {
  storeBots,
  storeFaces,
  storeFace,
  storeWriteFace,
  storeBot,
  storeAliases,
  storeNameProblem,
  storeAliasProblem,
  storeCreateBot,
} from './stored-bots.ts';

import {
  storePreferenceHistory,
  storeWorkspacePreferenceHistory,
  storeSetTimezone,
} from './stored-preferences.ts';

import {
  storeExpireRuns,
  storeRunById,
  storeRun,
  storeRunningRuns,
  storeLatestRun,
  storeReconcileRuns,
  storeBeginRun,
  storeReadmitUnsubmitted,
  storeAddRunUsage,
  storeRunUsage,
  storeFinishRun,
  storeFinishSlice,
  storeChargeTool,
  storeSliceNumber,
  storeSliceToolCalls,
  storeSlicesOf,
} from './stored-runs.ts';

import {
  storeJournalAppend,
  storeJournalAnchors,
  storeJournalReindex,
  storeJournalEntry,
  storeLastMessageLines,
  storeJournalList,
  storeEpisodeCurrent,
  storeEpisode,
  storeEpisodeList,
  storeEpisodeOpen,
  storeEpisodeRename,
  storeEpisodeClose,
} from './stored-journal.ts';

export {
  SLICE_MS,
  SLICE_TOOL_CALLS,
  TASK_CARD_WINDOW_MS,
  UNATTENDED_CARD_WINDOW_MS,
} from './store-limits.ts';
export { botName } from './stored-bot-name.ts';
export { runSliceTransitions };

export class Store {
  declare db: DatabaseSync;
  declare reads: ReadScope;
  declare onRunChange?: (chatId: string) => void;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    const compile = this.db.prepare.bind(this.db),
      prepared = new Map<string, StatementSync>();
    this.db.prepare = (sql) => {
      let statement = prepared.get(sql);
      if (!statement) {
        statement = compile(sql);
        if (prepared.size >= 512) prepared.delete(prepared.keys().next().value as string);
        prepared.set(sql, statement);
      }
      return statement;
    };
    this.reads = new ReadScope(this.db);
    createSchema(this.db);
  }
  bots(): BotRow[] {
    return storeBots(this);
  }
  faces(): Map<string, string> {
    return storeFaces(this);
  }
  face(botId: string): string | null {
    return storeFace(this, botId);
  }
  writeFace(botId: string, face: unknown): void {
    return storeWriteFace(this, botId, face);
  }
  settings() {
    return {
      timezone:
        (
          this.db.prepare('SELECT timezone FROM workspace_settings WHERE id=1').get() as
            | { timezone: string | null }
            | undefined
        )?.timezone || null,
    };
  }
  preferenceHistory(botId: string, chatId = '', extra: string[] = []): PreferenceAuditRow[] {
    return storePreferenceHistory(this, botId, chatId, extra);
  }
  workspacePreferenceHistory(): PreferenceAuditRow[] {
    return storeWorkspacePreferenceHistory(this);
  }
  changePreference<Value, State>(
    setting: string,
    value: Value,
    read: () => State,
    write: (value: Value) => void,
    { expectedRevision, actor = 'human' }: PreferenceChangeOptions = {},
  ): PreferenceChange<State> {
    const ownTransaction = !this.db.isTransaction;
    if (ownTransaction) this.db.exec('BEGIN IMMEDIATE');
    try {
      const revision =
        (
          this.db
            .prepare('SELECT id FROM preference_audit WHERE setting=? ORDER BY id DESC LIMIT 1')
            .get(setting) as { id: number } | undefined
        )?.id || 0;
      if (expectedRevision !== undefined && expectedRevision !== revision)
        throw new Error('Preference revision changed. Inspect again before saving.');
      const before = read();
      write(value);
      const after = read();
      const result = this.db
        .prepare(
          'INSERT INTO preference_audit(setting,beforeValue,afterValue,actor,created) VALUES (?,?,?,?,?)',
        )
        .run(setting, JSON.stringify(before), JSON.stringify(after), actor, Date.now());
      if (ownTransaction) this.db.exec('COMMIT');
      return {
        setting,
        before,
        after,
        revision: Number(result.lastInsertRowid),
        auditId: Number(result.lastInsertRowid),
      };
    } catch (error) {
      if (ownTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  setTimezone(value: unknown, options: PreferenceChangeOptions = {}) {
    return storeSetTimezone(this, value, options);
  }
  bot(id: string): BotRow {
    return storeBot(this, id);
  }
  aliases(): Map<string, string[]> {
    return storeAliases(this);
  }
  nameProblem(name: string, botId: string | null = null): string | null {
    return storeNameProblem(this, name, botId);
  }
  aliasProblem(name: string, botId: string | null = null): string | null {
    return storeAliasProblem(this, name, botId);
  }
  createBot(input: BotInput, face: unknown = null): BotRow {
    return storeCreateBot(this, input, face);
  }
  chats(): StoredChatRow[] {
    const read = () =>
      this.db.prepare('SELECT * FROM chats ORDER BY created DESC').all() as StoredChatRow[];
    return [...(this.reads.memo('chats', read) ?? read())];
  }
  chat(id: string): ChatRow {
    const read = () =>
      this.db.prepare('SELECT * FROM chats WHERE id = ?').get(id) as StoredChatRow | undefined;
    const chat = this.reads.memo(`chat:${id}`, () => ({ row: read() }))?.row ?? read();
    if (!chat) throw new Error('Chat not found.');
    return { ...chat, lineage: JSON.parse(chat.lineage) };
  }
  delegatedChat(parentId: string, botId: string): StoredChatRow | null {
    return (
      (this.db
        .prepare(
          'SELECT * FROM chats WHERE parentId=? AND botId=? ORDER BY created DESC, rowid DESC LIMIT 1',
        )
        .get(parentId, botId) as StoredChatRow | undefined) ?? null
    );
  }
  addChat(id: string, botId: string, title: unknown, parentId: string | null = null): ChatRow {
    const parent = parentId ? this.chat(parentId) : null;
    const lineage = parent ? [...parent.lineage, parent.botId] : [];
    if (lineage.includes(botId))
      throw new Error('Delegation cycle blocked. Return the result to the caller instead.');
    if (lineage.length > 3) throw new Error('Maximum delegation depth is 3.');
    this.db
      .prepare('INSERT INTO chats VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(
        id,
        botId,
        title === '' ? '' : required(title, 'Title', 160),
        parentId,
        parent?.rootId ?? id,
        JSON.stringify(lineage),
        new Date().toISOString(),
      );
    return this.chat(id);
  }
  expireRuns(now = Date.now()): void {
    return storeExpireRuns(this, now);
  }
  runById(id: string): RunRow | undefined {
    return storeRunById(this, id);
  }
  run(chatId: string): RunRow | undefined {
    return storeRun(this, chatId);
  }
  runningRuns(): RunRow[] {
    return storeRunningRuns(this);
  }
  latestRun(chatId: string): RunRow | undefined {
    return storeLatestRun(this, chatId);
  }
  reconcileRuns(activeChatIds: ReadonlySet<string>): void {
    return storeReconcileRuns(this, activeChatIds);
  }
  beginRun(
    chatId: string,
    requestId: string,
    parentRun: { rootRunId: string; deadline?: number | null } | null = null,
  ): RunRow {
    return storeBeginRun(this, chatId, requestId, parentRun);
  }
  readmitUnsubmitted(run: RunRow, deadline: number): RunRow {
    return storeReadmitUnsubmitted(this, run, deadline);
  }
  addRunUsage(
    runId: string,
    input1: {
      inputTokens?: number;
      outputTokens?: number;
      cacheRead?: number;
      cacheWrite?: number;
    },
  ): void {
    return storeAddRunUsage(this, runId, input1);
  }
  runUsage(runId: string | null | undefined): RunUsageRow | null {
    return storeRunUsage(this, runId);
  }
  finishRun(id: string, status: string): RunSliceVerdict {
    return storeFinishRun(this, id, status);
  }
  finishSlice(id: string): RunSliceVerdict {
    return storeFinishSlice(this, id);
  }
  chargeTool(chatId: string, taskId: string, input2: { retrySafe?: boolean } = {}): RunRow {
    return storeChargeTool(this, chatId, taskId, input2);
  }
  sliceNumber(runId: string): number {
    return storeSliceNumber(this, runId);
  }
  sliceToolCalls(runId: string): number {
    return storeSliceToolCalls(this, runId);
  }
  slicesOf(rootRunId: string): RunRow[] {
    return storeSlicesOf(this, rootRunId);
  }
  markUntrusted(rootRunId: string): void {
    this.db.prepare('INSERT OR IGNORE INTO run_untrusted VALUES (?)').run(rootRunId);
  }
  readUntrusted(rootRunId: unknown): boolean {
    return (
      typeof rootRunId === 'string' &&
      !!this.db.prepare('SELECT 1 FROM run_untrusted WHERE rootRunId=?').get(rootRunId)
    );
  }
  readLabels(rootRunId: unknown): RunLabels | null {
    const row =
      typeof rootRunId === 'string'
        ? (this.db
            .prepare('SELECT integrity,confidentiality,sources FROM run_labels WHERE rootRunId=?')
            .get(rootRunId) as
            | { integrity: string; confidentiality: string; sources: string }
            | undefined)
        : null;
    if (!row) return null;
    let sources: unknown;
    try {
      sources = JSON.parse(row.sources);
    } catch {
      sources = [];
    }
    return {
      integrity: row.integrity,
      confidentiality: row.confidentiality,
      sources: Array.isArray(sources) ? sources : [],
    };
  }
  markLabels(rootRunId: string, labels: Parameters<typeof accumulateLabels>[1]): RunLabels | null {
    return this.tx(() => {
      const at = Date.now(),
        next = accumulateLabels(this.readLabels(rootRunId), labels, at);
      this.db
        .prepare(`INSERT INTO run_labels(rootRunId,integrity,confidentiality,sources,markedAt) VALUES (?,?,?,?,?)
        ON CONFLICT(rootRunId) DO UPDATE SET integrity=excluded.integrity,confidentiality=excluded.confidentiality,sources=excluded.sources,markedAt=excluded.markedAt`)
        .run(rootRunId, next.integrity, next.confidentiality, JSON.stringify(next.sources), at);
      this.markUntrusted(rootRunId);
      return this.readLabels(rootRunId);
    });
  }
  requestLabels(rootRunId: unknown): RunLabels | null {
    if (typeof rootRunId !== 'string' || !rootRunId) return null;
    return (
      this.readLabels(rootRunId) ??
      (this.readUntrusted(rootRunId)
        ? { integrity: 'untrusted', confidentiality: 'private', sources: [] }
        : { ...CLEAN_LABEL, sources: [] })
    );
  }
  runLabels(runId: unknown): RunLabels | null {
    const root =
      typeof runId === 'string'
        ? (
            this.db.prepare('SELECT rootRunId FROM runs WHERE id=?').get(runId) as
              | { rootRunId: string }
              | undefined
          )?.rootRunId
        : null;
    return root ? this.readLabels(root) : null;
  }
  runReadOutside(runId: unknown): boolean {
    return (
      typeof runId === 'string' &&
      !!this.db
        .prepare(
          "SELECT 1 FROM runs JOIN run_labels l ON l.rootRunId=runs.rootRunId WHERE runs.id=? AND l.integrity='untrusted'",
        )
        .get(runId)
    );
  }
  log(chatId: string | null, kind: string, text: string): void {
    this.db
      .prepare('INSERT INTO activity(chatId, kind, text, created) VALUES (?, ?, ?, ?)')
      .run(chatId, kind, text.slice(0, 2000), new Date().toISOString());
  }
  activity(): ActivityRow[] {
    return this.db
      .prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 60')
      .all() as ActivityRow[];
  }
  tx<T>(fn: () => T): T {
    const own = !this.db.isTransaction;
    if (own) this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      if (own) this.db.exec('COMMIT');
      return value;
    } catch (error) {
      if (own) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  thread(chatId: unknown): ThreadRow | null {
    return typeof chatId === 'string'
      ? ((this.db.prepare('SELECT * FROM threads WHERE chatId=?').get(chatId) as
          | ThreadRow
          | undefined) ?? null)
      : null;
  }
  threadFor(botId: string, audience: string): ThreadRow | null {
    return (
      (this.db
        .prepare("SELECT * FROM threads WHERE botId=? AND audience=? AND kind='desk'")
        .get(botId, audience) as ThreadRow | undefined) ?? null
    );
  }
  setThread(
    chatId: string,
    botId: string,
    kind: string,
    audience: string | null = null,
  ): ThreadRow {
    required(chatId, 'Chat', 200);
    required(botId, 'Bot', 200);
    required(kind, 'Thread kind', 40);
    this.db
      .prepare(
        'INSERT INTO threads(chatId,botId,kind,audience,createdAt) VALUES (?,?,?,?,?) ON CONFLICT(chatId) DO UPDATE SET botId=excluded.botId,kind=excluded.kind,audience=excluded.audience',
      )
      .run(chatId, botId, kind, audience, Date.now());
    return this.thread(chatId)!;
  }
  deskFor(botId: string, audience: string): ChatRow | null {
    const thread = this.threadFor(botId, audience);
    return thread ? this.chat(thread.chatId) : null;
  }

  journalAppend(
    chatId: string,
    kind: string,
    payload: JournalPayload | null = {},
    meta: JournalMeta = {},
  ): JournalEntryRow {
    return storeJournalAppend(this, chatId, kind, payload, meta);
  }
  journalAnchors(
    chatId: string,
    input1: { runIds?: string[]; piEntryIds?: string[] } = {},
  ): JournalAnchorRow[] {
    return storeJournalAnchors(this, chatId, input1);
  }
  *journalIndexRows(): Generator<[id: string, chatId: string, kind: string, text: string]> {
    for (const row of this.db
      .prepare('SELECT id,chatId,kind,payloadJson FROM journal_entries ORDER BY chatId,seq')
      .iterate() as Iterable<
      Pick<StoredJournalEntryRow, 'id' | 'chatId' | 'kind' | 'payloadJson'>
    >) {
      let payload: unknown;
      try {
        payload = JSON.parse(row.payloadJson);
      } catch {
        continue;
      }
      const text = journalText(row.kind, payload);
      if (text) yield [row.id, row.chatId, row.kind, text];
    }
  }
  journalReindex(): { indexed: number } {
    return storeJournalReindex(this);
  }
  journalEntry(id: string): JournalEntryRow | null {
    return storeJournalEntry(this, id);
  }
  lastMessageLines(chatIds: string[], max = 120): Map<string, string | null> {
    return storeLastMessageLines(this, chatIds, max);
  }
  journalList(chatId: string, input1: { after?: number; limit?: number } = {}): JournalEntryRow[] {
    return storeJournalList(this, chatId, input1);
  }

  episodeCurrent(chatId: string): EpisodeRow | null {
    return storeEpisodeCurrent(this, chatId);
  }
  episode(chatId: string, id: string): EpisodeRow | null {
    return storeEpisode(this, chatId, id);
  }
  episodeList(chatId: string, limit = 20): EpisodeRow[] {
    return storeEpisodeList(this, chatId, limit);
  }
  episodeOpen(chatId: string, title = 'New chapter'): EpisodeRow {
    return storeEpisodeOpen(this, chatId, title);
  }
  episodeRename(chatId: string, id: string, title: string, expectedRevision: number): EpisodeRow {
    return storeEpisodeRename(this, chatId, id, title, expectedRevision);
  }
  episodeClose(
    chatId: string,
    id: string,
    expectedRevision: number,
    reason = 'closed',
  ): EpisodeRow {
    return storeEpisodeClose(this, chatId, id, expectedRevision, reason);
  }
  close(): void {
    this.db.close();
  }
}
