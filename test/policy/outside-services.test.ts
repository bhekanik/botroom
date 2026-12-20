import test from 'node:test';
import assert from 'node:assert/strict';
import { outsideServicesView, type ServicesRuntime } from '../../server/policy/index.ts';

function stubRuntime(
  connection: { effectiveMode?: string; origin?: string; origins?: string[] } = {
    effectiveMode: 'local',
    origin: 'http://localhost:4310',
    origins: ['http://localhost:4310'],
  },
): ServicesRuntime {
  return {
    subscriptions: { status: () => ({ connected: false }) },
    openrouter: {
      status: () => ({ connected: false }),
      rankings: { status: () => ({ key: { connected: false } }) },
    },
    customProviders: { status: () => ({ providers: [] }) },
    voice: { keyStatus: () => ({ connected: false }) },
    webSearch: { hasKey: () => false },
    credentials: { shared: () => false, owner: 'owner' },
    appConnections: { view: () => ({ apps: [] }) },
    homeAssistant: { view: () => ({ connected: false }) },
    cloud: { manager: { enabled: false } },
    connections: { inspect: () => connection },
    push: { devices: () => [] },
    devices: { list: () => ({ devices: [] }) },
  };
}

test('outsideServicesView defaults to generic hosting without claiming Hostinger, Cloudflare, Tailscale, or Caddy', () => {
  const view = outsideServicesView(stubRuntime(), 'owner', { isOwner: true }, {});
  const host = view.services.find((s) => s.id === 'server-host');
  assert.equal(host?.name, 'Your server host');
  assert.equal(host?.state, 'host');
  assert.equal(
    view.services.some((s) => /hostinger|cloudflare/i.test(s.name)),
    false,
  );
  assert.equal(view.services.find((s) => s.id === 'tailscale')?.state, 'off');
  assert.equal(view.services.find((s) => s.id === 'letsencrypt')?.state, 'off');
  assert.equal(
    view.technologies.some((t) => t.name === 'Caddy'),
    false,
  );
  assert.equal(
    view.services.some((s) => (s.privacy.url ?? '').includes('/en-gb/')),
    false,
  );
});

test('outsideServicesView derives Tailscale, HTTPS TLS, Caddy, and configured host/DNS disclosures from runtime and env', () => {
  const httpsView = outsideServicesView(
    stubRuntime({
      effectiveMode: 'https',
      origin: 'https://botroom.example.com',
      origins: ['https://botroom.example.com'],
    }),
    'owner',
    { isOwner: true },
    {
      BOTROOM_HOST_PROVIDER: 'Hetzner',
      BOTROOM_HOST_PRIVACY_URL: 'https://www.hetzner.com/legal/privacy-policy',
      BOTROOM_DNS_PROVIDER: 'Cloudflare',
      BOTROOM_DNS_DPA_URL: 'https://www.cloudflare.com/cloudflare-customer-dpa/',
    },
  );
  assert.equal(httpsView.services.find((s) => s.id === 'server-host')?.name, 'Hetzner');
  assert.equal(
    httpsView.services.find((s) => s.id === 'server-host')?.privacy.url,
    'https://www.hetzner.com/legal/privacy-policy',
  );
  assert.equal(httpsView.services.find((s) => s.id === 'dns-provider')?.name, 'Cloudflare');
  assert.equal(httpsView.services.find((s) => s.id === 'letsencrypt')?.state, 'host');
  assert.equal(httpsView.services.find((s) => s.id === 'tailscale')?.state, 'off');
  assert.equal(
    httpsView.technologies.some((t) => t.name === 'Caddy'),
    true,
  );

  const tsView = outsideServicesView(
    stubRuntime({
      effectiveMode: 'tailscale',
      origin: 'https://box.tailnet.ts.net:8443',
      origins: ['https://box.tailnet.ts.net:8443'],
    }),
    'owner',
    { isOwner: true },
    {},
  );
  assert.equal(tsView.services.find((s) => s.id === 'tailscale')?.state, 'host');
  assert.equal(tsView.services.find((s) => s.id === 'letsencrypt')?.state, 'host');
  assert.equal(
    tsView.technologies.some((t) => t.name === 'Caddy'),
    false,
  );
});

test('the sharing notice names the account’s providers without exposing connection details', () => {
  const runtime = stubRuntime();
  const provider = {
    name: 'Travel service',
    baseUrl: 'https://private.example.org',
    key: 'secret',
  };
  const read = () =>
    outsideServicesView(runtime, 'member', { isOwner: false }, {}).services.find(
      (service) => service.id === 'custom-providers',
    );
  assert.equal(read()?.state, 'off');
  runtime.customProviders.status = (account) => ({
    providers: account === 'member' ? [provider, { name: 'Local replies' }] : [],
  });
  const active = read();
  assert.equal(active?.state, 'on');
  assert.equal(active?.name, 'Travel service, Local replies');
  assert.doesNotMatch(JSON.stringify(active), /private\.example\.org|secret/);
  runtime.customProviders.status = () => {
    throw new Error('Unavailable');
  };
  const missing = read();
  assert.equal(missing?.state, 'unknown');
  assert.equal(missing?.name, 'Model providers you add');
});
