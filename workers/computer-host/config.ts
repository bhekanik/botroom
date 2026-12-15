import { execFileSync } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { DEFAULT_EGRESS_BASE } from '../computer-egress.ts';
import type {
  ComputerHostConfig,
  ComputerHostEgressConfig,
  ComputerHostSettings,
} from './records.ts';

export const COMPUTER_HOST_CAPABILITY = 'computer:host';
export const DEFAULT_COMPUTER_IMAGE = 'localhost/botroom-computer:latest';
export const ISOLATED_NETWORK = 'pasta:--map-guest-addr,none';
export const FALLBACK_ISOLATED_NETWORK = 'pasta';
export const NETWORKS = { isolated: ISOLATED_NETWORK, none: 'none' };

export function pastaNetworkWith(base: string, extra: string): string {
  return base.includes(':') ? `${base},${extra}` : `${base}:${extra}`;
}

function readPastaHelp(): string | null {
  try {
    return execFileSync('pasta', ['--help'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const out = error as { stdout?: unknown; stderr?: unknown };
    const text = `${typeof out.stdout === 'string' ? out.stdout : ''}${typeof out.stderr === 'string' ? out.stderr : ''}`;
    return text || null;
  }
}

export function detectIsolatedNetwork(helpReader: () => string | null = readPastaHelp): string {
  const help = helpReader();
  if (help && !help.includes('--map-guest-addr')) return FALLBACK_ISOLATED_NETWORK;
  return ISOLATED_NETWORK;
}

export function findExecutable(name: string): string {
  for (const directory of (process.env.PATH || '').split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    const candidate = join(directory, name);
    try {
      if (statSync(candidate).isFile()) {
        accessSync(candidate, constants.X_OK);
        return realpathSync(candidate);
      }
    } catch {}
  }
  throw new Error('computerHost needs podman on PATH or an absolute computerHost.podman');
}

export function validateComputerHost(
  value?: ComputerHostSettings | null,
): ComputerHostConfig | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value))
    throw new Error('computerHost must be an object');
  const allowed = [
    'enabled',
    'image',
    'memory',
    'cpus',
    'podman',
    'network',
    'maxRunning',
    'pauseMode',
    'homeSizeMb',
    'egress',
  ];
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new Error(`computerHost accepts only ${allowed.join(', ')}`);
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean')
    throw new Error('computerHost.enabled must be a boolean');
  if (value.enabled !== true) return null;
  const image = value.image ?? DEFAULT_COMPUTER_IMAGE;
  if (typeof image !== 'string' || !/^[a-z0-9][a-z0-9._/:@-]{0,199}$/.test(image))
    throw new Error('computerHost.image must be a local image reference');
  const memory = value.memory ?? '2g';
  if (typeof memory !== 'string' || !/^[1-9][0-9]{0,5}[mg]$/.test(memory))
    throw new Error('computerHost.memory must look like 2g or 1536m');
  const cpus = value.cpus ?? 1;
  if (!Number.isFinite(cpus) || (cpus as number) < 0.25 || (cpus as number) > 16)
    throw new Error('computerHost.cpus must be between 0.25 and 16');
  const network = value.network ?? 'isolated';
  if (!Object.hasOwn(NETWORKS, network as PropertyKey))
    throw new Error('computerHost.network must be isolated or none');
  const maxRunning = value.maxRunning ?? 2;
  if (!Number.isInteger(maxRunning) || (maxRunning as number) < 1 || (maxRunning as number) > 8)
    throw new Error('computerHost.maxRunning must be 1-8');
  const pauseMode = value.pauseMode ?? 'auto';
  if (!['auto', 'pause', 'stop'].includes(pauseMode as string))
    throw new Error('computerHost.pauseMode must be auto, pause or stop');
  const homeSizeMb = value.homeSizeMb ?? 10_240;
  if (
    !Number.isInteger(homeSizeMb) ||
    (homeSizeMb as number) < 256 ||
    (homeSizeMb as number) > 1_048_576
  )
    throw new Error('computerHost.homeSizeMb must be 256-1048576');
  let egress: ComputerHostEgressConfig | null = null;
  if (value.egress !== undefined && value.egress !== null) {
    if (typeof value.egress !== 'object' || Array.isArray(value.egress))
      throw new Error('computerHost.egress must be an object');
    const egressKeys = ['enabled', 'image', 'externalNetwork', 'maxHosts'];
    if (Object.keys(value.egress).some((key) => !egressKeys.includes(key)))
      throw new Error(`computerHost.egress accepts only ${egressKeys.join(', ')}`);
    if (value.egress.enabled === true) {
      const image = value.egress.image ?? DEFAULT_EGRESS_BASE;
      if (
        typeof image !== 'string' ||
        !/^[a-z0-9][a-z0-9._/:-]{0,120}@sha256:[0-9a-f]{64}$/.test(image)
      )
        throw new Error(
          'computerHost.egress.image must be a Node 24 base image pinned by digest (name@sha256:...)',
        );
      const externalNetwork = value.egress.externalNetwork ?? 'podman';
      if (
        typeof externalNetwork !== 'string' ||
        !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(externalNetwork)
      )
        throw new Error('computerHost.egress.externalNetwork must be a network name');
      const maxHosts = value.egress.maxHosts ?? 20;
      if (!Number.isInteger(maxHosts) || (maxHosts as number) < 1 || (maxHosts as number) > 20)
        throw new Error('computerHost.egress.maxHosts must be 1-20');
      egress = { enabled: true, image, externalNetwork, maxHosts } as ComputerHostEgressConfig;
    }
  }
  let podman: string;
  if (value.podman !== undefined) {
    if (typeof value.podman !== 'string' || !isAbsolute(value.podman))
      throw new Error('computerHost.podman must be an absolute path');
    accessSync(value.podman, constants.X_OK);
    podman = realpathSync(value.podman);
  } else podman = findExecutable('podman');
  return {
    enabled: true,
    image,
    memory,
    cpus,
    network,
    maxRunning,
    pauseMode,
    homeSizeMb,
    podman,
    egress,
  } as ComputerHostConfig;
}
