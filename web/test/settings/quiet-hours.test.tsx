import { fireEvent, screen, waitFor } from '@testing-library/react';
import { QuietHoursGroup } from '@/settings/QuietHoursGroup';
import {
  renderWorkspace,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

afterEach(() => vi.unstubAllGlobals());

const sleep = { kind: 'daily', start: '22:30', end: '07:00', label: 'Sleep' };
const family = { kind: 'daily', start: '19:00', end: '21:00', label: 'Family time' };
const initial = { revision: 1, windows: [sleep] };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const show = (respond: (body: unknown) => unknown) => {
  const { calls } = stubFetch((_, body) => respond(body));
  renderWorkspace(<QuietHoursGroup />, workspaceValue(snapshot()));
  return () => calls.filter((c) => c.body).map((c) => c.body);
};

it('waits for saved hours before adding a preset and removes only the chosen window', async () => {
  let finish!: (data: typeof initial) => void;
  const slow = new Promise<typeof initial>((resolve) => {
    finish = resolve;
  });
  let revision = 1;
  const writes = show((body) => (body ? { ...body, revision: ++revision } : slow));
  expect(screen.getByText('Checking quiet hours…')).toBeTruthy();
  expect(screen.queryByText('No quiet hours set for all bots')).toBeNull();
  expect(button('Add window').hasAttribute('disabled')).toBe(true);
  click(/^\+ Family/);
  expect(writes()).toEqual([]);
  finish(initial);
  await screen.findByText(/^Sleep:/);
  click(/^\+ Sleep/);
  click(/^\+ Family/);
  await screen.findByText(/^Family time:/);
  click(/^\+ Family/);
  click(/^Remove Sleep/);
  await waitFor(() => expect(screen.queryByText(/^Sleep:/)).toBeNull());
  expect(screen.getByText(/^Family time:/)).toBeTruthy();
  expect(writes()).toEqual([
    { expectedRevision: 1, windows: [sleep, family] },
    { expectedRevision: 2, windows: [family] },
  ]);
});

it('keeps editing locked after a failed or incomplete read until a retry supplies a revision', async () => {
  const reads = [
    v1Error('Offline'),
    { windows: [] },
    { revision: 0, windows: [null] },
    { revision: 0, windows: [] },
  ];
  const writes = show((body) => (body ? initial : reads.shift()));
  for (let i = 0; i < 3; i++) {
    await screen.findByText('Couldn’t load quiet hours.');
    expect(screen.queryByText('No quiet hours set for all bots')).toBeNull();
    click(/^\+ Family/);
    click('Try again');
  }
  await screen.findByText('No quiet hours set for all bots');
  click(/^\+ Sleep/);
  await screen.findByText(/^Sleep:/);
  expect(writes()).toEqual([{ expectedRevision: 0, windows: [sleep] }]);
});

it('refreshes a stale revision and keeps the draft for an explicit retry', async () => {
  const custom = { ...sleep, label: 'Rest' };
  const replies = [
    { revision: 0, windows: [] },
    v1Error('Quiet hours changed while you were editing. Reload and try again.'),
    { revision: 1, windows: [family] },
    { revision: 2, windows: [family, custom] },
  ];
  const writes = show(() => replies.shift());
  await screen.findByText('No quiet hours set for all bots');
  click('Add window');
  fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Rest' } });
  click('Save');
  const warning = await screen.findByText(/Quiet hours changed elsewhere/);
  expect(document.activeElement?.contains(warning)).toBe(true);
  expect(warning.compareDocumentPosition(screen.getByText(/^Family time:/))).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  expect(screen.getByText(/^Family time:/)).toBeTruthy();
  expect(screen.getByDisplayValue('Rest')).toBeTruthy();
  expect(writes()).toHaveLength(1);
  click('Save');
  await screen.findByText(/^Rest:/);
  expect(screen.queryByLabelText('Label')).toBeNull();
  expect(writes()).toEqual([
    { expectedRevision: 0, windows: [custom] },
    { expectedRevision: 1, windows: [family, custom] },
  ]);
});

it('checks a lost reply without repeating the write, even if the check also fails', async () => {
  const reads = [initial, v1Error('Offline'), { revision: 2, windows: [sleep, family] }];
  const writes = show((body) => {
    if (body) throw new TypeError('Offline');
    return reads.shift();
  });
  await screen.findByText(/^Sleep:/);
  click(/^\+ Family/);
  await screen.findByText('Couldn’t load quiet hours.');
  click(/^\+ Family/);
  click('Try again');
  await screen.findByText(/^Family time:/);
  expect(screen.getByText(/^Sleep:/)).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(writes()).toHaveLength(1);
});

it('retains an unfinished custom window when a preset is removed or a change is refused', async () => {
  const empty = { revision: 2, windows: [] };
  const error = 'Quiet window start and end cannot be the same time.';
  const replies = [initial, empty, v1Error(error), empty];
  const writes = show(() => replies.shift());
  await screen.findByText(/^Sleep:/);
  click('Add window');
  fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Rest' } });
  fireEvent.change(screen.getByLabelText('End'), { target: { value: '22:30' } });
  click(/^Remove Sleep/);
  await screen.findByText('No quiet hours set for all bots');
  expect(screen.getByDisplayValue('Rest')).toBeTruthy();
  click('Save');
  await screen.findByText(error);
  expect(screen.getByDisplayValue('Rest')).toBeTruthy();
  expect(writes()).toHaveLength(2);
});

it('removes one occurrence from an existing duplicate pair', async () => {
  const writes = show((body) => (body ? initial : { revision: 0, windows: [sleep, sleep] }));
  const actions = await screen.findAllByRole('button', { name: /^Remove Sleep/ });
  fireEvent.click(actions[1]!);
  await waitFor(() => expect(screen.getAllByText(/^Sleep:/)).toHaveLength(1));
  expect(writes()).toEqual([{ expectedRevision: 0, windows: [sleep] }]);
});

it('shows the unchanged list if a lost reply leaves the change unconfirmed', async () => {
  const writes = show((body) => {
    if (body) throw new TypeError('Offline');
    return initial;
  });
  await screen.findByText(/^Sleep:/);
  click(/^Remove Sleep/);
  await screen.findByText(/Couldn’t confirm your change/);
  expect(screen.getByText(/^Sleep:/)).toBeTruthy();
  expect(writes()).toEqual([{ expectedRevision: 1, windows: [] }]);
});

it('reopens confirmed quiet hours immediately in the same session', async () => {
  const { calls } = stubFetch(() => initial);
  const value = workspaceValue(snapshot({ attention: { context: 'session' } }));
  const view = renderWorkspace(<QuietHoursGroup />, value);
  await screen.findByText(/^Sleep:/);
  view.rerenderWith(value, null);
  view.rerenderWith(value, <QuietHoursGroup />);
  expect(screen.getByText(/^Sleep:/)).toBeTruthy();
  expect(calls).toHaveLength(1);
});
