vi.hoisted(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
});
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { askBot, resetAsk } from '@/palette/ask';
import { CommandPalette } from '@/palette/CommandPalette';
import { preloadPalette } from '@/palette/load-dialog';
import { setPaletteOpen } from '@/palette/open';
import {
  acceptedSend,
  isSend,
  renderInRouter,
  snapshot,
  stubFetch,
  workspaceValue,
} from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
afterEach(() => {
  vi.unstubAllGlobals();
  resetAsk();
  setPaletteOpen(false);
});

const bots = [
  { id: 'b1', name: 'Job' },
  { id: 'b2', name: 'Job Finder' },
  { id: 'b3', name: 'Butler' },
];
const state = snapshot({
  bots,
  chats: [
    {
      id: 'c1',
      botId: 'b3',
      kind: 'desk',
      title: 'Butler',
    },
    { id: 'c2', botId: 'b2', kind: 'desk', title: 'Job Finder' },
    { id: 'c0', botId: 'b2', title: 'Old', parentId: 'c2' },
  ],
});

beforeAll(() => preloadPalette());

test('asking sends the composer’s body to the bot’s one conversation, once, and a retry reuses the requestId', async () => {
  let fail = true;
  const { posts } = stubFetch((path, body) => {
    if (isSend(path) && fail)
      return new Response(
        JSON.stringify({ error: { code: 'idempotency_conflict', message: 'Busy' } }),
        { status: 409 },
      );
    return isSend(path) ? acceptedSend(path, body) : { ok: true };
  });
  await expect(askBot(state, 'b2', 'book interviews')).rejects.toThrow('Busy');
  fail = false;
  const [first, second] = await Promise.allSettled([
    askBot(state, 'b2', 'book interviews'),
    askBot(state, 'b2', 'book interviews'),
  ]);
  expect(first).toMatchObject({ status: 'fulfilled', value: 'c2' });
  expect(second).toMatchObject({ status: 'rejected' });
  const sent = posts()
    .filter((c) => isSend(c.path))
    .map((c) => c.body as { operationId: string; text: string; attachmentIds: string[] });
  expect(sent).toHaveLength(2);
  expect(sent[0]).toEqual({
    operationId: expect.any(String),
    text: 'book interviews',
    attachmentIds: [],
  });
  expect(sent[1]!.operationId).toBe(sent[0]!.operationId);
  await askBot(state, 'b2', 'something else');
  expect((posts().at(-1)!.body as { operationId: string }).operationId).not.toBe(
    sent[0]!.operationId,
  );
});

const openPaletteWith = async (words: string) => {
  act(() => setPaletteOpen(true));
  const input = await screen.findByPlaceholderText<HTMLInputElement>(/Search everything/);
  fireEvent.change(input, { target: { value: words } });
  return input;
};

test('a bot, a group and an action each run from the palette and close it', async () => {
  stubFetch(() => ({ data: { query: '', results: [] }, meta: {} }));
  const room = snapshot({
    bots,
    groups: [{ id: 'g1', name: 'Kitchen', bots: [] }],
  });
  const value = workspaceValue(room);
  await renderInRouter(<CommandPalette />, value);
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  await openPaletteWith('Butler');
  fireEvent.click(screen.getByRole('option', { name: /^Butler/ }));
  expect(value.openBot).toHaveBeenCalledWith('b3');
  await closed();

  await openPaletteWith('Kitchen');
  fireEvent.click(screen.getByRole('option', { name: /^Kitchen/ }));
  expect(value.openGroup).toHaveBeenCalledWith('g1');
  await closed();

  await openPaletteWith('new bot');
  fireEvent.click(screen.getByRole('option', { name: /^New bot/ }));
  expect(value.openNewBot).toHaveBeenCalled();
  await closed();
});

