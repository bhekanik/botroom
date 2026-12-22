import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SecretsSection } from '@/settings/SecretsSection';
import { pickOption } from '../workspace/pick-option';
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

const NEW_VALUE = 'ghp_replacedUnitTestValue000';
const BOTS = [
  { id: BOT.id, name: BOT.name },
  { id: 'b2', name: 'Helper' },
];
const names = (ids: string[]) => ids.map((id) => BOTS.find((b) => b.id === id)!.name);

type Secret = { botIds: string[]; hosts: string[] };
const audit = (id: number, event: string) => ({
  id,
  created: id,
  event,
  name: 'github_token',
  botId: null,
  botName: null,
  chatId: null,
  jobId: null,
  detail: '',
});

function vault() {
  let secret: Secret | null = { botIds: [BOT.id], hosts: ['api.github.com'] };
  const rows = [audit(1, 'used')];
  const view = () => ({
    available: true,
    bots: BOTS,
    audit: [...rows].reverse(),
    secrets: secret
      ? [
          {
            id: 'secret-1',
            name: 'github_token',
            label: 'GitHub token',
            purpose: '',
            created: 1,
            updated: 1,
            lastUsed: null,
            readable: true,
            fields: [{ name: 'value', label: 'GitHub token', secret: true }],
            botIds: secret.botIds,
            botNames: names(secret.botIds),
            allBots: false,
            use: { hosts: secret.hosts, commands: [] },
          },
        ]
      : [],
  });
  return stubFetch(
    v1((path, body) => {
      const input = body as { botIds?: string[]; use?: { hosts: string[] } };
      if (path.endsWith('/update')) {
        secret = { botIds: input.botIds ?? [], hosts: input.use?.hosts ?? [] };
        rows.push(audit(rows.length + 1, 'scope_changed'));
      }
      if (path.endsWith('/replace')) rows.push(audit(rows.length + 1, 'replaced'));
      if (path.endsWith('/delete')) {
        secret = null;
        rows.push(audit(rows.length + 1, 'deleted'));
      }
      return path.startsWith('/api/v1/vault') ? view() : {};
    }),
  );
}

