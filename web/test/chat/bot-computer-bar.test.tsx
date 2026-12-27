import { fireEvent, screen } from '@testing-library/react';
import { BotComputerBar } from '@/chat/BotComputerBar';
import { CloudComputer } from '@/panel/computer/CloudComputer';
import { panelSnapshot } from '@/data';
import { parseState } from '@/data/schema';
import { useWorkspace } from '@/workspace-context';
import { BOT, renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;
const on = { state: 'running', host: 'Rack server', controlledBy: 'bot', inUse: false };
const inUse = { ...on, inUse: true };
const withComputer = (computer: Record<string, unknown>, job: Record<string, unknown> = {}) =>
  snapshot({
    cloud: {
      enabled: true,
      computers: [],
      notice: '',
      jobs: [{ id: 'job', requestId: 'r', owner: false, state: 'leased', view: true, ...job }],
    },
    botComputers: { bot: computer },
  });
const value = (computer: Record<string, unknown>) => workspaceValue(withComputer(computer));
function Bar() {
  return <BotComputerBar bot={bot} chatId="here" state={useWorkspace().state} />;
}
const shown = () => document.querySelector('[data-bot-computer-bar]');

test('a computer that is on but not in use shows no banner', async () => {
  await renderInRouter(<Bar />, value(on));
  expect(shown()).toBeNull();
});

test('a hidden banner stays away for that use, and comes back for the next one', async () => {
  const view = await renderInRouter(<Bar />, value(inUse));
  expect(screen.getByText('Researcher is using its computer')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Hide computer banner' }));
  expect(shown()).toBeNull();
  view.update(value(inUse));
  expect(shown()).toBeNull();
  view.update(value(on));
  view.update(value(inUse));
  expect(screen.getByText('Researcher is using its computer')).toBeTruthy();
});

test('hiding the banner never hides a request for the person', async () => {
  const view = await renderInRouter(<Bar />, value(inUse));
  fireEvent.click(screen.getByRole('button', { name: 'Hide computer banner' }));
  view.update(value({ ...inUse, needsYou: true, needsReason: 'Sign in to the bank' }));
  expect(screen.getByRole('alert').textContent).toContain('Sign in to the bank');
});

test.each([
  [false, 'On, not in use'],
  [true, 'Researcher is working · live'],
])('the live screen with inUse %s says "%s"', async (used, label) => {
  stubFetch();
  const state = withComputer(on, { inUse: used });
  await renderInRouter(
    <CloudComputer bot={bot} chatId="here" cloud={panelSnapshot(state).cloud!} />,
    workspaceValue(state),
  );
  expect(screen.getByText(label)).toBeTruthy();
});

test('a computer banner this conversation cannot act on can be hidden', async () => {
  const elsewhere = {
    ...inUse,
    needsYou: true,
    needsReason: 'Sign in to the bank',
  };
  const noJob = (computer: Record<string, unknown>) =>
    workspaceValue(
      snapshot({
        cloud: { enabled: true, computers: [], notice: '', jobs: [] },
        botComputers: { bot: computer },
      }),
    );
  const view = await renderInRouter(<Bar />, noJob(elsewhere));
  expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Hide computer banner' }));
  expect(shown()).toBeNull();
  view.update(noJob(on));
  view.update(noJob(elsewhere));
  expect(shown()).toBeTruthy();
});
