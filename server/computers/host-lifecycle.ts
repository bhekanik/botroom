import { COMPUTER_HOME_CLEAR_CAPABILITY } from '../../workers/protocol/computer-files.ts';
import {
  egressWithBrowseOrigins,
  normalizeEgress,
} from '../../workers/protocol/computer-egress.ts';
import { ComputerError } from '../../workers/protocol/computer-actions.ts';
import type {
  HomeDelete,
  ProviderCallOptions,
  ProviderInfo,
  ProviderReady,
  ProviderStartOptions,
} from './manager.ts';
import { definitive, invalid } from './host-channel.ts';
import type { HostResult } from './host-channel.ts';
import { egressRefusal, proxyArgs } from './host-proxy.ts';
import type { WorkerHostProvider } from './worker-host.ts';

const LOCAL_ID = /^[0-9a-f]{64}$/;
const HOME = /^[0-9a-f]{32}$/;

export function info(host: WorkerHostProvider, workerId: string, value: HostResult): ProviderInfo {
  if (
    !value ||
    typeof value !== 'object' ||
    typeof value.id !== 'string' ||
    !LOCAL_ID.test(value.id) ||
    typeof value.state !== 'string' ||
    !/^[a-z_]{1,20}$/.test(value.state) ||
    !value.labels ||
    typeof value.labels !== 'object'
  )
    throw invalid();
  const labels = Object.fromEntries(
    Object.entries(value.labels).filter(([, label]) => typeof label === 'string'),
  ) as Record<string, string>;
  return {
    id: `${workerId}/${value.id}`,
    hostId: workerId,
    state: value.state,
    labels,
    ...(Number.isFinite(value.startedAt) ? { startedAt: value.startedAt as number } : {}),
    ...(typeof value.home === 'string' && HOME.test(value.home) ? { home: value.home } : {}),
    ...(value.imageRecreated === true ? { imageRecreated: true } : {}),
    ...(value.freshHome === true ? { freshHome: true } : {}),
  };
}

