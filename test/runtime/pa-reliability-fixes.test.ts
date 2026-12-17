import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { evaluatePaDatabase } from '../../scripts/eval/pa-baseline.ts';
import { selectTurnReply } from '../../server/conversation/record/reply-text.ts';
import { readOnlyCliTarget } from '../../server/computers/computer-crossings.ts';
import { hasInteractiveApproval } from '../../server/policy/index.ts';
import { canonicalRedirect } from '../../server/trust/given-addresses.ts';
import { inlineChildDeadline } from '../../server/work/tools.ts';

test('inlineChildDeadline reserves parent synthesis room and caps long inline children', () => {
  const now = 1_000_000;
  assert.equal(inlineChildDeadline(now + 600_000, now), now + 240_000);
  assert.equal(inlineChildDeadline(now + 120_000, now), now + 96_000);
  assert.equal(inlineChildDeadline(now + 300_000, now), now + 240_000);
  assert.equal(inlineChildDeadline(now + 20_000, now), now + 16_000);
  assert.equal(inlineChildDeadline(now + 500, now), now + 500);
});

test('hasInteractiveApproval declaratively classifies approval-capable tools', () => {
  for (const tool of [
    'computer_run',
    'worker_command',
    'native_agent',
    'workspace_file',
    'propose_schedule',
    'watch_arrivals',
    'manage_schedule',
    'phone_call_outbound',
    'gmail_send',
  ]) {
    assert.equal(hasInteractiveApproval(tool), true, tool);
  }
  for (const tool of ['web_search', 'mail_accounts', 'knowledge_search', 'unknown_tool']) {
    assert.equal(hasInteractiveApproval(tool), false, tool);
  }
});

test('readOnlyCliTarget permits read-only gh and mxr inspection and blocks mutations', () => {
  for (const cmd of [
    'gh pr list --repo planetaryescape/mxr --state open --limit 50',
    'gh api repos/planetaryescape/mxr/rules/branches/main',
    'gh api -X GET repos/planetaryescape/mxr/pulls && gh run list --repo planetaryescape/mxr --limit 3',
    'mxr --local-read status',
    'mxr status',
    'mxr now',
    'mxr search invoice --format json',
    'mxr cat 11111111-1111-4111-8111-111111111111 --format json',
    'mxr accounts --format json',
    'mxr drafts list',
    'mxr --help; ls -ld ~/accountant',
    "mxr --local-read cat --help; printf '\\n---SEARCH---\\n'; mxr --local-read search --help",
    'gh pr view 1177 --repo planetaryescape/mxr && git status',
  ]) {
    assert.equal(readOnlyCliTarget(cmd), true, cmd);
  }
  for (const cmd of [
    'gh api repos/o/r/issues -f title=x',
    'gh api -X POST repos/o/r/issues',
    'gh api --method DELETE repos/o/r/issues/1',
    'gh pr merge 1177 --repo planetaryescape/mxr',
    'gh auth token',
    'mxr send --to a@example.test --subject hi',
    'mxr compose --to a@example.test --subject hi --body hello --yes',
    'mxr read 42',
    'mxr unread 42',
    'mxr archive 42',
    'mxr drafts delete 42',
    'mxr accounts remove alice@example.test',
    'gh pr list > /tmp/out.txt',
    'gh pr list $(whoami)',
    'ls -la',
  ]) {
    assert.equal(readOnlyCliTarget(cmd), false, cmd);
  }
});

test('canonicalRedirect permits queryless regional ICANN brand redirects and rejects leaks', () => {
  assert.equal(
    canonicalRedirect(
      'https://www.zoho.eu/mail/help/adminconsole/catch-all-setup.html',
      'https://www.zoho.com/mail/help/adminconsole/catch-all-setup.html',
    ),
    true,
  );
  assert.equal(
    canonicalRedirect(
      'https://www.zoho.eu/mail/help/adminconsole/catch-all-setup.html?secret=1',
      'https://www.zoho.com/mail/help/adminconsole/catch-all-setup.html?secret=1',
    ),
    false,
  );
  assert.equal(
    canonicalRedirect(
      'https://www.zoho.eu/mail/help/adminconsole/catch-all-setup.html',
      'https://evil.example/mail/help/adminconsole/catch-all-setup.html',
    ),
    false,
  );
  assert.equal(
    canonicalRedirect('https://demo.github.io/docs/guide', 'https://demo.vercel.app/docs/guide'),
    false,
  );
});

