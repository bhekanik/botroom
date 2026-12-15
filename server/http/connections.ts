import type { DatabaseSync } from 'node:sqlite';

export type ConnectionMode = 'local' | 'https' | 'tailscale';
export type SetupMode = 'local' | 'tailscale' | 'token' | 'disabled';
type DeploymentEnv = Readonly<Record<string, string | undefined>>;
export type DeploymentConnection = {
  host: string;
  port: number;
  origin: string;
  mode: ConnectionMode;
  setupMode: SetupMode;
};
export type DeploymentOrigins = {
  origins: string[];
  workerOrigin: string;
  webhookOrigin?: string;
};
type EffectiveDeployment = {
  mode: ConnectionMode;
  origin: string;
  origins?: readonly string[];
  workerOrigin?: string;
  webhookOrigin?: string;
};
type EffectiveConnection = Readonly<{
  mode: ConnectionMode;
  origin: string;
  origins: readonly string[];
  workerOrigin: string;
  webhookOrigin: string;
}>;
export type ConnectionView = {
  effectiveMode: ConnectionMode;
  origin: string;
  origins: string[];
  workerOrigin: string;
  webhookOrigin?: string;
};
type ConnectionStore = { db: DatabaseSync };

const modes = new Set<string>(['local', 'https', 'tailscale']);
const loopbackBindHost = (host: string) => ['localhost', '127.0.0.1', '::1'].includes(host);
const loopbackUrlHostname = (hostname: string) =>
  ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

export function connectionOrigin(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048)
    throw new Error('Configure a server origin.');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Configure a valid server origin.');
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    !['http:', 'https:'].includes(url.protocol) ||
    (url.protocol === 'http:' && !loopbackUrlHostname(url.hostname))
  ) {
    throw new Error(
      'Use an HTTPS origin without credentials, path or query; HTTP is loopback-only.',
    );
  }
  return url.origin;
}

const MAX_EXTRA_ORIGINS = 8;

export function extraOrigins(value: unknown, primary: string): string[] {
  if (value === undefined || value === null || value === '') return [];
  if (typeof value !== 'string' || value.length > 4096)
    throw new Error('BOTROOM_EXTRA_ORIGINS must be a comma-separated list of origins.');
  const seen = new Set([primary]);
  for (const entry of value.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const origin = connectionOrigin(trimmed);
    if (origin !== trimmed)
      throw new Error(`Write ${origin} exactly: lower-case, without a trailing slash.`);
    seen.add(origin);
  }
  seen.delete(primary);
  if (seen.size > MAX_EXTRA_ORIGINS)
    throw new Error(`Configure at most ${MAX_EXTRA_ORIGINS} extra origins.`);
  return [...seen];
}

export function deploymentOrigins(env: DeploymentEnv, primary: string): DeploymentOrigins {
  const origins = [primary, ...extraOrigins(env.BOTROOM_EXTRA_ORIGINS, primary)];
  const workerOrigin = env.BOTROOM_WORKER_ORIGIN
    ? connectionOrigin(env.BOTROOM_WORKER_ORIGIN)
    : primary;
  if (!origins.includes(workerOrigin))
    throw new Error(
      'BOTROOM_WORKER_ORIGIN must be BOTROOM_PUBLIC_ORIGIN or one of BOTROOM_EXTRA_ORIGINS.',
    );
  const webhookOrigin = env.BOTROOM_WEBHOOK_ORIGIN?.trim()
    ? connectionOrigin(env.BOTROOM_WEBHOOK_ORIGIN.trim())
    : '';
  return webhookOrigin ? { origins, workerOrigin, webhookOrigin } : { origins, workerOrigin };
}

export function deploymentConnection(env: DeploymentEnv = process.env): DeploymentConnection {
  const host = env.HOST || '127.0.0.1',
    port = Number(env.PORT || 4310);
  if (!loopbackBindHost(host))
    throw new Error('Bind the coordinator to localhost, 127.0.0.1 or ::1 behind its HTTPS proxy.');
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Configure a valid server port.');
  const origin = connectionOrigin(env.BOTROOM_PUBLIC_ORIGIN || `http://localhost:${port}`);
  const originHostname = new URL(origin).hostname.toLowerCase();
  const mode = (env.BOTROOM_CONNECTION_MODE ||
    (env.BOTROOM_PUBLIC_ORIGIN
      ? originHostname.endsWith('.ts.net')
        ? 'tailscale'
        : 'https'
      : 'local')) as ConnectionMode;
  if (!modes.has(mode)) throw new Error('Connection mode must be local, https or tailscale.');
  if (mode === 'local' && !loopbackUrlHostname(new URL(origin).hostname))
    throw new Error('Local mode requires a loopback origin.');
  if (mode !== 'local' && new URL(origin).protocol !== 'https:')
    throw new Error('Remote connection modes require HTTPS.');
  const setupMode = (env.BOTROOM_SETUP_MODE || (mode === 'https' ? 'token' : mode)) as SetupMode;
  if (!['local', 'tailscale', 'token', 'disabled'].includes(setupMode))
    throw new Error('Unsupported first-account setup mode.');
  if (setupMode === 'local' && mode !== 'local')
    throw new Error('Local setup is only available for local deployments.');
  if (setupMode === 'tailscale' && mode !== 'tailscale')
    throw new Error('Tailscale setup requires an explicitly trusted Tailscale deployment.');
  return { host, port, origin, mode, setupMode };
}

export class ConnectionSettings {
  declare store: ConnectionStore;
  declare effective: EffectiveConnection;
  constructor(store: ConnectionStore, deployment: EffectiveDeployment = deploymentConnection({})) {
    this.store = store;
    if (!modes.has(deployment.mode)) throw new Error('Unsupported effective connection mode.');
    const origin = connectionOrigin(deployment.origin);
    this.effective = Object.freeze({
      mode: deployment.mode,
      origin,
      origins: Object.freeze([...(deployment.origins ?? [origin])]),
      workerOrigin: deployment.workerOrigin ?? origin,
      webhookOrigin: deployment.webhookOrigin ? connectionOrigin(deployment.webhookOrigin) : '',
    });
  }
  inspect(): ConnectionView {
    return {
      effectiveMode: this.effective.mode,
      origin: this.effective.origin,
      origins: [...this.effective.origins],
      workerOrigin: this.effective.workerOrigin,
      ...(this.effective.webhookOrigin ? { webhookOrigin: this.effective.webhookOrigin } : {}),
    };
  }
}
