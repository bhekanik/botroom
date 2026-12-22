import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { PeopleSection } from '@/settings/PeopleSection';
import { PhoneSection } from '@/settings/PhoneSection';
import { CustomMcpSection } from '@/app-connections/CustomMcpSection';
import { AppleHealthSection } from '@/settings/apple-health/AppleHealthSection';
import {
  renderWorkspace,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
} from '../workspace/harness';
import { pickOption } from '../workspace/pick-option';

afterEach(() => vi.unstubAllGlobals());

const people = ['Ada', 'Sam'].map((displayName) => ({
  id: displayName.toLowerCase(),
  displayName,
  aliases: [],
  relationship: '',
  notes: displayName + ' notes',
  mentionCount: 1,
}));
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const pick = (label: string, option: string) => pickOption(screen.getByLabelText(label), option);
const show = (ui: React.ReactNode) => renderWorkspace(ui, workspaceValue(snapshot()));

it('keeps one person’s fields and ID together, including after a failed save', async () => {
  const { calls } = stubFetch((_, body) => (body ? v1Error('Save failed') : { people }));
  show(<PeopleSection />);
  await screen.findByText('Ada');
  click('Edit Ada');
  change('Name', 'Ada edited');
  for (const name of ['Edit Sam', 'Forget Ada', 'Merge Sam', 'Add person']) {
    expect(button(name).hasAttribute('disabled')).toBe(true);
  }
  click('Save changes');
  expect(await screen.findByText('Save failed')).toBe(document.activeElement);
  expect(screen.getByDisplayValue('Ada edited')).toBeTruthy();
  click('Cancel');
  click('Edit Sam');
  expect(screen.getByDisplayValue('Sam notes')).toBeTruthy();
  click('Save changes');
  await screen.findByText('Save failed');
  expect(calls.filter((c) => c.body).map((c) => c.body)).toMatchObject([
    { id: 'ada', displayName: 'Ada edited', notes: 'Ada notes' },
    { id: 'sam', displayName: 'Sam', notes: 'Sam notes' },
  ]);
});

it('focuses the name field and returns to the opener or the filtered search after save', async () => {
  const contacts = Array.from({ length: 12 }, (_, index) => ({
    ...people[0],
    id: String(index),
    displayName: `Contact ${index}`,
  }));
  stubFetch((path, body) => {
    if (body) {
      Object.assign(contacts[11]!, body);
      return { person: contacts[11], created: false };
    }
    return {
      people: path.includes('?')
        ? contacts.filter((person) => person.displayName.includes('Contact'))
        : contacts,
    };
  });
  show(<PeopleSection />);
  await screen.findByText('Contact 11');
  const add = button('Add person');
  fireEvent.click(add);
  expect(document.activeElement).toBe(screen.getByLabelText('Name'));
  click('Cancel');
  expect(document.activeElement).toBe(add);

  change('Search people', 'Contact');
  const opener = await screen.findByRole('button', { name: 'Edit Contact 11' });
  fireEvent.click(opener);
  expect(document.activeElement).toBe(screen.getByDisplayValue('Contact 11'));
  click('Cancel');
  expect(document.activeElement).toBe(opener);
  fireEvent.click(opener);
  click('Save changes');
  await waitFor(() => expect(document.activeElement).toBe(opener));
  fireEvent.click(opener);
  change('Name', 'Kai');
  click('Save changes');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByDisplayValue('Contact')));
  expect(screen.queryByRole('button', { name: 'Edit Contact 11' })).toBeNull();
});

it('only merges the named pair after confirmation and lets the person cancel deletion', async () => {
  const { calls } = stubFetch(() => ({ people }));
  show(<PeopleSection />);
  await screen.findByText('Ada');
  click('Forget Sam');
  await screen.findByText('Forget Sam?');
  click('Cancel');
  click('Merge Ada');
  await pick('Same person as', 'Sam');
  click('Review merge');
  await screen.findByText('Merge Ada into Sam?');
  expect(calls.filter((c) => c.body)).toHaveLength(0);
  click('Merge people');
  await waitFor(() =>
    expect(calls.filter((c) => c.body)).toMatchObject([
      { path: '/api/v1/people/ada/merge', body: { targetId: 'sam' } },
    ]),
  );
});

