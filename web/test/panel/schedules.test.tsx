import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  snapshot,
  renderWorkspace,
  stubFetch as stubRaw,
  v1,
  workspaceValue,
} from '../workspace/harness';
import { emptyForm, formFromSpec, specFromForm } from '@/data/schedule-spec';
import { ScheduleChangeCard } from '@/chat/cards/ScheduleCards';
import { WorkTab } from '@/panel/work/WorkTab';
import { resetDecisions } from '@/decision-cards';
import { parseState } from '@/data/schema';
import { BOT } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
const stubFetch = (respond: Parameters<typeof v1>[0] = () => ({})) => stubRaw(v1(respond));
afterEach(() => {
  vi.unstubAllGlobals();
  resetDecisions();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;
const LONDON = 'Europe/London';
const changedElsewhere = (extra: Record<string, unknown> = {}) =>
  workspaceValue(
    snapshot({
      schedules: [
        schedule({
          prompt: 'Changed elsewhere',
          spec: { type: 'daily', time: '18:00', timezone: LONDON },
          revision: 5,
          ...extra,
        }),
      ],
    }),
  );
const schedule = (extra: Record<string, unknown> = {}) => ({
  id: 's1',
  botId: 'bot',
  chatId: 'here',
  prompt: 'Water the plants',
  spec: { type: 'daily', time: '09:00', timezone: LONDON },
  enabled: false,
  nextDue: null,
  lastDay: '',
  revision: 4,
  runsAsYou: true,
  ...extra,
});

describe('schedule shapes', () => {
  test('the form builds the exact bodies the server accepts and round-trips a stored spec', () => {
    const form = emptyForm(LONDON);
    expect(specFromForm({ ...form, repeat: 'weekly', days: [5, 1], time: '07:30' })).toEqual({
      type: 'weekly',
      days: [1, 5],
      time: '07:30',
      timezone: LONDON,
    });
    expect(specFromForm({ ...form, repeat: 'monthly', day: 'last', time: '09:00' })).toEqual({
      type: 'monthly',
      day: 'last',
      time: '09:00',
      timezone: LONDON,
    });
    expect(
      specFromForm({
        ...form,
        repeat: 'interval',
        minutes: '120',
        windowed: true,
        days: [1, 2, 3, 4, 5],
        start: '08:00',
        end: '22:00',
      }),
    ).toEqual({
      type: 'interval',
      minutes: 120,
      days: [1, 2, 3, 4, 5],
      start: '08:00',
      end: '22:00',
      timezone: LONDON,
    });
    expect(specFromForm({ ...form, repeat: 'once', at: '2026-12-01T09:00' })).toEqual({
      type: 'once',
      at: new Date('2026-12-01T09:00').toISOString(),
    });
    const stored = {
      type: 'interval',
      minutes: 30,
      days: [0, 1, 2, 3, 4, 5],
      start: '07:00',
      end: '21:30',
      timezone: LONDON,
    };
    expect(specFromForm(formFromSpec(stored, 'UTC'))).toEqual(stored);
  });
});

describe('editing and deleting in Details', () => {
  test('an edit sends the new shape with the revision it was opened at, once', async () => {
    const { posts } = stubFetch((path) =>
      path === '/api/v1/schedules/preview'
        ? { occurrences: [Date.parse('2026-11-09T09:00:00Z')] }
        : path === '/api/v1/schedules/s1/edit'
          ? {
              schedule: schedule({ prompt: 'Water the plants and the herbs', revision: 5 }),
              changed: true,
              auditId: 41,
              revision: 5,
            }
          : {},
    );
    const value = workspaceValue(snapshot({ schedules: [schedule()] }));
    const work = <WorkTab bot={bot} />;
    const shown = renderWorkspace(work, value);
    fireEvent.click(screen.getByRole('button', { name: 'Edit “Water the plants”' }));
    expect(await screen.findByRole('heading', { name: 'Edit schedule' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Task'), {
      target: { value: 'Water the plants and the herbs' },
    });
    shown.rerenderWith(changedElsewhere(), work);
    await screen.findByText(/next runs/);
    const save = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() =>
      expect(posts().filter((c) => c.path === '/api/v1/schedules/s1/edit')).toHaveLength(1),
    );
    expect(posts().find((c) => c.path === '/api/v1/schedules/s1/edit')!.body).toEqual({
      prompt: 'Water the plants and the herbs',
      spec: { type: 'daily', time: '09:00', timezone: LONDON },
      expectedRevision: 4,
    });
  });

  test('delete sends the revision and Undo restores through the preference undo', async () => {
    const { posts } = stubFetch((path) =>
      path === '/api/v1/schedules/preview'
        ? { occurrences: [1] }
        : path === '/api/v1/schedules/s1/delete'
          ? { deleted: true, botId: 'bot', auditId: 52, revision: 5 }
          : {},
    );
    const work = <WorkTab bot={bot} />;
    const shown = renderWorkspace(work, workspaceValue(snapshot({ schedules: [schedule()] })));
    fireEvent.click(screen.getByRole('button', { name: 'Edit “Water the plants”' }));
    const remove = await screen.findByRole('button', { name: 'Delete' });
    shown.rerenderWith(changedElsewhere(), work);
    fireEvent.click(remove);
    await waitFor(() =>
      expect(posts().find((c) => c.path === '/api/v1/schedules/s1/delete')?.body).toEqual({
        expectedRevision: 4,
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(posts().find((c) => c.path === '/api/v1/preferences/undo')?.body).toEqual({
        botId: 'bot',
        id: 52,
        expectedRevision: 52,
      }),
    );
  });
});

describe('arrival watches', () => {
  const watch = (extra: Record<string, unknown> = {}) =>
    schedule({
      id: 'w1',
      enabled: true,
      spec: {
        type: 'arrival_watch',
        source: { tool: 'mail_search', args: { accountId: 'mail_x', query: { from: 'a@b.test' } } },
        label: 'me@example.test',
        everyMinutes: 5,
      },
      watchLastArrival: null,
      ...extra,
    });

  test('a watch row says what it watches and when it last found something, and offers Pause and Remove', async () => {
    const { posts } = stubFetch();
    renderWorkspace(
      <WorkTab bot={bot} />,
      workspaceValue(snapshot({ schedules: [watch({ watchLastArrival: Date.now() - 120_000 })] })),
    );
    expect(await screen.findByText('Mail watch')).toBeTruthy();
    expect(
      screen.getByText(/new mail in me@example.test from a@b.test · every 5 minutes/),
    ).toBeTruthy();
    expect(screen.getByText(/Last arrival/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() =>
      expect(posts().find((c) => c.path === '/api/v1/schedules/w1/enabled')?.body).toEqual({
        enabled: false,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(posts().some((c) => c.path === '/api/v1/schedules/w1/delete')).toBe(true),
    );
  });

  test('Change saves exactly the ticked standing actions against the revision shown, and an unticked one is withdrawn', async () => {
    const saved = schedule({ id: 'w1', revision: 5 });
    const { posts } = stubFetch((path) =>
      path === '/api/v1/schedules/w1/standing'
        ? { schedule: saved, changed: true, revision: 5 }
        : {},
    );
    const tab = <WorkTab bot={bot} />;
    const at = (extra: Record<string, unknown> = {}) =>
      workspaceValue(
        snapshot({
          schedules: [
            watch({
              ...extra,
              spec: {
                type: 'arrival_watch',
                source: { tool: 'gmail_search', args: { accountId: 'mail_x', query: {} } },
                label: 'me@example.test',
                everyMinutes: 5,
                standing: ['mail_archive', 'mail_mark_read'],
              },
            }),
          ],
        }),
      );
    const shown = renderWorkspace(tab, at());
    expect(
      await screen.findByText('Does on its own: archive the mail, mark the mail read'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Archive the mail' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Put one of your labels/ }));
    expect(posts().filter((call) => call.path.endsWith('/standing'))).toEqual([]);
    shown.rerenderWith(at({ revision: 6 }), tab);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(posts().find((call) => call.path.endsWith('/standing'))?.body).toEqual({
        standing: ['mail_mark_read', 'mail_label'],
        expectedRevision: 4,
      }),
    );
  });

  test('a failed check is said plainly, and a watch that is not yours has no buttons', async () => {
    stubFetch();
    renderWorkspace(
      <WorkTab bot={bot} />,
      workspaceValue(
        snapshot({ schedules: [watch({ watchProblem: 'read_failed', runsAsYou: false })] }),
      ),
    );
    expect(await screen.findByText(/Could not check this source/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });
});

describe('another bot’s proposed changes', () => {
  const change = (extra: Record<string, unknown> = {}) =>
    parseState({
      scheduleChanges: [
        {
          id: 'c1',
          chatId: 'here',
          botId: 'ledger',
          status: 'pending',
          created: 1,
          canDecide: true,
          note: null,
          changes: [
            {
              scheduleId: 'a',
              action: 'edit',
              before: {
                prompt: 'Daily check',
                spec: { type: 'daily', time: '07:30', timezone: LONDON },
                enabled: false,
              },
              after: {
                prompt: 'Daily check, including both watches',
                spec: { type: 'daily', time: '07:30', timezone: LONDON },
                enabled: false,
              },
            },
            {
              scheduleId: 'b',
              action: 'delete',
              before: {
                prompt: '<img src=x onerror=alert(1)>',
                spec: { type: 'daily', time: '09:00', timezone: LONDON },
                enabled: false,
              },
              after: null,
            },
          ],
          ...extra,
        },
      ],
    }).scheduleChanges[0]!;

  test('approving sends one decision for all of them; text stays text', async () => {
    const { posts } = stubFetch();
    const state = snapshot({ bots: [BOT, { ...BOT, id: 'ledger', name: 'Ledger' }] });
    const { container } = renderWorkspace(
      <ScheduleChangeCard proposal={change()} />,
      workspaceValue(state),
    );
    expect(screen.getByRole('heading', { name: 'Change Ledger’s schedules?' })).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    const apply = screen.getByRole('button', { name: 'Change it' });
    fireEvent.click(apply);
    fireEvent.click(apply);
    await waitFor(() =>
      expect(posts().filter((c) => c.path === '/api/v1/schedule-changes/c1/decision')).toHaveLength(
        1,
      ),
    );
    expect(posts()[0]!.body).toEqual({ approved: true });
  });
});

test('after an unreadable receipt, Run now retries the same request before starting a new one', async () => {
  let readable = false;
  const { posts } = stubFetch((path) =>
    path === '/api/v1/schedules/s1/run'
      ? readable
        ? { scheduleId: 's1', occurrenceId: 'schedule-s1-run-a', replayed: true }
        : {}
      : {},
  );
  renderWorkspace(<WorkTab bot={bot} />, workspaceValue(snapshot({ schedules: [schedule()] })));
  const button = screen.getByRole('button', { name: 'Run “Water the plants” now' });
  const attempts = () => posts().filter((call) => call.path === '/api/v1/schedules/s1/run');
  fireEvent.click(button);
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Couldn’t confirm the run. Press Run now to check the same request.',
  );

  readable = true;
  fireEvent.click(button);
  expect(await screen.findByText('Run requested.')).toBeTruthy();
  expect(
    screen.queryByText('Couldn’t confirm the run. Press Run now to check the same request.'),
  ).toBeNull();
  expect(attempts()).toHaveLength(2);
  expect(attempts()[1]!.body).toEqual(attempts()[0]!.body);

  fireEvent.click(button);
  await waitFor(() => expect(attempts()).toHaveLength(3));
  expect(attempts()[2]!.body).not.toEqual(attempts()[1]!.body);
});

test('Schedule a task needs a task first, previews the next runs, then creates the exact daily spec once', async () => {
  const { posts } = stubFetch((path) =>
    path === '/api/v1/schedules/preview'
      ? { occurrences: [Date.parse('2026-11-09T09:00:00Z')] }
      : path === '/api/v1/chats/here/schedules'
        ? { schedule: schedule({ prompt: 'Read the meter', enabled: true }), replayed: false }
        : {},
  );
  renderWorkspace(<WorkTab bot={bot} />, workspaceValue(snapshot({ schedules: [] })));
  fireEvent.click(screen.getByRole('button', { name: 'Schedule a task…' }));
  const create = (await screen.findByRole('button', {
    name: 'Create schedule',
  })) as HTMLButtonElement;
  expect(create.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Task'), { target: { value: 'Read the meter' } });
  expect(await screen.findByText('Daily at 09:00 · next runs')).toBeTruthy();
  await waitFor(() => expect(create.disabled).toBe(false));
  fireEvent.click(create);
  fireEvent.click(create);
  await waitFor(() =>
    expect(posts().filter((c) => c.path === '/api/v1/chats/here/schedules')).toHaveLength(1),
  );
  expect(posts().find((c) => c.path === '/api/v1/chats/here/schedules')!.body).toEqual({
    prompt: 'Read the meter',
    spec: { type: 'daily', time: '09:00', timezone: LONDON },
    confirmed: true,
    requestId: expect.stringMatching(/^[A-Za-z0-9_-]{8,80}$/),
  });
});

test('a schedule problem can be dismissed', async () => {
  stubFetch(() => ({}));
  renderWorkspace(<WorkTab bot={bot} />, workspaceValue(snapshot({ schedules: [schedule()] })));
  fireEvent.click(screen.getByRole('button', { name: 'Run “Water the plants” now' }));
  const problem = await screen.findByText(/Couldn’t confirm the run/);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss this problem' }));
  expect(problem.isConnected).toBe(false);
});
