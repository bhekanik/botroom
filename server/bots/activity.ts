import { askWords, toolName, waitingWords } from '../../contracts/index.ts';
import { describeFailureKind } from '../models/index.ts';

export const ACTIVITY_PRIORITY = Object.freeze([
  'needs-you',
  'failed',
  'working',
  'writing',
  'thinking',
  'waiting',
  'dreaming',
  'offline',
  'idle',
] as const);

const WAITING: Readonly<Record<string, string>> = Object.freeze({
  waiting_worker: 'Waiting for a computer',
  waiting_resource: 'Waiting for a free computer',
  waiting_dependency: 'Waiting for an earlier task to finish',
});
const FAILED: Readonly<Record<string, string>> = Object.freeze({
  failed: 'the last run failed',
  interrupted: 'interrupted',
  expired: 'run deadline reached',
});

const UNCONFIRMED = 'not confirmed as done';

const iso = (ms: number | null) => (Number.isFinite(ms) ? new Date(ms!).toISOString() : null);
const toolLabel = (name: string | undefined) => toolName(name) ?? 'Running a tool';

export type ActivityState = (typeof ACTIVITY_PRIORITY)[number];
type ActivityBot = { provider: string; model: string };
type ActivityChat = { id: string; botId: string; parentId?: string | null; rootId?: string };
export type ActivityWorld = {
  now: number;
  bots: Map<string, ActivityBot>;
  chats: ActivityChat[];
  running: Map<string, { created: number }>;
  latestRun: Map<string, { id: string; status: string; created: number }>;
  tools: Map<string, string>;
  toolLabels?: Map<string, string>;
  thinkingHints?: Map<string, string>;
  writing: Set<string>;
  jobs: {
    chatId: string;
    status: string;
    created: number;
    input?: { kind?: string; engine?: string };
  }[];
  pending: {
    chatId: string;
    target: string;
    crossing?: string | null;
    body?: string | null;
    priority?: 'urgent' | 'normal' | 'passive';
  }[];
  answered: { chatId: string }[];
  dreams: Map<string, { chatId: string; created: number }>;
  seen?: (runId: string) => boolean;
  failure?: (runId: string) => { kind: string; provider: string | null } | null;
  unconfirmed?: (runId: string) => boolean;
  modelAvailable: (bot: ActivityBot) => boolean;
  previous: Map<string, { state: string; chatId: string | null; since: string }>;
};
export type BotActivity = {
  state: ActivityState;
  chatId: string | null;
  label: string;
  since: string | null;
  needsYou: number;
  with?: string;
  target?: string;
  summary?: string;
};
type Candidate = {
  state: ActivityState;
  chatId: string | null;
  label: string;
  since: number | null;
  with: string | null;
  target?: string | null;
  summary?: string | null;
};

