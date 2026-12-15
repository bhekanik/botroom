import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { buildRemoteCommand, evaluatePaDatabase } from '../../scripts/eval/pa-baseline.ts';
import { AppConnections } from '../../server/connectors/managed/app-connections.ts';
import type { AppBroker } from '../../server/connectors/managed/composio.ts';

function buildFixtureDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE bots (id TEXT PRIMARY KEY, name TEXT, instructions TEXT, created TEXT);
    CREATE TABLE bot_aliases (name TEXT PRIMARY KEY, botId TEXT, since INTEGER);
    CREATE TABLE chats (id TEXT PRIMARY KEY, botId TEXT);
    CREATE TABLE journal_entries (id TEXT PRIMARY KEY, chatId TEXT, authorKind TEXT, kind TEXT, payloadJson TEXT, createdAt INTEGER);
    CREATE TABLE runs (id TEXT PRIMARY KEY, chatId TEXT, status TEXT, created INTEGER);
    CREATE TABLE run_outcomes (runId TEXT PRIMARY KEY, botId TEXT, outcome TEXT, created INTEGER);
    CREATE TABLE cost_events (id TEXT PRIMARY KEY, at INTEGER, botId TEXT, amountMicros INTEGER);
    CREATE TABLE schedules (id TEXT PRIMARY KEY, botId TEXT, prompt TEXT, spec TEXT, enabled INTEGER);
    CREATE TABLE schedule_proposals (id TEXT PRIMARY KEY, chatId TEXT, status TEXT);
    CREATE TABLE watch_sources (watchId TEXT PRIMARY KEY);
    CREATE TABLE webhook_triggers (id TEXT PRIMARY KEY, botId TEXT, name TEXT, configJson TEXT, enabled INTEGER);
    CREATE TABLE policy_cards (id TEXT PRIMARY KEY, chatId TEXT, status TEXT, created INTEGER);
    CREATE TABLE intent_questions (id TEXT PRIMARY KEY, chatId TEXT, payload TEXT, created INTEGER);
    CREATE TABLE delegated_runs (id TEXT PRIMARY KEY, parentChatId TEXT, targetBotId TEXT, startedAt INTEGER);
    CREATE TABLE knowledge_index (id TEXT PRIMARY KEY, botId TEXT, record TEXT);
    CREATE TABLE pages (id TEXT PRIMARY KEY, botId TEXT, title TEXT, removed INTEGER);
    CREATE TABLE user_skills (id TEXT PRIMARY KEY, slug TEXT, state TEXT, scope TEXT);
    CREATE TABLE about_you (id TEXT PRIMARY KEY, category TEXT, text TEXT, removedAt INTEGER, forgottenAt INTEGER);
    CREATE TABLE mcp_servers (id TEXT PRIMARY KEY, name TEXT);
  `);
  return db;
}

test('evaluatePaDatabase captures pre-fix failures and measures parity lift', () => {
  const nowMs = Date.UTC(2026, 11, 9, 12, 0, 0);
  const db = buildFixtureDb();
  db.prepare('INSERT INTO bots VALUES (?,?,?,?)').run(
    'pa',
    'PA',
    'Active constraint: one-off task from last year.',
    '2026-11-04',
  );
  db.prepare('INSERT INTO bots VALUES (?,?,?,?)').run(
    'head',
    'HeadBot',
    'Orchestrator',
    '2026-11-04',
  );
  db.prepare('INSERT INTO bots VALUES (?,?,?,?)').run(
    'inv',
    'InvestBot',
    'BudgetBot (id 5efe7b8b-8b6f-4d2e-9303-5da0102a991d)',
    '2026-11-04',
  );
  db.prepare('INSERT INTO bots VALUES (?,?,?,?)').run(
    'inbox',
    'Inbox PA',
    'section 9',
    '2026-11-04',
  );
  db.prepare('INSERT INTO bots VALUES (?,?,?,?)').run(
    'career',
    'CareerBot',
    'Find 1 role a day.',
    '2026-11-04',
  );
  db.prepare('INSERT INTO bots VALUES (?,?,?,?)').run('dev', 'DevBot', 'Code work', '2026-11-04');
  db.prepare('INSERT INTO bots VALUES (?,?,?,?)').run(
    'parent',
    'ParentingBot',
    'Family',
    '2026-11-04',
  );
  db.prepare('INSERT INTO chats VALUES (?,?)').run('c-pa', 'pa');
  db.prepare('INSERT INTO chats VALUES (?,?)').run('c-inbox', 'inbox');
  db.prepare('INSERT INTO schedules VALUES (?,?,?,?,1)').run(
    's-parent',
    'parent',
    'Watch inbox',
    JSON.stringify({ type: 'arrival_watch', source: { tool: 'mail_search' } }),
  );
  db.prepare('INSERT INTO watch_sources VALUES (?)').run('s-parent');
  db.prepare('INSERT INTO schedule_proposals VALUES (?,?,?)').run('p1', 'c-inbox', 'pending');
  for (let i = 0; i < 4; i += 1) {
    db.prepare('INSERT INTO intent_questions VALUES (?,?,?,?)').run(
      `q-${i}`,
      'c-pa',
      JSON.stringify([{ question: 'Which Google Calendar account should I check?' }]),
      nowMs - 3600_000,
    );
  }
  db.prepare('INSERT INTO about_you VALUES (?,?,?,NULL,NULL)').run(
    'a1',
    'home',
    'Lives in Springfield',
  );
  db.prepare('INSERT INTO about_you VALUES (?,?,?,NULL,NULL)').run(
    'a2',
    'home',
    'Lives in East Springfield',
  );

  const profile = {
    calendarEmail: 'owner@example.com',
    inboxBotName: 'Inbox PA',
    devRepos: ['repo-alpha', 'repo-beta'],
    staleBriefPatterns: ['one-off task from last year'],
  };

  const before = evaluatePaDatabase(db, { nowMs, windowDays: 14, profile });
  assert.equal(before.parityPassed, 1);
  assert.equal(before.totals.duplicateIntentQuestions, 3);
  assert.equal(before.totals.aboutYouDuplicates, 1);

  db.exec(`
    DELETE FROM watch_sources;
    DELETE FROM schedules WHERE id='s-parent';
    UPDATE schedule_proposals SET status='denied';
    DELETE FROM bots WHERE id IN ('head', 'inv');
    INSERT INTO bots VALUES ('fin', 'FinanceBot', 'Household budget and investing plan.', '2026-11-04');
    INSERT INTO bot_aliases VALUES ('HeadBot', 'pa', 1);
    INSERT INTO bot_aliases VALUES ('InvestBot', 'fin', 1);
    UPDATE bots SET instructions='Check owner@example.com explicitly and never ask which calendar.' WHERE id='pa';
    UPDATE bots SET instructions='Inbox and calendar triage.' WHERE id='inbox';
    UPDATE bots SET instructions='Career coaching, CV, negotiation, $180k remote or hybrid.' WHERE id='career';
    INSERT INTO schedules VALUES ('s-inbox', 'inbox', 'Routine: Inbox watch.', '{"type":"interval","minutes":30}', 1);
    INSERT INTO webhook_triggers VALUES ('w1', 'dev', 'PR watch', '{"repo":"repo-alpha"}', 1);
    INSERT INTO webhook_triggers VALUES ('w2', 'dev', 'PR watch', '{"repo":"repo-beta"}', 1);
    INSERT INTO pages VALUES ('pg1', 'fin', 'Household Budget', NULL);
    INSERT INTO pages VALUES ('pg2', 'fin', 'Household Investing', NULL);
    INSERT INTO user_skills VALUES ('sk1', 'paperless-read-only', 'active', '{}');
    UPDATE about_you SET removedAt=1 WHERE id='a2';
  `);

  const after = evaluatePaDatabase(db, { nowMs, windowDays: 14, profile });
  assert.equal(after.parityPassed, after.parityTotal);
  assert.ok(after.readinessAverage > before.readinessAverage);
  assert.ok(after.overallScore > before.overallScore);
  db.close();
});

test('AppConnections.read uses connector_defaults when multiple Google accounts are connected', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE connector_defaults (account TEXT NOT NULL, provider TEXT NOT NULL, email TEXT NOT NULL, PRIMARY KEY(account, provider))',
  );
  const executed: string[] = [];
  const broker = {
    available: true,
    execute: async (_slug: string, connectionId: string) => {
      executed.push(connectionId);
      return { events: [{ summary: 'Standup' }] };
    },
    status: async () => 'ready',
    usage: async () => 0,
  } as unknown as AppBroker;

  const apps = new AppConnections({
    db,
    broker,
    key: 'test-key-123456789012345678901234',
    assertPrivate: () => {},
    lock: (_key, fn) => fn(),
  });
  const ts = Date.now();
  db.prepare('INSERT INTO app_connections VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
    'c1',
    'owner',
    'googlesuper',
    'ca_personal',
    'personal@example.com',
    'personal@example.com',
    'ready',
    null,
    null,
    ts,
    ts,
    'calendar_read',
    null,
  );
  db.prepare('INSERT INTO app_connections VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
    'c2',
    'owner',
    'googlesuper',
    'ca_work',
    'work@example.com',
    'work@example.com',
    'ready',
    null,
    null,
    ts + 1,
    ts + 1,
    'calendar_read',
    null,
  );

  const ctx = { botIds: ['pa'], chatId: '1', taskId: 't1', active: () => true };
  const range = { from: '2026-12-09T00:00:00Z', to: '2026-12-10T00:00:00Z' };
  const withoutDefault = await apps.read('owner', 'google_calendar_events', range, ctx);
  assert.equal(withoutDefault?.status, 'choose_account');

  db.prepare('INSERT INTO connector_defaults VALUES (?,?,?)').run(
    'owner',
    'google',
    'personal@example.com',
  );
  const withDefault = await apps.read('owner', 'google_calendar_events', range, ctx);
  assert.equal(withDefault?.status, 'ok');
  assert.deepEqual(executed, ['ca_personal']);
  db.close();
});

test('buildRemoteCommand shell-quotes spaced bot names and profile flags', () => {
  const cmd = buildRemoteCommand('/var/lib/botroom/app/app.sqlite', 14, {
    calendarEmail: 'owner@example.com',
    inboxBotName: 'Work PA',
    devRepos: ['mail-cli', 'music-cli'],
  });
  assert.match(cmd, /--inbox-bot 'Work PA'/);
  assert.match(cmd, /--calendar-email 'owner@example\.com'/);
  assert.match(cmd, /--dev-repos 'mail-cli,music-cli'/);
});

test('about_you deduplication ignores pervasive owner name tokens across distinct facts', () => {
  const db = buildFixtureDb();
  const entries: readonly (readonly [string, string, string])[] = [
    ['1', 'basics', 'Alex Mercer goes by AM.'],
    ['2', 'basics', 'Alex Mercer was born on 12 May 1990.'],
    ['3', 'work', 'Alex Mercer works at Acme Corp.'],
    ['4', 'home', 'Alex Mercer lives in Bristol.'],
    ['5', 'food', 'Alex Mercer drinks oat lattes.'],
    ['6', 'faith', 'Alex Mercer volunteers on Sundays.'],
  ];
  for (const [id, cat, text] of entries) {
    db.prepare('INSERT INTO about_you VALUES (?,?,?,NULL,NULL)').run(id, cat, text);
  }
  const clean = evaluatePaDatabase(db, { nowMs: Date.UTC(2026, 11, 10, 12, 0, 0) });
  assert.equal(clean.totals.aboutYouDuplicates, 0);

  db.prepare('INSERT INTO about_you VALUES (?,?,?,NULL,NULL)').run(
    '7',
    'work',
    'Alex Mercer works at Acme Corp as staff engineer.',
  );
  const withDupe = evaluatePaDatabase(db, { nowMs: Date.UTC(2026, 11, 10, 12, 0, 0) });
  assert.equal(withDupe.totals.aboutYouDuplicates, 1);
  db.close();
});
