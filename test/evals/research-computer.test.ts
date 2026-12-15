import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalComputerProvider } from '../../evals/benchmark/local-computer.ts';
import { entersContactDetails } from '../../server/runtime/quote-contact.ts';
import { fake } from '../support/fake.ts';
import type { ProviderStartOptions, ProviderCallOptions } from '../../server/computers/provider.ts';

const batch = {
  type: 'browse',
  op: 'fill',
  timeoutMs: 3000,
  fields: [
    { target: 'Email address', text: 'test@example.test' },
    { target: 'Get quote', text: 'click' },
  ],
} as const;

test('a contact field stops the whole quote batch before any browser starts', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'quote-check-'));
  const provider = createLocalComputerProvider(home);
  t.after(async () => {
    await provider.close?.();
    await rm(home, { recursive: true, force: true });
  });
  const computer = await provider.create(fake<ProviderStartOptions>({ labels: {} }));
  assert.ok(computer);
  const result = await provider.act(
    computer.id,
    { ...batch, fields: [...batch.fields] },
    fake<ProviderCallOptions>({}),
  );
  assert.deepEqual(result, {
    ok: false,
    error: 'Contact details are unavailable in benchmarks. Try another provider.',
  });
});

test('contact detection distinguishes dates and buttons from email and phone input', () => {
  assert.ok(entersContactDetails(batch));
  assert.ok(entersContactDetails({ type: 'type', text: 'test@example.test' }));
  assert.ok(entersContactDetails({ type: 'browse', op: 'fill', target: 'Mobile', text: '12345' }));
  assert.equal(
    entersContactDetails({ type: 'browse', op: 'fill', target: 'Start', text: '2027-05-03' }),
    false,
  );
  assert.equal(
    entersContactDetails({
      type: 'browse',
      op: 'fill',
      target: 'No marketing emails',
      text: 'click',
    }),
    false,
  );
});
