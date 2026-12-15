import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  BOT,
  renderWorkspace,
  snapshot,
  stubFetch as stubRaw,
  v1,
  v1Error,
  workspaceValue,
} from '../workspace/harness';
import { parseState } from '@/data/schema';
import { WorkTab } from '@/panel/work/WorkTab';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));

const stubFetch = (respond: Parameters<typeof v1>[0] = () => ({})) => stubRaw(v1(respond));

afterEach(() => {
  vi.unstubAllGlobals();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;

const sampleTrigger = {
  id: 'wh_0123456789abcdef0123456789abcdef',
  botId: 'bot',
  chatId: 'here',
  label: 'Home Assistant alerts',
  prompt: 'Check the alert and notify me if urgent.',
  authMode: 'standard_webhooks',
  headerName: null,
  filter: null,
  debounceSeconds: 5,
  trustedSource: true,
  enabled: true,
  revision: 1,
  url: 'https://botroom-vps.tail1234.ts.net/api/webhooks/wh_0123456789abcdef0123456789abcdef',
  publicUrlConfigured: true,
  runsAsYou: true,
  testCaptureUntil: null,
  lastDeliveryAt: null,
  lastWakeAt: null,
  created: 1_760_000_000_000,
  updated: 1_760_000_000_000,
};

describe('event triggers and webhooks panel', () => {
  test('creates a webhook trigger and displays its one-time signing secret and delivery inspector', async () => {
    const triggers = [sampleTrigger];
    stubFetch((path) => {
      if (path === '/api/v1/bots/bot/webhooks')
        return {
          webhooks: triggers,
          webhookOrigin: 'https://botroom-vps.tail1234.ts.net',
        };
      if (path === '/api/v1/chats/here/webhooks') {
        const created = {
          ...sampleTrigger,
          id: 'wh_fedcba9876543210fedcba9876543210',
          label: 'Stripe invoices',
          url: 'https://botroom-vps.tail1234.ts.net/api/webhooks/wh_fedcba9876543210fedcba9876543210',
        };
        triggers.push(created);
        return { webhook: created, secret: 'whsec_testsecretvalue123', replayed: false };
      }
      if (path.endsWith('/deliveries')) {
        return {
          deliveries: [
            {
              id: 'whd_1',
              triggerId: sampleTrigger.id,
              deliveryKey: 'sw:msg_1',
              entityKey: 'default',
              status: 'test_captured',
              httpStatus: 202,
              headers: { 'webhook-signature': '[redacted]' },
              payloadPreview: '{"event":"motion"}',
              payloadJson: '{"event":"motion"}',
              matchReason: 'test_capture',
              runId: null,
              wakeId: null,
              error: null,
              receivedAt: 1_760_000_000_000,
              processedAt: 1_760_000_000_000,
            },
          ],
        };
      }
      return {};
    });

    renderWorkspace(<WorkTab bot={bot} />, workspaceValue(snapshot()));

    await screen.findByText('Home Assistant alerts');

    fireEvent.click(screen.getByRole('button', { name: /add trigger/i }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /webhook trigger/i }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Stripe invoices' } });
    fireEvent.change(screen.getByLabelText('Instruction when triggered'), {
      target: { value: 'Log new invoices' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create webhook' }));

    await waitFor(() => {
      expect(screen.getByText('whsec_testsecretvalue123')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    fireEvent.click(
      screen.getByRole('button', { name: /inspect deliveries for “Home Assistant alerts”/i }),
    );
    await screen.findByText('test_captured');
  });
});

test('a failed trigger load offers a retry before presenting app connection choices', async () => {
  let reads = 0;
  stubFetch((path) => {
    if (path !== '/api/v1/bots/bot/webhooks') return {};
    return ++reads === 1
      ? v1Error('Could not load triggers.', 500)
      : { webhooks: [sampleTrigger], webhookOrigin: 'https://example.org' };
  });
  renderWorkspace(<WorkTab bot={bot} />, workspaceValue(snapshot()));
  const retry = await screen.findByRole('button', { name: 'Try again' });
  expect(screen.queryByRole('button', { name: /add trigger/i })).toBeNull();
  fireEvent.click(retry);
  await screen.findByText('Home Assistant alerts');
  expect(reads).toBe(2);
});
