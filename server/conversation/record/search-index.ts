import type { DatabaseSync } from 'node:sqlite';
import type { RecordProjection, CountRow, SearchDeps } from './search-input.ts';
const exists = (db: DatabaseSync, table: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type IN ('table')").get(table);

const RECORD_COLUMNS = 'kind,ref,bot_id,account,chat_id,at,title,body';
const lines = (...parts: string[]) =>
  `trim(${parts.map((part) => `COALESCE(${part},'')`).join(`||char(10)||`)})`;
const RECORD_PROJECTIONS: readonly RecordProjection[] = Object.freeze([
  {
    tables: ['work_items'],
    kinds: ['work_item'],
    triggers: [{ table: 'work_items', key: 'id', match: 'w.id' }],
    select: `SELECT 'work_item', w.id, w.botId, w.account, w.chatId, w.updated, w.title, ${lines('w.doneWhen', 'w.nextAction', 'w.waitingOn', 'w.evidence')} FROM work_items w`,
  },
  {
    tables: ['constraints'],
    kinds: ['constraint', 'proposal'],
    triggers: [{ table: 'constraints', key: 'id', match: 'c.id' }],
    filter: "c.status IN ('active','pending')",
    select:
      "SELECT CASE c.status WHEN 'pending' THEN 'proposal' ELSE 'constraint' END, c.id, c.botId, c.account, NULL, c.updated, substr(c.text,1,120), c.text FROM constraints c",
  },
  {
    tables: ['skill_proposals'],
    kinds: ['proposal'],
    triggers: [{ table: 'skill_proposals', key: 'id', match: 'p.id' }],
    select: `SELECT 'proposal', p.id, p.botId, p.account, p.chatId, p.created, COALESCE(CASE WHEN json_valid(p.payload) THEN json_extract(p.payload,'$.name') END,'Skill proposal'),
      ${lines("CASE WHEN json_valid(p.payload) THEN json_extract(p.payload,'$.description') END", "CASE WHEN json_valid(p.payload) THEN json_extract(p.payload,'$.body') END")} FROM skill_proposals p`,
  },
  {
    tables: ['artifacts', 'execution_jobs'],
    kinds: ['artifact'],
    triggers: [{ table: 'artifacts', key: 'id', match: 'a.id', immutable: true }],
    select:
      "SELECT 'artifact', a.id, j.botId, COALESCE(j.requester,'owner'), j.chatId, a.created, a.name, a.name FROM artifacts a JOIN execution_jobs j ON j.id=a.jobId",
  },
  {
    tables: ['artifacts', 'artifact_saves'],
    kinds: ['artifact'],
    triggers: [
      { table: 'artifact_saves', key: 'artifactId', match: 's.artifactId', immutable: true },
      { table: 'artifacts', key: 'id', match: 'a.id', immutable: true },
    ],
    select:
      "SELECT 'artifact', a.id, s.botId, s.account, s.chatId, a.created, a.name, a.name FROM artifacts a JOIN artifact_saves s ON s.artifactId=a.id",
  },
]);

export function installRecordTriggers(db: DatabaseSync) {
  const exists = (table: string) =>
    !!db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'").get(table);
  RECORD_PROJECTIONS.forEach((projection, index) => {
    if (!projection.tables.every(exists)) return;
    const kinds = projection.kinds.map((kind) => `'${kind}'`).join(',');
    for (const { table, key, match, immutable } of projection.triggers) {
      const insert = `INSERT INTO records_fts(${RECORD_COLUMNS}) ${projection.select} WHERE ${projection.filter ? `${projection.filter} AND ` : ''}${match}=NEW.${key};`;
      const remove = (row: string) =>
        `DELETE FROM records_fts WHERE kind IN (${kinds}) AND ref=${row}.${key};`;
      const name = `records_fts_${index}_${table}`;
      db.exec(`DROP TRIGGER IF EXISTS ${name}_insert; DROP TRIGGER IF EXISTS ${name}_update; DROP TRIGGER IF EXISTS ${name}_delete;
        CREATE TRIGGER ${name}_insert AFTER INSERT ON ${table} BEGIN ${insert} END;
        ${immutable ? '' : `CREATE TRIGGER ${name}_update AFTER UPDATE ON ${table} BEGIN ${remove('OLD')} ${insert} END;`}
        CREATE TRIGGER ${name}_delete AFTER DELETE ON ${table} BEGIN ${remove('OLD')} END;`);
    }
  });
}

export function createSearchIndex(store: SearchDeps['store'], knowledge: SearchDeps['knowledge']) {
  const db = store.db;
  function reindex() {
    const journal = store.journalReindex();
    knowledge.rebuild();
    const records = reindexRecords();
    return {
      journal: journal.indexed,
      knowledge: (db.prepare('SELECT COUNT(*) AS n FROM knowledge_fts').get() as CountRow).n,
      records,
    };
  }

  function reindexStale() {
    const count = (sql: string) => (db.prepare(sql).get() as CountRow).n;
    let journalRows = 0;
    for (const _ of store.journalIndexRows()) journalRows += 1;
    const recordRows = RECORD_PROJECTIONS.filter((p) =>
      p.tables.every((table) => exists(db, table)),
    ).reduce(
      (sum, p) =>
        sum +
        count(`SELECT COUNT(*) AS n FROM (${p.select}${p.filter ? ` WHERE ${p.filter}` : ''})`),
      0,
    );
    const stale: string[] = [];
    const check = (name: string, have: number, want: number, rebuild: () => unknown) => {
      if (have !== want) {
        stale.push(`${name} (${have} rows, source has ${want})`);
        rebuild();
      }
    };
    check('journal_fts', count('SELECT COUNT(*) AS n FROM journal_fts'), journalRows, () =>
      store.journalReindex(),
    );
    check(
      'knowledge_fts',
      count('SELECT COUNT(*) AS n FROM knowledge_fts'),
      knowledge.records().filter((note) => note.status === 'active').length,
      () => knowledge.rebuild(),
    );
    check('records_fts', count('SELECT COUNT(*) AS n FROM records_fts'), recordRows, () =>
      reindexRecords(),
    );
    if (stale.length)
      store.log(
        null,
        'search',
        `Rebuilt out-of-step search ${stale.length > 1 ? 'indexes' : 'index'} at boot: ${stale.join(', ')}.`,
      );
    return stale;
  }

  function reindexRecords() {
    return store.tx(() => {
      db.exec('DELETE FROM records_fts');
      let indexed = 0;
      for (const projection of RECORD_PROJECTIONS) {
        if (!projection.tables.every((table) => exists(db, table))) continue;
        indexed += db
          .prepare(
            `INSERT INTO records_fts(${RECORD_COLUMNS}) ${projection.select}${projection.filter ? ` WHERE ${projection.filter}` : ''}`,
          )
          .run().changes as number;
      }
      return indexed;
    });
  }

  return { reindex, reindexStale };
}
