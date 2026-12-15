import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import {
  CONFIDENTIALITY,
  accumulateLabels,
  capabilityLifetime,
  capabilityLive,
  decideTrust,
  joinLabels,
} from '../../server/trust/trust.ts';
import type { Capability, TrustAction, TrustLabel } from '../../server/trust/index.ts';

const NOW = 1_000_000;
const capability = (extra: Partial<Capability> = {}): Capability => ({
  id: 'cap-1',
  account: 'owner',
  botId: 'bot-1',
  sink: 'net.send',
  dataClass: 'private',
  scope: { hosts: ['example.com'], methods: ['POST'] },
  ...extra,
});
const send: TrustAction = {
  sink: 'net.send',
  account: 'owner',
  botId: 'bot-1',
  host: 'example.com',
  method: 'POST',
  now: NOW,
};
const PRIVATE: TrustLabel = { integrity: 'trusted', confidentiality: 'private' };

test('a capability is live only until it is revoked or its expiry passes, and a bad row is never live', () => {
  const cases: [Capability | null, string][] = [
    [capability({ expiresAt: NOW + 1 }), 'live'],
    [capability({ expiresAt: NOW }), 'expired'],
    [capability({ expiresAt: Number.NaN }), 'expired'],
    [capability({ revokedAt: NOW - 5, expiresAt: NOW + 999 }), 'revoked'],
    [capability({ sink: 'local_read' }), 'invalid'],
    [capability({ sink: 'file.write', scope: { pathPrefix: '/tmp' } }), 'invalid'],
    [capability({ dataClass: 'secret' }), 'invalid'],
    [capability({ scope: '{not json' }), 'invalid'],
    [null, 'invalid'],
  ];
  for (const [row, state] of cases) {
    assert.equal(capabilityLifetime(row as Capability, NOW), state, JSON.stringify(row));
    assert.equal(capabilityLive(row as Capability, NOW), state === 'live');
  }
  assert.equal(
    capabilityLifetime(capability(), Number.NaN),
    'invalid',
    'a clock that is not a number never makes a grant live',
  );
});

test('a decision is the first matching step, and no later step loosens an earlier one', () => {
  const rules = (decision: string) => [
    { id: `rule-${decision}`, rule: { decision, sink: 'net.send' } },
  ];
  const base = {
    action: send,
    labels: PRIVATE,
    capabilities: [capability()],
    environment: { now: NOW },
  };
  assert.equal(
    decideTrust({ ...base, rules: rules('deny') }).decision,
    'deny',
    'a deny rule beats a live grant',
  );
  assert.equal(
    decideTrust({ ...base, rules: rules('ask') }).decision,
    'ask',
    'an ask rule beats a live grant',
  );
  assert.equal(decideTrust({ ...base, environment: { now: NOW, level: 'off' } }).decision, 'deny');
  assert.equal(
    decideTrust({
      ...base,
      action: { ...send, capabilityId: 'cap-1' },
      capabilities: [capability({ revokedAt: 1 })],
    }).decision,
    'deny',
  );
  assert.equal(
    decideTrust({ ...base, environment: { now: NOW, proxyAvailable: false } }).decision,
    'deny',
    'a dead egress path fails closed',
  );
  assert.equal(
    decideTrust({
      ...base,
      capabilities: [],
      environment: { now: NOW, unattended: true },
      labels: { integrity: 'untrusted', confidentiality: 'private' },
    }).decision,
    'deny',
    'nobody is there to answer a card',
  );
  assert.deepEqual(
    decideTrust({
      action: { sink: 'net.read', host: 'example.com', hasQuery: true },
      environment: { now: NOW },
    }).decision,
    'ask',
  );
  assert.equal(decideTrust({ action: { sink: 'made.up' }, labels: PRIVATE }).decision, 'ask');
  assert.equal(
    decideTrust({
      action: { sink: 'credential.change' },
      labels: PRIVATE,
      capabilities: [capability({ sink: 'net.send' })],
    }).decision,
    'ask',
  );
});

const LABELS = [
  { integrity: 'trusted', confidentiality: 'public' },
  { integrity: 'untrusted', confidentiality: 'public' },
  { integrity: 'trusted', confidentiality: 'private' },
  { integrity: 'untrusted', confidentiality: 'secret' },
  { integrity: 'bogus', confidentiality: 'public' },
  {},
  undefined,
];
const rank = (label: TrustLabel): [number, number] => [
  label.integrity === 'untrusted' ? 1 : 0,
  CONFIDENTIALITY.indexOf(label.confidentiality),
];
const noLooser = (before: TrustLabel, after: TrustLabel) =>
  rank(after)[0] >= rank(before)[0] && rank(after)[1] >= rank(before)[1];

test('labels only get stricter within a root, whatever the order of the reads', () => {
  for (const first of LABELS)
    for (const second of LABELS)
      for (const third of LABELS) {
        const a = accumulateLabels(
          accumulateLabels(accumulateLabels(null, first, 1), second, 2),
          third,
          3,
        );
        assert.ok(
          noLooser(
            accumulateLabels(null, first, 1),
            accumulateLabels(accumulateLabels(null, first, 1), second, 2),
          ),
        );
        assert.ok(noLooser(accumulateLabels(accumulateLabels(null, first, 1), second, 2), a));
        const b = accumulateLabels(
          accumulateLabels(accumulateLabels(null, third, 1), first, 2),
          second,
          3,
        );
        assert.deepEqual(
          [a.integrity, a.confidentiality],
          [b.integrity, b.confidentiality],
          'the join does not depend on order',
        );
        assert.deepEqual(
          { integrity: a.integrity, confidentiality: a.confidentiality },
          joinLabels(first, second, third),
        );
      }
  assert.deepEqual(
    accumulateLabels(null, undefined, 1),
    { integrity: 'untrusted', confidentiality: 'private', sources: [] },
    'a missing label decides as untrusted/private',
  );
});

test('a later clean mark cannot loosen a stored request label', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  store.markLabels('root', {
    integrity: 'untrusted',
    confidentiality: 'secret',
    sources: [{ kind: 'mail', id: 'm1', name: 'Mail', at: 1 }],
  });
  const after = store.markLabels('root', { integrity: 'trusted', confidentiality: 'public' })!;
  assert.deepEqual(
    [after.integrity, after.confidentiality, after.sources.length],
    ['untrusted', 'secret', 1],
  );
  assert.equal(store.readUntrusted('root'), true, 'the legacy mark stays');
  assert.deepEqual(store.requestLabels('never-read'), {
    integrity: 'trusted',
    confidentiality: 'public',
    sources: [],
  });
  assert.equal(
    store.requestLabels(''),
    null,
    'with no request there is nothing to vouch for a run',
  );
  store.db.prepare("UPDATE run_labels SET integrity='???' WHERE rootRunId='root'").run();
  assert.equal(
    store.markLabels('root', { integrity: 'trusted', confidentiality: 'public' })!.integrity,
    'untrusted',
    'a corrupt stored label joins as untrusted',
  );
});
