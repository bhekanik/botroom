import test from 'node:test';
import assert from 'node:assert/strict';
import { validateHowTo, validateRequestFields } from '../../server/vault/credential-requests.ts';

const steps = ['Open R2 → Manage API tokens.'];

test('a how-to link is plain https with no sign-in in it, and a step or a hint is plain text on one line', () => {
  assert.deepEqual(
    validateHowTo({
      url: 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens',
      steps: ['  Settings > API keys > New key  '],
    }),
    {
      url: 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens',
      steps: ['Settings > API keys > New key'],
    },
  );
  for (const url of [
    'javascript:alert(1)',
    'data:text/html,<b>x</b>',
    '//example.com',
    'https://user:pass@example.com',
  ])
    assert.throws(() => validateHowTo({ url, steps }), /https:\/\//, url);
  for (const step of ['Open <img src=x onerror=alert(1)>', '<!-- hidden -->', 'Line one\nLine two'])
    assert.throws(
      () => validateHowTo({ url: 'https://example.com', steps: [step] }),
      /plain text/,
      step,
    );
  assert.throws(
    () =>
      validateRequestFields([{ name: 'value', label: 'Token', hint: '<b>40 chars</b>' }], 'Token'),
    /plain text/,
  );
  assert.throws(
    () => validateHowTo({ url: 'https://example.com', steps, html: '<b>' }),
    /Unsupported/,
  );
});