test('evaluatePaDatabase penalises unanswered turns, false stalls, hidden expired cards, and bare schedule errors', () => {
  const nowMs = Date.UTC(2026, 11, 10, 12, 0, 0);
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE bots (id TEXT PRIMARY KEY, name TEXT, instructions TEXT, created TEXT);
    CREATE TABLE bot_aliases (name TEXT PRIMARY KEY, botId TEXT, since INTEGER);
    CREATE TABLE chats (id TEXT PRIMARY KEY, botId TEXT, parentId TEXT);
    CREATE TABLE journal_entries (id TEXT PRIMARY KEY, chatId TEXT, authorKind TEXT, kind TEXT, runId TEXT, payloadJson TEXT, createdAt INTEGER);
    CREATE TABLE runs (id TEXT PRIMARY KEY, chatId TEXT, status TEXT, created INTEGER);
    CREATE TABLE run_outcomes (runId TEXT PRIMARY KEY, botId TEXT, outcome TEXT, created INTEGER);
    CREATE TABLE policy_cards (id TEXT PRIMARY KEY, chatId TEXT, status TEXT, created INTEGER);
    CREATE TABLE helper_runs (id TEXT PRIMARY KEY, goal TEXT, created INTEGER);
  `);
  db.prepare('INSERT INTO bots VALUES (?,?,?,?)').run(
    'fin',
    'FinanceBot',
    'Budget and investing',
    '2026-11-04',
  );
  db.prepare('INSERT INTO chats VALUES (?,?,?)').run('desk-1', 'fin', null);
  db.prepare('INSERT INTO chats VALUES (?,?,?)').run('child-1', 'fin', 'desk-1');
  db.prepare('INSERT INTO runs VALUES (?,?,?,?)').run(
    'run-unanswered',
    'desk-1',
    'completed',
    nowMs - 60_000,
  );
  db.prepare('INSERT INTO journal_entries VALUES (?,?,?,?,?,?,?)').run(
    'm1',
    'desk-1',
    'person',
    'message',
    'run-unanswered',
    JSON.stringify({ role: 'person', text: 'Fix everything' }),
    nowMs - 60_000,
  );
  db.prepare('INSERT INTO journal_entries VALUES (?,?,?,?,?,?,?)').run(
    'm2',
    'desk-1',
    'bot',
    'message',
    'run-sched',
    JSON.stringify({
      role: 'bot',
      text: 'I could not finish this scheduled responsibility. Please check the run before trying again.',
    }),
    nowMs - 30_000,
  );
  db.prepare('INSERT INTO policy_cards VALUES (?,?,?,?)').run(
    'card-hidden',
    'child-1',
    'expired',
    nowMs - 60_000,
  );
  db.prepare('INSERT INTO helper_runs VALUES (?,?,?)').run(
    'h1',
    'Take over this request: the main bot stalled (It made the same mail_read call 4 times in a row, so the repeat did not run).',
    nowMs - 60_000,
  );

  const report = evaluatePaDatabase(db, { nowMs, windowDays: 14 });
  assert.equal(report.totals.unansweredOwnerTurns, 1);
  assert.equal(report.totals.falseStallHandoffs, 1);
  assert.equal(report.totals.hiddenExpiredCards, 1);
  assert.equal(report.totals.bareScheduleFailures, 1);
  db.close();
});

test('selectTurnReply omits interim toolUse holding lines when a final stop reply exists', () => {
  const selected = selectTurnReply(
    [
      {
        id: '10',
        model: [
          {
            role: 'assistant',
            stopReason: 'toolUse',
            content: [{ type: 'text', text: 'I will check your emails now.' }],
          },
        ],
      },
      {
        id: '20',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: [{ type: 'text', text: 'Matched and recorded R1,244.12.' }],
          },
        ],
      },
    ],
    new Map(),
  );
  assert.deepEqual(selected, {
    text: 'Matched and recorded R1,244.12.',
    piEntryId: '20',
  });

  const fallback = selectTurnReply(
    [
      {
        id: '10',
        model: [
          {
            role: 'assistant',
            stopReason: 'toolUse',
            content: [{ type: 'text', text: 'Only interim text.' }],
          },
        ],
      },
    ],
    new Map(),
  );
  assert.deepEqual(fallback, { text: 'Only interim text.', piEntryId: '10' });

  const preOutcomePreserved = selectTurnReply(
    [
      {
        id: '30',
        model: [
          {
            role: 'assistant',
            stopReason: 'toolUse',
            content: [
              {
                type: 'text',
                text: 'Done — [open the six-listing comparison](https://docs.google.com/spreadsheets/d/abc/edit). Top pick: Casa do Mar.',
              },
              { type: 'toolCall', id: 'tc1', name: 'run_outcome', arguments: { outcome: 'done' } },
            ],
          },
        ],
      },
      {
        id: '31',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: [{ type: 'text', text: 'Comparison completed and recorded.' }],
          },
        ],
      },
    ],
    new Map(),
  );
  assert.equal(
    preOutcomePreserved?.text,
    'Done — [open the six-listing comparison](https://docs.google.com/spreadsheets/d/abc/edit). Top pick: Casa do Mar.',
  );

  const silentRepair = selectTurnReply(
    [
      {
        id: '40',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: [{ type: 'text', text: 'SILENT_OK' }],
          },
        ],
      },
    ],
    new Map(),
  );
  assert.equal(silentRepair, null);

  const dedupedSlices = selectTurnReply(
    [
      {
        id: '50',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: [{ type: 'text', text: '{"pick":"B","premiumGBP":84}' }],
          },
        ],
      },
      {
        id: '51',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: [{ type: 'text', text: '{"pick":"B","premiumGBP":84}' }],
          },
        ],
      },
    ],
    new Map(),
  );
  assert.deepEqual(dedupedSlices, {
    text: '{"pick":"B","premiumGBP":84}',
    piEntryId: '50',
  });

  const multiSliceHoldingDropped = selectTurnReply(
    [
      {
        id: '60',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: [{ type: 'text', text: 'Next I will read the remaining policy pages.' }],
          },
        ],
      },
      {
        id: '61',
        model: [
          {
            role: 'user',
            content:
              "Botroom slice 2 of the person's request (automatic continuation, not a new request).",
          },
        ],
      },
      {
        id: '62',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: [{ type: 'text', text: '# Recommendation\nPick Policy A.' }],
          },
        ],
      },
    ],
    new Map(),
  );
  assert.deepEqual(multiSliceHoldingDropped, {
    text: '# Recommendation\nPick Policy A.',
    piEntryId: '62',
  });

  const outcomeRepairShorterRecap = selectTurnReply(
    [
      {
        id: '70',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: [
              {
                type: 'text',
                text: '# Pick: Node.js 24 LTS\n\nVerified dates from https://nodejs.org/en/about/previous-releases show Node 24 EOL 2028-04-30 and Node 22 EOL 2027-04-30.',
              },
            ],
          },
        ],
      },
      {
        id: '71',
        model: [
          {
            role: 'user',
            content:
              "Botroom slice 2 of the person's request (automatic continuation, not a new request).\nThis is one bounded recovery attempt because the previous turn stopped without recording run_outcome.",
          },
        ],
      },
      {
        id: '72',
        model: [
          {
            role: 'assistant',
            stopReason: 'toolUse',
            content: [
              { type: 'toolCall', id: 'tc2', name: 'run_outcome', arguments: { outcome: 'done' } },
            ],
          },
        ],
      },
      {
        id: '73',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: [{ type: 'text', text: 'Pick: Node.js 24 LTS, as in my earlier reply.' }],
          },
        ],
      },
    ],
    new Map(),
  );
  assert.deepEqual(outcomeRepairShorterRecap, {
    text: '# Pick: Node.js 24 LTS\n\nVerified dates from https://nodejs.org/en/about/previous-releases show Node 24 EOL 2028-04-30 and Node 22 EOL 2027-04-30.',
    piEntryId: '70',
  });
});
