import type { DatabaseSync } from 'node:sqlite';
import type { BotActivity } from '../bots/index.ts';
import type { Apns } from './apns.ts';
import type { LiveActivityContent } from './apns-payloads.ts';

export const LIVE_ACTIVITY_SETTLE_MS = 5_000;
export const LIVE_ACTIVITY_STALE_MS = 15 * 60_000;
export const LIVE_ACTIVITY_REFRESH_MS = 10 * 60_000;
export const LIVE_ACTIVITY_LIMIT_MS = 8 * 3_600_000;
const DONE_VISIBLE_MS = 15_000;
const ATTENTION_VISIBLE_MS = 120_000;
const RETRY_LIMIT_MS = 60_000;

const WORKING = new Set<string>(['thinking', 'working', 'writing', 'waiting']);
const UNFINISHED = new Set<string | undefined>(['failed', 'interrupted', 'expired']);

export type LiveActivityRow = {
  activityId: string;
  token: string;
  account: string;
  sessionContext: string;
  environment: string;
  botId: string;
  chatId: string;
  startedAt: number;
  createdAt: number;
};
export type LiveActivityRegistration = Pick<
  LiveActivityRow,
  'activityId' | 'token' | 'environment' | 'botId' | 'chatId' | 'startedAt'
>;
export type LiveActivityWorld = {
  activity: ReadonlyMap<string, ReadonlyMap<string, BotActivity>>;
  running: { has(chatId: string): boolean };
  latestRun: { get(chatId: string): { status: string } | undefined };
};
type Progress = {
  finishedAt: number | null;
  sent: string;
  sentAt: number;
  failures: number;
  retryAt: number;
  sending: boolean;
};

export function liveActivityState(
  row: Pick<LiveActivityRow, 'account' | 'botId' | 'chatId'>,
  world: LiveActivityWorld,
): Pick<LiveActivityContent, 'phase' | 'statusText'> {
  const activity = world.activity.get(row.account)?.get(row.botId);
  if (activity?.chatId === row.chatId) {
    if (activity.state === 'needs-you')
      return { phase: 'needsYou', statusText: activity.label || 'Needs your input' };
    if (WORKING.has(activity.state))
      return { phase: 'working', statusText: activity.label || 'Working on your request' };
  }
  if (world.running.has(row.chatId))
    return { phase: 'working', statusText: 'Working on your request' };
  return UNFINISHED.has(world.latestRun.get(row.chatId)?.status)
    ? { phase: 'failed', statusText: 'Task did not finish' }
    : { phase: 'done', statusText: 'Reply ready' };
}

