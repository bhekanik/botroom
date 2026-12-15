import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  LiveStatusTracker,
  resolveLiveWorkStatus,
} from '../../server/notifications/live-status.ts';
import { LiveStatusNarrator } from '../../server/conversation/turn/status-narrator.ts';
import type { PiModel } from '../../server/models/index.ts';

test('LiveStatusTracker holds fast tools, respects Thinking dwell, and alternates cleanly', () => {
  const tracker = new LiveStatusTracker({
    postToolHoldMs: 1200,
    minDwellMs: 500,
    showHintMs: 4500,
    showThinkingMs: 2500,
  });

  tracker.noteTool('c1', 'web_read', 'Reading docs.stripe.com', 1000, 'r1');
  tracker.noteTool('c1', null, null, 1020, 'r1');
  const fastHeld = tracker.resolve({
    chatId: 'c1',
    runId: 'r1',
    now: 1400,
    hasTool: false,
    toolLabel: null,
    writing: false,
    reasoningHeading: null,
    narratedHint: null,
    todoStep: null,
  });
  assert.equal(fastHeld.thinkingHint, 'Reading docs.stripe.com');

  const expired = tracker.resolve({
    chatId: 'c1',
    runId: 'r1',
    now: 2500,
    hasTool: false,
    toolLabel: null,
    writing: false,
    reasoningHeading: null,
    narratedHint: null,
    todoStep: null,
  });
  assert.equal(expired.thinkingHint, null);

  const shown = tracker.resolve({
    chatId: 'c1',
    runId: 'r1',
    now: 3100,
    hasTool: false,
    toolLabel: null,
    writing: false,
    reasoningHeading: 'Comparing options',
    narratedHint: null,
    todoStep: null,
  });
  assert.equal(shown.thinkingHint, 'Comparing options');

  const alternatingToThinking = tracker.resolve({
    chatId: 'c1',
    runId: 'r1',
    now: 7700,
    hasTool: false,
    toolLabel: null,
    writing: false,
    reasoningHeading: 'Comparing options',
    narratedHint: null,
    todoStep: null,
  });
  assert.equal(alternatingToThinking.thinkingHint, null);

  const tooSoonAfterThinking = tracker.resolve({
    chatId: 'c1',
    runId: 'r1',
    now: 7750,
    hasTool: false,
    toolLabel: null,
    writing: false,
    reasoningHeading: 'Drafting summary',
    narratedHint: null,
    todoStep: null,
  });
  assert.equal(tooSoonAfterThinking.thinkingHint, null);

  const afterDwell = tracker.resolve({
    chatId: 'c1',
    runId: 'r1',
    now: 8300,
    hasTool: false,
    toolLabel: null,
    writing: false,
    reasoningHeading: 'Drafting summary',
    narratedHint: null,
    todoStep: null,
  });
  assert.equal(afterDwell.thinkingHint, 'Drafting summary');
});

