import { imageStartsPersonDesktop } from '../person-desktop.ts';
import { NETWORKS } from './config.ts';
import { timeout } from './deadlines.ts';
import { fail } from './errors.ts';
import { BROWSER_SANDBOX_CAP, hasCap, PIDS_LIMIT } from './hardening.ts';
import { CONTAINER_ID, HOME, HOME_PATH, identityOf, LABEL_KEYS, labelsOf } from './labels.ts';
import type { ComputerHost } from '../computer-host.ts';
import type {
  ComputerRoute,
  CreateArgs,
  HostFault,
  LabelledContainer,
  LabelRecord,
  PersonArgs,
  PodmanContainer,
  PodmanImage,
  ProviderInfo,
  RecreatableContainer,
  ResumeArgs,
  StartAttempt,
} from './records.ts';

export function zoneOf(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    value.length > 64 ||
    !/^[A-Za-z]+(?:[/_+-][A-Za-z0-9]+)*$/.test(value)
  )
    return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return value;
  } catch {
    return null;
  }
}
const START_FAILURES = new Set([
  'podman_failed',
  'podman_timeout',
  'podman_missing',
  'scope_unavailable',
  'guard_stale',
]);

export async function cannotStart(
  host: ComputerHost,
  error: HostFault,
  { workspace, operation, image, deadline }: StartAttempt,
): Promise<unknown> {
  if (!START_FAILURES.has(error?.code as string)) return error;
  let definitive = error.definitive === true;
  if (!definitive && operation && error.code === 'podman_failed') {
    definitive =
      (await host.find(workspace, { botroomOperation: operation }, deadline).catch(() => null))
        ?.length === 0;
  }
  let reason = error.code as string;
  if (
    image &&
    error.code === 'podman_failed' &&
    (
      await host
        .run(['image', 'exists', image], { deadline, limitMs: 10_000 })
        .catch(() => ({ code: 0 }))
    ).code === 1
  )
    reason = 'image_missing';
  return Object.assign(fail('computer_unavailable', definitive), { reason });
}

export async function imageChanged(
  host: ComputerHost,
  container: PodmanContainer,
  deadline: number,
): Promise<boolean> {
  const result = await host.run(['image', 'inspect', host.config.image], {
    deadline,
    limitMs: 10_000,
    maxBytes: 1024 * 1024,
  });
  if (result.timedOut || result.code !== 0) return false;
  let current: PodmanImage | undefined;
  try {
    [current] = host.json(result.stdout.toString('utf8')) as PodmanImage[];
  } catch {
    return false;
  }
  const id = String(current?.Id ?? '').replace(/^sha256:/, '');
  return CONTAINER_ID.test(id) && String(container.Image ?? '').replace(/^sha256:/, '') !== id;
}
export function recreatable(
  host: ComputerHost,
  container: PodmanContainer,
): container is RecreatableContainer {
  const labels = container.Config?.Labels ?? {};
  return (
    typeof labels.botroomHome === 'string' &&
    HOME.test(labels.botroomHome) &&
    labels.botroomRole === 'primary' &&
    LABEL_KEYS.every((key) => typeof labels[key] === 'string' && labels[key]) &&
    ['exited', 'stopped', 'created', 'configured'].includes(String(container.State?.Status))
  );
}
export async function recreate(
  host: ComputerHost,
  container: RecreatableContainer,
  workspace: string,
  egress: ComputerRoute | null,
  timeoutMs: number | null,
  deadline: number,
  zone = zoneOf(container.Config?.Labels?.botroomTimezone),
  home = container.Config.Labels.botroomHome,
): Promise<ProviderInfo> {
  if ((await host.capacity(deadline)).running >= host.config.maxRunning)
    throw fail('computer_host_capacity', true);
  const labels = identityOf(container.Config.Labels);
  const freshHome = await host.homeRoom(workspace, home, deadline);
  const failure = { workspace, image: host.config.image, deadline };
  const id = (
    await host
      .podman(host.runArgs(labels, host.config.image, home, workspace, egress, zone), { deadline })
      .catch(async (error) => {
        throw await host.cannotStart(error, failure);
      })
  ).trim();
  if (!CONTAINER_ID.test(id)) throw fail('podman_invalid_output');
  host.arm(id, workspace, timeoutMs);
  await host.enforceLimits(id, workspace, deadline).catch(async (error) => {
    throw await host.cannotStart(error, failure);
  });
  host.disarm(container.Id);
  await host.run(['rm', '--force', '--time=5', container.Id], { deadline }).catch(() => {});
  return {
    ...(await host.info(startedOrGone(await host.owned(id, workspace, deadline)))),
    ...(freshHome ? { freshHome: true } : {}),
  };
}