test('Edit saves the bots and hosts, Replace takes a masked value, Delete asks first, and no value is shown', async () => {
  const { calls } = vault();
  renderWorkspace(<SecretsSection />, workspaceValue(snapshot({ bots: [BOT] })));
  const sent = (path: string) => calls.filter((c) => c.path === path);
  const item = await screen.findByRole('group', { name: 'GitHub token' });
  expect(item.textContent).toContain('github_token');
  expect(item.textContent).toContain(BOT.name);

  fireEvent.click(within(item).getByRole('button', { name: 'Edit' }));
  fireEvent.change(within(item).getByLabelText('Websites and servers it may be sent to'), {
    target: { value: 'api.github.com, uploads.github.com' },
  });
  fireEvent.click(within(item).getByRole('switch', { name: 'Helper' }));
  fireEvent.click(within(item).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent('/api/v1/vault/secrets/github_token/update')).toHaveLength(1));
  expect(sent('/api/v1/vault/secrets/github_token/update')[0]!.body).toEqual({
    botIds: [BOT.id, 'b2'],
    allBots: false,
    use: { hosts: ['api.github.com', 'uploads.github.com'], commands: [] },
  });
  await waitFor(() =>
    expect(screen.getByRole('group', { name: 'GitHub token' }).textContent).toContain(
      `${BOT.name}, Helper`,
    ),
  );

  fireEvent.click(
    within(screen.getByRole('group', { name: 'GitHub token' })).getByRole('button', {
      name: 'Replace',
    }),
  );
  const field = screen.getByLabelText(/^New /);
  expect(field.getAttribute('type')).toBe('password');
  fireEvent.change(field, { target: { value: NEW_VALUE } });
  fireEvent.click(screen.getByRole('button', { name: 'Replace value' }));
  await waitFor(() => expect(sent('/api/v1/vault/secrets/github_token/replace')).toHaveLength(1));
  expect(sent('/api/v1/vault/secrets/github_token/replace')[0]!.body).toEqual({
    values: { value: NEW_VALUE },
  });
  await waitFor(() => expect(screen.queryByLabelText(/^New /)).toBeNull());

  fireEvent.click(
    within(screen.getByRole('group', { name: 'GitHub token' })).getByRole('button', {
      name: 'Edit',
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Keep it' }),
  );
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(sent('/api/v1/vault/secrets/github_token/delete')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete secret' }),
  );
  await waitFor(() => expect(screen.queryByRole('group', { name: 'GitHub token' })).toBeNull());
  expect(sent('/api/v1/vault/secrets/github_token/delete')[0]!.body).toEqual({});

  expect(document.body.textContent).not.toContain(NEW_VALUE);
});

test('the owner reviews Starling access for one bot and can revoke it', async () => {
  let connected = false;
  const { calls } = stubFetch(
    v1((path) => {
      if (!path.startsWith('/api/v1/vault')) return {};
      if (path.endsWith('/secrets')) connected = true;
      if (path.endsWith('/delete')) connected = false;
      return {
        available: true,
        canConnectStarling: true,
        bots: BOTS,
        audit: [],
        secrets: connected
          ? [
              {
                id: 'bank',
                name: 'starling_server_read',
                label: 'Starling read access',
                purpose: '',
                created: 1,
                updated: 1,
                lastUsed: null,
                readable: true,
                fields: [{ name: 'value', label: 'Token', secret: true }],
                botIds: [BOT.id],
                botNames: [BOT.name],
                allBots: false,
                use: {
                  hosts: ['api.starlingbank.com'],
                  commands: [],
                  serverConnector: 'starling_read',
                },
              },
            ]
          : [],
      };
    }),
  );
  renderWorkspace(<SecretsSection />, workspaceValue(snapshot({ bots: [BOT] })));
  fireEvent.click(await screen.findByText('Connect Starling'));
  const field = screen.getByLabelText('Dedicated read-only Starling token');
  expect(field.getAttribute('type')).toBe('password');
  fireEvent.change(field, { target: { value: 'mock-token' } });
  await pickOption(screen.getByRole('combobox', { name: 'Bot' }), BOT.name);
  expect(screen.getByText(/can list accounts/).textContent).toContain(BOT.name);
  fireEvent.click(screen.getByText('Allow read access'));
  fireEvent.click(await screen.findByText('Revoke access'));
  expect(calls.find((c) => c.path === '/api/v1/vault/secrets')?.body).toMatchObject({
    connector: 'starling_read',
    botIds: [BOT.id],
    values: { value: 'mock-token' },
  });
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByText('Delete secret'));
  expect(await screen.findByText('Connect Starling')).toBeTruthy();
});

test('reuse reviews the existing bot and sends only the saved grant details', async () => {
  let approved = false;
  const path = '/api/v1/vault/secrets/starling_read_token/update';
  const { calls } = stubFetch(
    v1((url) => {
      if (!url.startsWith('/api/v1/vault')) return {};
      if (url === path) approved = !approved;
      return {
        available: true,
        canConnectStarling: true,
        bots: BOTS,
        audit: [],
        secrets: [],
        savedStarling: { botId: BOT.id, approved, fingerprint: approved ? 'active' : 'ready' },
      };
    }),
  );
  renderWorkspace(<SecretsSection />, workspaceValue(snapshot({ bots: [BOT] })));
  fireEvent.click(await screen.findByText('Use saved Starling key'));
  expect(screen.getByText(/can list accounts|will be able to list/).textContent).toContain(
    BOT.name,
  );
  expect(screen.getByText('starling_read_token')).toBeTruthy();
  expect(screen.queryByLabelText('Dedicated read-only Starling token')).toBeNull();
  expect(calls.filter((c) => c.path === path)).toHaveLength(0);
  fireEvent.click(screen.getByText('Allow read access'));
  fireEvent.click(await screen.findByText('Revoke server access'));
  expect(await screen.findByText('Use saved Starling key')).toBeTruthy();
  expect(calls.filter((c) => c.path === path).map((c) => c.body)).toEqual([
    { starling: { action: 'approve', botId: BOT.id, fingerprint: 'ready' } },
    { starling: { action: 'revoke', botId: BOT.id, fingerprint: 'active' } },
  ]);
  expect(calls.some((c) => c.path.endsWith('/delete'))).toBe(false);
});
