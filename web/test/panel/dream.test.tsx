import { fireEvent, screen, waitFor } from '@testing-library/react';
import { parseState } from '@/data/schema';
import { DreamSection } from '@/panel/details/DreamSection';
import {
  BOT,
  CHAT,
  renderInRouter,
  snapshot,
  stubFetch as stubRaw,
  v1,
  workspaceValue,
} from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

const stubFetch = (respond: Parameters<typeof v1>[0] = () => ({})) => stubRaw(v1(respond));
const bot = parseState({ bots: [BOT] }).bots[0]!;

test('the private desk can be excluded from Dreaming with the revision it was shown at', async () => {
  const path = '/api/v1/chats/a/dream/exclusion';
  const { calls } = stubFetch((url) =>
    url === path ? { chatId: 'a', revision: 4, excluded: true } : {},
  );
  const state = (excluded: boolean) =>
    snapshot({
      chats: [
        {
          ...CHAT,
          id: 'a',
          kind: 'desk',
          access: { mine: true },
          lifecycle: { revision: excluded ? 4 : 3, pinned: false, resolved: false, excluded },
        },
      ],
      dream: {
        settings: { enabled: true, spec: { type: 'daily', time: '03:00', timezone: 'UTC' } },
        jobs: [],
      },
    });
  const { update } = await renderInRouter(
    <DreamSection bot={bot} />,
    workspaceValue(state(false), { chatId: 'a' }),
    '/b/bot/c/a',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Exclude from Dreaming' }));
  await waitFor(() =>
    expect(calls.find((call) => call.path === path)?.body).toMatchObject({
      excluded: true,
      expectedRevision: 3,
      actionId: expect.any(String),
    }),
  );
  update(workspaceValue(state(true), { chatId: 'a' }));
  expect(screen.getByRole('button', { name: 'Include' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
});

test('Undo this dream asks first and posts the undo once only after the confirmation', async () => {
  const { calls } = stubFetch((path) =>
    path === '/api/v1/dream-jobs/job/undo'
      ? { jobId: 'job', restored: 1, removed: 1, undoneAt: Date.parse('2026-11-10T08:00:00Z') }
      : {},
  );
  const chat = {
    ...CHAT,
    id: 'a',
    lifecycle: { revision: 3, pinned: false, resolved: false, excluded: false },
  };
  const job = {
    id: 'job',
    status: 'completed',
    created: Date.parse('2026-11-10T03:00:00Z'),
    deadline: Date.parse('2026-11-10T03:00:45Z'),
    report: {
      covered: [{ chatId: 'a', entryId: 1 }],
      notes: [
        { id: 'n1', title: 'Harbor', status: 'applied' },
        { id: 'n2', title: 'Venue', status: 'applied' },
      ],
    },
    rollback: { available: true, noteCount: 2, undoneAt: null },
  };
  await renderInRouter(
    <DreamSection bot={bot} />,
    workspaceValue(
      snapshot({ chats: [chat], dream: { settings: { enabled: false }, jobs: [job] } }),
      { chatId: 'a' },
    ),
    '/b/bot/c/a',
  );
  const undos = () => calls.filter((c) => c.path === '/api/v1/dream-jobs/job/undo');
  fireEvent.click(screen.getByRole('button', { name: 'Undo this dream' }));
  expect(await screen.findByRole('alertdialog')).toBeTruthy();
  expect(undos()).toHaveLength(0);
  fireEvent.click(screen.getAllByRole('button', { name: 'Undo this dream' }).at(-1)!);
  await waitFor(() => expect(undos()).toHaveLength(1));
});
