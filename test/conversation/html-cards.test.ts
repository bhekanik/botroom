import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { createHttpApp } from '../../server/http/app.ts';
import { Privacy } from '../../server/access/index.ts';
import { createSettingsApplications } from '../../server/application/settings-adapter.ts';
import { findCard, showHtml } from '../../server/conversation/html-cards.ts';
import { fake } from '../support/fake.ts';
import type { JsonObject } from '@earendil-works/pi-ai';

test('credential material or a saved secret value in the card is refused, never shown', () => {
  assert.throws(
    () => showHtml({ title: 'Keys', html: '<code>sk-proj-abcdefghijklmnopqrstuvwx</code>' }),
    /password, key or saved secret/,
  );
  assert.throws(
    () => showHtml({ title: 'api_key: hunter22secret', html: '<p>x</p>' }),
    /saved secret/,
  );
  const redact = (text: string) => text.replaceAll('correct-horse', '[redacted: mail]');
  assert.throws(
    () => showHtml({ title: 'Login', html: '<p>correct-horse</p>' }, { redact }),
    /saved secret/,
  );
  assert.doesNotThrow(() => showHtml({ title: 'Login', html: '<p>nothing here</p>' }, { redact }));
});

const callEntry = (id: string, args: JsonObject, isError = false) => ({
  id: `e-${id}`,
  kind: 'botroom.input',
  model: [
    { role: 'assistant', content: [{ type: 'toolCall', id, name: 'show_html', arguments: args }] },
    {
      role: 'toolResult',
      toolCallId: id,
      isError,
      content: [{ type: 'text', text: isError ? 'refused' : '{"shown":true}' }],
    },
  ],
});

test('findCard returns only a succeeded show_html call, checked again', () => {
  const entries = [
    callEntry('ok', { title: 'Chart', html: '<p>bars</p>' }),
    callEntry('refused', { title: 'X', html: '<p>x</p>' }, true),
    callEntry('secret', { title: 'Keys', html: 'password: hunter2hunter2' }),
    {
      id: 'e-other',
      model: [
        {
          role: 'assistant',
          content: [
            { type: 'toolCall', id: 'calc', name: 'calculate', arguments: { expression: '1' } },
          ],
        },
        { role: 'toolResult', toolCallId: 'calc', isError: false, content: [] },
      ],
    },
  ];
  const { entry, ...found } = findCard(entries, 'ok')!;
  assert.deepEqual(found, { title: 'Chart', html: '<p>bars</p>' });
  assert.equal(entry.id, 'e-ok', 'the entry that made the call, so the server can find its turn');
  assert.equal(findCard(entries, 'refused'), null);
  assert.equal(findCard(entries, 'secret'), null);
  assert.equal(findCard(entries, 'calc'), null);
  assert.equal(findCard(entries, 'missing'), null);
  assert.equal(findCard(entries, 'constructor'), null);
  assert.equal(findCard(null, 'ok'), null);
});

test('the HTML card route serves the card under its own sandboxing policy, to a frame of someone who can see the chat', async (t) => {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Alpha',
    instructions: 'Help',
    provider: 'openai',
    model: 'gpt',
  });
  store.addChat('chat-1', bot.id, 'One');
  const entries = [callEntry('ok', { title: 'Chart', html: '<p>bars</p>' })];
  t.after(() => store.close());
  const runtime = fake<Parameters<typeof createSettingsApplications>[0]['runtime']>({
    store,
    transcript: async () => ({ entries }),
  });
  const trustOf = () => ({ marked: () => false });
  const settings = createSettingsApplications({
    runtime,
    privacy: new Privacy(store),
    assertPrincipal: async () => {},
    trustOf,
  });
  const app = createHttpApp(
    fake<Parameters<typeof createHttpApp>[0]>({
      position: (() => undefined) as unknown as () => null,
      ...settings,
    }),
  );
  const get = (
    query: string,
    { account = 'owner', headers = { 'sec-fetch-dest': 'iframe' } } = {},
  ) =>
    app.fetch(new Request(`http://127.0.0.1/api/v1/chats/chat-1/html-card${query}`, { headers }), {
      principal: { account, accountId: account, context: account },
    });

  const ok = await get('?call=ok&theme=light');
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.headers.get('content-security-policy')!.split('; '), [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "script-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    'media-src data: blob:',
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
    'sandbox allow-scripts',
  ]);
  assert.equal(ok.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.match(ok.headers.get('content-type')!, /^text\/html/);
  assert.match(await ok.text(), /<body><p>bars<\/p><\/body>/);

  assert.equal(
    (await get('?call=ok', { headers: { 'sec-fetch-dest': 'document' } })).status,
    400,
    'not as a page of its own',
  );
  assert.equal((await get('?call=missing')).status, 404);
  assert.equal((await get('?call=ok&x=1')).status, 400);
  const hidden = await get('?call=ok', { account: 'stranger' });
  assert.equal(hidden.status, 404, 'another account cannot load a card from a chat it cannot see');
  assert.ok(!(await hidden.text()).includes('bars'));
});
