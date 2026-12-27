import { botActivity } from '../bots/index.ts';
import { WORKSPACE_OWNER } from '../access/index.ts';
import type { EventBus, EventData, EventType } from './events.ts';
import { publishChatUpdate, type ChatRowReader } from './live-chats.ts';
import { after, type Hookable } from './live-hooks.ts';
import { liveHasText, transcriptMark } from './live-view.ts';
import type { ConversationView, LiveSources, ViewValue, WatchedView } from './live-view.ts';
import { LiveStatusTracker, liveThinkingHeading } from './live-status.ts';
import { buildLiveWorld } from './live-world.ts';
import type { LiveActivityWorld } from './live-activities.ts';

export type { ConversationView, LiveSources } from './live-view.ts';

export const LIVE_THROTTLE_MS = 50;
const TERMINAL_JOBS = new Set(['completed', 'failed', 'cancelled', 'needs_review']);

type Follower = { readonly active: boolean; observe(world: LiveActivityWorld): void };
type Activity = ReturnType<typeof botActivity>;
type World = ReturnType<LiveUpdates['world']>;
type AccountWorld = Omit<World, 'seen' | 'modelAvailable'> & {
  modelAvailable: (bot: ModelChoice) => boolean;
  seen: (runId: string) => boolean;
  previous: Parameters<typeof botActivity>[1]['previous'];
};
type ModelChoice = { provider: string; model: string };
type ChatMark = [
  running: string | null,
  latest: string | null,
  status: string | null,
  lifeRevision: number | null,
  attempts: number,
];
type JobMark = [chatId: string, status: string, reason: unknown];
type CloudJobMark = [
  chatId: string,
  status: string,
  sandbox: unknown,
  still: unknown,
  inUse: unknown,
];