export class LiveActivities {
  declare db: DatabaseSync;
  declare apns: Pick<Apns, 'available' | 'sessionActive' | 'sendLiveActivity'>;
  declare now: () => number;
  declare log: (message: string) => void;
  declare rows: Map<string, LiveActivityRow>;
  declare progress: Map<string, Progress>;
  constructor({
    db,
    apns,
    now = Date.now,
    log = (message) => console.warn(message),
  }: {
    db: DatabaseSync;
    apns: Pick<Apns, 'available' | 'sessionActive' | 'sendLiveActivity'>;
    now?: () => number;
    log?: (message: string) => void;
  }) {
    this.db = db;
    this.apns = apns;
    this.now = now;
    this.log = log;
    this.progress = new Map();
    db.exec(`CREATE TABLE IF NOT EXISTS live_activities (
      activityId TEXT PRIMARY KEY, token TEXT NOT NULL, account TEXT NOT NULL,
      sessionContext TEXT NOT NULL,
      environment TEXT NOT NULL,
      botId TEXT NOT NULL, chatId TEXT NOT NULL, startedAt INTEGER NOT NULL,
      createdAt INTEGER NOT NULL);`);
    this.rows = new Map(
      (db.prepare('SELECT * FROM live_activities').all() as LiveActivityRow[]).map((row) => [
        row.activityId,
        row,
      ]),
    );
  }
  get active(): boolean {
    return this.rows.size > 0 && this.apns.available;
  }
  register(account: string, sessionContext: string, input: LiveActivityRegistration): boolean {
    const known = this.rows.get(input.activityId);
    if (known && known.account !== account) return false;
    const row: LiveActivityRow = {
      ...input,
      account,
      sessionContext,
      createdAt: known?.createdAt ?? this.now(),
    };
    this.db
      .prepare(`INSERT INTO live_activities
        (activityId,token,account,sessionContext,environment,botId,chatId,startedAt,createdAt)
        VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(activityId) DO UPDATE SET
        token=excluded.token, sessionContext=excluded.sessionContext,
        environment=excluded.environment`)
      .run(
        row.activityId,
        row.token,
        row.account,
        row.sessionContext,
        row.environment,
        row.botId,
        row.chatId,
        row.startedAt,
        row.createdAt,
      );
    this.rows.set(row.activityId, row);
    this.progress.delete(row.activityId);
    return true;
  }
  end(account: string, activityId: string): boolean {
    const row = this.rows.get(activityId);
    if (!row || row.account !== account) return false;
    this.forget(row);
    return true;
  }
  endSession(sessionContext: string): void {
    for (const row of this.rows.values())
      if (row.sessionContext === sessionContext) this.settle(this.dismiss(row));
  }
  observe(world: LiveActivityWorld): void {
    if (!this.active) return;
    for (const row of this.rows.values()) this.settle(this.follow(row, world));
  }
  private settle(work: Promise<void>): void {
    work.catch((error: unknown) =>
      this.log(
        `Live Activity push failed: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }
  private async follow(row: LiveActivityRow, world: LiveActivityWorld): Promise<void> {
    const now = this.now();
    if (now - row.createdAt >= LIVE_ACTIVITY_LIMIT_MS) return this.forget(row);
    const progress = this.progress.get(row.activityId) ?? {
      finishedAt: null,
      sent: '',
      sentAt: 0,
      failures: 0,
      retryAt: 0,
      sending: false,
    };
    this.progress.set(row.activityId, progress);
    const state = liveActivityState(row, world);
    const ended = state.phase !== 'working';
    if (!ended) progress.finishedAt = null;
    else progress.finishedAt ??= now;
    if (progress.sending || now < progress.retryAt) return;
    if (ended && now - progress.finishedAt! < LIVE_ACTIVITY_SETTLE_MS) return;
    const mark = JSON.stringify(state);
    if (!ended && mark === progress.sent && now - progress.sentAt < LIVE_ACTIVITY_REFRESH_MS)
      return;
    progress.sending = true;
    try {
      if (!(await this.apns.sessionActive?.(row.sessionContext, row.account)))
        return await this.dismiss(row);
      const outcome = await this.apns.sendLiveActivity(row, {
        ...state,
        startedAt: row.startedAt,
        ...(ended
          ? {
              dismissAt: now + (state.phase === 'done' ? DONE_VISIBLE_MS : ATTENTION_VISIBLE_MS),
            }
          : { staleAt: now + LIVE_ACTIVITY_STALE_MS }),
      });
      if (this.rows.get(row.activityId) !== row) return;
      if (outcome === 'dead' || (ended && outcome === 'sent')) return this.forget(row);
      if (outcome === 'sent') {
        progress.sent = mark;
        progress.sentAt = now;
        progress.failures = 0;
        return;
      }
      progress.failures += 1;
      progress.retryAt = now + Math.min(RETRY_LIMIT_MS, 1000 * 2 ** progress.failures);
    } finally {
      progress.sending = false;
    }
  }
  private async dismiss(row: LiveActivityRow): Promise<void> {
    this.forget(row);
    const content: LiveActivityContent = {
      phase: 'done',
      statusText: 'Signed out',
      startedAt: row.startedAt,
      dismissAt: this.now(),
    };
    await this.apns.sendLiveActivity(row, content);
  }
  private forget(row: LiveActivityRow): void {
    if (this.rows.get(row.activityId) !== row) return;
    this.rows.delete(row.activityId);
    this.progress.delete(row.activityId);
    this.db.prepare('DELETE FROM live_activities WHERE activityId=?').run(row.activityId);
  }
}
