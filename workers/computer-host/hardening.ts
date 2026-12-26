import { fail } from './errors.ts';
import type { ComputerHost } from '../computer-host.ts';
import type { PodmanContainer, PodmanHostConfig } from './records.ts';

export const PIDS_LIMIT = 512;
const CPU_PERIOD = 100_000;
const RUNTIME_SOCKET =
  /(?:^|\/)(?:docker|podman|containerd|crio|cri-dockerd)\.sock$|^\/run\/(?:docker|podman|containerd|crio)(?:\/|$)|^\/var\/run\/(?:docker|podman|containerd|crio)(?:\/|$)/;
export const BROWSER_SANDBOX_CAP = 'SYS_CHROOT';
const ESCAPE_CAPS = new Set(['SYS_ADMIN', 'SYS_MODULE', 'DAC_READ_SEARCH']);
const isHost = (value: unknown) => typeof value === 'string' && value.toLowerCase() === 'host';
const capName: (value: unknown) => string = (value) =>
  String(value).toUpperCase().replace(/^CAP_/, '');

export function hasCap(container: PodmanContainer, cap: string): boolean {
  return (container.EffectiveCaps ?? []).some((value) => capName(value) === cap);
}

export function hardeningFailure(container: PodmanContainer | null | undefined): string | null {
  const host = container?.HostConfig;
  if (!host || typeof host !== 'object') return 'no_host_config';
  if (host.Privileged !== false && host.Privileged !== undefined) return 'privileged';
  const caps = [
    ...(Array.isArray(host.CapAdd) ? host.CapAdd : []),
    ...(Array.isArray(container!.EffectiveCaps) ? container!.EffectiveCaps : []),
  ];
  if (caps.some((cap) => ESCAPE_CAPS.has(capName(cap)))) return 'capability_added';
  if (isHost(host.PidMode)) return 'host_pid';
  if (isHost(host.IpcMode)) return 'host_ipc';
  if (isHost(host.NetworkMode)) return 'host_network';
  for (const mount of Array.isArray(container!.Mounts) ? container!.Mounts : []) {
    if (RUNTIME_SOCKET.test(String(mount?.Source ?? ''))) return 'runtime_socket';
    if (String(mount?.Type ?? '').toLowerCase() === 'bind') return 'host_path_mounted';
  }
  for (const bind of Array.isArray(host.Binds) ? host.Binds : []) {
    const source = String(bind).split(':')[0] as string;
    if (RUNTIME_SOCKET.test(source)) return 'runtime_socket';
    if (source.startsWith('/')) return 'host_path_mounted';
  }
  const env = container!.Config?.Env;
  if (
    Array.isArray(env) &&
    env.some((entry) => RUNTIME_SOCKET.test(String(entry).split('=').slice(1).join('=')))
  )
    return 'runtime_socket';
  return null;
}

function memoryBytes(memory: string): number {
  return Number(memory.slice(0, -1)) * (memory.endsWith('g') ? 1024 ** 3 : 1024 ** 2);
}

const LIMITS = 'computer_limits_not_enforced';
const HARDENING = 'computer_hardening_failed';

export async function startFailure(
  computerHost: ComputerHost,
  id: string,
  deadline: number,
): Promise<{ code: string; reason?: string } | null> {
  const [container] = await computerHost.inspectContainers([id], deadline);
  const host: PodmanHostConfig = container?.HostConfig ?? {};
  const memory = memoryBytes(computerHost.config.memory);
  const quota = Math.round(computerHost.config.cpus * CPU_PERIOD);
  const nanoCpus = Math.round(computerHost.config.cpus * 1e9);
  const recorded =
    host.Memory === memory &&
    host.PidsLimit === PIDS_LIMIT &&
    (host.NanoCpus === nanoCpus || (host.CpuQuota === quota && host.CpuPeriod === CPU_PERIOD));
  const broken = hardeningFailure(container);
  if (broken) return { code: HARDENING, reason: broken };
  if (!recorded) return { code: LIMITS };
  const result = await computerHost.run(
    [
      'exec',
      id,
      'cat',
      '/sys/fs/cgroup/memory.max',
      '/sys/fs/cgroup/cpu.max',
      '/sys/fs/cgroup/pids.max',
    ],
    { deadline, maxBytes: 4096 },
  );
  if (result.code !== 0 || result.timedOut) return { code: LIMITS };
  const [memoryMax, cpuMax, pidsMax] = result.stdout
    .toString('utf8')
    .trim()
    .split('\n')
    .map((line) => line.trim());
  const [cpuQuota, cpuPeriod] = (cpuMax ?? '').split(/\s+/).map(Number);
  const inForce =
    Number(memoryMax) === memory &&
    Number(pidsMax) === PIDS_LIMIT &&
    Number.isFinite(cpuQuota) &&
    (cpuPeriod as number) > 0 &&
    Math.abs(cpuQuota! / cpuPeriod! - computerHost.config.cpus) < 0.01;
  return inForce ? null : { code: LIMITS };
}
export async function enforceLimits(
  computerHost: ComputerHost,
  id: string,
  workspace: string,
  deadline: number,
): Promise<void> {
  let failure: { code: string; reason?: string } | null = { code: LIMITS };
  try {
    failure = await computerHost.startFailure(id, deadline);
  } catch {
    failure = { code: LIMITS };
  }
  if (!failure) return;
  computerHost.disarm(id);
  await computerHost
    .run(['stop', '--time=5', id], { deadline: computerHost.now() + 15_000 })
    .catch(() => {});
  const error = fail(failure.code);
  if (failure.reason) error.reason = failure.reason;
  throw error;
}
