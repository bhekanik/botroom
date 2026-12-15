import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SecretsSection } from '@/settings/SecretsSection';
import {
  BOT,
  renderWorkspace,
  snapshot,
  stubFetch,
  v1,
  workspaceValue,
} from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
});

const bots = [
  { id: BOT.id, name: BOT.name },
  { id: 'b2', name: 'Helper' },
  { id: 'b3', name: 'Courier' },
];
const row = (over: { botIds: string[]; allBots?: boolean }) => ({
  id: 'secret-1',
  allBots: false,
  name: 'github_token',
  label: 'GitHub token',
  purpose: '',
  created: 1,
  updated: 1,
  lastUsed: null,
  readable: true,
  fields: [{ name: 'value', label: 'GitHub token', secret: true }],
  botNames: over.botIds.map((id) => bots.find((b) => b.id === id)?.name ?? 'A deleted bot'),
  use: { hosts: [], commands: [] },
  ...over,
});
const vault = (over: { botIds: string[]; allBots?: boolean }) => ({
  available: true,
  bots,
  secrets: [row(over)],
  audit: [],
});

function render(
  initial: ReturnType<typeof vault>,
  respond: (path: string, body: never) => unknown,
) {
  const stub = stubFetch(
    v1((path, body) => (path === '/api/v1/vault' ? initial : respond(path, body as never))),
  );
  renderWorkspace(<SecretsSection />, workspaceValue(snapshot({ bots: [BOT] })));
  return stub;
}

test('Edit: All on locks every bot on and saves allBots with the earlier choice kept; off restores it', async () => {
  const { posts: sent } = render(
    vault({ botIds: ['b2'] }),
    (path, body: { botIds: string[]; allBots: boolean }) =>
      path.endsWith('/update') ? vault(body) : {},
  );
  const posts = () => sent().filter((c) => c.path === '/api/v1/vault/secrets/github_token/update');
  const item = await screen.findByRole('group', { name: 'GitHub token' });
  expect(item.textContent).toContain('Helper');
  fireEvent.click(within(item).getByRole('button', { name: 'Edit' }));
  const all = within(item).getByRole('switch', { name: 'All your bots' });
  fireEvent.click(all);
  expect(all.getAttribute('aria-checked')).toBe('true');
  for (const bot of bots) {
    const each = within(item).getByRole('switch', { name: bot.name });
    expect(each.getAttribute('aria-checked')).toBe('true');
    expect(
      each.getAttribute('aria-disabled') === 'true' || each.hasAttribute('data-disabled'),
    ).toBe(true);
  }
  fireEvent.click(within(item).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]!.body).toMatchObject({ botIds: ['b2'], allBots: true });
  await waitFor(() =>
    expect(screen.getByRole('group', { name: 'GitHub token' }).textContent).toContain(
      'All your bots, including new ones',
    ),
  );

  const again = screen.getByRole('group', { name: 'GitHub token' });
  fireEvent.click(within(again).getByRole('button', { name: 'Edit' }));
  expect(
    within(again).getByRole('switch', { name: 'All your bots' }).getAttribute('aria-checked'),
  ).toBe('true');
  fireEvent.click(within(again).getByRole('switch', { name: 'All your bots' }));
  expect(
    bots.map((bot) =>
      within(again).getByRole('switch', { name: bot.name }).getAttribute('aria-checked'),
    ),
  ).toEqual(['false', 'true', 'false']);
  fireEvent.click(within(again).getByRole('switch', { name: 'Courier' }));
  fireEvent.click(within(again).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(posts()).toHaveLength(2));
  expect(posts()[1]!.body).toMatchObject({ botIds: ['b2', 'b3'], allBots: false });
  await waitFor(() =>
    expect(screen.getByRole('group', { name: 'GitHub token' }).textContent).toContain(
      'Helper, Courier',
    ),
  );
});