function startedOrGone(container: LabelledContainer | null): LabelledContainer {
  if (!container) throw fail('computer_not_found');
  return container;
}

export function runArgs(
  host: ComputerHost,
  labels: LabelRecord,
  image: string,
  home: string | null = null,
  workspace: string | null = null,
  egress: ComputerRoute | null = null,
  zone: string | null = null,
): string[] {
  const proxy = egress ? `http://${egress.forwarder}:3128` : null;
  return [
    'run',
    '--detach',
    '--pull=never',
    '--init',
    '--user=1000:1000',
    '--hostname=botroom-computer',
    '--cap-drop=ALL',
    `--cap-add=${BROWSER_SANDBOX_CAP}`,
    '--security-opt=no-new-privileges',
    `--memory=${host.config.memory}`,
    `--cpus=${host.config.cpus}`,
    `--pids-limit=${PIDS_LIMIT}`,
    '--shm-size=256m',
    '--tmpfs=/tmp:rw,nosuid,nodev,size=512m,mode=1777',
    `--network=${egress?.network ?? (host.config.network === 'isolated' ? host.isolatedNetwork : NETWORKS[host.config.network])}`,
    ...(egress
      ? [
          `--env=HTTP_PROXY=${proxy}`,
          `--env=HTTPS_PROXY=${proxy}`,
          `--env=ALL_PROXY=${proxy}`,
          '--env=NO_PROXY=127.0.0.1,localhost',
          `--label=botroomEgressHome=${egress.home}`,
        ]
      : []),
    ...(home
      ? [
          `--volume=${host.volume(workspace, home)}:${HOME_PATH}:rw,nosuid,nodev`,
          `--label=botroomHome=${home}`,
        ]
      : []),
    ...(zone ? [`--env=TZ=${zone}`, `--label=botroomTimezone=${zone}`] : []),
    ...Object.keys(identityOf(labels)).map((key) => `--label=${key}=${labels[key]}`),
    image,
  ];
}

export async function personDesktop(
  host: ComputerHost,
  args: PersonArgs,
  image: unknown,
  deadline: number,
): Promise<void> {
  if (args.person === true && !(await imageStartsPersonDesktop(host, image, deadline)))
    throw fail('person_desktop_update_required', true);
}

export async function create(
  host: ComputerHost,
  args: CreateArgs,
  workspace: string,
  deadline: number,
) {
  const labels = labelsOf(args.labels, workspace);
  const timeoutMs = timeout(args.timeoutMs);
  if (labels.botroomProfile === 'public' && !host.config.egress)
    throw fail('public_browser_unavailable', true);
  if (
    args.checkpointId != null &&
    (typeof args.checkpointId !== 'string' || !CONTAINER_ID.test(args.checkpointId))
  )
    throw fail('invalid_checkpoint', true);
  const home = args.home ?? null;
  if (home !== null && (typeof home !== 'string' || !HOME.test(home)))
    throw fail('invalid_home', true);
  if (args.person !== undefined && typeof args.person !== 'boolean')
    throw fail('invalid_person', true);
  if (home && args.checkpointId) throw fail('invalid_home', true);
  const existing = await host.find(
    workspace,
    { botroomOperation: labels.botroomOperation },
    deadline,
  );
  if (existing.length > 1) throw fail('ambiguous_create');
  if (existing.length === 1) {
    if (
      JSON.stringify(identityOf(existing[0]!.Config.Labels)) !== JSON.stringify(identityOf(labels))
    )
      throw fail('create_label_conflict');
    await host.personDesktop(args, existing[0]!.Image, deadline);
    const egress = await host.prepareEgress(
      args,
      workspace,
      existing[0]!.Config?.Labels?.botroomHome ?? null,
      deadline,
      existing[0]!,
    );
    return host.withDenials(egress, async () => {
      if (existing[0]!.State?.Status === 'running') {
        host.arm(existing[0]!.Id, workspace, timeoutMs);
        await host.browserDoor(egress, existing[0]!, args.browserToken, deadline);
      }
      return host.info(existing[0]!);
    });
  }
  if ((await host.capacity(deadline)).running >= host.config.maxRunning)
    throw fail('computer_host_capacity', true);
  let freshHome = false;
  if (home) {
    if (
      (await host.find(workspace, { botroomHome: home }, deadline)).some(
        (container) =>
          container.State?.Status === 'running' || container.State?.Status === 'paused',
      )
    )
      throw fail('computer_home_in_use', true);
    freshHome = await host.homeRoom(workspace, home, deadline);
  }
  const image = args.checkpointId
    ? await host.snapshotImage(args.checkpointId, workspace, deadline)
    : host.config.image;
  await host.personDesktop(args, image, deadline);
  const egress = await host.prepareEgress(args, workspace, home, deadline);
  const failure = { workspace, operation: labels.botroomOperation, image, deadline };
  return host.withDenials(egress, async () => {
    const id = (
      await host
        .podman(host.runArgs(labels, image, home, workspace, egress, zoneOf(args.timezone)), {
          deadline,
        })
        .catch(async (error) => {
          throw await host.cannotStart(error, failure);
        })
    ).trim();
    if (!CONTAINER_ID.test(id)) throw fail('podman_invalid_output');
    host.arm(id, workspace, timeoutMs);
    await host.enforceLimits(id, workspace, deadline).catch(async (error) => {
      throw await host.cannotStart(error, failure);
    });
    const started = await host.owned(id, workspace, deadline);
    await host.browserDoor(egress, started, args.browserToken, deadline);
    return {
      ...(await host.info(startedOrGone(started))),
      ...(freshHome ? { freshHome: true } : {}),
    };
  });
}

