import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { BotComputerClear } from '../../../contracts/schemas/computers.ts';
import { parseState } from '@/data/schema';
import { PrivateNetworkGroup } from '@/settings/PrivateNetworkGroup';
import { ComputerDetails } from '@/panel/computer/ComputerDetails';
import { BOT, renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;
const cloud = { enabled: true, computers: [], jobs: [], notice: '' };
const running = {
  state: 'running',
  host: 'Rack server',
  passedOver: [{ name: 'Studio desktop', reason: 'offline' }],
  minutesThisMonth: 12.4,
  controlledBy: 'bot',
};

test('Close on a private range sends one request to close it', async () => {
  const { calls } = stubFetch(() => ({ privateRange: null }));
  const expiresAt = new Date(2026, 10, 20, 12).getTime();
  await renderInRouter(
    <PrivateNetworkGroup />,
    workspaceValue(
      snapshot({
        cloud,
        botComputers: {
          bot: {
            ...running,
            privateRange: { cidr: '192.168.1.0/24', reason: 'Back up the NAS', expiresAt },
          },
        },
      }),
      { chatId: 'here' },
    ),
  );
  const close = screen.getByRole('button', { name: 'Close 192.168.1.0/24' });
  fireEvent.click(close);
  fireEvent.click(close);
  await waitFor(() =>
    expect(calls.filter((c) => c.path === '/api/v1/bots/bot/computer/private-range')).toHaveLength(
      1,
    ),
  );
  expect(calls.find((c) => c.path === '/api/v1/bots/bot/computer/private-range')!.body).toEqual({
    remove: true,
  });
});

test('the range sheet sends one range, a reason and an end a week away', async () => {
  const { calls } = stubFetch((_path, body) => ({ privateRange: body }));
  await renderInRouter(
    <PrivateNetworkGroup />,
    workspaceValue(snapshot({ cloud, botComputers: { bot: running } }), { chatId: 'here' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open one range' }));
  const sheet = await screen.findByRole('dialog');
  const submit = within(sheet).getByRole('button', { name: 'Open range' });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(within(sheet).getByLabelText('Range'), {
    target: { value: ' 192.168.1.0/24 ' },
  });
  fireEvent.change(within(sheet).getByLabelText('Why'), { target: { value: 'Back up the NAS' } });
  const before = Date.now();
  fireEvent.click(submit);
  await waitFor(() =>
    expect(calls.filter((c) => c.path === '/api/v1/bots/bot/computer/private-range')).toHaveLength(
      1,
    ),
  );
  const body = calls.find((c) => c.path === '/api/v1/bots/bot/computer/private-range')!.body as {
    cidr: string;
    reason: string;
    expiresAt: number;
  };
  expect({ ...body, expiresAt: 0 }).toEqual({
    cidr: '192.168.1.0/24',
    reason: 'Back up the NAS',
    expiresAt: 0,
  });
  expect(body.expiresAt - before).toBeGreaterThanOrEqual(7 * 86_400_000);
  expect(body.expiresAt - before).toBeLessThan(7 * 86_400_000 + 60_000);
});

test('clearing asks once, retains a lost command for retry and checks its receipt without starting another deletion', async () => {
  let attempt = 0;
  const { calls } = stubFetch((path, body) => {
    if (path !== '/api/v1/bots/bot/computer/clear') return {};
    attempt++;
    if (attempt === 1) return {};
    return {
      operationId: BotComputerClear.parse(body).operationId,
      botId: bot.id,
      status: attempt === 2 ? 'clearing' : 'cleared',
      pendingHosts: attempt === 2 ? 1 : 0,
      message:
        attempt === 2
          ? 'Waiting for the offline host.'
          : 'Computer files and website sign-ins cleared. Your chats and Library copies stay.',
    };
  });
  await renderInRouter(<ComputerDetails bot={bot} />, workspaceValue(snapshot()));
  fireEvent.click(screen.getByRole('button', { name: 'Computer details' }));
  fireEvent.click(screen.getByRole('button', { name: 'Clear files and sign-ins' }));
  let dialog = await screen.findByRole('alertdialog');
  expect(within(dialog).getByText(/The files cannot be restored/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(attempt).toBe(0);
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Clear files and sign-ins' }));
  dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Clear files and sign-ins' }));
  await within(dialog).findByRole('alert');
  expect(attempt).toBe(1);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Clear files and sign-ins' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(screen.getByRole('status').textContent).toBe('Waiting for the offline host.');
  fireEvent.click(screen.getByRole('button', { name: 'Check clearing' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('sign-ins cleared'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  const commands = calls
    .filter((call) => call.path === '/api/v1/bots/bot/computer/clear')
    .map((call) => call.body);
  expect(commands).toHaveLength(3);
  expect(commands[0]).toEqual(
    expect.objectContaining({ operationId: expect.any(String), confirmed: true }),
  );
  expect(commands[1]).toEqual(commands[0]);
  expect(commands[2]).toEqual(commands[0]);
});
