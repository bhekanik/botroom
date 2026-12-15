import axe from 'axe-core';
import { disconnectedSubscription } from '../settings/subscription-fixtures';
import { disconnectedOpenRouter } from '../settings/openrouter-fixtures';
import { screen, waitFor, within, type ByRoleMatcher } from '@testing-library/react';
import { Workspace } from '@/app/Workspace';
import { BOT, CHAT, renderInRouter, snapshot, stubFetch, v1Error, workspaceValue } from './harness';
import { loadConversation } from '@/chat';

beforeAll(() => loadConversation());

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
});
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};

const RAW = {
  bots: [BOT],
  chats: [CHAT],
  models: [{ provider: 'openai', id: 'gpt-5.5', name: 'GPT-5.5' }],
  settings: { timezone: 'Europe/London' },
  policy: { revision: 1, catalog: {}, rules: [], audit: [] },
  attention: { context: 'session-a', chats: [], received: [], unread: [], items: [] },
  view: { entries: [], docs: {} },
};
const SKILLS = {
  scope: 'global',
  revision: 0,
  globalRevision: 0,
  skills: [
    {
      id: 'review',
      name: 'Weekly review',
      description: 'Plans the week.',
      enabled: true,
      version: '1',
      inherited: false,
      global: { enabled: true, version: '1' },
      detail: null,
      versions: [],
    },
  ],
  audit: [],
  runs: [],
  appGuide: {
    tools: [],
    settings: {},
    controls: '',
    limitations: {
      cloud: '',
      browserOnWorkers: '',
      protectedLogin: '',
      push: '',
      skillAuthority: '',
    },
  },
};
const LIBRARY = {
  artifacts: [
    {
      id: 'report',
      jobId: 'job',
      kind: 'file',
      name: 'Harvest.pdf',
      bytes: 12,
      created: 1,
      chatId: 'here',
      hash: 'h',
      mine: true,
    },
  ],
};
const CHAT_PATH = '/b/bot/c/here';

async function openAt(path: string, subscription: unknown = disconnectedSubscription) {
  stubFetch((request) => {
    if (request.startsWith('/api/v1/workspace')) return { data: RAW };
    if (request === '/api/v1/providers/subscription') return subscription;
    if (request === '/api/v1/providers/openrouter') return disconnectedOpenRouter;
    if (request === '/api/v1/providers/custom') return { providers: [], limit: 5, storage: true };
    if (request === '/api/v1/skills') return SKILLS;
    if (request === '/api/v1/bots/bot/library') return LIBRARY;
    if (request === '/api/v1/bots/bot/webhooks') return { webhooks: [], webhookOrigin: null };
    return {};
  });
  await renderInRouter(<Workspace />, workspaceValue(snapshot()), path);
  await waitFor(() => expect(document.querySelectorAll('main')).toHaveLength(1), { timeout: 8000 });
}

const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEEDS_BROWSER = ['color-contrast', 'scrollable-region-focusable', 'target-size'];
async function violations(): Promise<string[]> {
  const result = await axe.run(document.body, {
    runOnly: { type: 'tag', values: RULES },
    rules: Object.fromEntries(NEEDS_BROWSER.map((id) => [id, { enabled: false }])),
  });
  return result.violations.map(
    (v) =>
      `${v.id}: ${v.nodes
        .slice(0, 5)
        .map((n) => n.target.join(' '))
        .join(' | ')}`,
  );
}