it('keeps every merge target for a single search result and reports a refused merge', async () => {
  const { calls } = stubFetch((path, body) =>
    body
      ? v1Error('Shorten the notes first.')
      : { people: path.includes('?') ? people.slice(0, 1) : people },
  );
  show(<PeopleSection />);
  await screen.findByText('Sam');
  change('Search people', 'Ada');
  await waitFor(() => expect(screen.queryByText('Sam')).toBeNull());
  await screen.findByText('Ada');
  click('Merge Ada');
  fireEvent.click(screen.getByLabelText('Same person as'));
  expect(await screen.findByRole('option', { name: 'Sam' })).toBeTruthy();
  expect(screen.queryByRole('option', { name: 'Ada' })).toBeNull();
  fireEvent.pointerDown(screen.getByRole('option', { name: 'Sam' }), { pointerType: 'mouse' });
  fireEvent.click(screen.getByRole('option', { name: 'Sam' }));
  click('Review merge');
  await screen.findByText('Merge Ada into Sam?');
  click('Merge people');
  expect(await screen.findByText('Shorten the notes first.')).toBe(document.activeElement);
  expect(screen.getByRole('alert')).toBe(document.activeElement);
  expect(screen.getByLabelText('Same person as').textContent).toContain('Sam');
  expect(screen.getByDisplayValue('Ada')).toBeTruthy();
  expect(calls.filter((c) => c.body)).toMatchObject([
    { path: '/api/v1/people/ada/merge', body: { targetId: 'sam' } },
  ]);
  change('Search people', '');
  await screen.findByRole('button', { name: 'Edit Sam' });
  expect(screen.getByText('Ada')).toBeTruthy();
});

it('focuses a single warning for a refused addition or deletion without disturbing typing', async () => {
  stubFetch((path, body) => {
    if (!body) return { people };
    return v1Error(
      path.endsWith('/delete') ? 'Could not forget Sam.' : 'Limit notes to 2000 characters.',
    );
  });
  show(<PeopleSection />);
  await screen.findByText('Sam');
  click('Add person');
  change('Name', 'Kai');
  change('Notes', 'a'.repeat(2001));
  fireEvent.click(
    screen
      .getAllByRole('button', { name: 'Add person' })
      .find((element) => !element.hasAttribute('disabled'))!,
  );
  expect(await screen.findByText('Limit notes to 2000 characters.')).toBe(document.activeElement);
  const notes = screen.getByDisplayValue('a'.repeat(2001));
  notes.focus();
  change('Notes', 'Some shorter notes');
  expect(document.activeElement).toBe(notes);
  click('Cancel');
  click('Forget Sam');
  await screen.findByText('Forget Sam?');
  click('Forget person');
  expect(await screen.findByText('Could not forget Sam.')).toBe(document.activeElement);
  expect(screen.getByRole('alert')).toBe(document.activeElement);
  expect(screen.getByText('Sam')).toBeTruthy();
});

it('keeps the draft, including unchanged aliases with commas, when a rename cannot fit', async () => {
  const { calls } = stubFetch((_, body) =>
    body
      ? v1Error('Remove an alias first.')
      : { people: [{ ...people[0], aliases: ['Lovelace, Ada'] }] },
  );
  show(<PeopleSection />);
  await screen.findByText('Ada');
  click('Edit Ada');
  change('Name', 'Ada Byron');
  click('Save changes');
  await screen.findByText('Remove an alias first.');
  expect(screen.getByDisplayValue('Ada Byron')).toBeTruthy();
  expect(calls.filter((c) => c.body)).toMatchObject([{ body: { aliases: ['Lovelace, Ada'] } }]);
});

it('distinguishes failed reads and empty searches, ignoring late results', async () => {
  let failed = true;
  let finish!: (value: unknown) => void;
  const slow = new Promise((resolve) => {
    finish = resolve;
  });
  stubFetch((path) =>
    failed
      ? v1Error('Read failed')
      : path.endsWith('q=a')
        ? slow
        : path.includes('?')
          ? { people: [] }
          : { people },
  );
  show(<PeopleSection />);
  expect(screen.getByText('Loading people…')).toBeTruthy();
  await screen.findByText('Read failed');
  expect(screen.queryByText('No people saved yet')).toBeNull();
  failed = false;
  click('Try again');
  await screen.findByText('Ada');
  change('Search people', 'a');
  change('Search people', 'az');
  await screen.findByText('No matching people');
  await act(async () => finish({ people }));
  expect(screen.queryByText('Ada')).toBeNull();
  click('Clear search');
  await screen.findByText('Ada');
});

