import type { ActedEvent, ManagerStatus, ViewMode } from './manager.ts';
import type { PrivateRange } from './private-ranges.ts';
import type { Cloud } from './cloud.ts';
import type { BindingRow } from './cloud-bindings.ts';

const TERMINAL_JOB = ['completed', 'failed', 'cancelled', 'needs_review'];
const STATUS_JOBS_LIMIT = 50;
const STILL_NOTIFY_GAP_MS = 800;
const stillNotified = new WeakMap<Cloud, Map<string, number>>();

export type BotComputerView = {
  state: 'none' | 'running' | 'starting' | 'needs_review' | 'stopped';
  host: string | null;
  passedOver: { name: string; reason: 'full' | 'offline' }[];
  minutesThisMonth: number;
  controlledBy: 'you' | 'bot' | null;
  controlSince?: number;
  controlExpiresAt?: number;
  needsYou?: true;
  needsReason?: string;
  needsHost?: string;
  privateRange: PrivateRange | null;
};

export function noteActed(
  cloud: Cloud,
  {
    computerId,
    botId,
    jobId,
    action,
    ok,
    frame,
    screen,
    person = null,
  }: Omit<ActedEvent, 'person'> & { person?: string | null },
): void {
  if (ok === false || !botId || person) return;
  const binding = cloud.db
    .prepare('SELECT chatId, owner FROM cloud_bindings WHERE id=?')
    .get(jobId) as Pick<BindingRow, 'chatId' | 'owner'> | undefined;
  if (binding?.owner) return;
  const recorded = cloud.stills.record({ computerId, botId, action, frame, screen });
  if (!recorded || !binding?.chatId || !cloud.onStateChange) return;
  let byComputer = stillNotified.get(cloud);
  if (!byComputer) {
    byComputer = new Map();
    stillNotified.set(cloud, byComputer);
  }
  const now = cloud.manager.now();
  const prev = byComputer.get(computerId) ?? 0;
  if (now - prev >= STILL_NOTIFY_GAP_MS) {
    byComputer.set(computerId, now);
    cloud.onStateChange(binding.chatId, botId);
  }
}

export function stillFor(cloud: Cloud, botId: string) {
  const status = cloud.manager.status();
  const mine = status.computers
    .filter((c) => c.botId === botId && cloud.stills.describe(c.id)?.version != null)
    .sort((a, b) => (b.lastActivity ?? 0) - (a.lastActivity ?? 0));
  return mine.length ? cloud.stills.image(mine[0]!.id) : null;
}

export function botComputers(
  cloud: Cloud,
  account: string,
  botIds: string[],
  ownerOf: (botId: string) => string | null = (botId) => cloud.ownerOf(botId),
): Record<string, BotComputerView> {
  const status = cloud.manager.status();
  const names = new Map((cloud.hostNames?.() ?? []).map((host) => [host.id, host.name]));
  const result: Record<string, BotComputerView> = {},
    from = cloud.periodStart();
  const owned = botIds.filter((botId) => (ownerOf(botId) ?? 'owner') === account);
  const secondsByBot = cloud.botMonthSeconds(owned, from);
  const ranges = cloud.privateRanges.liveOf(owned);
  for (const botId of owned) {
    const theirs = status.computers.filter((c) => c.botId === botId);
    const live = theirs.find((c) =>
      ['creating', 'resuming', 'running', 'checkpointing', 'pausing'].includes(c.state),
    );
    const latest =
      live ??
      theirs
        .filter((c) => c.role === 'primary')
        .sort((a, b) => (b.lastActivity ?? 0) - (a.lastActivity ?? 0))[0];
    const seconds = secondsByBot.get(botId) ?? 0;
    result[botId] = {
      state: !latest
        ? 'none'
        : live
          ? live.state === 'running'
            ? 'running'
            : 'starting'
          : latest.state === 'error'
            ? 'needs_review'
            : 'stopped',
      host: latest?.hostId ? (names.get(latest.hostId) ?? null) : null,
      passedOver: (latest?.skipped ?? []).map((host) => ({
        name: String(host.name ?? ''),
        reason: host.reason === 'full' ? 'full' : 'offline',
      })),
      minutesThisMonth: Math.round((seconds / 60) * 10) / 10,
      controlledBy: live?.lease
        ? (
            cloud.db
              .prepare('SELECT owner FROM cloud_bindings WHERE id=?')
              .get(live.lease.jobId) as Pick<BindingRow, 'owner'> | undefined
          )?.owner || live.controller?.startsWith('person:')
          ? 'you'
          : 'bot'
        : null,
      ...(live?.controlSince != null ? { controlSince: live.controlSince } : {}),
      ...(live?.controlExpiresAt != null ? { controlExpiresAt: live.controlExpiresAt } : {}),
      ...(live?.needsHuman
        ? {
            needsYou: true as const,
            ...(live.needsHumanReason ? { needsReason: live.needsHumanReason } : {}),
            ...(live.needsHumanHost ? { needsHost: live.needsHumanHost } : {}),
          }
        : {}),
      privateRange: ranges.get(botId) ?? null,
    };
  }
  return result;
}

