import { trustFixture, type TrustFixture } from '../workspace/trust-fixture';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SafetySection } from '@/settings/SafetySection';
import { renderWorkspace, snapshot, stubFetch, v1, workspaceValue } from '../workspace/harness';

const stubV1 = (respond: (path: string, body: unknown) => TrustFixture | Response) =>
  stubFetch(
    v1((path, body) => {
      const value = respond(path, body);
      return path === '/api/v1/trust' && !(value instanceof Response) ? trustFixture(value) : value;
    }),
  );

vi.mock('@/forms/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/forms/ui')>()),
  QuietSelect: ({
    value,
    options,
    onChange,
    label,
  }: {
    value: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
    label: string;
  }) => (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('Allow a destination grants one bot one destination with an expiry from the closed set', async () => {
  const { calls } = stubV1(() => ({
    enabled: true,
    revision: 0,
    capabilities: [],
    audit: [],
    status: [],
    metrics: {},
  }));
  renderWorkspace(
    <SafetySection go={() => {}} />,
    workspaceValue(
      snapshot({ policy: { revision: 0, autoReview: true, catalog: {}, rules: [], audit: [] } }),
    ),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Allow a destination' }));
  const sheet = await screen.findByRole('dialog', { name: 'Grant this crossing?' });
  fireEvent.click(within(sheet).getByRole('radio', { name: /Send to a recipient/ }));
  expect(within(sheet).getByRole('radio', { name: 'Until you revoke it' })).toBeTruthy();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Grant' }));
  expect(within(sheet).getByRole('alert').textContent).toMatch(/email address/);
  fireEvent.change(within(sheet).getByLabelText('To'), { target: { value: 'Sam@Example.com' } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Grant' }));
  await waitFor(() =>
    expect(calls.find((call) => call.path === '/api/v1/trust/capabilities')).toBeTruthy(),
  );
  const body = calls.find((call) => call.path === '/api/v1/trust/capabilities')!.body as {
    botId: string;
    sink: string;
    scope: unknown;
    dataClass: string;
    expiresAt: number;
  };
  expect({ ...body, expiresAt: undefined }).toEqual({
    botId: 'bot',
    sink: 'net.send',
    scope: { recipients: ['sam@example.com'] },
    dataClass: 'private',
    expiresAt: undefined,
  });
  expect(Math.abs(body.expiresAt - (Date.now() + 30 * 24 * 60 * 60 * 1000))).toBeLessThan(10_000);
});
