import { FIRECRAWL } from '../vault/index.ts';
import { DEFAULT_FX_PROVIDER } from '../spend/index.ts';
import { DEFAULT_SECRET as FIRECRAWL_SECRET } from '../tools/index.ts';
import {
  LINKS_CHECKED,
  RUNS_ON,
  SERVICE_GROUPS,
  SERVICES,
  TECHNOLOGIES,
} from './outside-services-catalog.ts';
import type { DocumentLink, OutsideService } from './outside-services-catalog.ts';

type Connected = { connected: boolean };
export type ServicesRuntime = {
  subscriptions: { status(account: string): Connected & { usingHouseholdSignIn?: boolean } };
  openrouter: {
    status(account: string): Connected & { usingHouseholdKey?: boolean };
    rankings: { status(): { key: Connected } };
  };
  customProviders: { status(account: string): { providers: readonly { name: string }[] } };
  voice: {
    keyStatus(
      account: string,
      credential: string | undefined,
    ): Connected & { usingHouseholdKey?: boolean };
  };
  webSearch: { hasKey(account: string): boolean; tregEnabled?(account: string): boolean };
  credentials: { shared(name: string): boolean; owner: string };
  vault?: SecretRows | null;
  appConnections: { view(account: string): { apps: { connections: unknown[] }[] } };
  homeAssistant: { view(account: string): Connected };
  cloud: { manager: { enabled?: boolean }; hostsAllowed?: (account: string) => boolean };
  connections?: {
    inspect(): { effectiveMode?: string; origin?: string; origins?: readonly string[] };
  };
  push: { devices(account: string): { endpoint: string }[] };
  devices: { list(account: string): { devices: unknown[] } };
};
type SecretRows = { row(account: string, name: string): unknown };

const onHost = (url: string, suffix: string | undefined): boolean => {
  try {
    const { host } = new URL(url);
    return host === suffix || host.endsWith(`.${suffix}`);
  } catch {
    return false;
  }
};
const hasSecret = (
  vault: SecretRows | null | undefined,
  account: string,
  name: string,
): boolean => {
  try {
    return !!vault?.row(account, name);
  } catch {
    return false;
  }
};

function isOn(runtime: ServicesRuntime, account: string, service: OutsideService) {
  const [kind, detail] = service.state.split(':');
  switch (kind) {
    case 'chatgpt': {
      const status = runtime.subscriptions.status(account);
      return status.connected || status.usingHouseholdSignIn;
    }
    case 'openrouter': {
      const status = runtime.openrouter.status(account);
      return status.connected || status.usingHouseholdKey;
    }
    case 'rankings':
      return runtime.openrouter.rankings.status().key.connected;
    case 'voice': {
      const key = runtime.voice.keyStatus(account, service.credential);
      return key.connected || !!key.usingHouseholdKey;
    }
    case 'treg':
      return runtime.webSearch.tregEnabled?.(account) ?? false;
    case 'tavily':
      return runtime.webSearch.hasKey(account);
    case 'firecrawl': {
      const { credentials, vault } = runtime;
      return (
        hasSecret(vault, account, FIRECRAWL_SECRET) ||
        (credentials.shared(FIRECRAWL) && hasSecret(vault, credentials.owner, FIRECRAWL_SECRET))
      );
    }
    case 'composio':
      return runtime.appConnections.view(account).apps.some((app) => app.connections.length > 0);
    case 'home-assistant':
      return runtime.homeAssistant.view(account).connected;
    case 'e2b':
      return (
        process.env.BOTROOM_CLOUD_PROVIDER === 'e2b' &&
        runtime.cloud.manager.enabled &&
        (runtime.cloud.hostsAllowed?.(account) ?? true)
      );
    case 'push':
      return (
        runtime.push.devices(account).some((device) => onHost(device.endpoint, detail)) ||
        (detail === 'push.apple.com' && runtime.devices.list(account).devices.length > 0)
      );
    default:
      throw new Error(`Unknown service state ${service.state}.`);
  }
}

const link = (url: string): DocumentLink => ({ url, note: null, infoUrl: null });
const noLink = (note: string): DocumentLink => ({ url: null, note, infoUrl: null });

function optionalHttpsLink(raw: string | undefined, fallback: string): DocumentLink {
  const trimmed = raw?.trim();
  if (!trimmed) return noLink(fallback);
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password)
      return link(parsed.href);
  } catch {}
  return noLink(fallback);
}

