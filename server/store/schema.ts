import type { DatabaseSync } from 'node:sqlite';

export function createSchema(db: DatabaseSync): void {
  db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS bots (
        id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        instructions TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
        created TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY, botId TEXT NOT NULL, title TEXT NOT NULL,
        parentId TEXT, rootId TEXT NOT NULL, lineage TEXT NOT NULL,
        created TEXT NOT NULL
      );
      -- Hand-off rules join a delegated chat to its parent and look up a bot's children.
      CREATE INDEX IF NOT EXISTS chats_bot_parent ON chats(botId, parentId);
      CREATE TABLE IF NOT EXISTS activity (
        id INTEGER PRIMARY KEY, chatId TEXT, kind TEXT NOT NULL,
        text TEXT NOT NULL, created TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, chatId TEXT NOT NULL, requestId TEXT NOT NULL, rootRunId TEXT NOT NULL,
        deadline INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL,
        UNIQUE(chatId, requestId)
      );
      -- Partial: only running rows are ever swept, so the sweep costs nothing once nothing is running.
      CREATE INDEX IF NOT EXISTS runs_running_deadline ON runs(status, deadline) WHERE status='running';
      -- latestRun runs several times per chat per state read; without this each call sorts every run of the chat.
      CREATE INDEX IF NOT EXISTS runs_chat_created ON runs(chatId, created);
      CREATE TABLE IF NOT EXISTS run_tools (taskId TEXT PRIMARY KEY, rootRunId TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS run_retry_safe_tools (taskId TEXT PRIMARY KEY REFERENCES run_tools(taskId) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS run_offered_tools (runId TEXT PRIMARY KEY, chatId TEXT NOT NULL, tools TEXT NOT NULL);
      -- The same charge, kept for the slice (the run) it was made in. A beside-table, not a column, because the previous
      -- release inserts into run_tools positionally (D-012). The 50-call budget counts here (D-681).
      CREATE TABLE IF NOT EXISTS run_slice_tools (taskId TEXT PRIMARY KEY, runId TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS run_slice_tools_run ON run_slice_tools(runId);
      -- The number of a run within its root, 1 for the first: the blueprint's runs.slice (02). A beside-table, not a column on
      -- runs, because the previous release inserts into runs positionally (D-012). A run from before it has no row and is slice 1.
      CREATE TABLE IF NOT EXISTS run_slices (runId TEXT PRIMARY KEY, slice INTEGER NOT NULL);
      -- What a run's conversation model calls used (addRunUsage). A table beside runs, not columns in it, because the
      -- previous release inserts into runs positionally (D-012); a run that made no call has no row.
      CREATE TABLE IF NOT EXISTS run_usage (
        runId TEXT PRIMARY KEY, modelCalls INTEGER NOT NULL, inputTokens INTEGER NOT NULL, cacheReadTokens INTEGER NOT NULL,
        cacheWriteTokens INTEGER NOT NULL, outputTokens INTEGER NOT NULL, firstPromptTokens INTEGER NOT NULL
      );
      -- A request (root run) whose tools returned outside content: Drive, Calendar, web (D-UI-266).
      CREATE TABLE IF NOT EXISTS run_untrusted (rootRunId TEXT PRIMARY KEY);
      -- Standing text (a bot's heartbeat agenda, a work item's text, a note) that a run which read outside content wrote.
      CREATE TABLE IF NOT EXISTS standing_tainted(kind TEXT NOT NULL, id TEXT NOT NULL, markedAt INTEGER NOT NULL, PRIMARY KEY(kind, id));
      CREATE TRIGGER IF NOT EXISTS standing_tainted_bot_delete AFTER DELETE ON bots
        BEGIN DELETE FROM standing_tainted WHERE kind='agenda' AND id=OLD.id; END;
      CREATE TABLE IF NOT EXISTS run_labels (
        rootRunId TEXT PRIMARY KEY, integrity TEXT NOT NULL, confidentiality TEXT NOT NULL,
        sources TEXT NOT NULL, markedAt INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS run_labels_marked ON run_labels(markedAt);
      CREATE TABLE IF NOT EXISTS workspace_settings (id INTEGER PRIMARY KEY CHECK(id=1), timezone TEXT);
      CREATE TABLE IF NOT EXISTS preference_audit (id INTEGER PRIMARY KEY, setting TEXT NOT NULL, beforeValue TEXT NOT NULL, afterValue TEXT NOT NULL, actor TEXT NOT NULL, created INTEGER NOT NULL, batch INTEGER);
      -- A state read asks for each chat's latest revision of a setting; without this every ask scans the whole audit.
      CREATE INDEX IF NOT EXISTS preference_audit_setting ON preference_audit(setting, id);
      -- Faces live beside bots, not in them: releases before faces never read this table, so rollback needs no step.
      CREATE TABLE IF NOT EXISTS bot_faces (botId TEXT PRIMARY KEY, face TEXT NOT NULL, updated INTEGER NOT NULL);
      -- A renamed bot's former names (server/bots/bot-names.ts). Beside bots, not in it, for the same rollback reason as faces.
      CREATE TABLE IF NOT EXISTS bot_aliases (name TEXT NOT NULL COLLATE NOCASE PRIMARY KEY, botId TEXT NOT NULL, since INTEGER NOT NULL);
      -- One visible desk per bot and audience (docs/blueprint/06-the-conversation.md). The table is separate from
      -- chats so an older release can still insert positionally during a rollback.
      CREATE TABLE IF NOT EXISTS threads (
        chatId TEXT PRIMARY KEY, botId TEXT NOT NULL, kind TEXT NOT NULL,
        audience TEXT, createdAt INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS threads_desk_audience
        ON threads(botId, audience) WHERE kind='desk' AND audience IS NOT NULL;
      CREATE INDEX IF NOT EXISTS threads_kind_created ON threads(kind, createdAt);
      CREATE INDEX IF NOT EXISTS threads_bot_kind ON threads(botId, kind);
      -- The canonical append-only record. The Pi transcript is a view of it.
      CREATE TABLE IF NOT EXISTS journal_entries (
        id TEXT PRIMARY KEY, chatId TEXT NOT NULL, episodeId TEXT, seq INTEGER NOT NULL,
        kind TEXT NOT NULL, authorKind TEXT NOT NULL, authorId TEXT, audience TEXT,
        runId TEXT, helperRunId TEXT, workItemId TEXT, artifactId TEXT, piEntryId TEXT,
        payloadJson TEXT NOT NULL, hash TEXT NOT NULL, createdAt INTEGER NOT NULL,
        UNIQUE(chatId, seq)
      );
      CREATE INDEX IF NOT EXISTS journal_chat_seq ON journal_entries(chatId, seq);
      CREATE INDEX IF NOT EXISTS journal_chat_kind_seq ON journal_entries(chatId, kind, seq);
      CREATE INDEX IF NOT EXISTS journal_episode ON journal_entries(episodeId, seq);
      -- Derived and disposable: rebuilt from journal_entries on demand and at boot when its row count differs (docs/blueprint/10-memory.md "Recall").
      CREATE VIRTUAL TABLE IF NOT EXISTS journal_fts USING fts5(
        entry_id UNINDEXED, chat_id UNINDEXED, kind UNINDEXED, text,
        tokenize = 'unicode61 remove_diacritics 2');
      -- What the retention sweep leaves of a removed journal entry: the id a citation names, and nothing else (D-205, D-1057).
      CREATE TABLE IF NOT EXISTS journal_pruned (
        id TEXT PRIMARY KEY, chatId TEXT NOT NULL, prunedAt INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS journal_pruned_chat ON journal_pruned(chatId);
      -- A chapter is an entry range inside a desk, not another Pi conversation.
      CREATE TABLE IF NOT EXISTS episodes (
        id TEXT PRIMARY KEY, chatId TEXT NOT NULL, seq INTEGER NOT NULL, title TEXT NOT NULL,
        status TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, startEntryId TEXT NOT NULL,
        endEntryId TEXT, recap TEXT, openedAt INTEGER NOT NULL, closedAt INTEGER,
        revision INTEGER NOT NULL DEFAULT 1, UNIQUE(chatId, seq)
      );
      CREATE INDEX IF NOT EXISTS episodes_chat_status ON episodes(chatId, status, seq DESC);
      -- Tables of retired MVP paths (D-552): the desk switch, and the marker of the one-time retirement of earlier chats.
      -- The page-read count went with the page-read limit (D-680); per-reply/request search limits went with D-912.
      DROP TABLE IF EXISTS desk_settings; DROP TABLE IF EXISTS legacy_chats_retired; DROP TABLE IF EXISTS run_page_reads; DROP TABLE IF EXISTS web_search_limits;
      DROP TABLE IF EXISTS since_away_cursor; DROP TABLE IF EXISTS since_away_shown;
  `);
  if (
    !(db.prepare('PRAGMA table_info(preference_audit)').all() as { name: string }[]).some(
      (column) => column.name === 'batch',
    )
  )
    db.exec('ALTER TABLE preference_audit ADD COLUMN batch INTEGER');
  db.exec(
    'CREATE INDEX IF NOT EXISTS preference_audit_batch ON preference_audit(batch) WHERE batch IS NOT NULL',
  );
  db.prepare(`INSERT OR IGNORE INTO run_labels(rootRunId,integrity,confidentiality,sources,markedAt)
    SELECT u.rootRunId,'untrusted','private','[]',COALESCE((SELECT r.created FROM runs r WHERE r.id=u.rootRunId),?) FROM run_untrusted u`).run(
    Date.now(),
  );
}
