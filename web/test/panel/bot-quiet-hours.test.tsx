import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { HeartbeatSection } from '@/panel/details/HeartbeatSection';
import {
  renderWorkspace,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

afterEach(() => vi.unstubAllGlobals());

const context = workspaceValue(snapshot());
const bot = context.state.bots[0]!;
const draft = { kind: 'daily', start: '06:00', end: '07:00', label: 'Before breakfast' };
const other = { ...draft, label: 'Family' };
const status = (...quietWindows: (typeof draft)[]) => ({
  heartbeat: { botId: bot.id, state: 'active', intervalMinutes: 60, quietWindows },
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const clickEnabled = async (name: string) => {
  await waitFor(() =>
    expect(screen.getByRole('button', { name }).matches(':disabled')).toBe(false),
  );
  click(name);
};
const show = (respond: (body: unknown) => unknown) => {
  const { calls } = stubFetch((_, body) => respond(body));
  const view = renderWorkspace(<HeartbeatSection bot={bot} mine />, context);
  return { view, writes: () => calls.filter((call) => call.body).map((call) => call.body) };
};
const add = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
  fireEvent.change(screen.getByLabelText('Label'), { target: { value: draft.label } });
  fireEvent.change(screen.getByLabelText('Start'), { target: { value: draft.start } });
  click('Save');
};

it('shows each saved label once and restores the workspace guidance after the last removal', async () => {
  const long = { ...other, label: 'Breakfast'.repeat(8) };
  const replies = [status(long, draft), status(draft), status()];
  const { writes } = show(() => replies.shift());
  await screen.findByText('Daily plan');
  expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Plan now' })).toBeTruthy();
  expect(screen.getAllByText(/Breakfast/)).toHaveLength(1);
  expect(screen.getAllByText(/Before breakfast/)).toHaveLength(1);
  expect(screen.queryByText(/workspace quiet hours end/)).toBeNull();
  click(`Remove ${long.label}: Daily 06:00–07:00`);
  await waitFor(() => expect(screen.queryByText(/Breakfast/)).toBeNull());
  await clickEnabled('Remove Before breakfast: Daily 06:00–07:00');
  await screen.findByText(/workspace quiet hours end/);
  expect(writes()).toEqual([
    { quietWindows: [draft], expectedQuietWindows: [long, draft] },
    { quietWindows: [], expectedQuietWindows: [draft] },
  ]);
});

it('keeps the label and time after refusal and closes only after an explicit successful retry', async () => {
  let first = true;
  const { writes } = show((body) => {
    if (!body) return status(other);
    if (!first) return status(other, draft);
    first = false;
    return v1Error('Could not save these hours.');
  });
  await add();
  expect(await screen.findByText('Could not save these hours.')).toBe(document.activeElement);
  expect(screen.getByDisplayValue(draft.label)).toBeTruthy();
  expect(screen.getByDisplayValue(draft.start)).toBeTruthy();
  expect(writes()).toHaveLength(1);
  await clickEnabled('Save');
  await screen.findByRole('button', { name: /^Remove Before breakfast/ });
  expect(screen.queryByLabelText('Label')).toBeNull();
  expect(writes()).toEqual(
    Array(2).fill({ quietWindows: [other, draft], expectedQuietWindows: [other] }),
  );
});

it('blocks a second submission and confirms a lost reply with a read', async () => {
  let finish!: () => void;
  const slow = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let landed = false;
  const { writes } = show(async (body) => {
    if (!body) return landed ? status(draft) : status();
    await slow;
    landed = true;
    throw new TypeError('Offline');
  });
  await add();
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(screen.getByLabelText('Label').matches(':disabled')).toBe(true);
  click('Save');
  finish();
  await screen.findByRole('button', { name: /^Remove Before breakfast/ });
  expect(screen.queryByLabelText('Label')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(writes()).toHaveLength(1);
});

it('checks labels after a lost reply and keeps the draft when saved hours differ', async () => {
  const reads = [status(), status(other)];
  const { writes } = show((body) => {
    if (body) throw new TypeError('Offline');
    return reads.shift();
  });
  await add();
  expect(
    await screen.findByText('Can’t reach Botroom. Check your connection, then try again.'),
  ).toBe(document.activeElement);
  expect(screen.getByDisplayValue(draft.label)).toBeTruthy();
  expect(writes()).toEqual([{ quietWindows: [draft], expectedQuietWindows: [] }]);
});

it('blocks changes until a failed conflict read recovers and sends the latest saved list on retry', async () => {
  const replies = [
    status(),
    v1Error('Quiet hours changed elsewhere.', 409),
    v1Error('Offline'),
    status(other),
    status(other, draft),
  ];
  const { writes } = show(() => replies.shift());
  await add();
  await screen.findByText(/Couldn’t update heartbeat status/);
  expect(screen.getByRole('button', { name: 'Try again' })).toBe(document.activeElement);
  click('Save');
  expect(writes()).toHaveLength(1);
  await clickEnabled('Try again');
  await screen.findByRole('button', { name: /^Remove Family/ });
  expect(screen.getByDisplayValue(draft.label)).toBeTruthy();
  await clickEnabled('Save');
  await screen.findByRole('button', { name: /^Remove Before breakfast/ });
  expect(writes()).toEqual([
    { quietWindows: [draft], expectedQuietWindows: [] },
    { quietWindows: [other, draft], expectedQuietWindows: [other] },
  ]);
});

it('reveals a stale removal beside the saved list without resubmitting it', async () => {
  const replies = [status(draft), v1Error('Quiet hours changed elsewhere.', 409), status(other)];
  const { writes } = show(() => replies.shift());
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
  try {
    fireEvent.click(await screen.findByRole('button', { name: /^Remove Before breakfast/ }));
    const warning = await screen.findByText('Quiet hours changed elsewhere.');
    expect(document.activeElement).toBe(warning);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    expect(screen.getByRole('button', { name: /^Remove Family/ })).toBeTruthy();
    expect(writes()).toEqual([{ quietWindows: [], expectedQuietWindows: [draft] }]);
  } finally {
    scroll.mockRestore();
  }
});

it('removes only the selected duplicate', async () => {
  const { writes } = show((body) => (body ? status(other, draft) : status(draft, other, draft)));
  const matches = await screen.findAllByRole('button', { name: /^Remove Before breakfast/ });
  fireEvent.click(matches[0]!);
  await waitFor(() =>
    expect(screen.getAllByRole('button', { name: /^Remove Before breakfast/ })).toHaveLength(1),
  );
  expect(writes()).toEqual([
    { quietWindows: [other, draft], expectedQuietWindows: [draft, other, draft] },
  ]);
});

it('leaves no draft or delayed save on the next bot', async () => {
  let finish!: () => void;
  const slow = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let switched = false;
  const { view, writes } = show(async (body) => {
    if (!body) return switched ? { heartbeat: { ...status().heartbeat, botId: 'next' } } : status();
    await slow;
    return status(draft);
  });
  await add();
  await waitFor(() => expect(writes()).toHaveLength(1));
  switched = true;
  view.rerenderWith(context, <HeartbeatSection bot={{ ...bot, id: 'next' }} mine />);
  await screen.findByRole('button', { name: 'Add' });
  await act(async () => finish());
  expect(screen.queryByLabelText('Label')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Remove Before breakfast/ })).toBeNull();
});
