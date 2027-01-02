import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  beatStandingTaintConfidentiality,
  beatStartsTaintConfidentiality,
  decideTrust,
  initializeStandingTaint,
  setStandingTaint,
  standingTaintConfidentiality,
} from '../../server/trust/index.ts';
import { WorkItems } from '../../server/work/work-items.ts';

function setupWorkDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE bots (id TEXT PRIMARY KEY);
    CREATE TABLE runs (id TEXT PRIMARY KEY, rootRunId TEXT NOT NULL);
    INSERT INTO bots (id) VALUES ('bot-1');
  `);
  initializeStandingTaint(db);
  const workItems = new WorkItems(
    { db },
    {
      scopeOf: (chatId, account) => ({ botId: 'bot-1', account: account || chatId }),
      assertCurrent: () => {},
      now: () => 1_700_000_000_000,
    },
  );
  return { db, workItems };
}

test('standing_tainted preserves writer confidentiality so public-web plans keep net.read cardless while private marks still gate', () => {
  const { db } = setupWorkDb();

  setStandingTaint(db, 'agenda', 'bot-1', true, 1_700_000_000_000, 'public');
  const publicLevel = beatStartsTaintConfidentiality(db, 'bot-1', [], []);
  assert.equal(publicLevel, 'public');

  const publicReadDecision = decideTrust({
    action: { sink: 'net.read', tool: 'web_read', destination: 'https://example.com/status' },
    labels: { integrity: 'untrusted', confidentiality: publicLevel! },
    environment: { unattended: true, queueUnattended: true, botId: 'bot-1' },
  });
  assert.equal(publicReadDecision.decision, 'allow');
  assert.equal(publicReadDecision.step, 5);

  const publicSendDecision = decideTrust({
    action: { sink: 'net.send', tool: 'gmail_send', destination: 'sam@example.com' },
    labels: { integrity: 'untrusted', confidentiality: publicLevel! },
    environment: { unattended: true, queueUnattended: true, botId: 'bot-1' },
  });
  assert.equal(publicSendDecision.decision, 'ask');

  setStandingTaint(db, 'reason', 'bot-1', true, 1_700_000_001_000, 'private');
  const mixedLevel = beatStartsTaintConfidentiality(db, 'bot-1', [], []);
  assert.equal(mixedLevel, 'private');

  const privateReadDecision = decideTrust({
    action: { sink: 'net.read', tool: 'web_read', destination: 'https://example.com/status' },
    labels: { integrity: 'untrusted', confidentiality: mixedLevel! },
    environment: { unattended: true, queueUnattended: true, botId: 'bot-1' },
  });
  assert.equal(privateReadDecision.decision, 'ask');
  assert.equal(privateReadDecision.step, 9);
});

test('initializeStandingTaint adds confidentiality column to legacy standing_tainted rows defaulting to private', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE standing_tainted (
      kind TEXT NOT NULL,
      id TEXT NOT NULL,
      markedAt INTEGER NOT NULL,
      PRIMARY KEY(kind, id)
    );
    INSERT INTO standing_tainted (kind, id, markedAt) VALUES ('agenda', 'bot-legacy', 1700000000000);
  `);

  initializeStandingTaint(db);
  assert.equal(standingTaintConfidentiality(db, 'agenda', 'bot-legacy'), 'private');

  setStandingTaint(db, 'agenda', 'bot-legacy', true, 1_700_000_001_000, 'public');
  assert.equal(standingTaintConfidentiality(db, 'agenda', 'bot-legacy'), 'public');
});

test('work_close marks closed work item when run is tainted and keeps existing private mark on clean close', () => {
  const { db, workItems } = setupWorkDb();

  const opened = workItems.open(
    'desk-1',
    'acct-1',
    { title: 'Check invoice', doneWhen: 'Invoice confirmed' },
    { taskId: 't-open-1', runId: 'r-1', tainted: false },
  );
  assert.equal(standingTaintConfidentiality(db, 'work', opened.item.id), null);

  workItems.close(
    'desk-1',
    'acct-1',
    {
      id: opened.item.id,
      expectedRevision: opened.item.revision,
      status: 'done',
      evidence: 'Confirmed from public vendor page',
    },
    { taskId: 't-close-1', runId: 'r-2', tainted: true, taintConfidentiality: 'public' },
  );
  assert.equal(standingTaintConfidentiality(db, 'work', opened.item.id), 'public');

  const priv = workItems.open(
    'desk-1',
    'acct-1',
    { title: 'Review private email', doneWhen: 'Summary saved' },
    { taskId: 't-open-2', runId: 'r-3', tainted: true, taintConfidentiality: 'private' },
  );
  assert.equal(standingTaintConfidentiality(db, 'work', priv.item.id), 'private');

  workItems.close(
    'desk-1',
    'acct-1',
    {
      id: priv.item.id,
      expectedRevision: priv.item.revision,
      status: 'done',
      evidence: 'Owner confirmed',
    },
    { taskId: 't-close-2', runId: 'r-4', tainted: false },
  );
  assert.equal(standingTaintConfidentiality(db, 'work', priv.item.id), 'private');
});

test('beatStandingTaintConfidentiality ignores missing execution table but fails closed on unexpected query errors', () => {
  const missingTableDb = new DatabaseSync(':memory:');
  initializeStandingTaint(missingTableDb);
  assert.equal(beatStandingTaintConfidentiality(missingTableDb, 'bot-1', [], 'run-1'), null);

  const brokenDb = new DatabaseSync(':memory:');
  initializeStandingTaint(brokenDb);
  brokenDb.exec('CREATE TABLE work_item_execution_runs (wrongColumn TEXT);');
  assert.equal(beatStandingTaintConfidentiality(brokenDb, 'bot-1', [], 'run-1'), 'private');
});

test('text saved by a secret run is stored as private, so one sign-in does not block later runs', () => {
  const { db, workItems } = setupWorkDb();
  const { item } = workItems.open(
    'desk-1',
    'acct-1',
    { title: 'Finish the sign-in', doneWhen: 'Signed in' },
    { taskId: 't-secret', runId: 'r-secret', tainted: true, taintConfidentiality: 'secret' },
  );
  setStandingTaint(db, 'note', 'note-1', true, 1, 'secret');
  assert.equal(standingTaintConfidentiality(db, 'work', item.id), 'private');
  assert.equal(standingTaintConfidentiality(db, 'note', 'note-1'), 'private');
  assert.equal(beatStartsTaintConfidentiality(db, 'bot-1', ['note-1']), 'private');
});
