import test from 'node:test';
import assert from 'node:assert/strict';
import { Type } from '@earendil-works/pi-ai';
import { ledgerTools } from '../../server/work/ledger-tools.ts';
import type { BotRow, ChatRow } from '../../server/store/index.ts';
import type { Schedule } from '../../server/work/schedules/automation.ts';
import type { WorkToolOptions } from '../../server/work/work-tool-contracts.ts';

type RegisteredTool = {
  name: string;
  execute: (
    args: Record<string, unknown>,
    api: { taskId: string },
    ctx: Record<string, unknown>,
    chat: ChatRow,
    bot: BotRow,
    capture: {
      run: { id: string; rootRunId: string; deadline: number; created: number };
      stopEpoch: number;
    },
  ) => unknown;
};

function makeFixture(
  schedules: Schedule[],
  requesterMap: Record<string, string> = {},
  teamOpenWork: Array<Record<string, unknown>> = [],
) {
  const bot = { id: 'bot-butler', name: 'ButlerBot' } as BotRow;
  const chat = { id: '2147.0', botId: 'bot-butler' } as ChatRow;
  const deps = {
    workItems: {
      catalog: () => ({ items: [], total: 0 }),
      teamCatalog: () => teamOpenWork,
      close: (_chatId: string, _account: string, args: { id: string; status: string }) => ({
        item: { id: args.id, status: args.status },
      }),
    },
    watches: { attach: <T>(items: T) => items },
    accountOf: () => 'owner',
    privacy: {
      chatAudience: () => new Set(['owner']),
      ownsBot: () => true,
      botUsableIn: () => true,
    },
    visibleIn: () => ({ schedules: (list: Schedule[]) => list }),
    automation: {
      list: () => schedules,
      requester: (id: string) => requesterMap[id] ?? 'owner',
    },
  } as unknown as WorkToolOptions<RegisteredTool>['deps'];
  const tools = ledgerTools<RegisteredTool>({
    Type,
    deps,
    tool: (name, _description, _parameters, execute) => ({
      name,
      execute: execute as unknown as RegisteredTool['execute'],
    }),
  });
  const byName = new Map(tools.map((item) => [item.name, item]));
  const api = { taskId: 'task-1' };
  const capture = {
    run: { id: 'run-1', rootRunId: 'run-1', deadline: Date.now() + 60_000, created: Date.now() },
    stopEpoch: 0,
  };
  return { byName, bot, chat, api, capture };
}

test('work_catalog and work_close surface only this bot’s enabled visible schedules', async () => {
  const schedules: Schedule[] = [
    {
      id: 'sched-corsair',
      botId: 'bot-butler',
      chatId: '2147.0',
      prompt: 'Routine: Corsair return delivery watch.',
      spec: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '12:00', timezone: 'Europe/London' },
      nextDue: Date.now() + 3_600_000,
      enabled: 1,
      lastDay: '',
      revision: 1,
    },
    {
      id: 'sched-paused',
      botId: 'bot-butler',
      chatId: '2147.0',
      prompt: 'Paused watch',
      spec: { type: 'daily', time: '09:00', timezone: 'Europe/London' },
      nextDue: null,
      enabled: 0,
      lastDay: '',
      revision: 1,
    },
    {
      id: 'sched-other-bot',
      botId: 'bot-other',
      chatId: '9999.0',
      prompt: 'Other bot schedule',
      spec: { type: 'daily', time: '09:00', timezone: 'Europe/London' },
      nextDue: Date.now() + 3_600_000,
      enabled: 1,
      lastDay: '',
      revision: 1,
    },
    {
      id: 'sched-other-owner-arrival',
      botId: 'bot-butler',
      chatId: '2147.0',
      prompt: 'Private arrival watch',
      spec: {
        type: 'arrival_watch',
        source: { tool: 'mail_search', args: {} },
        label: 'Watch mail',
        standing: ['mail_search'],
        everyMinutes: 15,
      },
      nextDue: Date.now() + 900_000,
      enabled: 1,
      lastDay: '',
      revision: 1,
    },
  ];
  const f = makeFixture(schedules, { 'sched-other-owner-arrival': 'account:other' });

  const catalog = (await f.byName
    .get('work_catalog')!
    .execute({}, f.api, {}, f.chat, f.bot, f.capture)) as {
    activeSchedules?: { id: string; prompt: string; schedule: string }[];
  };
  assert.equal(catalog.activeSchedules?.length, 1);
  assert.equal(catalog.activeSchedules?.[0]?.id, 'sched-corsair');
  assert.match(catalog.activeSchedules?.[0]?.prompt ?? '', /Corsair/);
  assert.ok((catalog.activeSchedules?.[0]?.schedule ?? '').length > 0);

  const closed = (await f.byName.get('work_close')!.execute(
    {
      id: 'work-1',
      expectedRevision: 1,
      status: 'cancelled',
      evidence: 'User said this item is done.',
    },
    f.api,
    {},
    f.chat,
    f.bot,
    f.capture,
  )) as {
    item: { id: string; status: string };
    activeSchedules?: { id: string }[];
    scheduleReminder?: string;
  };
  assert.equal(closed.item.status, 'cancelled');
  assert.deepEqual(
    closed.activeSchedules?.map((s) => s.id),
    ['sched-corsair'],
  );
  assert.match(closed.scheduleReminder ?? '', /manage_schedule/);
});

