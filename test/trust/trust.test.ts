import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { capabilityMatches, decideTrust } from '../../server/trust/trust.ts';
import type {
  Capability,
  CapabilityScope,
  LabelsInput,
  TrustAction,
} from '../../server/trust/index.ts';

type Grant = Capability & { createdAt?: number; createdBy?: string; lastUsedAt?: number | null };

const NOW = 1_800_000_000_000;
const MAIL = { integrity: 'untrusted', confidentiality: 'private', sources: ['mail:5'] };
const baseAction = (action: TrustAction) => ({ account: 'owner', botId: 'bot-1', ...action });
const decide = (
  action: TrustAction,
  { labels = MAIL, capabilities = [] }: { labels?: LabelsInput; capabilities?: Capability[] } = {},
) =>
  decideTrust({
    action: baseAction(action),
    labels,
    capabilities,
    rules: [],
    environment: { now: NOW },
  });
const capability = (extra: Partial<Grant> = {}): Grant => ({
  id: 'cap_1',
  account: 'owner',
  botId: 'bot-1',
  sink: 'net.send',
  scope: { recipients: ['sam@example.com'], maxBytes: 1000 },
  dataClass: 'private',
  createdAt: NOW - 1000,
  expiresAt: NOW + 1000,
  revokedAt: null,
  createdBy: 'owner',
  lastUsedAt: null,
  ...extra,
});
const send = (extra: TrustAction = {}) => ({
  sink: 'net.send',
  command: 'mxr send',
  recipients: ['sam@example.com'],
  bytes: 120,
  ...extra,
});
const readCapability = (extra: Partial<Grant> = {}) =>
  capability({
    id: 'cap_read',
    sink: 'net.read',
    scope: { hosts: ['api.example.com'], methods: ['GET', 'HEAD'], pathPrefix: '/api' },
    ...extra,
  });
const read = (extra: TrustAction = {}) => ({
  sink: 'net.read',
  command: 'curl GET api.example.com',
  url: 'https://api.example.com/api/items',
  method: 'GET',
  ...extra,
});

test('a grant covers only its own account, bot, data class, destination, method, path and size', () => {
  assert.deepEqual(
    [
      decide(send(), { capabilities: [capability()] }).decision,
      decide(send(), { capabilities: [capability()] }).capabilityId,
    ],
    ['allow', 'cap_1'],
  );
  assert.equal(decide(read(), { capabilities: [readCapability()] }).capabilityId, 'cap_read');
  const outside: [string, Capability, TrustAction][] = [
    ['wrong bot', capability({ botId: 'bot-2' }), send()],
    ['wrong account', capability({ account: 'account:other' }), send()],
    ['a public grant for private data', capability({ dataClass: 'public' }), send()],
    ['wrong recipient', capability(), send({ recipients: ['sam+other@example.com'] })],
    ['too many bytes', capability(), send({ bytes: 1001 })],
    [
      'a read grant for a send to its host',
      readCapability(),
      { sink: 'net.send', host: 'api.example.com', method: 'POST', bytes: 10 },
    ],
    [
      'wrong method',
      readCapability({
        scope: { hosts: ['api.example.com'], methods: ['GET'], pathPrefix: '/api' },
      }),
      read({ method: 'POST' }),
    ],
    ['wrong host', readCapability(), read({ url: 'https://new.example.com/api/items' })],
    ['wrong path', readCapability(), read({ url: 'https://api.example.com/other/items' })],
    [
      'one of several paths outside the prefix',
      readCapability(),
      {
        sink: 'net.read',
        hosts: ['api.example.com'],
        methods: ['GET'],
        paths: ['/api/a', '/other'],
      },
    ],
    [
      'a query string',
      readCapability(),
      read({ url: 'https://api.example.com/api/items?private=1' }),
    ],
    [
      'an opaque action naming a granted host',
      readCapability({ scope: { hosts: ['api.example.com'], methods: ['GET', 'HEAD'] } }),
      { sink: 'net.read', opaque: true, hosts: ['api.example.com'] },
    ],
    [
      'unknown scope key',
      capability({ scope: { recipients: ['sam@example.com'], anything: true } as CapabilityScope }),
      send(),
    ],
    ['blanket host', readCapability({ scope: { hosts: ['*'], methods: ['GET'] } }), read()],
    [
      'the apex of a subdomain pattern',
      readCapability({ scope: { hosts: ['*.example.com'], methods: ['GET'] } }),
      read({ url: 'https://example.com/api/items' }),
    ],
  ];
  for (const [name, grant, action] of outside)
    assert.equal(decide(action, { capabilities: [grant] }).decision, 'ask', name);
  const withQuery = readCapability({
    scope: { hosts: ['api.example.com'], methods: ['GET'], pathPrefix: '/api', allowQuery: true },
  });
  assert.equal(
    decide(read({ url: 'https://api.example.com/api/items?private=1' }), {
      capabilities: [withQuery],
    }).decision,
    'allow',
  );
  assert.equal(
    capabilityMatches(
      readCapability({ scope: { hosts: ['*.example.com'], methods: ['GET'] } }),
      baseAction({ ...read(), now: NOW }),
      MAIL,
    ),
    true,
  );
  assert.equal(
    decide(read({ url: 'https://public.example.com/page' }), {
      labels: { integrity: 'untrusted', confidentiality: 'public' },
    }).decision,
    'allow',
  );
  assert.equal(
    decide(read(), { labels: { integrity: 'trusted', confidentiality: 'private' } }).decision,
    'allow',
  );
  assert.equal(
    decide(read(), { labels: { integrity: 'trusted', confidentiality: 'secret' } }).decision,
    'ask',
  );
});

test('a request marked only with the boolean reads as untrusted/private, and the next start carries the mark into a label', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-labels-')),
    path = join(dir, 'state.db');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = new Store(path);
  const bot = first.createBot({
    name: 'Reader',
    instructions: 'Read',
    provider: 'fake',
    model: 'fake',
  });
  first.addChat('marked', bot.id, 'Read');
  first.addChat('clean', bot.id, 'Read');
  const marked = first.beginRun('marked', 'r1')!,
    clean = first.beginRun('clean', 'r2')!;
  first.markUntrusted(marked.rootRunId);
  assert.deepEqual(first.requestLabels(marked.rootRunId), {
    integrity: 'untrusted',
    confidentiality: 'private',
    sources: [],
  });
  assert.deepEqual(first.requestLabels(clean.rootRunId), {
    integrity: 'trusted',
    confidentiality: 'public',
    sources: [],
  });
  first.close();
  const again = new Store(path);
  t.after(() => again.close());
  assert.equal(again.runReadOutside(marked.id), true);
  assert.equal(again.runReadOutside(clean.id), false);
});