export function status(cloud: Cloud, chatId?: string | null, account?: string | null) {
  const status: Omit<ManagerStatus, 'budget'> & {
    budget: ManagerStatus['budget'] & { period?: string };
  } = cloud.manager.status();
  const botId = chatId ? cloud.store.chat(chatId).botId : null;
  status.computers = (
    chatId ? status.computers.filter((c) => c.botId === botId || c.botId === null) : []
  ).map((c) => ({ ...c, still: cloud.stillOf(c) }));
  if (chatId && cloud.costs) {
    const owner = cloud.ownerOf(botId as string) ?? 'owner';
    status.budget = {
      ...status.budget,
      usedMs: cloud.monthSeconds(owner) * 1000,
      period: 'month',
    };
  }
  const seesScreen = !!botId && !!account && (cloud.ownerOf(botId) ?? 'owner') === account;
  const jobsById = new Map(status.jobs.map((j) => [j.id, j]));
  const computerByJob = new Map(
    status.computers.flatMap((c) => (c.lease?.jobId ? [[c.lease.jobId, c] as const] : [])),
  );
  return {
    ...status,
    jobs: chatId
      ? (
          cloud.db
            .prepare(
              'SELECT id,rootId,requestKey,created,owner FROM cloud_bindings WHERE chatId=? ORDER BY created DESC LIMIT ?',
            )
            .all(chatId, STATUS_JOBS_LIMIT) as Pick<
            BindingRow,
            'id' | 'rootId' | 'requestKey' | 'created' | 'owner'
          >[]
        ).map((binding) => {
          const computer = computerByJob.get(binding.id);
          const mode: ViewMode =
            binding.owner || computer?.controller?.startsWith('person:') ? 'control' : 'watch';
          return {
            ...binding,
            requestId: binding.requestKey.slice(chatId.length + 1),
            requestKey: undefined,
            state: jobsById.get(binding.id)?.status || 'unknown',
            computerId: computer?.id,
            ...heldAndNeeded(computer),
            ...(seesScreen && viewable(cloud, computer?.providerId, mode) ? { view: true } : {}),
          };
        })
      : [],
    notice:
      'Cloud is opt-in. Copies use the latest owner-confirmed clean checkpoint; released copies pause with their files retained. For an authorized saved login, use browse secret_fill on a protected computer within its existing vault scope. Never put a secret in chat or a shell.',
  };
}

function heldAndNeeded(
  computer:
    | {
        controller: string | null;
        controlSince?: number | null;
        controlExpiresAt?: number | null;
        needsHuman: boolean;
        needsHumanReason?: string | null;
        needsHumanHost?: string | null;
      }
    | undefined,
) {
  return {
    ...(computer?.controller?.startsWith('person:') ? { heldByYou: true } : {}),
    ...(computer?.controlSince != null ? { controlSince: computer.controlSince } : {}),
    ...(computer?.controlExpiresAt != null ? { controlExpiresAt: computer.controlExpiresAt } : {}),
    ...(computer?.needsHuman ? { needsYou: true } : {}),
    ...(computer?.needsHuman && computer.needsHumanReason
      ? { needsReason: computer.needsHumanReason }
      : {}),
    ...(computer?.needsHuman && computer.needsHumanHost
      ? { needsHost: computer.needsHumanHost }
      : {}),
  };
}

function viewable(cloud: Cloud, providerId: string | null | undefined, mode: ViewMode): boolean {
  if (!providerId) return false;
  try {
    return !!cloud.manager.provider.viewHost?.(providerId, mode);
  } catch {
    return false;
  }
}

export function stillOf(cloud: Cloud, computer: { id: string; lease: { jobId: string } | null }) {
  const still = cloud.stills.describe(computer.id);
  const waiting =
    !!computer.lease && cloud.policy?.awaitsPersonOnComputer(computer.lease.jobId) === true;
  return still || waiting
    ? { line: still?.line ?? null, version: still?.version ?? null, waiting }
    : null;
}

export function liveJobs(cloud: Cloud) {
  const { jobs, computers } = cloud.manager.data;
  cloud.stills.keep(computers.map((c) => c.id));
  const computerUnsettled = (job: (typeof jobs)[string]) =>
    computers.some(
      (c) =>
        (c.jobId === job.id ||
          c.lease?.jobId === job.id ||
          (job.rootId != null && (c.rootId === job.rootId || c.lease?.rootId === job.rootId))) &&
        (c.state !== 'paused' || !!c.lease || !!c.control || !!c.actionPending),
    );
  const open = Object.values(jobs).filter(
    (job) => !TERMINAL_JOB.includes(job.status) || computerUnsettled(job),
  );
  if (!open.length) return [];
  const chatOf = cloud.db.prepare('SELECT chatId FROM cloud_bindings WHERE id=?');
  return open.flatMap((job) => {
    const chatId = (chatOf.get(job.id) as Pick<BindingRow, 'chatId'> | undefined)?.chatId;
    if (!chatId) return [];
    const computer = computers.find((c) => c.lease?.jobId === job.id || c.jobId === job.id);
    return [
      {
        id: job.id,
        chatId,
        status: job.status,
        sandbox: computer?.sandbox?.state ?? null,
        still: computer ? cloud.stillOf(computer) : null,
      },
    ];
  });
}
