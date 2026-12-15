import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { parseState } from '@/data/schema';
import { DetailsTab } from '@/panel/details/DetailsTab';
import { WorkTab } from '@/panel/work/WorkTab';
import { BOT, renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;
const details = <DetailsTab bot={bot} />;
const work = <WorkTab bot={bot} />;
const schedule = (enabled: boolean) => ({
  id: 's1',
  botId: 'bot',
  chatId: 'here',
  prompt: 'Water the plants',
  spec: { type: 'daily', time: '09:00', timezone: 'Europe/London' },
  enabled,
  nextDue: null,
  lastDay: '',
  revision: 4,
  runsAsYou: true,
});
const withSchedule = (enabled: boolean) =>
  workspaceValue(snapshot({ schedules: [schedule(enabled)] }));

async function close(name: string) {
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

test('a sheet that was closed without saving opens again from the saved values', async () => {
  stubFetch();
  await renderInRouter(
    details,
    workspaceValue(snapshot({ bots: [{ ...BOT, instructions: 'Read the meter' }] })),
  );
  const box = async (name: string) =>
    (await screen.findByRole('textbox', { name })) as HTMLTextAreaElement;
  const reopened = async (opener: string | RegExp, field: string, cancel: string) => {
    const open = () => fireEvent.click(screen.getByRole('button', { name: opener }));
    open();
    const before = (await box(field)).value;
    fireEvent.change(await box(field), { target: { value: 'Unsaved text' } });
    await close(cancel);
    open();
    expect((await box(field)).value).toBe(before);
    await close(cancel);
  };
  await reopened(/^Instructions/, 'Instructions', 'Cancel');
});

test('a schedule sheet that was closed without saving opens again from the saved values', async () => {
  stubFetch();
  await renderInRouter(work, workspaceValue(snapshot()));
  const box = async (name: string) =>
    (await screen.findByRole('textbox', { name })) as HTMLTextAreaElement;
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Schedule a task…' }));
  open();
  const before = (await box('Task')).value;
  fireEvent.change(await box('Task'), { target: { value: 'Unsaved text' } });
  await close('Cancel');
  open();
  expect((await box('Task')).value).toBe(before);
  await close('Cancel');
});

test('the delete confirmation is empty each time it opens', async () => {
  stubFetch();
  await renderInRouter(details, workspaceValue(snapshot()));
  const open = async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Delete this bot/ }));
    return screen.findByRole('alertdialog');
  };
  await open();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: BOT.name } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await open();
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
});

test('a schedule switch follows the server again once the server has caught up', async () => {
  stubFetch((path) => (path.startsWith('/api/v1/schedules/s1') ? schedule(true) : {}));
  const view = await renderInRouter(work, withSchedule(false));
  const toggle = () => screen.getByRole('switch', { name: /“Water the plants”/ });
  fireEvent.click(toggle());
  expect(toggle().getAttribute('aria-checked')).toBe('true');
  await waitFor(() => expect(toggle().hasAttribute('data-disabled')).toBe(false));
  view.update(withSchedule(true));
  view.update(withSchedule(false));
  await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
});