export async function resume(
  host: ComputerHost,
  args: ResumeArgs,
  workspace: string,
  deadline: number,
) {
  const timeoutMs = timeout(args.timeoutMs);
  if (args.person !== undefined && typeof args.person !== 'boolean')
    throw fail('invalid_person', true);
  const container = await host.owned(args.id, workspace, deadline);
  if (!container) throw fail('computer_not_found', true);
  const mounted = container.Config?.Labels?.botroomHome;
  if (args.home !== undefined && (typeof args.home !== 'string' || !HOME.test(args.home)))
    throw fail('invalid_home', true);
  const home = args.home ?? mounted;
  const moving = home !== mounted;
  if (moving && !host.recreatable(container)) throw fail('computer_home_move_refused', true);
  if (
    container.State?.Status !== 'running' &&
    typeof home === 'string' &&
    HOME.test(home) &&
    (await host.find(workspace, { botroomHome: home }, deadline)).some(
      (other) =>
        other.Id !== container.Id &&
        (other.State?.Status === 'running' || other.State?.Status === 'paused'),
    )
  )
    throw fail('computer_home_in_use', true);
  const egress = await host.prepareEgress(args, workspace, home ?? null, deadline, container, {
    recreate: true,
  });
  return host.withDenials(egress, async () => {
    const zone = zoneOf(args.timezone) ?? zoneOf(container.Config?.Labels?.botroomTimezone);
    const imageRecreated =
      host.recreatable(container) && (await host.imageChanged(container, deadline));
    const zoneRecreated =
      host.recreatable(container) && !!zone && container.Config?.Labels?.botroomTimezone !== zone;
    const sandboxRecreated = host.recreatable(container) && !hasCap(container, BROWSER_SANDBOX_CAP);
    const recreated =
      moving || egress?.recreate || imageRecreated || zoneRecreated || sandboxRecreated;
    await host.personDesktop(args, recreated ? host.config.image : container.Image, deadline);
    if (recreated)
      return {
        ...(await host.recreate(
          container as RecreatableContainer,
          workspace,
          egress,
          timeoutMs,
          deadline,
          zone,
          home as string,
        )),
        ...(imageRecreated ? { imageRecreated } : {}),
        ...(zoneRecreated ? { timezoneRecreated: true } : {}),
      };
    const status = container.State?.Status;
    if (status !== 'running') {
      if ((await host.capacity(deadline)).running >= host.config.maxRunning)
        throw fail('computer_host_capacity', true);
      try {
        if (status === 'paused') await host.podman(['unpause', args.id as string], { deadline });
        else if (
          ['exited', 'stopped'].includes(status as string) &&
          (await host.pauseMode()) === 'stop'
        ) {
          if (typeof home === 'string' && HOME.test(home))
            await host.homeRoom(workspace, home, deadline);
          await host.podman(['start', args.id as string], { deadline });
          await host.enforceLimits(args.id as string, workspace, deadline);
        } else throw fail('computer_not_resumable', true);
      } catch (error) {
        throw await host.cannotStart(error as HostFault, { workspace, deadline });
      }
    }
    host.arm(args.id as string, workspace, timeoutMs);
    const running = await host.owned(args.id, workspace, deadline);
    await host.browserDoor(egress, running, args.browserToken, deadline);
    return host.info(startedOrGone(running));
  });
}