it('retries settings and Vapi numbers without asking to import until a successful empty result', async () => {
  let status = 'offline';
  stubFetch((path) =>
    status === 'offline'
      ? v1Error('Unavailable')
      : path.endsWith('/numbers')
        ? status === 'connected'
          ? v1Error('Unavailable')
          : { numbers: [] }
        : { provider: 'vapi', connected: true },
  );
  show(<PhoneSection />);
  await screen.findByText('Couldn’t load phone settings');
  status = 'connected';
  click('Try again');
  await screen.findByText('Couldn’t load Vapi numbers.');
  expect(screen.queryByText(/Import a Twilio/)).toBeNull();
  status = 'ready';
  click('Try again');
  await screen.findByText(/Import a Twilio/);
});

it('keeps the saved provider on failure and isolates drafts and key deletion by provider', async () => {
  let fail = true;
  const { calls } = stubFetch((path, body) => {
    if (path.endsWith('/numbers')) return { numbers: [] };
    if (body && fail) return v1Error('Update failed');
    return { provider: body ? 'vapi' : 'agentphone', connected: true };
  });
  show(<PhoneSection />);
  const provider = await screen.findByLabelText('Active calling provider');
  fireEvent.click(provider);
  const twilio = await screen.findByRole('option', { name: 'Twilio Direct (unavailable)' });
  expect(twilio.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(provider);
  change(/AgentPhone API key/, 'draft-key');
  click('Save key');
  await screen.findByText('Update failed');
  expect(screen.getByDisplayValue('draft-key')).toBeTruthy();
  change(/Your mobile number/, '+14155550199');
  change('AI disclosure line', 'unsaved');
  await pick('Active calling provider', 'Vapi');
  await waitFor(() => expect(provider.hasAttribute('disabled')).toBe(false));
  expect(provider.textContent).toContain('AgentPhone');
  click('Disconnect');
  await screen.findByText('Disconnect AgentPhone?');
  click('Keep key');
  fail = false;
  await pick('Active calling provider', 'Vapi');
  await screen.findByLabelText(/Vapi Private API/);
  expect(screen.queryByDisplayValue('draft-key')).toBeNull();
  expect(screen.getByDisplayValue('unsaved')).toBeTruthy();
  expect(calls.filter((c) => c.body).map((c) => c.body)).toEqual([
    { provider: 'agentphone', apiKey: 'draft-key' },
    { provider: 'vapi' },
    { provider: 'vapi' },
  ]);
  change(/Vapi Private API/, 'second-key');
  click('Save key');
  await waitFor(() => expect(screen.queryByDisplayValue('second-key')).toBeNull());
  click('Disconnect');
  await screen.findByText('Disconnect Vapi?');
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disconnect' }),
  );
  await waitFor(() =>
    expect(calls.filter((c) => c.path.endsWith('/key/delete')).map((c) => c.body)).toEqual([
      { provider: 'vapi' },
    ]),
  );
});

it('distinguishes a failed MCP read, protects removal and keeps failed registration fields', async () => {
  const server = {
    id: 'inventory',
    name: 'Inventory',
    transport: 'stdio',
    command: 'inventory',
    args: [],
    url: null,
    enabled: true,
    headerNames: [],
    tools: [],
    lastCheckedAt: null,
    lastError: null,
  };
  let failed = true;
  const { calls } = stubFetch((_, body) =>
    failed || body ? v1Error('Could not connect') : { available: true, servers: [server] },
  );
  show(<CustomMcpSection search="" />);
  await screen.findByText('Couldn’t load custom MCP servers.');
  expect(screen.queryByText(/Connect any remote/)).toBeNull();
  failed = false;
  click('Try again');
  await screen.findByText('Inventory');
  click('Remove');
  await screen.findByText('Remove Inventory?');
  click('Keep server');
  expect(calls.filter((c) => c.body)).toHaveLength(0);
  click('Add custom MCP');
  change('Name', 'Travel');
  change('Server URL', 'https://example.com/mcp');
  click('Test & add');
  await screen.findByText('Could not connect');
  expect(screen.getByDisplayValue('Travel')).toBeTruthy();
  expect(screen.getByDisplayValue('https://example.com/mcp')).toBeTruthy();
});

const savedHealth = {
  connected: true,
  enabled: false,
  fitnessFocus: 'general',
  sync: { totalSamples: 1, detectedSources: [], lastSyncAt: '2026-12-15T10:00:00Z' },
  sourcePriorityByMetric: { steps: [], sleep: [], workouts: [] },
  webhook: { configured: false },
};

it('requires confirmation to delete saved samples after stopping Apple Health sync', async () => {
  const { calls } = stubFetch(() => savedHealth);
  show(<AppleHealthSection />);
  await screen.findByText(/Sync is off/);
  expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
  click('Delete synced data');
  await screen.findByText('Delete synced Apple Health data?');
  click('Cancel');
  expect(calls.some((c) => c.body)).toBe(false);
  click('Delete synced data');
  const dialog = within(await screen.findByRole('alertdialog'));
  expect(dialog.queryByRole('checkbox')).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Delete synced data' }));
  await waitFor(() =>
    expect(calls.filter((c) => c.body)).toMatchObject([
      { path: '/api/v1/apple-health/disconnect', body: { deleteData: true } },
    ]),
  );
});