test('a failed ask says why until the next keystroke, and a retry opens the conversation', async () => {
  let fail = true;
  stubFetch((path, body) => {
    if (isSend(path) && fail)
      return new Response(
        JSON.stringify({ error: { code: 'idempotency_conflict', message: 'Busy' } }),
        { status: 409 },
      );
    return isSend(path) ? acceptedSend(path, body) : { ok: true };
  });
  const value = workspaceValue(state);
  await renderInRouter(<CommandPalette />, value);
  const input = await openPaletteWith('@');
  fireEvent.click(screen.getByRole('option', { name: 'Ask Butler…' }));
  expect(input.value).toBe('@Butler ');
  fireEvent.change(input, { target: { value: '@Butler book it' } });
  fireEvent.click(screen.getByRole('option', { name: /Ask Butler: book it/ }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  fireEvent.change(input, { target: { value: '@Butler book it now' } });
  expect(screen.queryByRole('alert')).toBeNull();
  fail = false;
  fireEvent.click(screen.getByRole('option', { name: /book it now/ }));
  await waitFor(() => expect(value.openChat).toHaveBeenCalledWith('b3', 'c1'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('the palette finds settings by task and puts an exact page before a keyword match', async () => {
  stubFetch(() => ({ query: '', results: [] }));
  await renderInRouter(<CommandPalette />, workspaceValue(state));
  const input = await openPaletteWith('phone');
  const pages = (query: string) => {
    fireEvent.change(input, { target: { value: query } });
    return screen
      .queryAllByText(/^Open Settings → /)
      .map((node) => node.textContent?.replace(/^Open Settings → /, ''));
  };
  expect(pages('phone')[0]).toBe('Tools → Phone');
  expect(pages('phone calls')).toEqual(['General', 'Tools → Voice', 'Tools → Phone']);
  expect(pages('Firecrawl')).toEqual(['Tools → Job search']);
  for (const [query, page] of [
    ['sign-in', 'Account'],
    ['dark mode', 'General'],
    ['light mode', 'General'],
    ['ring my iPhone', 'General'],
    ['time zone', 'General'],
    ['voice calls', 'Tools → Voice'],
    ['outbound calls', 'Tools → Phone'],
    ['app permissions', 'Tools → App connections'],
    ['API key', 'Tools → Web search'],
    ['macbook', 'Computers'],
    ['spending', 'Usage & limits'],
    ['passkeys', 'Account'],
    ['devices', 'Account'],
    ['QR', 'Account'],
    ['quiet mode', 'General'],
    ['reduce motion', 'General'],
    ['privacy', 'General → Services & technology'],
    ['live updates', 'General → Advanced'],
    ['memories', 'About you'],
    ['aliases', 'People'],
    ['ChatGPT', 'Models'],
    ['OpenRouter', 'Models'],
    ['Ollama', 'Models'],
    ['pages', 'Tools'],
    ['connect apps', 'Tools → App connections'],
    ['MCP', 'Tools → App connections'],
    ['dictation', 'Tools → Voice'],
    ['web search', 'Tools → Web search'],
    ['lights', 'Tools → Home Assistant'],
    ['Fitbit', 'Tools → Apple Health'],
    ['instructions', 'Tools → Skills'],
    ['mac', 'Computers'],
    ['cli', 'Computers'],
    ['rules', 'Safety'],
    ['vault', 'Safety → Keys and passwords'],
    ['budgets', 'Usage & limits'],
  ] as const)
    expect(pages(query), query).toContain(page);
});

test('a search that fails offers to try again, and the results come back', async () => {
  let down = true;
  stubFetch((path) =>
    path.includes('search') && down
      ? new Response(JSON.stringify({ error: { code: 'internal', message: 'x' } }), { status: 500 })
      : { query: 'sourdough', results: [] },
  );
  await renderInRouter(<CommandPalette />, workspaceValue(state));
  await openPaletteWith('sourdough');
  expect(await screen.findByText('Search didn’t load.', {}, { timeout: 4_000 })).toBeTruthy();
  down = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Nothing matches that.')).toBeTruthy();
});
