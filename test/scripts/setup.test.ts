import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSetupArgs, renderEnvFile } from '../../scripts/setup.ts';

test('setup defaults to local loopback with worker-hosted bot computers enabled', () => {
  const opts = parseSetupArgs([]);
  assert.equal(opts.mode, 'local');
  assert.equal(opts.port, 4310);
  assert.equal(opts.botComputers, 'worker');
  assert.equal(opts.budgetMinutes, 600);
  const rendered = renderEnvFile(opts, () => 'a'.repeat(64));
  assert.equal(rendered.origin, 'http://localhost:4310');
  assert.equal(rendered.setupToken, null);
  assert.match(rendered.content, /^HOST=127\.0\.0\.1$/m);
  assert.match(rendered.content, /^PORT=4310$/m);
  assert.match(rendered.content, /^BOTROOM_CLOUD_ENABLED=true$/m);
  assert.match(rendered.content, /^BOTROOM_CLOUD_PROVIDER=worker$/m);
  assert.match(rendered.content, /^BOTROOM_CLOUD_BUDGET_MINUTES=600$/m);
});

test('setup with --public-origin generates Better Auth secret and setup token for HTTPS mode', () => {
  let count = 0;
  const opts = parseSetupArgs([
    '--public-origin',
    'https://botroom.example.com',
    '--owner',
    'Owner@Example.com',
  ]);
  assert.equal(opts.mode, 'https');
  assert.equal(opts.owner, 'owner@example.com');
  const rendered = renderEnvFile(opts, () => {
    count += 1;
    return String(count).repeat(64);
  });
  assert.equal(rendered.origin, 'https://botroom.example.com');
  assert.equal(rendered.setupToken, '2'.repeat(64));
  assert.match(rendered.content, /^BOTROOM_PUBLIC_ORIGIN=https:\/\/botroom\.example\.com$/m);
  assert.match(rendered.content, /^BOTROOM_CONNECTION_MODE=https$/m);
  assert.match(rendered.content, /^BOTROOM_SETUP_MODE=token$/m);
  assert.match(rendered.content, /^BOTROOM_OWNER_LOGIN=owner@example\.com$/m);
  assert.match(rendered.content, new RegExp(`^BETTER_AUTH_SECRET=${'1'.repeat(64)}$`, 'm'));
  assert.match(rendered.content, new RegExp(`^BOTROOM_SETUP_TOKEN=${'2'.repeat(64)}$`, 'm'));
});

test('setup supports tailscale mode, e2b mode, and rejects incomplete combinations', () => {
  const ts = renderEnvFile(
    parseSetupArgs([
      '--public-origin',
      'https://host.tailnet.ts.net:8443',
      '--mode',
      'tailscale',
      '--owner',
      'me@example.com',
      '--bot-computers',
      'off',
    ]),
    () => 'b'.repeat(64),
  );
  assert.equal(ts.setupToken, null);
  assert.match(ts.content, /^BOTROOM_SETUP_MODE=tailscale$/m);
  assert.match(ts.content, /^BOTROOM_CLOUD_ENABLED=false$/m);

  const e2b = renderEnvFile(parseSetupArgs(['--e2b-key', 'e2b_test_key']));
  assert.match(e2b.content, /^BOTROOM_CLOUD_PROVIDER=e2b$/m);
  assert.match(e2b.content, /^BOTROOM_CLOUD_BUDGET_MINUTES=60$/m);
  assert.match(e2b.content, /^E2B_API_KEY=e2b_test_key$/m);

  assert.throws(
    () => parseSetupArgs(['--public-origin', 'http://10.0.0.5:4310']),
    /https:\/\/ origin/,
  );
  assert.throws(
    () => parseSetupArgs(['--public-origin', 'https://botroom.example.com']),
    /--owner/,
  );
  assert.throws(() => parseSetupArgs(['--bot-computers', 'e2b']), /--e2b-key/);
});
