import { fireEvent, screen, waitFor } from '@testing-library/react';
import { AboutYouSection } from '@/settings/AboutYouSection';
import {
  renderWorkspace,
  snapshot,
  stubFetch,
  v1,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

afterEach(() => vi.unstubAllGlobals());

const fact = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  text: 'I am vegetarian',
  category: 'preferences',
  sensitive: false,
  pinned: false,
  origin: 'owner',
  botId: null,
  chatId: null,
  entryId: null,
  created: 1,
  confirmed: 1,
  revision: 3,
  removed: false,
  forgotten: false,
  quote: null,
  earlier: [],
  ...over,
});

test('the About you switch keeps its pending choice over a refetch and retries a refusal', async () => {
  let refuse!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => (refuse = resolve));
  let entry = fact();
  let enabled = false;
  let attempts = 0;
  const view = () => ({
    enabled,
    name: 'BK',
    categories: ['preferences'],
    sensitiveCategories: [],
    limits: { text: 300, quote: 300, entries: 100 },
    entries: [entry],
  });
  const { calls } = stubFetch((path) => {
    if (path === '/api/v1/about-you/setting') {
      if (++attempts === 1) return first;
      enabled = true;
    }
    return view();
  });
  const { client } = renderWorkspace(<AboutYouSection />, workspaceValue(snapshot()));
  const toggle = await screen.findByRole('switch', { name: 'Use About you in my chats' });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(client.getQueryData(['about-you'])).toMatchObject({ enabled: false });

  entry = fact({ text: 'I eat fish', revision: 4 });
  await client.refetchQueries({ queryKey: ['about-you'] });
  await screen.findByText('I eat fish');
  expect(toggle.getAttribute('aria-checked')).toBe('true');

  refuse(v1Error('About you settings are unavailable.'));
  await screen.findByText('About you settings are unavailable.');
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(toggle.getAttribute('aria-busy')).toBe('false'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(
    calls.filter((call) => call.path === '/api/v1/about-you/setting').map((call) => call.body),
  ).toEqual([{ enabled: true }, { enabled: true }]);
});

test('saving over a fact that changed elsewhere sends the revision the edit opened with, and the next edit starts from the new one', async () => {
  let entry = fact();
  const { posts } = stubFetch(
    v1((path, body) => {
      if (body !== undefined)
        return (body as { expectedRevision: number }).expectedRevision === entry.revision
          ? entry
          : v1Error('This changed since you opened it. Reopen About you and try again.');
      if (path !== '/api/v1/about-you') return {};
      return {
        enabled: true,
        name: 'BK',
        categories: ['preferences'],
        sensitiveCategories: [],
        limits: { text: 300, quote: 300, entries: 100 },
        entries: [entry, fact({ id: 'e2', text: `Seen at revision ${entry.revision}` })],
      };
    }),
  );
  const sent = () =>
    posts()
      .filter((c) => c.path === '/api/v1/about-you/entries/e1/update')
      .map((c) => {
        const { expectedRevision, text } = c.body as { expectedRevision: number; text: string };
        return [expectedRevision, text];
      });
  const field = () => screen.findByLabelText<HTMLInputElement>('What should your bots know?');
  const { client } = renderWorkspace(<AboutYouSection />, workspaceValue(snapshot()));
  fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0]!);
  fireEvent.change(await field(), { target: { value: 'I am vegan' } });
  entry = fact({ text: 'I eat fish', revision: 4 });
  await client.refetchQueries({ queryKey: ['about-you'] });
  await screen.findByText('Seen at revision 4');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText(/This changed since you opened it/);
  expect(sent()).toEqual([[3, 'I am vegan']]);
  expect((await field()).value).toBe('I am vegan');

  entry = fact({ text: 'I eat eggs', revision: 5 });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent()).toHaveLength(2));
  await screen.findByText(/This changed since you opened it/);
  await screen.findByText('Seen at revision 5');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0]!);
  expect((await field()).value).toBe('I eat eggs');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent().at(-1)).toEqual([5, 'I eat eggs']));
});
