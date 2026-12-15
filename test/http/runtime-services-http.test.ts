import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpApp } from '../../server/http/app.ts';
import { fake } from '../support/fake.ts';

type HttpApplication = Parameters<typeof createHttpApp>[0];

const principal = Object.freeze({
  account: 'fixture-owner',
  accountId: 'fixture-account',
  context: 'fixture-context',
});
function fixture() {
  const calls: unknown[][] = [];
  const app = createHttpApp(
    fake<HttpApplication>({
      submit: async (...args) => {
        calls.push(args);
        throw new Error('Unexpected application effect.');
      },
      position: () => null,
    }),
  );
  return {
    calls,
    request: (path: string, init?: RequestInit) => app.request(path, init, { principal }),
  };
}

test('v1 HTTP bounds/parses JSON before application effects and sanitizes unexpected errors', async () => {
  const f = fixture(),
    path = '/api/v1/chats/fixture-chat/messages';
  assert.equal(
    (
      await f.request(path, {
        method: 'POST',
        body: '{}',
        headers: { 'Content-Type': 'text/plain' },
      })
    ).status,
    415,
  );
  const invalid = await f.request(path, {
    method: 'POST',
    body: '{"private":"SECRET_SENTINEL"',
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(invalid.status, 400);
  assert.doesNotMatch(await invalid.text(), /SECRET_SENTINEL/);
  assert.equal(
    (
      await f.request(path, {
        method: 'POST',
        body: 'x'.repeat(65537),
        headers: { 'Content-Type': 'application/json' },
      })
    ).status,
    413,
  );
  assert.equal(f.calls.length, 0);
  const broken = createHttpApp(
    fake<HttpApplication>({
      submit: async () => {
        throw new Error('SECRET_UPSTREAM_SENTINEL');
      },
    }),
  );
  const response = await broken.request(
    path,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    { principal },
  );
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /SECRET_UPSTREAM_SENTINEL/);
});
