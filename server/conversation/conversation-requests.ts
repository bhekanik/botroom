import { createHash, randomUUID } from 'node:crypto';
import { required } from '../access/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { RunRow, Store } from '../store/index.ts';
import type { PiEntry, PiMessage } from './record/pi-entry.ts';
import { questionMetadata, type QuestionMetadata } from './question-metadata.ts';
import { QuestionResumptions } from './question-resumptions.ts';

export type ConversationRequestRow = {
  id: string;
  chatId: string;
  account: string;
  requestKey: string;
  fingerprint: string;
  runId: string;
  question: string;
  status: string;
  revision: number;
  sourceEntryId: string | null;
  answerRunId: string | null;
  lastTaskKey: string | null;
  lastResolution: string | null;
  created: number;
  updated: number;
  metadataJson: string;
};
type RequestRun = Pick<RunRow, 'id' | 'chatId'>;
export type ConversationRequestResolution = {
  id: unknown;
  status: string;
  expectedRevision: number;
  answerQuote?: unknown;
  reason?: unknown;
};
export type ConversationRequestDeps = {
  privacy: {
    chatAudience(chatId: string): Set<string>;
    ownsBot(account: string, botId: string): boolean;
    isGroupChat(chatId: string): boolean;
  };
  policy: {
    decide(request: { action: string; resource: string }, bots: string[]): { decision: string };
  };
};

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const textOf = (message: PiMessage) =>
  (Array.isArray(message.content) ? message.content : [{ type: 'text', text: message.content }])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');

