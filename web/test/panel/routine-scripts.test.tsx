import { fireEvent, screen, within } from '@testing-library/react';
import { parseState } from '@/data/schema';
import { DetailsTab } from '@/panel/details/DetailsTab';
import { BOT, renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';
import { skillSnapshot } from '../settings/skill-fixtures';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;

test('Routine scripts row opens sheet to inspect source, reset cursor, and delete a script', async () => {
  let scripts = [
    {
      name: 'morning-brief',
      description: 'Fetch weather and calendar and diff against cursor',
      version: 2,
      runCount: 4,
      successCount: 4,
      failureCount: 0,
      lastRunAt: Date.now() - 60_000,
      lastStatus: 'ok' as const,
      lastDurationMs: 92,
      hasState: true,
      updatedAt: Date.now() - 60_000,
      live: {
        status: 'waiting' as const,
        startedAt: Date.now() - 60_000,
        wakeAt: Date.now() + 3_600_000,
        waitingFor: ['reply'],
      },
    },
  ];
  let state: unknown = { cursor: 'evt-9' };

  stubFetch((path) => {
    if (path.endsWith('/heartbeat'))
      return {
        heartbeat: { botId: bot.id, state: 'dormant', quietWindows: [], intervalMinutes: 1440 },
      };
    if (path.endsWith('/routine-scripts')) return { botId: bot.id, scripts };
    if (path.endsWith('/routine-scripts/morning-brief'))
      return {
        botId: bot.id,
        script: {
          ...scripts[0]!,
          id: 'rs-1',
          code: 'return { ok: true, nextState: { cursor: "evt-10" } };',
          sha256: 'abcdef1234567890',
          inputExample: null,
          state,
          lastError: null,
          createdAt: Date.now() - 120_000,
        },
      };
    if (path.endsWith('/routine-scripts/morning-brief/reset-state')) {
      state = null;
      scripts = scripts.map((s) => ({ ...s, hasState: false }));
      return {
        botId: bot.id,
        script: {
          ...scripts[0]!,
          id: 'rs-1',
          code: 'return { ok: true, nextState: { cursor: "evt-10" } };',
          sha256: 'abcdef1234567890',
          inputExample: null,
          state: null,
          lastError: null,
          createdAt: Date.now() - 120_000,
        },
      };
    }
    if (path.endsWith('/routine-scripts/morning-brief/delete')) {
      scripts = [];
      return { botId: bot.id, name: 'morning-brief', deleted: true };
    }
    return skillSnapshot();
  });

  await renderInRouter(<DetailsTab bot={bot} />, workspaceValue(snapshot()));

  const row = await screen.findByRole('button', { name: /Routine scripts.*1 script/i });
  fireEvent.click(row);

  const sheet = await screen.findByRole('dialog');
  const scriptButton = await within(sheet).findByRole('button', { name: /morning-brief/i });
  expect(within(scriptButton).getByText('Waiting')).toBeTruthy();
  expect(
    within(scriptButton).getByText(/^Waits for “reply”, until .+ at the latest$/),
  ).toBeTruthy();
  fireEvent.click(scriptButton);

  expect(await screen.findByText(/return \{ ok: true, nextState/)).toBeTruthy();
  expect(await screen.findByText(/"cursor": "evt-9"/)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /Reset cursor/i }));
  expect(await screen.findByText(/Cleared saved cursor for morning-brief/i)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /Delete script/i }));
  const confirm = await screen.findByRole('alertdialog');
  const confirmBtn = confirm.querySelector('button:last-child') as HTMLButtonElement;
  fireEvent.click(confirmBtn);

  expect(await screen.findByText(/has no saved routine scripts yet/i)).toBeTruthy();
});
