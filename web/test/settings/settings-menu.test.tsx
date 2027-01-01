import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SettingsDialog } from '@/settings/SettingsDialog';
import { menuGroups, settingsResults } from '@/settings/settings-menu';
import { SECTIONS, TOP_SECTIONS, sectionLabel, useSettingsNavigation } from '@/routes';
import { SectionTitle } from '@/forms';
import { renderInRouter, snapshot, workspaceValue } from '../workspace/harness';

vi.mock('@/settings/settings-prefetch', () => ({
  prefetchAllSettings: vi.fn(),
  prefetchSettingsSection: vi.fn(),
}));
vi.mock('@/settings/SettingsPage', () => ({
  SettingsPage: ({ id }: { id: Parameters<typeof sectionLabel>[0] }) => (
    <SectionTitle>{sectionLabel(id)}</SectionTitle>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

function SettingsFixture() {
  const nav = useSettingsNavigation();
  return (
    <>
      <button onClick={() => nav.open('menu')}>Open settings</button>
      <SettingsDialog />
    </>
  );
}

async function open(narrow: boolean) {
  vi.stubGlobal('scrollTo', vi.fn());
  const { router } = await renderInRouter(
    <SettingsFixture />,
    workspaceValue(snapshot(), { settingsPage: narrow }),
  );
  fireEvent.click(screen.getByText('Open settings'));
  const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Search settings' });
  const nav = screen.getByRole('navigation', { name: 'Settings sections' });
  return { input, nav, router };
}

const write = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const key = (input: HTMLElement, key: string) => fireEvent.keyDown(input, { key });

it('includes every top section once and ranks each destination first by its own name', () => {
  const ids = menuGroups.flatMap((group) => group.rows.map((row) => row.section.id));
  expect([...ids].sort()).toEqual(TOP_SECTIONS.map((s) => s.id).sort());
  for (const section of SECTIONS) {
    expect(settingsResults(section.label)?.[0]?.section.id).toBe(section.id);
  }
  expect(settingsResults('   TOOLS  caller ID  ')?.[0]?.section.id).toBe('phone');
  expect(settingsResults('phone')?.map((s) => s.section.id)).toContain('voice');
});

it('orders the phone menu as shown and returns to the selected result after visiting its parent', async () => {
  const { input, nav, router } = await open(true);
  expect(document.activeElement).not.toBe(input);
  expect(
    within(nav)
      .getAllByRole('heading')
      .map((el) => el.textContent),
  ).toEqual(['Personal', 'App and bots', 'Access and spending']);
  expect(
    within(nav)
      .getAllByRole('button')
      .map((el) => el.querySelector('[data-setting]')?.textContent),
  ).toEqual([
    'Account',
    'About you',
    'People',
    'General',
    'Tools',
    'Models',
    'Computers',
    'Safety',
    'Usage & limits',
  ]);
  expect(screen.getByText('Apps, voice, phone and web search')).toBeTruthy();
  expect(nav.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  input.focus();
  write(input, 'phone');
  const first = within(nav).getAllByRole('button')[0]!;
  expect(within(first).getByText('Phone')).toBeTruthy();
  expect(within(first).getByText('Tools')).toBeTruthy();
  nav.scrollTop = 40;
  key(input, 'Enter');
  await waitFor(() => expect(router.state.location.searchStr).toContain('settings=phone'));
  expect(screen.queryByLabelText('Search settings')).toBeNull();
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Phone'));
  fireEvent.click(screen.getByRole('button', { name: 'Back to Tools' }));
  await waitFor(() => expect(router.state.location.searchStr).toContain('settings=tools'));
  fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
  await screen.findByDisplayValue('phone');
  const results = screen.getByRole('navigation', { name: 'Settings sections' });
  expect(results.scrollTop).toBe(40);
  expect(document.activeElement).toBe(within(results).getAllByRole('button')[0]);
});

it('clears a failed search without closing, then Escape clears and closes in order', async () => {
  const { input, router } = await open(true);
  input.focus();
  write(input, 'passkeys');
  expect(
    within(screen.getByRole('navigation', { name: 'Settings sections' })).getByRole('button', {
      name: /Account.*passkeys/,
    }),
  ).toBeTruthy();
  write(input, 'nowhereZZZ');
  expect(screen.getByText('No matching settings')).toBeTruthy();
  key(input, 'Enter');
  expect(router.state.location.searchStr).toContain('settings=menu');
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(input.value).toBe('');
  expect(document.activeElement).toBe(input);
  write(input, 'calendar');
  key(input, 'Escape');
  await waitFor(() => expect(input.value).toBe(''));
  expect(screen.getByRole('dialog')).toBeTruthy();
  key(input, 'Escape');
  await waitFor(() => expect(router.state.location.searchStr).toBe(''));
});

it('keeps desktop search above a scrollable list and browser Back ends the visit', async () => {
  const { input, nav, router } = await open(false);
  expect(input.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(nav).getByRole('button', { name: 'General' }).getAttribute('aria-current')).toBe(
    'page',
  );
  input.focus();
  write(input, 'microphone');
  key(input, 'ArrowDown');
  const result = within(nav).getByRole('button', { name: /Voice/ });
  expect(document.activeElement).toBe(result);
  fireEvent.click(result);
  await waitFor(() => expect(router.state.location.searchStr).toContain('settings=voice'));
  expect(input.value).toBe('microphone');
  expect(result.getAttribute('aria-current')).toBe('page');
  await act(async () => router.history.back());
  await waitFor(() => expect(router.state.location.searchStr).toBe(''));
  fireEvent.click(screen.getByText('Open settings'));
  expect((await screen.findByLabelText<HTMLInputElement>('Search settings')).value).toBe('');
});

it('follows the visible phone viewport and clears the query on explicit close', async () => {
  const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0 });
  vi.stubGlobal('visualViewport', viewport);
  const { input, router } = await open(true);
  const sheet = screen.getByRole('dialog');
  input.focus();
  write(input, 'health');
  viewport.height = 264;
  viewport.offsetTop = 23;
  act(() => {
    viewport.dispatchEvent(new Event('resize'));
  });
  expect(sheet.style.height).toBe('264px');
  expect(sheet.style.top).toBe('23px');
  expect(screen.getByRole('button', { name: /Apple Health/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
  await waitFor(() => expect(router.state.location.searchStr).toBe(''));
  fireEvent.click(screen.getByText('Open settings'));
  expect((await screen.findByLabelText<HTMLInputElement>('Search settings')).value).toBe('');
});
