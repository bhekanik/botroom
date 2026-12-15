import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createRuntime } from '../../server/runtime/compose.ts';
import { KEEP } from '../../server/store/table-classification.ts';
import { removeBotReferences } from '../../server/bots/bot-references.ts';
import { LUNA, scripted } from '../support/message-actions-fixture.ts';
import type { SQLInputValue } from 'node:sqlite';
import type { TestContext } from 'node:test';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
type Person = { id: string; name: string; chatId: string; runId: string; jobId: string };
type Column = { name: string; type: string; pk: number };

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const BOT_COLUMNS = ['botId', 'bot_id', 'targetBotId'];
const CHAT_COLUMNS = ['chatId', 'chat_id', 'deskChatId', 'childChatId', 'parentChatId'];
const RUN_COLUMNS = ['runId', 'rootRunId', 'parentRunId', 'sourceRunId', 'rootId'];
const SKIPPED = new Set(['bots', 'chats', 'runs']);
const SWEPT_ACCOUNT_TABLES = [
  'vault_secrets',
  'execution_workers',
  'execution_enrollments',
  'user_skills',
];
const TABLES_WITHOUT_FREE_TEXT = {
  vault_secrets:
    'A secret’s own name and label are the person’s words; only its bot list names bots.',
  execution_workers: 'A computer’s name is the person’s word; only its bot list names bots.',
  execution_enrollments: 'Only its bot list names bots.',
  user_skills: 'A skill’s slug is the person’s word; only its scope names bots.',
  groups: 'A room’s name is what people called it; its messages stay as people wrote them (D-936).',
  group_messages:
    'Text people wrote in a room stays; its addressed list no longer holds the bot’s id.',
  group_message_inputs:
    'A quote of the bot’s reply goes; the id lists no longer hold the bot’s id.',
  group_reads: 'Only an account and a message position.',
  library_hidden: 'An account and a file id.',
  route_limits: 'An account, a provider and a model.',
  search_events: 'An account and a search session.',
  dream_all_runs:
    'An account-wide pass; the bots it covered are dream_all_items rows with a botId.',
} as Record<string, string>;
const RECORDS_THAT_KEEP_THE_ID = {
  cost_events: 'The ledger is append-only, so money already spent stays on record (D-127).',
  policy_audit:
    'An audit row keeps the id of the rule it changed and never the bot’s name (D-935).',
  sharing_audit: 'Who shared what is a record, not content (D-935).',
  user_skill_audit: 'An audit row keeps the id of the scope it changed (D-935).',
};

async function workspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-bot-references-'));
  const runtime = await createRuntime(dir, {
    models: scripted([], { current: () => undefined })!,
    modelChoices: [LUNA],
  });
  let closed = false;
  const close = async () => {
    if (!closed) await runtime.close();
    closed = true;
  };
  t.after(async () => {
    await close();
    await rm(dir, { recursive: true, force: true });
  });
  return { dir, runtime, close };
}

async function person(runtime: Runtime, name: string, instructions: string): Promise<Person> {
  const bot = runtime.createBot({ name, instructions });
  const chat = await runtime.createChat(bot.id, `Plans of ${name}`);
  const run = runtime.store.beginRun(chat.id, randomUUID())!;
  runtime.store.finishRun(run.id, 'completed');
  return { id: bot.id, name, chatId: chat.id, runId: run.id, jobId: `job-${bot.id}` };
}

function columnsOf(db: DatabaseSync, table: string) {
  return db.prepare(`PRAGMA table_info(${quote(table)})`).all() as Column[];
}

function appTables(db: DatabaseSync) {
  return (
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[]
  )
    .map((row) => row.name)
    .filter((name) => !name.includes('_fts'));
}

