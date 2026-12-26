import type { ActedEvent, ManagerStatus, ViewMode } from './manager.ts';
import type { PrivateRange } from './private-ranges.ts';
import type { Cloud } from './cloud.ts';
import { computerInUse } from './cloud-bindings.ts';
import type { BindingRow } from './cloud-bindings.ts';

const TERMINAL_JOB = ['completed', 'failed', 'cancelled', 'needs_review'];

export type BotComputerView = {
  state: 'none' | 'running' | 'starting' | 'needs_review' | 'stopped';
  host: string | null;
  passedOver: { name: string; reason: 'full' | 'offline' }[];
  minutesThisMonth: number;
  controlledBy: 'you' | 'bot' | null;
  inUse: boolean;
  needsYou?: true;
  needsReason?: string;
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
  if (
    (
      cloud.db.prepare('SELECT owner FROM cloud_bindings WHERE id=?').get(jobId) as
        | Pick<BindingRow, 'owner'>
        | undefined
    )?.owner
  )
    return;
  cloud.stills.record({ computerId, botId, action, frame, screen });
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
      inUse: cloud.manager.data.computers.some(
        (c) => c.botId === botId && computerInUse(cloud.db, c),
      ),
      ...(live?.needsHuman
        ? {
            needsYou: true as const,
            ...(live.needsHumanReason ? { needsReason: live.needsHumanReason } : {}),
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
  return {
    ...status,
    jobs: chatId
      ? (
          cloud.db
            .prepare(
              'SELECT id,rootId,requestKey,created,owner FROM cloud_bindings WHERE chatId=? ORDER BY created DESC',
            )
            .all(chatId) as Pick<BindingRow, 'id' | 'rootId' | 'requestKey' | 'created' | 'owner'>[]
        ).map((binding) => ({
          ...binding,
          requestId: binding.requestKey.slice(chatId.length + 1),
          requestKey: undefined,
          state: status.jobs.find((j) => j.id === binding.id)?.status || 'unknown',
          computerId: status.computers.find((c) => c.lease?.jobId === binding.id)?.id,
          ...heldAndNeeded(status.computers.find((c) => c.lease?.jobId === binding.id)),
          inUse: jobInUse(cloud, binding.id),
          ...(seesScreen &&
          viewable(
            cloud,
            status.computers.find((c) => c.lease?.jobId === binding.id)?.providerId,
            binding.owner ? 'control' : 'watch',
          )
            ? { view: true }
            : {}),
        }))
      : [],
    notice:
      'Cloud is opt-in. Copies use the latest owner-confirmed clean checkpoint; released copies pause with their files retained. For an authorized saved login, use browse secret_fill on a protected computer within its existing vault scope. Never put a secret in chat or a shell.',
  };
}

function jobInUse(cloud: Cloud, jobId: string): boolean {
  const computer = cloud.manager.data.computers.find((c) => c.lease?.jobId === jobId);
  return !!computer && computerInUse(cloud.db, computer);
}

function heldAndNeeded(
  computer:
    | { controller: string | null; needsHuman: boolean; needsHumanReason?: string | null }
    | undefined,
) {
  return {
    ...(computer?.controller?.startsWith('person:') ? { heldByYou: true } : {}),
    ...(computer?.needsHuman ? { needsYou: true } : {}),
    ...(computer?.needsHuman && computer.needsHumanReason
      ? { needsReason: computer.needsHumanReason }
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
        inUse: computer ? computerInUse(cloud.db, computer) : false,
      },
    ];
  });
}