export class LiveUpdates {
  declare bus: EventBus;
  declare sources: () => LiveSources;
  declare now: () => number;
  declare started: boolean;
  declare primed: boolean;
  declare closed: boolean;
  declare scheduled: NodeJS.Immediate | null;
  declare lastError: number;
  declare activity: Map<string, Map<string, Activity>>;
  declare viewers: Set<string>;
  declare fingerprints: {
    activity: Map<string, string>;
    chats: Map<string, string>;
    cards: Map<string, string>;
    jobs: Map<string, string>;
    cloudJobs: Map<string, string>;
    dreams: Map<string, string>;
    settings: Map<string, string>;
    workers: string;
  };
  declare dirtyJobs: Set<string>;
  declare views: Map<string, WatchedView>;
  declare statusTracker: LiveStatusTracker;
  declare unindexed: Set<string>;
  declare interval: NodeJS.Timeout;
  declare readChat: ChatRowReader | null;
  declare follower: Follower | null;
  constructor(
    bus: EventBus,
    sources: () => LiveSources,
    { intervalMs = 1000, now = Date.now }: { intervalMs?: number; now?: () => number } = {},
  ) {
    this.bus = bus;
    this.sources = sources;
    this.now = now;
    this.started = false;
    this.primed = false;
    this.closed = false;
    this.scheduled = null;
    this.lastError = 0;
    this.activity = new Map();
    this.viewers = new Set();
    this.fingerprints = {
      activity: new Map(),
      chats: new Map(),
      cards: new Map(),
      jobs: new Map(),
      cloudJobs: new Map(),
      dreams: new Map(),
      settings: new Map(),
      workers: '',
    };
    this.dirtyJobs = new Set();
    this.views = new Map();
    this.statusTracker = new LiveStatusTracker();
    this.unindexed = new Set();
    this.readChat = null;
    this.follower = null;
    this.interval = setInterval(() => {
      if (this.bus.clients || this.unindexed.size || this.follower?.active) this.reconcile();
    }, intervalMs);
    this.interval.unref();
  }
  start(): void {
    this.started = true;
    this.reconcile();
  }
  touch(): void {
    if (this.closed || this.scheduled) return;
    this.scheduled = setImmediate(() => {
      this.scheduled = null;
      this.reconcile();
    });
  }
  chatAudience(chatId: string): Iterable<string> | null {
    const privacy = this.sources().privacy;
    return privacy ? privacy.chatAudience(chatId) : null;
  }
  botAudience(botId: string): Iterable<string> | null {
    const privacy = this.sources().privacy;
    return privacy ? privacy.botAudience(botId) : null;
  }
  follow(follower: Follower): void {
    this.follower = follower;
  }
  describeChats(reader: ChatRowReader | null): void {
    this.readChat = reader;
  }
  progress(
    chatId: string,
    tool?: string | null,
    label?: string | null,
    runId?: string | null,
  ): void {
    if (this.closed) return;
    if (tool) this.statusTracker.noteTool(chatId, tool, label ?? null, this.now(), runId ?? null);
    else this.statusTracker.noteTool(chatId, null, null, this.now(), runId ?? null);
    this.bus.publish(
      'progress',
      { chatId, tool: tool ?? null },
      { audience: this.chatAudience(chatId) },
    );
    this.touch();
  }
  clearStatus(chatId?: string): void {
    this.statusTracker.clear(chatId);
    this.touch();
  }
  jobChanged(jobId: string): void {
    this.dirtyJobs.add(jobId);
    this.touch();
  }
  attentionRead(accountId: string, read: readonly number[] = []): void {
    if (!this.closed)
      this.bus.publish('attention.changed', read.length ? { read } : {}, { accountId });
  }
  after<Target extends Record<Method, Hookable>, Method extends string>(
    object: Target,
    method: Method,
    hook: (args: Parameters<Target[Method]>) => void,
  ): void {
    after(object, method, hook);
  }
  watch(chatId: string, view: ConversationView): void {
    const known = this.views.get(chatId);
    if (this.closed || known?.view === view) return;
    if (known) {
      clearTimeout(known.timer as NodeJS.Timeout | undefined);
      known.unsubscribe();
    }
    const entry: WatchedView = {
      view,
      mark: transcriptMark(view.value),
      live: view.value?.docs?.['pi.live'],
      inbox: view.value?.docs?.['pi.inbox'],
      writing: liveHasText(view.value),
      heading: liveThinkingHeading(view.value),
      timer: null,
      queued: false,
      unsubscribe: () => {},
    };
    this.views.set(chatId, entry);
    this.unindexed.add(chatId);
    entry.unsubscribe = view.subscribe((value) => this.viewChanged(chatId, entry, value));
  }
  unwatch(chatId: string): void {
    const known = this.views.get(chatId);
    if (!known) return;
    clearTimeout(known.timer as NodeJS.Timeout | undefined);
    known.unsubscribe();
    this.views.delete(chatId);
    this.unindexed.delete(chatId);
  }
  viewChanged(chatId: string, entry: WatchedView, value: ViewValue): void {
    if (this.closed) return;
    const mark = transcriptMark(value);
    if (mark !== entry.mark) {
      entry.mark = mark;
      this.unindexed.add(chatId);
      this.bus.publish('transcript.appended', { chatId }, { audience: this.chatAudience(chatId) });
    }
    const live = value?.docs?.['pi.live'];
    const inbox = value?.docs?.['pi.inbox'];
    if (live !== entry.live || inbox !== entry.inbox) {
      entry.live = live;
      entry.inbox = inbox;
      this.liveChanged(chatId, entry);
    }
    const writing = liveHasText(value);
    const heading = liveThinkingHeading(value);
    if (writing || heading) this.sources().statusNarrator?.onActivity(chatId);
    if (writing !== entry.writing || heading !== entry.heading) {
      entry.writing = writing;
      entry.heading = heading;
      this.touch();
    }
  }
  liveChanged(chatId: string, entry: WatchedView): void {
    if (entry.timer) {
      entry.queued = true;
      return;
    }
    this.bus.publish('transcript.live', { chatId }, { audience: this.chatAudience(chatId) });
    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (entry.queued && !this.closed) {
        entry.queued = false;
        this.liveChanged(chatId, entry);
      }
    }, LIVE_THROTTLE_MS);
    entry.timer.unref();
  }
  refresh(account: string = WORKSPACE_OWNER): Map<string, Activity> {
    this.viewers.add(account);
    this.reconcile(false);
    return this.activity.get(account) ?? new Map();
  }
  reconcile(index = true): void {
    if (this.closed || !this.started) return;
    try {
      this.diff(this.world(), index);
    } catch (error) {
      if (this.now() - this.lastError > 60_000) {
        this.lastError = this.now();
        console.error(
          `Live updates: reconcile failed: ${(error as { message?: unknown } | null | undefined)?.message}`,
        );
      }
    }
  }
  world() {
    return buildLiveWorld(this.sources(), this.views, this.statusTracker, this.now());
  }
  diff(world: World, index = true): void {
    const publish = (
      type: EventType,
      data: EventData,
      audience: Iterable<string> | null = null,
    ) => {
      if (this.primed) this.bus.publish(type, data, { audience });
    };
    const changed = (map: Map<string, string>, key: string, value: unknown) => {
      const json = JSON.stringify(value);
      if (map.get(key) === json) return false;
      map.set(key, json);
      return true;
    };
    const f = this.fingerprints;
    const { privacy } = world;
    const chatAudience = (chatId: string) => (privacy ? privacy.chatAudience(chatId) : null);

    const accounts = privacy
      ? new Set([...privacy.accounts(), ...this.viewers])
      : new Set([WORKSPACE_OWNER]);
    for (const account of accounts) {
      const seen = privacy ? privacy.visible(account) : null;
      const previous = this.activity.get(account) ?? new Map();
      const forAccount = {
        pending: world.pending.filter((item) => !world.groupThreads.has(item.chatId)),
        modelAvailable: (bot: ModelChoice) => world.modelAvailable(bot, account),
      };
      const view = (
        seen
          ? {
              ...world,
              ...forAccount,
              bots: new Map([...world.bots].filter(([id]) => seen.bots.has(id))),
              chats: world.chats.filter((chat) => seen.chats.has(chat.id)),
              dreams: new Map([...world.dreams].filter(([, job]) => seen.chats.has(job.chatId))),
              previous,
            }
          : { ...world, ...forAccount, previous }
      ) as AccountWorld;
      view.seen = (runId) => world.seen(account, runId);
      const activity = new Map<string, Activity>();
      for (const botId of world.bots.keys()) {
        if (seen && !seen.bots.has(botId)) continue;
        const current = botActivity(botId, view);
        activity.set(botId, current);
        if (changed(f.activity, `${account}\u0000${botId}`, current))
          publish('bot.activity', { botId, activity: current }, privacy ? [account] : null);
      }
      this.activity.set(account, activity);
    }
    this.follower?.observe({
      activity: this.activity,
      running: world.running,
      latestRun: world.latestRun,
    });

    let attention = false;
    const attentionAudience = new Set<string>();
    const noteAttention = (chatId: string) => {
      attention = true;
      for (const account of chatAudience(chatId) ?? []) attentionAudience.add(account);
    };
    const cards = new Map<string, string[]>(world.chats.map((chat) => [chat.id, []]));
    for (const item of world.pending) cards.get(item.chatId)?.push(item.target);
    for (const item of world.answered) cards.get(item.chatId)?.push('answered');
    for (const targets of cards.values()) targets.sort();
    for (const chatId of index ? this.unindexed : []) {
      const asked = f.cards.get(chatId) !== JSON.stringify(cards.get(chatId) ?? []);
      const settled = asked || !world.running.has(chatId);
      try {
        const view = this.views.get(chatId)?.view.value;
        if (view && world.index(chatId, view, settled) > 0) noteAttention(chatId);
        if (settled || !view) this.unindexed.delete(chatId);
      } catch {}
    }
    for (const chat of world.chats) {
      const latest = world.latestRun.get(chat.id);
      const mark: ChatMark = [
        world.running.get(chat.id)?.id ?? null,
        latest?.id ?? null,
        latest?.status ?? null,
        world.lifeRevisions.get(chat.id) ?? null,
        latest ? world.attempts(latest.id) : 0,
      ];
      const stored = f.chats.get(chat.id);
      if (changed(f.chats, chat.id, mark)) {
        const before = stored ? (JSON.parse(stored) as ChatMark) : null;
        const onlyAttempts = !!before && before.slice(0, 4).every((value, i) => value === mark[i]);
        if (this.primed)
          publishChatUpdate(this, chat, chatAudience(chat.id), { status: !onlyAttempts });
        if (before && before[2] !== mark[2] && mark[2] !== 'running') noteAttention(chat.id);
      }
    }

    for (const [chatId, targets] of cards) {
      if (changed(f.cards, chatId, targets)) {
        publish('cards.changed', { chatId }, chatAudience(chatId));
        noteAttention(chatId);
      }
    }
    if (attention)
      publish(
        'attention.changed',
        { accountContext: null },
        privacy ? [...attentionAudience] : null,
      );

    const active = new Map(world.jobs.map((job) => [job.id, job]));
    const jobIds = new Set([
      ...active.keys(),
      ...this.dirtyJobs,
      ...[...f.jobs.keys()].filter((id) => !active.has(id)),
    ]);
    for (const jobId of jobIds) {
      const job = active.get(jobId);
      if (job) {
        if (
          changed(f.jobs, jobId, [job.chatId, job.status, job.reason]) ||
          this.dirtyJobs.has(jobId)
        )
          publish('jobs.changed', { chatId: job.chatId, jobId }, chatAudience(job.chatId));
        continue;
      }
      const chatId = f.jobs.has(jobId)
        ? (JSON.parse(f.jobs.get(jobId)!) as JobMark)[0]
        : world.jobChat(jobId);
      f.jobs.delete(jobId);
      if (chatId) publish('jobs.changed', { chatId, jobId }, chatAudience(chatId));
    }
    this.dirtyJobs.clear();

    const leases = new Map(world.cloudJobs.map((job) => [job.id, job]));
    for (const jobId of new Set([...leases.keys(), ...f.cloudJobs.keys()])) {
      const job = leases.get(jobId);
      if (job) {
        if (
          changed(f.cloudJobs, jobId, [job.chatId, job.status, job.sandbox, job.still, job.inUse])
        )
          publish('jobs.changed', { chatId: job.chatId, jobId }, chatAudience(job.chatId));
        continue;
      }
      const chatId = (JSON.parse(f.cloudJobs.get(jobId)!) as CloudJobMark)[0];
      f.cloudJobs.delete(jobId);
      publish('jobs.changed', { chatId, jobId }, chatAudience(chatId));
    }

    for (const [botId, marks] of world.dreamMarks)
      if (changed(f.dreams, botId, marks))
        publish('dream.changed', { botId }, privacy ? privacy.botAudience(botId) : null);

    const workers = JSON.stringify(world.workers);
    if (workers !== f.workers) {
      f.workers = workers;
      publish('workers.changed', {});
    }

    for (const [key, value] of Object.entries(world.settings))
      if (changed(f.settings, key, value)) publish('settings.changed', { key });

    this.primed = true;
  }
  close(): void {
    this.closed = true;
    clearInterval(this.interval);
    if (this.scheduled) clearImmediate(this.scheduled);
    for (const view of this.views.values()) {
      clearTimeout(view.timer as NodeJS.Timeout | undefined);
      view.unsubscribe();
    }
    this.views.clear();
  }
}
