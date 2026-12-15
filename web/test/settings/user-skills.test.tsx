import { skillSnapshot, skillLimits } from './skill-fixtures';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SkillsEditor } from '@/settings/SkillsEditor';
import { SkillsSheet } from '@/panel/details/SkillsSheet';
import { zipFolder } from '@/data/user-skills-data';
import { unzipSync } from 'fflate';
import {
  renderWorkspace,
  snapshot,
  stubFetch,
  v1,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CATALOG = skillSnapshot({ revision: 0, globalRevision: 0, skills: [] });
const mine = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  slug: 'release-notes',
  modelId: 'user:release-notes',
  name: 'Release notes',
  description: 'Use for changelogs.',
  state: 'active',
  revision: 1,
  version: 1,
  scope: { all: true, bots: {} },
  updated: 1,
  created: 1,
  bytes: 10,
  files: [],
  bundle: { files: 0, bytes: 0, kinds: {} },
  body: 'Be brief.',
  sha256: 'fixture-hash',
  source: 'created',
  fileText: [],
  bundleFiles: [],
  metadata: {},
  versions: [
    {
      n: 1,
      name: 'Release notes',
      source: 'created',
      sha256: 'fixture-hash',
      bytes: 10,
      created: 1,
    },
  ],
  audit: [{ id: 1, action: 'create', revision: 1, detail: {}, created: 1 }],
  ...over,
});
const mock = (
  state: { skills: ReturnType<typeof mine>[] },
  handle: (path: string, body: any) => unknown = () => ({}),
) =>
  stubFetch(
    v1((path, body) => {
      if (body !== undefined) {
        const value = handle(path, body);
        if (path === '/api/v1/skills/mine/import' && !(value instanceof Response))
          return new Response(
            JSON.stringify({
              data: value,
              meta: { requestId: '11111111-2222-4333-8444-555555555555', contractVersion: '1' },
            }),
            { headers: { 'content-type': 'application/json' } },
          );
        return value;
      }
      if (path === '/api/v1/skills/mine') return { limits: skillLimits, skills: state.skills };
      if (path.startsWith('/api/v1/skills/mine/'))
        return state.skills.find((s) => path.endsWith(`/${s.id}`)) ?? mine();
      return CATALOG;
    }),
  );
const acted = (action: string) => (c: { path: string }) =>
  new RegExp(`^/api/v1/skills/mine/[^/]+/${action}$`).test(c.path);

test('a bot skill switch rolls back on a revision conflict and retries with the latest revision', async () => {
  let refuse!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => (refuse = resolve));
  let catalog = skillSnapshot();
  let attempts = 0;
  const { calls } = stubFetch((path) => {
    if (path === '/api/v1/skills/mine') return { limits: skillLimits, skills: [] };
    if (path === '/api/v1/skills/change') {
      if (++attempts === 1) return first;
      catalog = skillSnapshot({
        revision: 6,
        skills: [{ ...catalog.skills[0]!, enabled: false }],
      });
    }
    return catalog;
  });
  const workspace = workspaceValue(snapshot());
  const { client } = renderWorkspace(
    <SkillsSheet bot={workspace.bot!} open onOpenChange={vi.fn()} />,
    workspace,
  );
  const toggle = await screen.findByRole('switch', { name: 'Disable Fixture writing' });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(client.getQueryData(['skills', 'bot', 'here'])).toMatchObject({
    skills: [expect.objectContaining({ enabled: true })],
  });

  catalog = skillSnapshot({ revision: 5 });
  refuse(v1Error('Skill preferences changed; reload before saving.', 409, 'conflict'));
  await screen.findByText('Skill preferences changed; reload before saving.');
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  const retry = screen.getByRole<HTMLButtonElement>('button', { name: 'Try again' });
  await waitFor(() => expect(retry.disabled).toBe(false));
  fireEvent.click(retry);
  await waitFor(() => expect(toggle.getAttribute('aria-busy')).toBe('false'));
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(
    calls.filter((call) => call.path === '/api/v1/skills/change').map((call) => call.body),
  ).toEqual([
    {
      botId: 'bot',
      id: 'write-clearly',
      enabled: false,
      expectedRevision: 4,
      expectedGlobalRevision: 2,
    },
    {
      botId: 'bot',
      id: 'write-clearly',
      enabled: false,
      expectedRevision: 5,
      expectedGlobalRevision: 2,
    },
  ]);
});

test('a bot skill remains retryable after its refresh fails', async () => {
  const catalog = skillSnapshot();
  const saved = skillSnapshot({
    revision: 5,
    skills: [{ ...catalog.skills[0]!, enabled: false }],
  });
  let attempts = 0;
  stubFetch((path) => {
    if (path === '/api/v1/skills/mine') return { limits: skillLimits, skills: [] };
    if (path === '/api/v1/skills/change') {
      return ++attempts === 1 ? v1Error('Could not save the skill.', 503, 'unavailable') : saved;
    }
    return attempts === 1
      ? v1Error('Could not refresh the skills.', 503, 'unavailable')
      : attempts === 0
        ? catalog
        : saved;
  });
  const workspace = workspaceValue(snapshot());
  renderWorkspace(<SkillsSheet bot={workspace.bot!} open onOpenChange={vi.fn()} />, workspace);
  fireEvent.click(await screen.findByRole('switch', { name: 'Disable Fixture writing' }));
  await screen.findByText(/Could not refresh the skills/);
  const problem = screen.getByText('Could not save the skill.');
  const retry = within(problem.parentElement!).getByRole<HTMLButtonElement>('button', {
    name: 'Try again',
  });
  expect(retry.disabled).toBe(false);
  fireEvent.click(retry);
  await screen.findByRole('switch', { name: 'Enable Fixture writing' });
  expect(attempts).toBe(2);
});

