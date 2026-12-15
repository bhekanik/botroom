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

const VALUE = 'ghp_unitTestValue000000';
const empty = {
  available: true,
  bots: [
    { id: BOT.id, name: BOT.name },
    { id: 'b2', name: 'Helper' },
  ],
  secrets: [],
  audit: [],
};
const saved = (body: { name: string; label: string; botIds: string[] }) => ({
  ...empty,
  secrets: [
    {
      id: 'secret-1',
      allBots: false,
      name: body.name,
      label: body.label,
      purpose: '',
      created: 1,
      updated: 1,
      lastUsed: null,
      readable: true,
      fields: [{ name: 'value', label: body.label, secret: true }],
      botIds: body.botIds,
      botNames: body.botIds.map((id) => (id === BOT.id ? BOT.name : 'Helper')),
      use: { hosts: [], commands: [] },
    },
  ],
});

function render(respond: (path: string, body: never) => unknown) {
  const stub = stubFetch(
    v1((path, body) => (path === '/api/v1/vault' ? empty : respond(path, body as never))),
  );
  renderWorkspace(<SecretsSection />, workspaceValue(snapshot({ bots: [BOT] })));
  return stub;
}
const inputs = () => [...document.querySelectorAll('input')].map((input) => input.value);

test('Add saves a key for the chosen bots only, sends it once, and the value leaves the form', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { posts } = render(
    async (path, body: { name: string; label: string; botIds: string[] }) => {
      if (path === '/api/v1/vault/secrets') {
        await gate;
        return saved(body);
      }
      return {};
    },
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Add secret' }));
  const form = screen.getByRole('form', { name: 'Add a secret' });
  const save = within(form).getByRole('button', { name: 'Save to vault' });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(within(form).getByLabelText('Label'), { target: { value: 'GitHub token' } });
  expect((within(form).getByLabelText('Name bots use') as HTMLInputElement).value).toBe(
    'github_token',
  );
  const value = within(form).getByLabelText('Value');
  expect(value.getAttribute('type')).toBe('password');
  expect(value.getAttribute('autocomplete')).toBe('new-password');
  expect(
    within(form)
      .getAllByRole('switch')
      .map((s) => s.getAttribute('aria-checked')),
  ).toEqual(['false', 'false', 'false']);
  fireEvent.click(within(form).getByRole('switch', { name: BOT.name }));
  fireEvent.change(within(form).getByLabelText('Websites and servers it may be sent to'), {
    target: { value: 'API.github.com, api.github.com' },
  });
  fireEvent.change(within(form).getByLabelText('Programs that may use it'), {
    target: { value: 'gh' },
  });
  fireEvent.change(value, { target: { value: VALUE } });
  fireEvent.click(save);
  fireEvent.click(save);
  fireEvent.submit(form);
  expect(inputs()).not.toContain(VALUE);
  await waitFor(() =>
    expect(posts().filter((c) => c.path === '/api/v1/vault/secrets')).toHaveLength(1),
  );
  expect(posts().find((c) => c.path === '/api/v1/vault/secrets')!.body).toEqual({
    name: 'github_token',
    label: 'GitHub token',
    purpose: '',
    use: { hosts: ['api.github.com'], commands: ['gh'] },
    botIds: [BOT.id],
    allBots: false,
    values: { value: VALUE },
  });
  release();
  await waitFor(() => expect(screen.queryByRole('form', { name: 'Add a secret' })).toBeNull());
  expect(screen.getByRole('group', { name: 'GitHub token' }).textContent).toContain('github_token');
  expect(document.body.textContent).not.toContain(VALUE);
});
