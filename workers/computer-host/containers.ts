import { readFileSync } from 'node:fs';
import { cpus, freemem, loadavg, totalmem } from 'node:os';
import { fail } from './errors.ts';
import { CONTAINER_ID, HOME, identityOf } from './labels.ts';
import type { ComputerHost } from '../computer-host.ts';
import type {
  HostCapacity,
  LabelledContainer,
  LabelRecord,
  PauseMode,
  PodmanContainer,
  ProviderInfo,
} from './records.ts';

function observedComputerState(status: unknown, mode: string): string {
  const value = String(status ?? 'unknown');
  if (value === 'running' || value === 'paused') return value;
  if (mode === 'stop' && ['exited', 'stopped'].includes(value)) return 'paused';
  return value.slice(0, 20);
}

export async function pauseMode(host: ComputerHost): Promise<PauseMode> {
  if (host.config.pauseMode !== 'auto') return host.config.pauseMode;
  return 'stop';
}

export async function inspectContainers(
  host: ComputerHost,
  ids: string[],
  deadline?: number,
): Promise<PodmanContainer[]> {
  if (!ids.length) return [];
  const result = await host.run(['container', 'inspect', ...ids], { deadline });
  if (result.timedOut) throw fail('podman_timeout');
  if (result.code !== 0) {
    if (/no such/i.test(result.stderr) && ids.length === 1) return [];
    throw fail('podman_failed');
  }
  const value = host.json(result.stdout.toString('utf8'));
  if (!Array.isArray(value)) throw fail('podman_invalid_output');
  return value as PodmanContainer[];
}
export async function owned(
  host: ComputerHost,
  id: unknown,
  workspace: string,
  deadline: number,
): Promise<LabelledContainer | null> {
  if (typeof id !== 'string' || !CONTAINER_ID.test(id)) throw fail('invalid_computer_id', true);
  const [container] = await host.inspectContainers([id], deadline);
  if (!container || container.Id !== id || container.Config?.Labels?.botroomWorkspace !== workspace)
    return null;
  return container as LabelledContainer;
}
export async function find(
  host: ComputerHost,
  workspace: string,
  match: LabelRecord,
  deadline: number,
): Promise<LabelledContainer[]> {
  const ids = (
    await host.podman(
      ['ps', '--all', '--quiet', '--no-trunc', '--filter', `label=botroomWorkspace=${workspace}`],
      { deadline },
    )
  )
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (ids.some((id) => !CONTAINER_ID.test(id))) throw fail('podman_invalid_output');
  if (ids.length > 1000) throw fail('computer_inventory_limit');
  return (await host.inspectContainers(ids, deadline)).filter((container) => {
    const labels = container.Config?.Labels ?? {};
    return (
      labels.botroomWorkspace === workspace &&
      Object.entries(match).every(([key, value]) => labels[key] === value)
    );
  }) as LabelledContainer[];
}
export function state(host: ComputerHost, container: PodmanContainer, mode: PauseMode): string {
  return observedComputerState(container.State?.Status, mode);
}
export async function info(host: ComputerHost, container: PodmanContainer): Promise<ProviderInfo> {
  const labels = container.Config?.Labels ?? {};
  const startedAt = Date.parse(container.State?.StartedAt as string);
  return {
    id: container.Id,
    state: host.state(container, await host.pauseMode()),
    labels: identityOf(labels),
    ...(Number.isFinite(startedAt) && startedAt > 0 ? { startedAt } : {}),
    ...(typeof labels.botroomHome === 'string' && HOME.test(labels.botroomHome)
      ? { home: labels.botroomHome }
      : {}),
  };
}
export async function running(host: ComputerHost, deadline: number): Promise<number> {
  const output = await host.podman(
    [
      'ps',
      '--quiet',
      '--no-trunc',
      '--filter',
      'label=botroomWorkspace',
      '--filter',
      'status=running',
    ],
    { deadline },
  );
  return output.split('\n').filter((line) => line.trim()).length;
}
export async function capacity(host: ComputerHost, deadline: number): Promise<HostCapacity> {
  const running = await host.running(deadline);
  const total = Math.round(totalmem() / 1_048_576);
  let free = Math.round(freemem() / 1_048_576);
  try {
    const available = /^MemAvailable:\s+(\d+) kB/m.exec(readFileSync('/proc/meminfo', 'utf8'));
    if (available) free = Math.round(Number(available[1]) / 1024);
  } catch {}
  return {
    running,
    maxRunning: host.config.maxRunning,
    memoryTotalMb: total,
    memoryFreeMb: free,
    cpus: Math.max(1, cpus().length),
    load1: Math.round((loadavg()[0] ?? 0) * 100) / 100,
  };
}