export async function create(
  host: WorkerHostProvider,
  {
    operationId,
    labels,
    timeoutMs,
    deadline,
    checkpointId,
    hostId = null,
    home = null,
    egressHome = null,
    egress = [],
    botId = null,
    jobId = null,
    person = false,
    ...proxy
  }: ProviderStartOptions,
): Promise<ProviderInfo> {
  const checkpoint = checkpointId ? host.parse(checkpointId) : null;
  if (home !== null && (typeof home !== 'string' || !HOME.test(home)))
    throw definitive('invalid_home');
  if (egressHome !== null && (typeof egressHome !== 'string' || !HOME.test(egressHome)))
    throw definitive('invalid_home');
  let hosts: string[];
  try {
    hosts = normalizeEgress(egress);
  } catch (error) {
    throw egressRefusal(error);
  }
  const tokens = proxyArgs(hosts, proxy);
  const workerId = checkpoint?.workerId ?? hostId ?? host.first();
  if (
    labels?.botroomProfile === 'public' &&
    !host.egressBoundary(`${workerId}/${'0'.repeat(64)}`)?.publicBrowsing
  )
    throw definitive('public_browser_unavailable');
  const personal = host.personFlag(workerId, person);
  return host.info(
    workerId,
    await host.egressCall(
      workerId,
      'create',
      {
        operationId,
        labels,
        timeoutMs: host.lifetime(workerId, timeoutMs),
        checkpointId: checkpoint?.local ?? null,
        ...personal,
        ...(home ? { home } : {}),
        ...(egressHome ? { egressHome } : {}),
        ...host.zone(),
        egress: hosts,
        ...tokens,
      },
      deadline,
      { botId, jobId },
    ),
  );
}
export function zone(host: WorkerHostProvider) {
  const zone = host.timezone();
  return typeof zone === 'string' && zone ? { timezone: zone } : {};
}
export async function removeHome(
  host: WorkerHostProvider,
  { home, hostId, providerIds = [], reason }: HomeDelete,
): Promise<void> {
  if (
    typeof home !== 'string' ||
    !HOME.test(home) ||
    typeof hostId !== 'string' ||
    !Array.isArray(providerIds)
  )
    throw definitive('invalid_home');
  if (
    reason === 'home_cleared' &&
    !host
      .hosts()
      .some(
        (host) =>
          host.id === hostId &&
          host.inventory.capabilities.includes(COMPUTER_HOME_CLEAR_CAPABILITY),
      )
  )
    throw definitive('computer_host_clear_update_required');
  const ids = providerIds
    .map((id) => host.parse(id))
    .filter((parsed) => parsed.workerId === hostId)
    .map((parsed) => parsed.local);
  await host.call(hostId, 'removeHome', { home, ids });
}
export async function resume(
  host: WorkerHostProvider,
  id: string | null,
  {
    timeoutMs,
    deadline,
    egress = [],
    botId = null,
    jobId = null,
    home = null,
    person = false,
    ...proxy
  }: ProviderStartOptions,
): Promise<ProviderInfo> {
  const { workerId, local } = host.parse(id);
  if (home !== null && (typeof home !== 'string' || !HOME.test(home)))
    throw definitive('invalid_home');
  let hosts: string[];
  try {
    hosts = normalizeEgress(egress);
  } catch (error) {
    throw egressRefusal(error);
  }
  const tokens = proxyArgs(hosts, proxy);
  const personal = host.personFlag(workerId, person);
  return host.info(
    workerId,
    await host.egressCall(
      workerId,
      'resume',
      {
        id: local,
        ...personal,
        ...(home ? { home } : {}),
        timeoutMs: host.lifetime(workerId, timeoutMs),
        ...host.zone(),
        egress: hosts,
        ...tokens,
      },
      deadline,
      { botId, jobId },
    ),
  );
}
export async function refreshEgress(
  host: WorkerHostProvider,
  id: string | null,
  { deadline, egress = [], botId = null, jobId = null, ...proxy }: ProviderCallOptions,
): Promise<{ refreshed: boolean }> {
  const { workerId, local } = host.parse(id);
  let hosts: string[];
  try {
    hosts = egressWithBrowseOrigins(egress, host.browseOrigins);
  } catch (error) {
    throw egressRefusal(error);
  }
  const result = await host.egressCall(
    workerId,
    'egress',
    { id: local, egress: hosts, ...proxyArgs(hosts, proxy) },
    deadline,
    { botId, jobId },
  );
  if (result?.refreshed !== true && result?.refreshed !== false) throw invalid();
  return { refreshed: result.refreshed };
}
export async function setTimeout(
  host: WorkerHostProvider,
  id: string | null,
  timeoutMs: number | null,
  { deadline }: { deadline?: number } = {},
): Promise<void> {
  const { workerId, local } = host.parse(id);
  await host.call(
    workerId,
    'setTimeout',
    {
      id: local,
      timeoutMs:
        timeoutMs === null ? host.lifetime(workerId, null) : Math.max(1000, Math.floor(timeoutMs)),
    },
    deadline,
  );
}
export async function validate(
  host: WorkerHostProvider,
  id: string | null,
  { deadline }: { deadline?: number } = {},
): Promise<ProviderReady> {
  const { workerId, local } = host.parse(id);
  const result = await host.call(workerId, 'validate', { id: local }, deadline);
  if (result?.ready !== true) throw new ComputerError('desktop_processes_missing');
  if (result.sandbox !== 'on' && result.sandbox !== 'refused') return { ready: true };
  const message =
    typeof result.sandboxMessage === 'string'
      ? result.sandboxMessage.replace(/[^\x20-\x7e]/g, ' ').slice(0, 600)
      : '';
  return {
    ready: true,
    sandbox: result.sandbox,
    ...(message ? { sandboxMessage: message } : {}),
    ...(Number.isSafeInteger(result.boot) && (result.boot as number) > 0
      ? { boot: result.boot }
      : {}),
  };
}
export async function pause(
  host: WorkerHostProvider,
  id: string | null,
  { deadline }: { deadline?: number } = {},
): Promise<void> {
  const { workerId, local } = host.parse(id);
  await host.call(workerId, 'pause', { id: local }, deadline);
}
export async function inspect(
  host: WorkerHostProvider,
  id: string | null,
): Promise<ProviderInfo | null> {
  const { workerId, local } = host.parse(id);
  const result = await host.call(workerId, 'inspect', { id: local });
  return result === null ? null : host.info(workerId, result);
}
export async function list(
  host: WorkerHostProvider,
  { labels }: { labels: Record<string, string> },
): Promise<ProviderInfo[]> {
  const hosts = host.hosts();
  if (!hosts.length) throw definitive('computer_host_unavailable');
  const groups = await Promise.all(
    hosts.map(async (worker) => {
      const items = await host.call(worker.id, 'list', { labels: { ...labels } });
      if (!Array.isArray(items)) throw invalid();
      return items.map((item) => host.info(worker.id, item));
    }),
  );
  return groups.flat();
}
export async function snapshot(
  host: WorkerHostProvider,
  id: string | null,
  { name, deadline }: { name: string; deadline?: number },
): Promise<{ id: string; name: string }> {
  const { workerId, local } = host.parse(id);
  const result = await host.call(workerId, 'snapshot', { id: local, name }, deadline);
  if (typeof result?.id !== 'string' || !LOCAL_ID.test(result.id)) throw invalid();
  return { id: `${workerId}/${result.id}`, name };
}
export async function listSnapshots(
  host: WorkerHostProvider,
  { sourceId, name }: { sourceId: string | null; name: string },
): Promise<{ id: string; name: string }[]> {
  const { workerId, local } = host.parse(sourceId);
  const items = await host.call(workerId, 'listSnapshots', { sourceId: local, name });
  if (
    !Array.isArray(items) ||
    items.some((item) => typeof item?.id !== 'string' || !LOCAL_ID.test(item.id))
  )
    throw invalid();
  return items.map((item) => ({ id: `${workerId}/${item.id}`, name }));
}