it('forgets a cancelled deletion when disconnecting Apple Health later', async () => {
  const { calls } = stubFetch(() => ({ ...savedHealth, enabled: true }));
  show(<AppleHealthSection />);
  await screen.findByText(/Last sync .*1 sample\)/);
  click('Disconnect');
  fireEvent.click(await screen.findByRole('checkbox'));
  click('Cancel');
  click('Disconnect');
  const dialog = within(await screen.findByRole('alertdialog'));
  expect(dialog.getByRole('checkbox').matches(':checked')).toBe(false);
  fireEvent.click(dialog.getByRole('button', { name: 'Disconnect' }));
  await waitFor(() =>
    expect(calls.filter((c) => c.body)).toMatchObject([
      { path: '/api/v1/apple-health/disconnect', body: { deleteData: false } },
    ]),
  );
});

it('saves coaching preferences without turning Apple Health back on', async () => {
  const { calls } = stubFetch(() => savedHealth);
  show(<AppleHealthSection />);
  await screen.findByText(/Sync is off/);
  await pick('Fitness focus', 'Strength');
  click('Save preferences');
  await waitFor(() =>
    expect(calls.find((c) => c.body)?.body).toMatchObject({
      fitnessFocus: 'strength',
    }),
  );
  expect(calls.find((c) => c.body)?.body).not.toHaveProperty('enabled');
});

it('generates the first Apple Health URL directly, then confirms both changes', async () => {
  const settings = {
    fitnessFocus: 'general',
    sync: { detectedSources: [] },
    sourcePriorityByMetric: { steps: [], sleep: [], workouts: [] },
  };
  const { calls } = stubFetch((_, body) =>
    body
      ? {
          endpointUrl: 'https://example.com/push',
          settings: { ...settings, webhook: { configured: true } },
        }
      : { ...settings, webhook: { configured: false } },
  );
  show(<AppleHealthSection />);
  await screen.findByText('Generate URL');
  click('Generate URL');
  await screen.findByText('https://example.com/push');
  for (const label of ['Rotate URL', 'Revoke']) {
    click(label);
    await screen.findByText('Keep URL');
    click('Keep URL');
  }
  expect(calls.filter((c) => c.body)).toMatchObject([
    { path: '/api/v1/apple-health/webhook/rotate' },
  ]);
  expect(screen.getByText('https://example.com/push')).toBeTruthy();
});

it('keeps saved people visible but read-only when a refresh fails', async () => {
  let failed = false;
  stubFetch(() => (failed ? v1Error('Refresh failed') : { people }));
  const { client } = show(<PeopleSection />);
  await screen.findByText('Ada');
  failed = true;
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['people'] });
  });
  await screen.findByText('Refresh failed');
  expect(screen.getByText('Sam')).toBeTruthy();
  expect(button('Edit Sam').hasAttribute('disabled')).toBe(true);
  failed = false;
  click('Try again');
  await waitFor(() => expect(button('Edit Sam').hasAttribute('disabled')).toBe(false));
});

it('keeps a saved Twilio selection until the person switches to a supported provider', async () => {
  const { calls } = stubFetch((_, body) => ({
    provider: body ? 'agentphone' : 'twilio',
    connected: true,
    readable: true,
  }));
  show(<PhoneSection />);
  const provider = await screen.findByLabelText('Active calling provider');
  expect(provider.textContent).toContain('Twilio Direct');
  expect(screen.queryByText('Save key')).toBeNull();
  click('Disconnect');
  await screen.findByText('Disconnect Twilio Direct?');
  click('Keep key');
  expect(calls.filter((c) => c.body)).toHaveLength(0);
  await pick('Active calling provider', 'AgentPhone');
  await screen.findByLabelText(/AgentPhone API key/);
  expect(provider.textContent).toContain('AgentPhone');
});

it('avoids asking for an import if the saved key is unreadable', async () => {
  const { calls } = stubFetch(() => ({ provider: 'vapi', connected: true, readable: false }));
  show(<PhoneSection />);
  await screen.findByText(/can’t read the saved key/);
  expect(screen.queryByText(/Import a Twilio/)).toBeNull();
  expect(calls.some((c) => c.path.endsWith('/numbers'))).toBe(false);
});