test('a personal skill switch retries the same choice against the current scope', async () => {
  let refuse!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => (refuse = resolve));
  const state = { skills: [mine()] };
  let attempts = 0;
  const { calls } = mock(state, () => {
    if (++attempts === 1) return first;
    const saved = mine({ revision: 3, scope: { all: false, bots: {} } });
    state.skills = [saved];
    return saved;
  });
  const workspace = workspaceValue(snapshot());
  renderWorkspace(<SkillsSheet bot={workspace.bot!} open onOpenChange={vi.fn()} />, workspace);
  const toggle = await screen.findByRole('switch', {
    name: 'Turn off Release notes for Researcher',
  });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-checked')).toBe('false');

  state.skills = [mine({ revision: 2, scope: { all: false, bots: { bot: true } } })];
  refuse(v1Error('This skill changed; reload before saving.', 409, 'conflict'));
  await screen.findByText('This skill changed; reload before saving.');
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  const retry = screen.getByRole<HTMLButtonElement>('button', { name: 'Try again' });
  await waitFor(() => expect(retry.disabled).toBe(false));
  fireEvent.click(retry);
  await waitFor(() => expect(toggle.getAttribute('aria-busy')).toBe('false'));
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(calls.filter(acted('scope')).map((call) => call.body)).toEqual([
    { actionId: expect.any(String), expectedRevision: 1, bots: { bot: false } },
    { actionId: expect.any(String), expectedRevision: 2, bots: { bot: null } },
  ]);
});

test('a personal skill retries the same request after its catalogue refresh fails', async () => {
  let attempts = 0;
  let loaded = mine();
  const { calls } = stubFetch((path) => {
    if (path.endsWith('/s1/scope')) {
      if (++attempts === 1) return v1Error('Personal save unavailable.', 503, 'unavailable');
      loaded = mine({ revision: 2, scope: { all: true, bots: { bot: false } } });
      return loaded;
    }
    if (path === '/api/v1/skills/mine')
      return attempts === 1
        ? v1Error('Personal read unavailable.', 503, 'unavailable')
        : { limits: skillLimits, skills: [loaded] };
    return CATALOG;
  });
  const workspace = workspaceValue(snapshot());
  renderWorkspace(<SkillsSheet bot={workspace.bot!} open onOpenChange={vi.fn()} />, workspace);
  const toggle = await screen.findByRole('switch', {
    name: 'Turn off Release notes for Researcher',
  });
  fireEvent.click(toggle);
  await screen.findByText(/Personal read unavailable/);
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(toggle.hasAttribute('data-disabled')).toBe(true);
  const problem = screen.getByText('Personal save unavailable.');
  const retry = within(problem.parentElement!).getByRole<HTMLButtonElement>('button', {
    name: 'Try again',
  });
  expect(retry.disabled).toBe(false);
  fireEvent.click(retry);
  await screen.findByRole('switch', { name: 'Turn on Release notes for Researcher' });
  const bodies = calls.filter(acted('scope')).map((call) => call.body);
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toEqual({
    actionId: expect.any(String),
    expectedRevision: 1,
    bots: { bot: false },
  });
  expect(bodies[1]).toEqual(bodies[0]);
});

test('delete archives with an Undo that restores; Deleted skills lists it with Restore', async () => {
  const state = { skills: [mine()] };
  const { calls } = mock(state, () => mine({ state: 'archived', revision: 2 }));
  renderWorkspace(<SkillsEditor />, workspaceValue(snapshot()));
  fireEvent.click(await screen.findByText('Release notes'));
  fireEvent.click(await screen.findByRole('button', { name: 'Delete skill' }));
  await waitFor(() =>
    expect(calls.find((c) => acted('state')(c))?.body).toEqual(
      expect.objectContaining({ action: 'archive', expectedRevision: 1 }),
    ),
  );
  state.skills = [mine({ state: 'archived', revision: 2 })];
  const group = await screen.findByRole('region', { name: 'Deleted skills' });
  fireEvent.click(within(group).getByRole('button', { name: 'Restore' }));
  await waitFor(() =>
    expect(calls.filter((c) => acted('state')(c)).at(-1)!.body).toEqual(
      expect.objectContaining({ action: 'restore', expectedRevision: 2 }),
    ),
  );
});