test('work_catalog and work_close omit activeSchedules when none are enabled', async () => {
  const f = makeFixture([]);
  const catalog = (await f.byName
    .get('work_catalog')!
    .execute({}, f.api, {}, f.chat, f.bot, f.capture)) as Record<string, unknown>;
  assert.equal('activeSchedules' in catalog, false);

  const closed = (await f.byName.get('work_close')!.execute(
    {
      id: 'work-1',
      expectedRevision: 1,
      status: 'cancelled',
      evidence: 'Cancelled.',
    },
    f.api,
    {},
    f.chat,
    f.bot,
    f.capture,
  )) as Record<string, unknown>;
  assert.equal('activeSchedules' in closed, false);
  assert.equal('scheduleReminder' in closed, false);
});

test('work_catalog trims long schedule prompts and omits internal teamOpenWork IDs', async () => {
  const longPrompt = `Routine: Morning brief. ${'Check mail, calendar, and tasks carefully. '.repeat(20)}`;
  const f = makeFixture(
    [
      {
        id: 'sched-morning',
        botId: 'bot-butler',
        chatId: '2147.0',
        prompt: longPrompt,
        spec: { type: 'daily', time: '07:00', timezone: 'Europe/London' },
        nextDue: Date.now() + 3_600_000,
        enabled: 1,
        lastDay: '',
        revision: 1,
      },
    ],
    {},
    [
      {
        id: 'work-sibling-1',
        botId: 'bot-finance',
        botName: 'FinanceBot',
        title: 'Invoice due Tuesday',
        status: 'open',
        waitingOn: 'Owner payment confirmation',
        nextAction: null,
        nextActionAt: '2026-12-22',
        updated: '2026-12-19',
      },
    ],
  );
  const catalog = (await f.byName
    .get('work_catalog')!
    .execute({}, f.api, {}, f.chat, f.bot, f.capture)) as {
    activeSchedules?: { id: string; prompt: string; schedule: string }[];
    teamOpenWork?: Array<Record<string, unknown>>;
  };
  assert.equal(catalog.activeSchedules?.length, 1);
  assert.ok((catalog.activeSchedules?.[0]?.prompt.length ?? 999) <= 160);
  assert.ok(catalog.activeSchedules?.[0]?.prompt.endsWith('…'));
  assert.deepEqual(catalog.teamOpenWork, [
    {
      botName: 'FinanceBot',
      title: 'Invoice due Tuesday',
      status: 'open',
      waitingOn: 'Owner payment confirmation',
      nextActionAt: '2026-12-22',
      updated: '2026-12-19',
    },
  ]);
});