export class ConversationRequests {
  readonly resumptions: QuestionResumptions;
  advance: () => Promise<void> = async () => {};
  close: () => Promise<void> = async () => {};
  declare store: Pick<Store, 'db' | 'chat' | 'thread' | 'run'>;
  declare db: DatabaseSync;
  declare privacy: ConversationRequestDeps['privacy'];
  declare policy: ConversationRequestDeps['policy'];
  constructor(
    store: Pick<Store, 'db' | 'chat' | 'thread' | 'run'>,
    { privacy, policy }: ConversationRequestDeps,
  ) {
    this.store = store;
    this.db = store.db;
    this.privacy = privacy;
    this.policy = policy;
    this.db.exec(`CREATE TABLE IF NOT EXISTS conversation_requests (
      id TEXT PRIMARY KEY, chatId TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, account TEXT NOT NULL,
      requestKey TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL, runId TEXT NOT NULL, question TEXT NOT NULL,
      status TEXT NOT NULL, revision INTEGER NOT NULL, sourceEntryId TEXT, answerRunId TEXT,
      lastTaskKey TEXT, lastResolution TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS conversation_requests_chat ON conversation_requests(chatId,account,created)`);
    if (
      !(
        this.db.prepare('PRAGMA table_info(conversation_requests)').all() as Array<{ name: string }>
      ).some((column) => column.name === 'metadataJson')
    ) {
      this.db.exec(
        "ALTER TABLE conversation_requests ADD COLUMN metadataJson TEXT NOT NULL DEFAULT '{}'",
      );
    }
    this.resumptions = new QuestionResumptions(this.db);
  }
  canTrack(chatId: string, account: string | null | undefined): boolean {
    const chat = this.store.chat(chatId),
      audience = this.privacy.chatAudience(chatId);
    return (
      !!account &&
      this.privacy.ownsBot(account, chat.botId) &&
      audience.size === 1 &&
      audience.has(account) &&
      !this.privacy.isGroupChat(chatId) &&
      (this.store.thread(chatId) ? this.store.thread(chatId)!.kind === 'desk' : !chat.parentId) &&
      this.policy.decide({ action: 'inspect', resource: 'user_requests' }, [
        ...chat.lineage,
        chat.botId,
      ]).decision === 'allow'
    );
  }
  authorize(
    chatId: string,
    account: string | null | undefined,
    run: RequestRun | null | undefined,
  ): asserts run is RequestRun {
    if (!this.canTrack(chatId, account))
      throw new Error(
        'Record conversational questions in your own private conversation with request inspection allowed.',
      );
    const current = this.store.run(chatId);
    if (
      !run ||
      !current ||
      run.id !== current.id ||
      run.chatId !== chatId ||
      current.status !== 'running' ||
      current.deadline <= Date.now()
    )
      throw new Error('A current conversation turn is required.');
  }
  ask(
    question: unknown,
    chatId: string,
    taskId: unknown,
    run: RequestRun | null | undefined,
    account: string,
    metadata: QuestionMetadata = {},
  ): ConversationRequestRow {
    this.authorize(chatId, account, run);
    const title = required(question, 'Question', 500),
      requestKey = `${chatId}:${required(taskId, 'Tool task', 200)}`;
    const metadataJson = JSON.stringify(questionMetadata(metadata));
    const fingerprint = hash(
      metadataJson === '{}' ? [title, run.id, account] : [title, run.id, account, metadataJson],
    );
    const prior = this.db
      .prepare('SELECT * FROM conversation_requests WHERE requestKey=?')
      .get(requestKey) as ConversationRequestRow | undefined;
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new Error('A recorded question cannot change on replay.');
      return prior;
    }
    const id = randomUUID(),
      now = Date.now();
    this.db
      .prepare(`INSERT INTO conversation_requests(id,chatId,account,requestKey,fingerprint,runId,question,status,revision,created,updated,metadataJson)
      VALUES (?,?,?,?,?,?,?,'draft',0,?,?,?)`)
      .run(id, chatId, account, requestKey, fingerprint, run.id, title, now, now, metadataJson);
    return this.db
      .prepare('SELECT * FROM conversation_requests WHERE id=?')
      .get(id) as ConversationRequestRow;
  }
  bindRun(chatId: string, run: Pick<RunRow, 'id'>, entries: readonly PiEntry[], settled = true) {
    const rows = this.db
      .prepare("SELECT * FROM conversation_requests WHERE chatId=? AND runId=? AND status='draft'")
      .all(chatId, run.id) as ConversationRequestRow[];
    if (!rows.length) return;
    const start = entries.findLastIndex(
      (entry) => entry.kind === 'botroom.input' && entry.data?.runId === run.id,
    );
    if (start < 0) return;
    const next = entries.findIndex(
      (entry, index) => index > start && entry.kind === 'botroom.input',
    );
    const turn = entries.slice(start + 1, next < 0 ? undefined : next);
    for (const row of rows) {
      const source =
        this.canTrack(chatId, row.account) &&
        turn.find((entry) =>
          (entry.model ?? []).some(
            (message) =>
              message.role === 'toolResult' &&
              message.toolName === 'ask_user' &&
              !message.isError &&
              textOf(message).includes(JSON.stringify(`conversation-${row.id}`)) &&
              textOf(message).includes('"ask_in_reply"'),
          ),
        );
      if (!source) {
        if (!settled) continue;
        this.db
          .prepare(
            "UPDATE conversation_requests SET status='not_asked',revision=1,updated=? WHERE id=? AND status='draft'",
          )
          .run(Date.now(), row.id);
        continue;
      }
      this.db
        .prepare(
          "UPDATE conversation_requests SET status='pending',revision=1,sourceEntryId=?,updated=? WHERE id=? AND status='draft'",
        )
        .run(String(source.id), Date.now(), row.id);
    }
  }
  cancelChat(chatId: string) {
    this.db
      .prepare(`UPDATE conversation_requests SET status=CASE WHEN status='draft' THEN 'not_asked' ELSE 'withdrawn' END,
      revision=revision+1,updated=? WHERE chatId=? AND status IN ('draft','pending')`)
      .run(Date.now(), chatId);
  }
  dismiss(
    chatId: string,
    account: string,
    requestId: string,
  ): { id: string; status: string; dismissed: boolean } {
    const id = required(requestId, 'Request', 200).replace(/^conversation-/, '');
    const row = this.db
      .prepare('SELECT * FROM conversation_requests WHERE id=? AND chatId=? AND account=?')
      .get(id, chatId, account) as ConversationRequestRow | undefined;
    if (!row || ['draft', 'not_asked'].includes(row.status))
      throw new Error('That question is not in this conversation.');
    if (row.status !== 'pending') return { id: row.id, status: row.status, dismissed: false };
    const updated = Date.now();
    this.db
      .prepare(
        "UPDATE conversation_requests SET status='withdrawn',revision=revision+1,lastResolution='dismissed_by_person',updated=? WHERE id=? AND status='pending'",
      )
      .run(updated, row.id);
    return { id: row.id, status: 'withdrawn', dismissed: true };
  }
  expire(maxAgeDays = 7): number {
    const at = Date.now(),
      cutoff = at - maxAgeDays * 86_400_000;
    const result = this.db
      .prepare(
        "UPDATE conversation_requests SET status='withdrawn',revision=revision+1,lastResolution='expired',updated=? WHERE status='pending' AND updated<=?",
      )
      .run(at, cutoff);
    return Number(result.changes);
  }
  resolve(
    input: ConversationRequestResolution,
    chatId: string,
    taskId: unknown,
    run: RequestRun | null | undefined,
    account: string,
    currentInput: unknown,
  ): ConversationRequestRow {
    this.authorize(chatId, account, run);
    const id = required(input.id, 'Request', 200).replace(/^conversation-/, '');
    const row = this.db
      .prepare('SELECT * FROM conversation_requests WHERE id=? AND chatId=? AND account=?')
      .get(id, chatId, account) as ConversationRequestRow | undefined;
    if (!row || ['draft', 'not_asked'].includes(row.status))
      throw new Error('Read a recorded question in this conversation first.');
    if (!['answered', 'withdrawn', 'pending'].includes(input.status))
      throw new Error('Choose answered, withdrawn or pending.');
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1)
      throw new Error('Read the request and use its current revision.');
    const quote =
      input.status === 'withdrawn'
        ? null
        : required(input.answerQuote, 'Exact words from the current answer', 2000);
    const normalizeQuote = (value: string) =>
      value
        .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
        .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    if (
      quote &&
      (typeof currentInput !== 'string' ||
        (!currentInput.includes(quote) &&
          !normalizeQuote(currentInput).includes(normalizeQuote(quote))))
    )
      throw new Error('Quote exact words from the person’s current message.');
    const reason =
      input.status === 'withdrawn'
        ? required(input.reason, 'Why the question is no longer needed', 500)
        : null;
    const fingerprint = hash([id, input.status, input.expectedRevision, quote, reason, run.id]);
    const key = required(taskId, 'Tool task', 200);
    if (row.lastTaskKey === key) {
      if (row.lastResolution !== fingerprint)
        throw new Error('A request update cannot change on replay.');
      return row;
    }
    if (row.revision !== input.expectedRevision)
      throw new Error('This request changed. Read it again before updating it.');
    if (row.status === 'answered' && input.status === 'answered') {
      this.db
        .prepare(
          'UPDATE conversation_requests SET lastTaskKey=?,lastResolution=? WHERE id=? AND revision=?',
        )
        .run(key, fingerprint, row.id, row.revision);
      return { ...row, lastTaskKey: key, lastResolution: fingerprint };
    }
    if (row.status === 'withdrawn' && input.status === 'answered')
      throw new Error('Reopen a withdrawn question before recording an answer.');
    this.db.exec('SAVEPOINT resolve_question');
    try {
      const updated = Date.now();
      const changed = this.db
        .prepare(
          `UPDATE conversation_requests SET status=?,revision=revision+1,answerRunId=?,lastTaskKey=?,lastResolution=?,updated=? WHERE id=? AND revision=?`,
        )
        .run(
          input.status,
          input.status === 'answered' ? run.id : null,
          key,
          fingerprint,
          updated,
          id,
          row.revision,
        );
      if (changed.changes !== 1)
        throw new Error('This request changed before its answer was saved.');
      const resolved: ConversationRequestRow = {
        ...row,
        status: input.status,
        revision: row.revision + 1,
        answerRunId: input.status === 'answered' ? run.id : null,
        lastTaskKey: key,
        lastResolution: fingerprint,
        updated,
      };
      this.resumptions.resolved(resolved, run.id, quote);
      this.db.exec('RELEASE resolve_question');
      return resolved;
    } catch (error) {
      this.db.exec('ROLLBACK TO resolve_question');
      this.db.exec('RELEASE resolve_question');
      throw error;
    }
  }
}