test('a picked folder is zipped whole, keeping its folder name for the server, and skips hidden and oversized files unread', async () => {
  const file = (rel: string, text: string, size = text.length) => {
    const f = new File([text], rel.split('/').at(-1)!);
    Object.defineProperties(f, { webkitRelativePath: { value: rel }, size: { value: size } });
    return f;
  };
  const read = vi.fn();
  const big = file('my-skill/data/big.bin', 'x', 11 * 1024 * 1024);
  Object.defineProperty(big, 'arrayBuffer', { value: read });
  const { zip, skipped } = await zipFolder([
    file('my-skill/SKILL.md', 'S'),
    file('my-skill/references/a.md', 'A'),
    file('my-skill/.git/config', 'junk'),
    big,
  ]);
  expect(skipped).toEqual([{ path: 'my-skill/data/big.bin', reason: 'Over 10 MB.' }]);
  expect(read).not.toHaveBeenCalled();
  expect(zip.type).toBe('application/zip');
  const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  expect(Object.keys(entries).sort()).toEqual(['my-skill/SKILL.md', 'my-skill/references/a.md']);
  expect(new TextDecoder().decode(entries['my-skill/references/a.md'])).toBe('A');
});

const saves = (calls: { path: string; body: unknown }[]) =>
  calls
    .filter(acted('update'))
    .map((c) => (c.body as { expectedRevision: number }).expectedRevision);

async function openAndEdit(
  state: { skills: ReturnType<typeof mine>[] },
  handle: (path: string) => unknown,
) {
  const { calls } = mock(state, handle);
  const { client } = renderWorkspace(<SkillsEditor />, workspaceValue(snapshot()));
  fireEvent.click(await screen.findByText('Release notes'));
  fireEvent.change(await screen.findByLabelText('Instructions'), {
    target: { value: 'Be brief and kind.' },
  });
  return { calls, client };
}
const saveChanges = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

test('saving over a skill that changed elsewhere sends the revision the form opened with, so the server refuses it', async () => {
  const state = { skills: [mine()] };
  const { calls, client } = await openAndEdit(state, () =>
    v1Error('This skill changed; reload before saving.', 409, 'conflict'),
  );
  state.skills = [mine({ revision: 2, body: 'Changed elsewhere.', state: 'disabled' })];
  await client.refetchQueries({ queryKey: ['user-skills'] });
  await screen.findByText('Off. Bots can’t load it.');
  saveChanges();
  expect((await screen.findByRole('alert')).textContent).toContain(
    'This skill changed somewhere else',
  );
  expect(saves(calls)).toEqual([1]);
});

test('a change this form made itself moves its revision on, so the save and the next save still go through', async () => {
  const state = { skills: [mine()] };
  const { calls } = await openAndEdit(state, () => {
    state.skills = [mine({ revision: state.skills[0]!.revision + 1 })];
    return state.skills[0];
  });
  fireEvent.click(screen.getByRole('switch', { name: 'Use this skill' }));
  await waitFor(() => expect(calls.filter(acted('state'))).toHaveLength(1));
  const body = screen.getByLabelText('Instructions');
  fireEvent.change(body, { target: { value: 'Second.' } });
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  saveChanges();
  await waitFor(() => expect(saves(calls)).toEqual([2]));
  await screen.findByText('Skill saved');
  fireEvent.change(body, { target: { value: 'Third.' } });
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  saveChanges();
  await waitFor(() => expect(saves(calls)).toEqual([2, 3]));
});

test('reloading built-in skills keeps the draft and recovers from a failed refresh without another save', async () => {
  let reads = 0;
  const writes: unknown[] = [];
  stubFetch(
    v1((path, body) => {
      if (path === '/api/v1/skills/mine') return { limits: skillLimits, skills: [] };
      if (path === '/api/v1/skills/change') {
        writes.push(body);
        return writes.length === 1
          ? v1Error('Skills changed.', 409)
          : skillSnapshot({ revision: 6 });
      }
      if (path === '/api/v1/skills') {
        reads++;
        return reads === 3
          ? v1Error('Refresh failed.', 500)
          : skillSnapshot({ revision: reads + 3 });
      }
      return {};
    }),
  );
  renderWorkspace(<SkillsEditor />, workspaceValue(snapshot()));
  fireEvent.click(await screen.findByRole('button', { name: /Inspect guidance/ }));
  const field = screen.getByLabelText<HTMLTextAreaElement>(/Your text override/);
  fireEvent.change(field, { target: { value: 'Keep these details.' } });
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save override' });
  fireEvent.click(save);
  await screen.findByText(/Skills changed/);
  fireEvent.click(await screen.findByRole('button', { name: 'Reload skills' }));
  await waitFor(() => expect(save.disabled).toBe(false));
  expect(field.value).toBe('Keep these details.');
  fireEvent.click(save);
  await screen.findByText(/Refresh failed/);
  expect(save.disabled).toBe(true);
  fireEvent.change(field, { target: { value: 'Keep my new edit.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reload skills' }));
  await waitFor(() => expect(save.disabled).toBe(false));
  expect(field.value).toBe('Keep my new edit.');
  expect(writes).toMatchObject([{ expectedRevision: 4 }, { expectedRevision: 5 }]);
});