test('resolveLiveWorkStatus keeps group/shared chats generic and ignores legacy goals without extras', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE conversation_goals(chatId TEXT PRIMARY KEY,account TEXT NOT NULL,scope TEXT NOT NULL,revision INTEGER NOT NULL,items TEXT NOT NULL,paused INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE conversation_goal_extras(chatId TEXT PRIMARY KEY,revision INTEGER NOT NULL,rootRunId TEXT NOT NULL,items TEXT NOT NULL);
  `);
  db.prepare('INSERT INTO conversation_goals VALUES (?,?,?,?,?,?,?)').run(
    'private-chat',
    'owner',
    's',
    1,
    JSON.stringify([{ text: 'Old legacy step', status: 'in_progress' }]),
    0,
    1,
  );

  const tracker = new LiveStatusTracker();
  tracker.noteTool('group-chat', 'web_read', 'Reading private.example.com', 4800, 'r2');
  tracker.noteTool('group-chat', null, null, 4820, 'r2');
  tracker.noteTool('private-chat', 'web_read', 'Reading old-run.example.com', 4800, 'r-old');
  tracker.noteTool('private-chat', null, null, 4820, 'r-old');
  const res = resolveLiveWorkStatus({
    db,
    running: new Map([
      ['private-chat', { id: 'r1', chatId: 'private-chat', rootRunId: 'root-new', created: 1 }],
      ['group-chat', { id: 'r2', chatId: 'group-chat', rootRunId: 'root-g', created: 1 }],
    ]),
    tools: new Map([['group-chat', { tool: 'web_read', label: 'Reading private.example.com' }]]),
    views: new Map([
      [
        'group-chat',
        {
          view: { value: null, subscribe: () => () => {} },
          mark: '',
          live: {
            generation: {
              message: { content: [{ type: 'thinking', thinking: '**Secret plan**' }] },
            },
          },
          writing: false,
          heading: 'Secret plan',
          timer: null,
          queued: false,
          unsubscribe: () => {},
        },
      ],
    ]),
    tracker,
    isPrivateChat: (chatId) => chatId === 'private-chat',
    now: 5000,
  });
  assert.equal(res.thinkingHints.get('private-chat'), undefined);
  assert.equal(res.toolLabels.get('group-chat'), 'Reading a webpage');
  assert.equal(res.thinkingHints.get('group-chat'), undefined);
});

test('LiveStatusNarrator preserves budget across steering, revokes on scope change, and cancels on activity', async () => {
  let clock = 10_000;
  let valid = true;
  let changed = 0;
  const calls: string[] = [];
  const pending = { release: null as ((value: string | null) => void) | null };
  let aborted = false;

  const narrator = new LiveStatusNarrator({
    triggerMs: 5000,
    minIntervalMs: 12_000,
    maxCallsPerRun: 2,
    now: () => clock,
    modelFor: () => ({ id: 'mini' }) as unknown as PiModel,
    changed: () => {
      changed += 1;
    },
    generate: (request) => {
      calls.push(`${request.phase}:${request.recentSteps.join(',')}`);
      if (calls.length === 1) return Promise.resolve('Comparing the travel options');
      return new Promise<string | null>((resolve) => {
        request.signal.addEventListener('abort', () => {
          aborted = true;
          resolve(null);
        });
        pending.release = resolve;
      });
    },
  });

  const controller = new AbortController();
  const assertCurrent = () => {
    if (!valid) throw new Error('scope changed');
  };
  narrator.prepare({
    runId: 'run-1',
    rootRunId: 'root-1',
    chatId: 'chat-1',
    botId: 'bot-1',
    account: 'owner',
    content: 'Compare trains to Edinburgh',
    signal: controller.signal,
    assertCurrent,
  });

  narrator.observeSilent({ chatId: 'chat-1', runId: 'run-1', silentMs: 5200, activeStep: null });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.length, 1);
  assert.equal(narrator.current('chat-1', 'run-1'), 'Comparing the travel options');
  assert.equal(changed, 1);

  narrator.prepare({
    runId: 'run-1',
    rootRunId: 'root-1',
    chatId: 'chat-1',
    botId: 'bot-1',
    account: 'owner',
    content: 'Steered prompt',
    signal: new AbortController().signal,
    assertCurrent,
  });
  clock += 1000;
  narrator.observeSilent({ chatId: 'chat-1', runId: 'run-1', silentMs: 5500, activeStep: null });
  assert.equal(calls.length, 1);

  narrator.recordTool('chat-1', 'run-1', 'Reading lner.co.uk');
  clock += 12_000;
  narrator.observeSilent({ chatId: 'chat-1', runId: 'run-1', silentMs: 5500, activeStep: null });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.length, 2);
  assert.equal(calls[1], 'between_tools:Reading lner.co.uk');

  valid = false;
  narrator.revalidateAll();
  pending.release?.('Stale status after share change');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(aborted, true);
  assert.equal(narrator.current('chat-1', 'run-1'), null);
});