function configuredHostServices(env: Readonly<Record<string, string | undefined>>) {
  const hostName = env.BOTROOM_HOST_PROVIDER?.trim() || 'Your server host';
  const hostFallback = 'Depends on where you host this Botroom server.';
  const hostDpa = optionalHttpsLink(env.BOTROOM_HOST_DPA_URL, hostFallback);
  const hostPrivacy = optionalHttpsLink(env.BOTROOM_HOST_PRIVACY_URL, hostFallback);
  const dnsName = env.BOTROOM_DNS_PROVIDER?.trim();
  const dnsFallback = 'Depends on your DNS provider.';
  const dnsService: OutsideService | null = dnsName
    ? {
        id: 'dns-provider',
        group: 'network',
        name: dnsName,
        state: 'host',
        accounts: 'everyone',
        purpose: 'Answers DNS lookups for this Botroom’s address.',
        receives: 'The name a device looks up.',
        hosts: [],
        dpa: optionalHttpsLink(env.BOTROOM_DNS_DPA_URL, dnsFallback),
        privacy: optionalHttpsLink(env.BOTROOM_DNS_PRIVACY_URL, dnsFallback),
      }
    : null;
  const tlsIssuer = env.BOTROOM_TLS_ISSUER?.trim() || 'Let’s Encrypt';
  return { hostName, hostDpa, hostPrivacy, dnsService, tlsIssuer };
}

type RuntimeNetwork = {
  tailscale: boolean;
  remoteHttps: boolean;
  caddy: boolean;
};

function runtimeNetwork(
  runtime: ServicesRuntime,
  env: Readonly<Record<string, string | undefined>>,
): RuntimeNetwork {
  const inspected = runtime.connections?.inspect();
  const mode = inspected?.effectiveMode ?? env.BOTROOM_CONNECTION_MODE ?? '';
  const origins = [
    ...(inspected?.origins ?? []),
    ...(inspected?.origin ? [inspected.origin] : []),
    ...(env.BOTROOM_PUBLIC_ORIGIN ? [env.BOTROOM_PUBLIC_ORIGIN] : []),
    ...(env.BOTROOM_EXTRA_ORIGINS ? env.BOTROOM_EXTRA_ORIGINS.split(',').map((v) => v.trim()) : []),
  ].filter(Boolean);
  const hasTsOrigin = origins.some((entry) => {
    try {
      return new URL(entry).hostname.toLowerCase().endsWith('.ts.net');
    } catch {
      return false;
    }
  });
  const tailscale = mode === 'tailscale' || hasTsOrigin || env.BOTROOM_NETWORK_TAILSCALE === 'true';
  const remoteHttps =
    mode === 'https' ||
    mode === 'tailscale' ||
    origins.some((entry) => entry.startsWith('https://'));
  const proxySetting = (env.BOTROOM_REVERSE_PROXY ?? '').trim().toLowerCase();
  const caddy = proxySetting === 'caddy' || (proxySetting === '' && mode === 'https');
  return { tailscale, remoteHttps, caddy };
}

function customProviderNames(runtime: ServicesRuntime, account: string) {
  try {
    const { providers } = runtime.customProviders.status(account);
    const names = providers.map((provider) => provider.name);
    return names.length ? { state: 'on', name: names.join(', ') } : { state: 'off' };
  } catch {
    return { state: 'unknown' };
  }
}

function stateOf(
  runtime: ServicesRuntime,
  account: string,
  service: OutsideService,
  network: RuntimeNetwork,
  env: Readonly<Record<string, string | undefined>>,
): string {
  if (service.state === 'ready' || service.state === 'host' || service.state === 'computer')
    return service.state;
  if (service.state === 'host:server') return 'host';
  if (service.state === 'network:tailscale') return network.tailscale ? 'host' : 'off';
  if (service.state === 'network:tls') return network.remoteHttps ? 'host' : 'off';
  if (service.state.startsWith('fx:'))
    return service.state === `fx:${env.BOTROOM_FX_PROVIDER || DEFAULT_FX_PROVIDER}`
      ? 'ready'
      : 'off';
  try {
    return isOn(runtime, account, service) ? 'on' : 'off';
  } catch {
    return 'unknown';
  }
}

export function outsideServicesView(
  runtime: ServicesRuntime,
  account: string,
  { isOwner }: { isOwner: boolean },
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  const network = runtimeNetwork(runtime, env);
  const hostMeta = configuredHostServices(env);
  const catalog: OutsideService[] = [];
  for (const service of SERVICES) {
    if (service.id === 'server-host') {
      catalog.push({
        ...service,
        name: hostMeta.hostName,
        dpa: hostMeta.hostDpa,
        privacy: hostMeta.hostPrivacy,
      });
      if (hostMeta.dnsService) catalog.push(hostMeta.dnsService);
      continue;
    }
    if (service.id === 'letsencrypt') {
      catalog.push({ ...service, name: hostMeta.tlsIssuer });
      continue;
    }
    catalog.push(service);
  }
  const technologies = TECHNOLOGIES.filter((item) => {
    if (item.name === 'Caddy') return network.caddy;
    return true;
  }).map(({ lock: _lock, ...technology }) => technology);
  return {
    checked: LINKS_CHECKED,
    groups: SERVICE_GROUPS,
    runsOn: RUNS_ON,
    services: catalog.map(
      ({ hosts: _hosts, credential: _credential, state, ...service }, index) => ({
        ...service,
        allowed: service.accounts === 'everyone' || isOwner,
        ...(state === 'custom'
          ? customProviderNames(runtime, account)
          : { state: stateOf(runtime, account, catalog[index]!, network, env) }),
      }),
    ),
    technologies,
  };
}
