import type { ComputerFault, Placement, SkippedHost } from './manager.ts';
import { definitive } from './host-channel.ts';
import type { WorkerHostProvider } from './worker-host.ts';

type HostCapacity = {
  running: number;
  maxRunning: number;
  memoryFreeMb?: number;
  cpus?: number;
  load1?: number;
};
type RankedHost = { hostId: string; name: string; order: number; capacity: HostCapacity };
type HostAnswer = {
  hostId: string;
  name: string;
  order: number;
  capacity?: HostCapacity;
  reason?: string;
};

export const COMPUTER_HOST_CAPABILITY = 'computer:host';
const CAPACITY_LIMIT_MS = 5000;

function rankHosts(hosts: RankedHost[]): RankedHost[] {
  const freeMemory = (host: RankedHost) =>
    Number.isFinite(host.capacity.memoryFreeMb) ? (host.capacity.memoryFreeMb as number) : -1;
  const loadPerCpu = (host: RankedHost) => {
    const cpus =
      Number.isFinite(host.capacity.cpus) && (host.capacity.cpus as number) > 0
        ? (host.capacity.cpus as number)
        : 1;
    return Number.isFinite(host.capacity.load1)
      ? (host.capacity.load1 as number) / cpus
      : Number.POSITIVE_INFINITY;
  };
  const freeSlots = (host: RankedHost) =>
    Math.max(0, host.capacity.maxRunning - host.capacity.running);
  return [...hosts].sort(
    (a, b) =>
      freeSlots(b) - freeSlots(a) ||
      freeMemory(b) - freeMemory(a) ||
      loadPerCpu(a) - loadPerCpu(b) ||
      a.order - b.order,
  );
}

export async function place(
  provider: WorkerHostProvider,
  { deadline, persistent = false }: { deadline?: number; persistent?: boolean } = {},
): Promise<Placement> {
  const skipped: SkippedHost[] = [],
    online: { hostId: string; name: string; order: number }[] = [];
  for (const worker of provider.candidates()) {
    const host = { hostId: worker.id, name: worker.name };
    if (!worker.online || !worker.inventory.capabilities?.includes(COMPUTER_HOST_CAPABILITY)) {
      skipped.push({ ...host, reason: 'offline' });
      continue;
    }
    if (persistent && !worker.inventory.capabilities.includes('computer:persistent')) {
      skipped.push({ ...host, reason: 'update_required' });
      continue;
    }
    online.push({
      ...host,
      order:
        provider.order.indexOf(worker.id) < 0
          ? provider.order.length
          : provider.order.indexOf(worker.id),
    });
  }
  const answers = await Promise.all(
    online.map(async (host): Promise<HostAnswer> => {
      try {
        const capacity = await provider.call(
          host.hostId,
          'capacity',
          {},
          Math.min(deadline ?? Infinity, provider.now() + CAPACITY_LIMIT_MS),
        );
        if (
          !capacity ||
          !Number.isSafeInteger(capacity.running) ||
          !Number.isSafeInteger(capacity.maxRunning)
        )
          return { ...host, reason: 'offline' };
        return { ...host, capacity };
      } catch (error) {
        if ((error as ComputerFault)?.code === 'invalid_computer_request')
          return { ...host, capacity: { running: 0, maxRunning: 1 } };
        return { ...host, reason: 'offline' };
      }
    }),
  );
  const usable: RankedHost[] = [];
  for (const answer of answers) {
    if (answer.reason) {
      skipped.push({ hostId: answer.hostId, name: answer.name, reason: answer.reason });
      continue;
    }
    const { running, maxRunning } = answer.capacity as HostCapacity;
    if (running >= maxRunning) {
      skipped.push({
        hostId: answer.hostId,
        name: answer.name,
        reason: 'full',
        running,
        maxRunning,
      });
      continue;
    }
    usable.push(answer as RankedHost);
  }
  if (usable.length) {
    const ranked = rankHosts(usable);
    const chosen = ranked[0]!;
    for (const host of ranked.slice(1))
      skipped.push({ hostId: host.hostId, name: host.name, reason: 'less_room' });
    return { hostId: chosen.hostId, skipped };
  }
  if (skipped.some((host) => host.reason === 'update_required'))
    throw Object.assign(definitive('computer_host_update_required'), { skipped });
  const full = skipped.filter((host) => host.reason === 'full');
  const offline = skipped.filter((host) => host.reason === 'offline');
  const away = offline.length
    ? `${offline.map((host) => host.name).join(' and ')} ${offline.length === 1 ? 'is' : 'are'} offline`
    : '';
  const reason = !skipped.length
    ? 'No computer host is set up yet. Add one in Settings → Computers.'
    : full.length
      ? `Every computer host that’s on is busy (${full.map((host) => `${host.name}: ${host.running} of ${host.maxRunning} running`).join(', ')}${away ? `; ${away}` : ''}). It starts when one frees up.`
      : `No computer host is online (${away}).`;
  throw Object.assign(
    definitive(full.length ? 'computer_hosts_full' : 'computer_host_unavailable'),
    { skipped, reason },
  );
}

export type { HostCapacity };
