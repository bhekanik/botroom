import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Vault } from '../../server/vault/vault.ts';
import { CredentialRequests } from '../../server/vault/credential-requests.ts';
import type { TestContext } from 'node:test';
import type { CredentialRequestView } from '../../server/vault/index.ts';
import type { RunRow } from '../../server/store/rows.ts';

type Fixture = ReturnType<typeof fixture>;

function fixture(t: TestContext) {
  const store = new Store(':memory:'),
    policy = new Policy(store);
  const vault = new Vault(store.db, 'card-lifecycle-fixture-key');
  vault.owns = () => true;
  const bot = store.createBot({
    name: 'Helper',
    instructions: 'Default job',
    provider: 'fixture',
    model: 'fixture',
  });
  store.addChat('chat', bot.id, 'Chat');
  let run: RunRow | undefined;
  t.after(() => store.close());
  return {
    store,
    vault,
    bot,
    credentials: new CredentialRequests(store, vault, { policy }),
    run: () => (run ??= store.beginRun('chat', 'original')),
  };
}
const ask = (f: Fixture, name: string) =>
  f.credentials.request(
    {
      name,
      label: `Login for ${name}`,
      purpose: 'Sign in for the task',
      use: { hosts: ['example.org'] },
    },
    'chat',
    `task-${name}`,
    f.run(),
    'owner',
  ) as CredentialRequestView;
const answer = (
  f: Fixture,
  card: CredentialRequestView,
  actionId: string,
  action = 'save',
  values: Record<string, unknown> = { value: 'synthetic-secret-1' },
) =>
  f.credentials.answer(
    { id: card.id, chatId: 'chat', fingerprint: card.fingerprint, actionId, action, values },
    'owner',
  );
const events = (f: Fixture, name: string) =>
  f.vault
    .audit('owner')
    .filter((row) => row.name === name)
    .map((row) => row.event);
const status = (f: Fixture, id: string) =>
  (
    f.store.db.prepare('SELECT status FROM credential_requests WHERE id=?').get(id) as {
      status: string;
    }
  ).status;

test('credential: a cancelled, stopped, legacy-expired or stopped-run card can never save or release', (t) => {
  const f = fixture(t);
  const cancelled = ask(f, 'cancel_me');
  assert.equal(answer(f, cancelled, 'c-1', 'cancel').status, 'cancelled');
  assert.equal(
    answer(f, cancelled, 'c-1', 'cancel').status,
    'cancelled',
    'a repeated cancel replays',
  );
  assert.throws(() => answer(f, cancelled, 'c-2'), /already answered/);
  assert.throws(() => f.credentials.release(cancelled.id, 'chat'), /no longer eligible/);
  const stopped = ask(f, 'stop_me');
  f.credentials.cancelChat('chat');
  assert.equal(status(f, stopped.id), 'cancelled');
  assert.throws(() => answer(f, stopped, 's-1'), /already answered/);
  const legacy = ask(f, 'legacy_me');
  f.store.db.prepare("UPDATE credential_requests SET status='expired' WHERE id=?").run(legacy.id);
  assert.equal(
    f.credentials.list('chat', 'owner').find((c) => c.id === legacy.id)!.status,
    'expired',
  );
  assert.throws(() => answer(f, legacy, 'l-1'), /already answered/);
  assert.throws(() => f.credentials.release(legacy.id, 'chat'), /no longer eligible/);
  const orphan = ask(f, 'run_me');
  f.store.db.prepare("UPDATE runs SET status='cancelled' WHERE id=?").run(f.run()!.id);
  assert.equal(
    f.credentials.list('chat', 'owner').find((c) => c.id === orphan.id)!.status,
    'cancelled',
  );
  assert.throws(() => answer(f, orphan, 'r-1'), /already answered/);
  for (const name of ['cancel_me', 'stop_me', 'legacy_me', 'run_me'])
    assert.equal(f.vault.get('owner', name), null);
});

test('credential: a grant is allowed once and the release names no value', (t) => {
  const f = fixture(t);
  f.vault.save(
    'owner',
    { name: 'shared_key', label: 'Shared', purpose: 'x', use: { hosts: ['example.org'] } },
    { value: 'synthetic-secret-2' },
  );
  const card = ask(f, 'shared_key');
  assert.equal(card.kind, 'grant');
  assert.equal(answer(f, card, 'g-1', 'allow').status, 'saved');
  assert.equal(answer(f, card, 'g-1', 'allow').status, 'saved');
  assert.equal(f.vault.allows('owner', 'shared_key', f.bot.id), true);
  assert.doesNotMatch(JSON.stringify(f.credentials.release(card.id, 'chat')), /synthetic-secret/);
});