function mentions(db: DatabaseSync, table: string, who: Person) {
  const columns = columnsOf(db, table).map((column) => column.name);
  const clauses = columns.flatMap((name) => [
    `CAST(${quote(name)} AS TEXT) LIKE ?`,
    `CAST(${quote(name)} AS TEXT) LIKE ?`,
  ]);
  const keyed = columns.filter((name) => [...CHAT_COLUMNS, ...RUN_COLUMNS, 'jobId'].includes(name));
  const keys = [who.chatId, who.runId, who.jobId];
  const sql = `SELECT COUNT(*) AS n FROM ${quote(table)} WHERE ${[
    ...clauses,
    ...keyed.map((name) => `${quote(name)} IN (${keys.map(() => '?').join(',')})`),
  ].join(' OR ')}`;
  const args = [
    ...columns.flatMap(() => [`%${who.id}%`, `%${who.name}%`]),
    ...keyed.flatMap(() => keys),
  ];
  return (db.prepare(sql).get(...args) as { n: number }).n;
}

function shaped(table: string, column: string, who: Person): SQLInputValue | undefined {
  const named = JSON.stringify({ botId: who.id, name: who.name });
  const shapes: Record<string, SQLInputValue> = {
    'preference_audit.setting': `responsibility:${who.id}`,
    'native_skill_scopes.scope': `bot:${who.id}`,
    'native_skill_audit.scope': `bot:${who.id}`,
    'push_sent.key': `${who.chatId}:needs-you`,
    'activity.chatId': null as unknown as string,
    'activity.text': `Created ${who.name}`,
    'group_members.member': who.id,
    'group_members.kind': 'bot',
    'group_message_inputs.addressedJson': JSON.stringify([who.id]),
    'group_message_inputs.replyTargetJson': JSON.stringify({ entryId: 'e' }),
    'group_message_inputs.quoteJson': JSON.stringify({ authorName: who.name, text: 'quoted' }),
    'group_messages.addressed': JSON.stringify([who.id]),
    'vault_secrets.bots': JSON.stringify([who.id, '*']),
    'execution_workers.bots': JSON.stringify([who.id, 'other-bot']),
    'execution_jobs.status': 'completed',
    'execution_enrollments.bots': JSON.stringify([who.id, 'other-bot']),
    'user_skills.scope': JSON.stringify({
      all: false,
      bots: { [who.id]: true, 'other-bot': true },
    }),
    'chat_operation_references.ownerKind': 'run',
    'work_owner_corrections.workItemId': named,
    'run_follow_through_slices.cause': 'restart',
    'dream_jobs.id': randomUUID(),
    'sharing_actions.result': named,
    'bot_roster_preferences.pinned': 1,
    'calls.trigger': 'schedule',
    'calls.status': 'ended',
    'calls.endReason': 'completed',
    'calls.target': `target-${who.id}`,
    'meetings.status': 'ready',
    'policy_rules.id': randomUUID(),
    'policy_rules.rule': JSON.stringify({
      scope: 'bot',
      action: 'shell',
      decision: 'deny',
      botId: who.id,
    }),
  };
  return shapes[`${table}.${column}`];
}

