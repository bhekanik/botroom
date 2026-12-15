import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebhookRunner } from '../../server/work/webhooks/webhook-runner.ts';
import { fake } from '../support/fake.ts';
import type { WebhookRunnerDeps } from '../../server/work/webhooks/webhook-runner.ts';

for (const [outcome, text, expected] of [
  ['wait', 'SILENT_OK', null],
  ['wait', '', null],
  ['wait', 'The date changed. Support has the logs.', 'The date changed.'],
  ['ask', '', 'Choose a date.'],
  ['blocked', 'SILENT_OK', 'Choose a date.'],
  ['blocked', 'Choose by noon.', 'Choose by noon.'],
] as const) {
  test(`webhook ${outcome} with "${text}" delivers only what needs attention`, async () => {
    const row = {
      id: 'event',
      entityKey: 'booking',
      triggerId: 'trigger',
      receivedAt: 1000,
      headersJson: '{}',
      payloadJson: '{}',
    };
    const statuses: string[] = [];
    const messages: string[] = [];
    const runner = createWebhookRunner(
      fake<WebhookRunnerDeps>({
        store: {
          dueAccepted: () => (statuses.length ? [] : [row]),
          claimBatch: () => [row],
          get: () => ({
            enabled: true,
            id: 'trigger',
            label: 'Booking',
            prompt: 'Watch for changes',
          }),
          mayWake: () => true,
          recordWake: () => {},
          settleDelivery: (_, status) => {
            statuses.push(status);
          },
          nextAcceptedAt: () => null,
        },
        mayRun: () => true,
        closing: () => false,
        runWebhookWake: async () => ({ text, outcome: { outcome, reason: 'Choose a date.' } }),
        deliver: (_id, _target, content) => {
          messages.push(content);
        },
      }),
    );
    await runner.tick();
    assert.deepEqual(statuses, [expected ? 'delivered' : 'quiet']);
    assert.deepEqual(messages, expected ? [expected] : []);
  });
}
