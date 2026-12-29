import { fallbackMotion, transitionTypes, workspaceTransition } from '@/app/workspace-transition';
import { PHONE_QUERY } from '@/lib';
import type { WorkspaceSearch } from '@/routes';

const route = (pathname: string, search: WorkspaceSearch = {}) => ({ pathname, search });

test.each([
  ['/', '/b/a'],
  ['/', '/b/a/c/x'],
  ['/', '/g/a'],
  ['/', '/search'],
  ['/', '/doctor'],
  ['/', '/logs'],
  ['/g/a', '/b/a/c/x'],
  ['/b/a', '/logs'],
])('on phones %s opens %s and Back reverses that trip', (from, to) => {
  expect(transitionTypes(route(from), route(to), true)).toEqual(['open-chat']);
  expect(transitionTypes(route(to), route(from), true)).toEqual(['close-chat']);
});

test('desktop keeps the sidebar live while the desk opens, closes and changes selection', () => {
  const home = route('/');
  const chat = route('/b/a');
  for (const desk of [chat, route('/g/b'), route('/logs'), route('/doctor'), route('/search')]) {
    expect(transitionTypes(home, desk, false)).toEqual(['open-desk']);
    expect(transitionTypes(desk, home, false)).toEqual(['close-desk']);
  }
  for (const page of ['/search', '/logs', '/doctor']) {
    expect(transitionTypes(route(page), chat, false)).toEqual(['switch-desk']);
    expect(transitionTypes(chat, route(page), false)).toEqual(['switch-desk']);
    expect(transitionTypes(route(page), route(page), false)).toBe(false);
  }
  expect(transitionTypes(chat, route('/b/b'), false)).toEqual(['switch-desk']);
  expect(transitionTypes(route('/g/a'), chat, false)).toEqual(['switch-desk']);
  expect(transitionTypes(chat, route('/b/a/c/x'), false)).toBe(false);
  expect(transitionTypes(chat, route('/b/a', { draft: 'Next' }), false)).toBe(false);
});

test('changing settings levels follows the menu hierarchy', () => {
  const menu = route('/', { settings: 'menu' });
  const general = route('/', { settings: 'general' });
  const services = route('/', { settings: 'services' });
  for (const [from, to] of [
    [menu, general],
    [general, services],
  ] as const) {
    expect(transitionTypes(from, to, true)).toEqual(['open-chat']);
    expect(transitionTypes(to, from, true)).toEqual(['close-chat']);
    expect(transitionTypes(from, to, false)).toBe(false);
  }
});

test.each(['/g/a', '/b/a/c/x'])(
  'opening and closing details keeps the live conversation on %s',
  (path) => {
    const chat = route(path);
    const panel = route(path, { panel: path === '/g/a' ? 'group' : 'details' });
    expect(transitionTypes(chat, panel, false)).toBe(false);
    expect(transitionTypes(panel, chat, false)).toBe(false);
    expect(transitionTypes(chat, panel, true)).toBe(false);
    expect(transitionTypes(panel, chat, true)).toBe(false);
  },
);

test('deep links, draft changes, panel tabs and URL updates stay still', () => {
  const chat = route('/b/a');
  expect(transitionTypes(undefined, chat, true)).toBe(false);
  expect(transitionTypes(route('/sign-in'), chat, true)).toBe(false);
  expect(transitionTypes(chat, route('/b/a/c/x'), true)).toBe(false);
  expect(transitionTypes(chat, route('/b/a', { draft: 'hello' }), true)).toBe(false);
  expect(transitionTypes(route('/search'), route('/search'), true)).toBe(false);
  expect(
    transitionTypes(route('/b/a', { panel: 'work' }), route('/b/a', { panel: 'details' }), false),
  ).toBe(false);
});

test('browser Back from a search result returns to the results', () => {
  const results = { ...route('/search'), state: { __TSR_index: 1 } };
  const result = { ...route('/b/a/c/x'), state: { __TSR_index: 2 } };
  expect(transitionTypes(results, result, true)).toEqual(['open-chat']);
  expect(transitionTypes(result, results, true)).toEqual(['close-chat']);
});

test('the desktop fallback hands the desk to the next conversation at the same edge', async () => {
  const page = document.createElement('div');
  page.className = 'workspace-desk';
  page.append(document.createElement('main'), document.createElement('aside'));
  const animate = vi.fn(() => ({ finished: Promise.resolve(), cancel: vi.fn() }));
  Object.assign(page, { animate });
  document.body.appendChild(page);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  try {
    const motion = fallbackMotion();
    const first = route('/b/a');
    const second = route('/g/b');
    motion.enter({ toLocation: first });
    await motion.leave(second);
    motion.enter({ toLocation: second });
    const shown = { transform: 'translateX(0)', opacity: 1 };
    const edge = { transform: 'translateX(-6px)', opacity: 0.2 };
    expect(animate).toHaveBeenNthCalledWith(
      1,
      [shown, edge],
      expect.objectContaining({ duration: 64 }),
    );
    expect(animate).toHaveBeenNthCalledWith(
      2,
      [edge, shown],
      expect.objectContaining({ duration: 96 }),
    );
    document.documentElement.classList.add('reduce-motion');
    await motion.leave(first);
    motion.enter({ toLocation: first });
    expect(animate).toHaveBeenCalledTimes(2);
  } finally {
    page.remove();
    vi.unstubAllGlobals();
    document.documentElement.classList.remove('reduce-motion');
  }
});

test('without view transitions the phone page leaves before removal and interrupted motion settles', async () => {
  const page = document.createElement('main');
  page.id = 'main';
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === PHONE_QUERY }));
  const animate = vi.fn().mockImplementation(() => {
    let cancel!: () => void;
    const finished = new Promise<void>((_, reject) => {
      cancel = () => reject(new DOMException('Cancelled', 'AbortError'));
    });
    return { finished, cancel };
  });
  page.animate = animate;
  document.body.appendChild(page);
  try {
    const motion = fallbackMotion();
    const home = route('/');
    const chat = route('/b/a');
    motion.enter({ toLocation: home });
    expect(animate).not.toHaveBeenCalled();
    motion.enter({ toLocation: chat });
    const exit = motion.leave(home);
    expect(animate).toHaveBeenCalledTimes(2);
    const entrance = animate.mock.calls[0]?.[0];
    expect(animate.mock.calls[1]?.[0]).toEqual([...entrance].reverse());
    motion.enter({ toLocation: home });
    await expect(exit).resolves.toBeUndefined();
    document.documentElement.classList.add('reduce-motion');
    motion.enter({ toLocation: chat });
    expect(workspaceTransition(chat, home)).toEqual(['dissolve']);
    expect(workspaceTransition(chat, chat)).toBe(false);
    expect(motion.leave(home)).toBeUndefined();
    motion.enter({ toLocation: home });
    expect(animate).toHaveBeenCalledTimes(4);
    expect(animate.mock.calls[3]).toEqual([
      [{ opacity: 0 }, { opacity: 1 }],
      expect.objectContaining({ duration: 80 }),
    ]);
    motion.enter({ toLocation: home });
  } finally {
    page.remove();
    vi.unstubAllGlobals();
    document.documentElement.classList.remove('reduce-motion');
  }
});
