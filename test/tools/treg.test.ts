import { searchToolForAccount } from '../../server/conversation/prompt/prompt-tool-filter.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';
import { HomeBackedSearch } from '../../server/tools/home-backed-search.ts';
import { toolEffect } from '../../server/policy/effects.ts';
import { toolCrossing } from '../../server/policy/tool-sinks.ts';
import { codeModeCallable } from '../../server/policy/code-mode-callers.ts';

test('Treg routes only explicit searches to free endpoints and keeps the key private to one account', async () => {
  const db = new DatabaseSync(':memory:');
  const keys = new ProviderKeys(db, randomUUID());
  const token = 'treg_' + randomUUID();
  const calls: string[] = [];
  let status = 200;
  const search = new HomeBackedSearch(
    {
      keys,
      fetch: async (input, init) => {
        calls.push(String(input));
        assert.equal(init?.redirect, 'error');
        assert.equal(new Headers(init?.headers).get('X-Treg-Token'), token);
        return Response.json(
          {
            output: {
              posts: [{ id: '123', text: 'public post' }],
              reviews: [
                { title: 'One', text: 'great' },
                { title: 'Two', text: 'slow' },
              ],
            },
          },
          { status },
        );
      },
    },
    {
      search: async () => {
        throw Error('unexpected fallback');
      },
    },
    {
      search: async () => {
        throw Error('unexpected search');
      },
    },
  );
  const input = { source: 'x', query: 'public topic' };
  assert.deepEqual(toolEffect('web_search', input), { action: 'web_read', resource: 'treg' });
  assert.deepEqual(toolCrossing('web_search', input), {
    sink: 'net.read',
    hosts: ['treg.to'],
    methods: ['POST'],
    hasQuery: true,
  });
  assert.equal(codeModeCallable('web_search', input), true);
  assert.equal((await search.search('a', input)).reason, 'disabled');
  const view = await search.addKey('a', 'treg', token);
  assert.equal(JSON.stringify(view).includes(token), false);
  assert.equal(view.treg.enabled, true);
  assert.equal((await search.search('b', input)).reason, 'disabled');
  assert.equal((await search.search('a', input)).results?.[0]?.url, 'https://x.com/i/status/123');
  assert.equal(
    (await search.search('a', { source: 'amazon', query: 'B000000001' })).results?.length,
    2,
  );
  assert.equal(
    (await search.search('a', { source: 'g2', query: 'demo' })).results?.[1]?.snippet,
    'slow',
  );
  assert.equal(
    (await search.search('a', { source: 'reddit', query: 'demo' })).results?.[0]?.domain,
    'reddit.com',
  );
  assert.equal((await search.search('a', { ...input, source: 'paid' })).status, 'refused');
  assert.equal((await search.search('a', { ...input, site: 'example.org' })).status, 'refused');
  search.setTregEnabled('a', false);
  assert.equal((await search.search('a', input)).reason, 'disabled');
  assert.equal(keys.get('a', 'treg'), token);
  assert.deepEqual(calls, [
    'https://treg.to/auth/me',
    ...[
      'x.search.posts',
      'amazon.product.reviews',
      'g2.product.reviews',
      'reddit.search.posts',
    ].map((id) => 'https://treg.to/call/treg.' + id + ':free'),
  ]);
  search.setTregEnabled('a', true);
  status = 429;
  assert.equal((await search.search('a', input)).retryable, false);
  assert.equal(calls.length, 6);
  status = 401;
  await assert.rejects(search.addKey('a', 'treg', token), /didn’t accept/);
  assert.equal(search.removeKey('a', 'treg').treg.enabled, false);
  assert.equal(keys.get('a', 'treg'), null);
  db.close();
});

test('only accounts with Treg enabled see the source parameter on shared search tools', () => {
  const tool = { name: 'web_search', parameters: { properties: { query: {}, source: {} } } };
  assert.deepEqual(searchToolForAccount(tool, false), {
    name: 'web_search',
    parameters: { properties: { query: {} } },
  });
  assert.equal(searchToolForAccount(tool, true), tool);
  assert.ok(tool.parameters.properties.source);
});