type Control = [role: ByRoleMatcher, name: RegExp | string];
const SETTINGS: Record<string, { title: string; controls: Control[] }> = {
  general: {
    title: 'General',
    controls: [
      ['combobox', 'Theme'],
      ['combobox', 'Workspace timezone'],
    ],
  },
  account: { title: 'Account', controls: [] },
  models: { title: 'Models', controls: [['button', 'Sign in with ChatGPT']] },
  computers: { title: 'Computers', controls: [['button', 'Add a computer']] },
  usage: {
    title: 'Usage & limits',
    controls: [
      ['button', 'Previous month'],
      ['button', 'Next month'],
    ],
  },
  safety: { title: 'Safety', controls: [['button', 'New rule']] },
  skills: {
    title: 'Skills',
    controls: [
      ['switch', 'Weekly review on'],
      ['button', 'Inspect guidance for Weekly review'],
    ],
  },
  advanced: { title: 'Advanced', controls: [['button', 'New token']] },
};
const PANEL_TABS: Record<string, { title: string; controls: Control[] }> = {
  details: {
    title: 'Details',
    controls: [
      ['combobox', 'Default model'],
      ['button', /^Activity & logs/],
    ],
  },
  work: {
    title: 'Work',
    controls: [
      ['button', /^Schedule a task/],
      ['button', /^Add trigger/],
    ],
  },
  memory: {
    title: 'Memory',
    controls: [
      ['textbox', 'Search notes'],
      ['button', 'Memory actions'],
    ],
  },
  library: { title: 'Library', controls: [['button', 'More for Harvest.pdf']] },
  computer: { title: 'Computer', controls: [['button', /^Run on a computer/]] },
};
async function operable(root: HTMLElement, controls: Control[]) {
  for (const [role, name] of controls)
    expect((await within(root).findAllByRole(role, { name })).length).toBeGreaterThan(0);
}

describe('axe finds no structural WCAG 2.2 AA violation', () => {
  test('Models while checking the ChatGPT connection and when the check fails', async () => {
    let finish!: (response: Response) => void;
    const check = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    await openAt(`${CHAT_PATH}?settings=models`, check);
    const dialog = await screen.findByRole('dialog', { name: 'Settings' }, { timeout: 8000 });
    const models = within(dialog);
    await models.findByText('Checking your connection…');
    expect(models.queryByRole('button', { name: 'Sign in with ChatGPT' })).toBeNull();
    expect(await violations()).toEqual([]);

    finish(v1Error('Unavailable', 503));
    await models.findByText('Couldn’t check your connection.');
    expect(models.queryByRole('button', { name: 'Sign in with ChatGPT' })).toBeNull();
    expect(
      (await models.findByRole('button', { name: 'Try again' })).hasAttribute('disabled'),
    ).toBe(false);
    expect(await violations()).toEqual([]);
  }, 30_000);

  const places: [name: string, path: string, ready: () => Promise<HTMLElement>][] = [
    ['the chat', CHAT_PATH, () => screen.findByLabelText(/^Message /)],
    ['Home', '/', () => screen.findByRole('region', { name: /Home/ })],
    ['Activity & logs', '/logs', () => screen.findByRole('heading', { name: 'Activity & logs' })],
    ...Object.entries(SETTINGS).map(
      ([section, { title, controls }]): [string, string, () => Promise<HTMLElement>] => [
        `Settings, ${section}`,
        `${CHAT_PATH}?settings=${section}`,
        async () => {
          const dialog = await screen.findByRole('dialog', { name: 'Settings' }, { timeout: 8000 });
          expect(within(dialog).getByRole('heading', { level: 2, name: title })).toBeTruthy();
          await operable(dialog, controls);
          return dialog;
        },
      ],
    ),
    ...Object.entries(PANEL_TABS).map(
      ([tab, { title, controls }]): [string, string, () => Promise<HTMLElement>] => [
        `the bot panel, ${tab}`,
        `${CHAT_PATH}?panel=${tab}`,
        async () => {
          const panel = await screen.findByRole(
            'complementary',
            { name: /details$|panel/i },
            { timeout: 8000 },
          );
          expect(within(panel).getByRole('tab', { name: title, selected: true })).toBeTruthy();
          await operable(panel, controls);
          return panel;
        },
      ],
    ),
  ];
  test.each(places)(
    '%s',
    async (_name, path, ready) => {
      await openAt(path);
      await ready();
      expect(await violations()).toEqual([]);
    },
    30_000,
  );
});
