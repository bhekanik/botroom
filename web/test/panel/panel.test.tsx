import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWorkspace, stubFetch, snapshot, workspaceValue, BOT } from '../workspace/harness';
import { LibraryTab } from '@/panel/library/LibraryTab';
import { parseState } from '@/data/schema';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;
const isLibrary = (path: string) => /^\/api\/v1\/bots\/[^/]+\/library$/.test(path);
const DELETE_REQUEST = '/api/v1/library/link%3As1/delete-request';

test('a sheet a request made offers Delete everything this request made, asks first, and posts once (D-680)', async () => {
  const flats = {
    id: 'link:s1',
    kind: 'link',
    jobId: '',
    name: 'Flats',
    url: 'https://docs.google.com/spreadsheets/d/abc',
    source: 'Google Sheets',
    bytes: 0,
    created: Date.now() - 10_000,
    chatId: 'here',
    mine: true,
    request: 3,
  };
  const { calls } = stubFetch((path) =>
    isLibrary(path) ? { data: { artifacts: [flats] } } : { data: { deleted: 3, failed: 0 } },
  );
  const deletes = () => calls.filter((c) => c.path === DELETE_REQUEST);
  renderWorkspace(<LibraryTab bot={bot} />, workspaceValue(snapshot()));
  fireEvent.click(await screen.findByRole('button', { name: 'More for Flats' }));
  fireEvent.click(
    await screen.findByRole('menuitem', { name: 'Delete everything this request made' }),
  );
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog.textContent).toContain('Delete all 3 items this request made?');
  expect(deletes()).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(deletes()).toHaveLength(1));
  expect(deletes()[0]!.body).toEqual({ context: 'session-a' });
});