function seed(db: DatabaseSync, who: Person, suffix: string) {
  const ordinal = suffix === 'x' ? 1 : 2;
  const unseeded: string[] = [];
  for (const table of [
    'execution_jobs',
    'work_items',
    ...appTables(db).filter((name) => !['execution_jobs', 'work_items'].includes(name)),
  ]) {
    if (SKIPPED.has(table)) continue;
    const kept = table in KEEP && !SWEPT_ACCOUNT_TABLES.includes(table);
    if (kept) continue;
    const columns = columnsOf(db, table);
    const values = (named: boolean) =>
      columns.map((column): SQLInputValue => {
        const special = shaped(table, column.name, who);
        if (special !== undefined) return special;
        if (BOT_COLUMNS.includes(column.name)) return who.id;
        if (CHAT_COLUMNS.includes(column.name)) return who.chatId;
        if (RUN_COLUMNS.includes(column.name)) return who.runId;
        if (column.name === 'jobId' || (table === 'execution_jobs' && column.name === 'id'))
          return who.jobId;
        const type = column.type.toUpperCase();
        if (/INT|REAL|NUM/.test(type))
          return column.pk && /INT/.test(type) && columns.filter((c) => c.pk).length === 1
            ? null
            : ordinal;
        if (/BLOB/.test(type)) return Buffer.from('x');
        return named
          ? JSON.stringify({ botId: who.id, name: who.name })
          : table in TABLES_WITHOUT_FREE_TEXT && !column.pk
            ? JSON.stringify([`v-${table}-${column.name}-${suffix}`])
            : `v-${table}-${column.name}-${suffix}`;
      });
    let seeded = false;
    for (const named of table in TABLES_WITHOUT_FREE_TEXT ? [false] : [true, false]) {
      try {
        db.prepare(
          `INSERT INTO ${quote(table)}(${columns.map((c) => quote(c.name)).join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
        ).run(...values(named));
        seeded = true;
        break;
      } catch {
        continue;
      }
    }
    if (!seeded && !mentions(db, table, who)) unseeded.push(table);
  }
  return unseeded;
}

async function filesMentioning(root: string, who: Person) {
  const found: string[] = [];
  const walk = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (/\.sqlite/.test(entry.name)) continue;
      else {
        const text = await readFile(path, 'latin1');
        if (text.includes(who.id) || text.includes(who.name) || path.includes(who.id))
          found.push(path);
      }
    }
  };
  await walk(root);
  return found;
}

function piMentions(dir: string, who: Person) {
  const db = new DatabaseSync(join(dir, 'pi.sqlite'), { readOnly: true });
  try {
    return appTables(db).filter((table) => mentions(db, table, who));
  } finally {
    db.close();
  }
}

function piConversations(dir: string, who: Person) {
  const db = new DatabaseSync(join(dir, 'pi.sqlite'), { readOnly: true });
  try {
    return (
      db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE id=?').get(who.chatId) as {
        n: number;
      }
    ).n;
  } finally {
    db.close();
  }
}

test('deleting a bot leaves no row, file or log line that names it or one of its runs, jobs or chats', async (t) => {
  const { dir, runtime, close } = await workspace(t);
  const db = runtime.store.db;
  const doomed = await person(runtime, 'Quillmarker', 'Secret quill job.');
  const control = await person(runtime, 'Keepmarker', 'Secret keep job.');
  runtime.preferences.change(
    { botId: doomed.id, setting: 'responsibility', value: 'Newer quill job.' },
    'human',
  );
  runtime.knowledge.save(doomed.id, { note: { title: 'Fact', body: 'Quillmarker knows this.' } });
  runtime.policy.save({
    rule: { scope: 'bot', botId: doomed.id, action: 'shell', decision: 'deny' },
    expectedRevision: runtime.policy.revision,
  });
  runtime.policy.save({
    rule: {
      scope: 'bot',
      botId: control.id,
      action: 'delegate',
      resource: doomed.id,
      decision: 'deny',
    },
    expectedRevision: runtime.policy.revision,
  });
  runtime.policy.save({
    rule: { scope: 'global', action: 'shell', decision: 'deny' },
    expectedRevision: runtime.policy.revision,
  });
  await runtime.attachments.upload({
    chatId: doomed.chatId,
    accountId: 'owner',
    id: randomUUID(),
    name: 'Quillmarker.png',
    mime: 'image/png',
    bytes: PNG,
  });
  assert.equal(piConversations(dir, doomed), 1, 'the bot’s conversation is in pi.sqlite');
  const unseeded = [...seed(db, doomed, 'x'), ...seed(db, control, 'y')];
  const orphan = (
    db.prepare('SELECT id FROM dream_jobs WHERE botId=?').get(doomed.id) as { id: string }
  ).id;
  await mkdir(join(dir, 'dream', orphan, 'staging'), { recursive: true });
  await writeFile(join(dir, 'dream', orphan, 'staging', 'note.md'), 'Quillmarker staged this.');

  assert.deepEqual(
    [...new Set(unseeded)],
    ['knowledge_store'],
    'a table the fixture could not fill and the bot did not create (knowledge_store is a one-row counter)',
  );
  const tables = appTables(db);
  const controlBefore = Object.fromEntries(
    tables.map((table) => [table, mentions(db, table, control)]),
  );
  assert.ok(
    tables.filter((table) => mentions(db, table, doomed)).length > 100,
    'the fixture names the bot in most tables',
  );

  await runtime.deleteBot({ botId: doomed.id, confirmName: doomed.name, account: 'owner' });
  await close();

  const reopened = new DatabaseSync(join(dir, 'app.sqlite'), { readOnly: true });
  try {
    const left = Object.fromEntries(
      appTables(reopened)
        .map((table) => [table, mentions(reopened, table, doomed)] as const)
        .filter(([table, n]) => n && !(table in RECORDS_THAT_KEEP_THE_ID)),
    );
    assert.deepEqual(left, {}, 'tables that still name the deleted bot');
    for (const [table, why] of Object.entries(RECORDS_THAT_KEEP_THE_ID)) {
      const text = JSON.stringify(reopened.prepare(`SELECT * FROM ${quote(table)}`).all());
      assert.ok(!text.includes(doomed.name), `${table} must not hold the name: ${why}`);
    }
    for (const table of tables.filter(
      (name) => name !== 'policy_rules' && !(name in RECORDS_THAT_KEEP_THE_ID),
    ))
      assert.equal(
        mentions(reopened, table, control),
        controlBefore[table],
        `${table}: another bot's rows are untouched`,
      );
    const rules = (
      reopened.prepare('SELECT rule FROM policy_rules').all() as { rule: string }[]
    ).map((row) => JSON.parse(row.rule) as { scope: string; botId?: string; resource?: string });
    assert.deepEqual(
      rules
        .map(({ scope, botId, resource }) => ({ scope, botId, resource }))
        .sort((a, b) => a.scope.localeCompare(b.scope)),
      [
        { scope: 'bot', botId: control.id, resource: undefined },
        { scope: 'global', botId: undefined, resource: undefined },
      ],
      'rules about the bot or aimed at it are revoked; the other bot’s own rule and global rules stay',
    );
  } finally {
    reopened.close();
  }
  assert.deepEqual(piMentions(dir, doomed), [], 'pi.sqlite names nothing of the bot');
  assert.equal(piConversations(dir, doomed), 0, 'and holds no conversation of it');
  assert.deepEqual(
    await filesMentioning(dir, doomed),
    [],
    'no file under the data directory names the bot',
  );
  assert.deepEqual(await readdir(join(dir, 'attachments')), [], 'uploaded files are removed');
  assert.equal(
    (await readdir(join(dir, 'dream'))).includes(orphan),
    false,
    'dream staging is removed',
  );
});

test('a deleted bot takes the activity lines that name it, not ones that only contain its name', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE activity (id INTEGER PRIMARY KEY, chatId TEXT, kind TEXT NOT NULL, text TEXT NOT NULL, created TEXT NOT NULL)',
  );
  const lines = [
    ['bot', 'Created Al'],
    ['model', 'Al now uses openai / gpt-6.1.'],
    ['bot', 'Created Alma'],
    ['bot', 'Allowed list changed.'],
    ['error', 'Al could not reach the computer.'],
  ];
  for (const [kind, text] of lines)
    db.prepare("INSERT INTO activity (chatId, kind, text, created) VALUES (NULL, ?, ?, 'now')").run(
      kind!,
      text!,
    );
  removeBotReferences(db, { botId: 'bot-al', botName: 'Al', chatIds: [] });
  assert.deepEqual(
    (db.prepare('SELECT text FROM activity ORDER BY id').all() as { text: string }[]).map(
      (row) => row.text,
    ),
    ['Created Alma', 'Allowed list changed.'],
  );
});