export function botActivity(botId: string, world: ActivityWorld): BotActivity {
  const chats = world.chats.filter((chat) => chat.botId === botId);
  const ids = new Set(chats.map((chat) => chat.id));
  const bot = world.bots.get(botId);
  const candidates: Candidate[] = [];
  const add = (
    state: ActivityState,
    chatId: string | null,
    label: string,
    since: number | null = null,
    teammate: string | null = null,
    extra: { target?: string | null; summary?: string | null } = {},
  ) => candidates.push({ state, chatId, label, since, with: teammate, ...extra });
  const teammateOf = (chatId: string) => {
    const children = world.chats.filter((chat) => chat.parentId === chatId);
    const child = children.find((chat) => world.running.has(chat.id)) ?? children[0];
    return child && child.botId !== botId && world.bots.has(child.botId) ? child.botId : null;
  };

  const pending = world.pending.filter((item) => ids.has(item.chatId));
  const blocking = pending.filter((item) => item.priority !== 'passive');
  const passive = pending.filter((item) => item.priority === 'passive');
  if (blocking.length)
    add(
      'needs-you',
      blocking[0]!.chatId,
      waitingWords(askWords(blocking[0]!.target), pending.length),
      null,
      null,
      { target: blocking[0]!.target, summary: blocking[0]!.body ?? blocking[0]!.crossing ?? null },
    );
  const seen = world.seen ?? (() => false);
  const runs = chats.flatMap((chat) => {
    const run = world.latestRun.get(chat.id);
    return run ? [{ chat, run }] : [];
  });
  const newest = runs.reduce<(typeof runs)[number] | null>(
    (best, item) => (!best || item.run.created > best.run.created ? item : best),
    null,
  );
  if (
    newest &&
    Object.hasOwn(FAILED, newest.run.status) &&
    !chats.some((chat) => world.running.has(chat.id)) &&
    !seen(newest.run.id) &&
    !(newest.chat.parentId && newest.chat.rootId && world.running.has(newest.chat.rootId))
  ) {
    const why = newest.run.status === 'failed' ? world.failure?.(newest.run.id) : null;
    add(
      'failed',
      newest.chat.id,
      `Couldn’t finish · ${why ? describeFailureKind(why.kind, why.provider) : world.unconfirmed?.(newest.run.id) ? UNCONFIRMED : FAILED[newest.run.status]}`,
      newest.run.created,
    );
  }
  for (const chat of chats) {
    const run = world.running.get(chat.id);
    if (!run) continue;
    if (world.tools.has(chat.id)) {
      const tool = world.tools.get(chat.id);
      add(
        'working',
        chat.id,
        world.toolLabels?.get(chat.id) || toolLabel(tool),
        run.created,
        tool === 'message_bot' ? teammateOf(chat.id) : null,
      );
    } else if (world.writing.has(chat.id)) add('writing', chat.id, 'Writing a reply…', run.created);
    else add('thinking', chat.id, world.thinkingHints?.get(chat.id) || 'Thinking…', run.created);
  }
  for (const job of world.jobs) {
    if (!ids.has(job.chatId)) continue;
    if (job.status === 'running')
      add(
        'working',
        job.chatId,
        job.input?.kind === 'agent' && job.input.engine
          ? `${job.input.engine} is working on a computer`
          : job.input?.kind === 'shell'
            ? 'Running a command on a computer'
            : 'A computer task is running',
        job.created,
      );
    else if (Object.hasOwn(WAITING, job.status))
      add('waiting', job.chatId, WAITING[job.status]!, job.created);
  }
  const answered = world.answered.find((item) => ids.has(item.chatId));
  if (answered) add('waiting', answered.chatId, 'Waiting to continue with your answer');
  const dream = world.dreams.get(botId);
  if (dream) add('dreaming', dream.chatId, 'Dreaming', dream.created);
  if (!bot || !world.modelAvailable(bot)) add('offline', null, 'Offline · model unavailable');
  if (!blocking.length && passive.length && !candidates.length)
    add(
      'needs-you',
      passive[0]!.chatId,
      waitingWords(askWords(passive[0]!.target), pending.length),
      null,
      null,
      { target: passive[0]!.target, summary: passive[0]!.body ?? passive[0]!.crossing ?? null },
    );

  const state =
    ACTIVITY_PRIORITY.find((candidate) => candidates.some((c) => c.state === candidate)) || 'idle';
  const chosen = candidates.find((c) => c.state === state) || {
    chatId: null,
    label: '',
    since: null,
    with: null,
    target: null,
    summary: null,
  };
  const previous = world.previous.get(botId);
  const since =
    iso(chosen.since) ??
    (previous && previous.state === state && previous.chatId === chosen.chatId
      ? previous.since
      : iso(world.now));
  const activity: BotActivity = {
    state,
    chatId: chosen.chatId,
    label: chosen.label,
    since,
    needsYou: pending.length,
  };
  if (chosen.with) activity.with = chosen.with;
  if (chosen.target) activity.target = chosen.target;
  if (chosen.summary) activity.summary = chosen.summary;
  return activity;
}
