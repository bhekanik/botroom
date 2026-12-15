import { STUCK_REMOVING_MS, stuckRemovingMap } from './sweep.ts';
import type { EgressContainer, EgressHost } from './records.ts';

export type EgressRole = 'proxy' | 'forwarder';

type CodedError = { detail?: string; message?: string };

const CONTAINER_ID = /^[0-9a-f]{64}$/;
const NAME_COLLISION = /already in use|being removed/i;
const STALE_CONTAINER_STATES = new Set(['removing', 'dead', 'created', 'configured']);

const unavailable = (reason?: string) =>
  Object.assign(new Error('egress_unavailable'), {
    name: 'ComputerHostError',
    code: 'egress_unavailable',
    definitive: true,
    ...(reason ? { reason } : {}),
  });

export type EgressContainerSpec = {
  host: EgressHost;
  workspace: string;
  key: string;
  role: EgressRole;
  name: string;
  labels: string[];
  args: string[];
  list: (role: EgressRole, deadline?: number) => Promise<EgressContainer[]>;
};

async function clearStaleContainer(
  spec: EgressContainerSpec,
  existing: EgressContainer,
  deadline?: number,
): Promise<void> {
  const stuck = stuckRemovingMap(spec.host);
  const status = String(existing.State?.Status ?? 'unknown');
  if (status === 'removing' && (stuck.get(existing.Id) ?? 0) > spec.host.now())
    throw unavailable('egress_container_removing');
  const removed = await spec.host.run(['rm', '--force', '--time=5', existing.Id], { deadline });
  if (removed.timedOut) throw unavailable();
  const [stillById] = await spec.host.inspectContainers([existing.Id], deadline).catch(() => []);
  const [still] = stillById ? [stillById] : await spec.list(spec.role, deadline);
  if (!still) {
    stuck.delete(existing.Id);
    stuck.delete(spec.name);
    return;
  }
  const until = spec.host.now() + STUCK_REMOVING_MS;
  stuck.set(still.Id, until);
  stuck.set(spec.name, until);
  spec.host.logError?.(
    `egress ${spec.role} container ${still.Id.slice(0, 12)} stuck in ${String(still.State?.Status ?? status)} state`,
  );
  throw unavailable('egress_container_removing');
}

async function runContainer(
  spec: EgressContainerSpec,
  deadline?: number,
): Promise<EgressContainer> {
  const id = (
    await spec.host.podman(
      [
        'run',
        '--detach',
        '--pull=never',
        '--init',
        `--name=${spec.name}`,
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--read-only',
        '--tmpfs=/tmp:rw,nosuid,nodev,size=16m,mode=1777',
        ...spec.labels,
        ...spec.args,
      ],
      { deadline },
    )
  ).trim();
  if (!CONTAINER_ID.test(id)) throw unavailable();
  return (await spec.host.inspectContainers([id], deadline))[0] as EgressContainer;
}

export async function startEgressContainer(
  spec: EgressContainerSpec,
  deadline?: number,
): Promise<EgressContainer> {
  const [existing] = await spec.list(spec.role, deadline);
  if (existing) {
    const status = String(existing.State?.Status ?? '');
    if (status === 'running') return existing;
    if (['exited', 'stopped'].includes(status)) {
      await spec.host.podman(['start', existing.Id], { deadline });
      return (await spec.host.inspectContainers([existing.Id], deadline))[0] as EgressContainer;
    }
    if (!STALE_CONTAINER_STATES.has(status)) throw unavailable();
    await clearStaleContainer(spec, existing, deadline);
  }
  const stuck = stuckRemovingMap(spec.host);
  if ((stuck.get(spec.name) ?? 0) > spec.host.now()) {
    const [named] = await spec.host.inspectContainers([spec.name], deadline).catch(() => []);
    if (named) throw unavailable('egress_container_removing');
    stuck.delete(spec.name);
  }
  try {
    return await runContainer(spec, deadline);
  } catch (error) {
    const detail = (error as CodedError)?.detail ?? (error as CodedError)?.message ?? '';
    if (!NAME_COLLISION.test(detail)) throw error;
    const [named] = await spec.host.inspectContainers([spec.name], deadline).catch(() => []);
    if (
      !named ||
      named.Config?.Labels?.botroomEgressWorkspace !== spec.workspace ||
      named.Config?.Labels?.botroomEgress !== spec.key ||
      named.Config?.Labels?.botroomEgressRole !== spec.role ||
      !STALE_CONTAINER_STATES.has(String(named.State?.Status ?? ''))
    )
      throw error;
    await clearStaleContainer(spec, named, deadline);
    return runContainer(spec, deadline);
  }
}
