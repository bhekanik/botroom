import type { DatabaseSync } from 'node:sqlite';
import { sendNotification } from 'web-push';
import type { PushSubscription, RequestOptions, SendResult, VapidKeys } from 'web-push';
import { WORKSPACE_OWNER } from '../access/index.ts';
import type { Store } from '../store/index.ts';
import type { Apns, ApnsInput } from './apns.ts';
import type { Calls } from './calls.ts';
import { finishWithCall } from './push-call.ts';
import type { AttentionItem } from './attention.ts';
import type { EventBus } from './events.ts';
import type { Presence } from './presence.ts';
import {
  accountPushEntry,
  armExpiryTimer,
  clearStalePushes,
  initActivePushTable,
  recordDeliveredItem,
  recordDeliveredResult,
} from './push-lifecycle.ts';
import { itemKey, resultPayload } from './push-payloads.ts';
import type { PushPayload } from './push-payloads.ts';
import {
  PUSH_HOSTS,
  PushError,
  migratePushSubscriptions,
  removeExpiredLegacy,
  saveSubscription,
} from './push-subscriptions.ts';
import type {
  PushDeviceView,
  PushSubscriptionInput,
  PushSubscriptionRow,
} from './push-subscriptions.ts';
import { deriveVapidDataKey, initVapidTable, loadOrCreateVapid } from './push-vapid.ts';

export { escalationPayload, itemKey, needsYouPayload, resultPayload } from './push-payloads.ts';
export type { PushPayload } from './push-payloads.ts';
export { PushError } from './push-subscriptions.ts';
export type {
  PushDeviceView,
  PushSubscriptionInput,
  PushSubscriptionRow,
} from './push-subscriptions.ts';

const TTL_SECONDS = 3600;
const RATE = { max: 6, windowMs: 60_000 };
const SENT_KEEP_MS = 30 * 24 * 3600_000;

type PushFailure = { statusCode?: unknown } | null | undefined;
type SendPush = (
  subscription: PushSubscription,
  payload: string,
  options: RequestOptions,
) => Promise<SendResult | void>;
type VisibleItems = (items: AttentionItem[], account: string) => AttentionItem[];
type SessionActive = (sessionContext: string, account: string) => boolean | Promise<boolean>;
export type PushOptions = {
  db: DatabaseSync;
  secret?: unknown;
  store: Pick<Store, 'chat' | 'bots'>;
  privacy?: { canSeeChat(account: string, chatId: string): boolean } | null;
  attention: { pending(): AttentionItem[] };
  bus: EventBus;
  presence?: Pick<Presence, 'present'> | null;
  apns?: Apns | null;
  calls?: Calls | null;
  muted?: (account: string, botId: string) => boolean;
  send?: SendPush;
  now?: () => number;
  hosts?: string[];
  subject?: string;
  visibleItems?: VisibleItems | null;
  sessionActive?: SessionActive | null;
  hasUnreadReplies?: ((account: string, chatId: string) => boolean) | null;
};

export const PUSH_DELIVERY_OUTCOMES = Object.freeze({
  sent: Object.freeze({ delivered: true, row: 'record-success' }),
  'rate-limited': Object.freeze({ delivered: false, row: 'keep' }),
  gone: Object.freeze({ delivered: false, row: 'delete' }),
  failed: Object.freeze({ delivered: false, row: 'keep' }),
});
export type PushDeliveryOutcome = keyof typeof PUSH_DELIVERY_OUTCOMES;
const pushFailureOutcome = (error: PushFailure) =>
  error?.statusCode === 404 || error?.statusCode === 410 ? 'gone' : 'failed';

export class Push {
  declare visibleItems: VisibleItems;
  declare db: DatabaseSync;
  declare store: PushOptions['store'];
  declare privacy: NonNullable<PushOptions['privacy']> | null;
  declare attention: PushOptions['attention'];
  declare bus: EventBus;
  declare presence: Pick<Presence, 'present'> | null;
  declare apns: Apns | null;
  declare calls: Calls | null;
  declare muted: (account: string, botId: string) => boolean;
  declare send: SendPush;
  declare now: () => number;
  declare hosts: string[];
  declare subject: string;
  declare sessionActive: SessionActive | null;
  declare hasUnreadReplies: ((account: string, chatId: string) => boolean) | null;
  declare dataKey: Buffer | null;
  declare recent: Map<string, number[]>;
  declare scheduled: NodeJS.Immediate | null;
  declare expiryTimer: ReturnType<typeof setTimeout> | null;
  declare off: (() => void) | null;
  declare closed: boolean;
  constructor(
    {
      db,
      secret,
      store,
      privacy = null,
      attention,
      bus,
      presence = null,
      apns = null,
      calls = null,
      muted = () => false,
      send = (s, p, o) => sendNotification(s, p, o),
      now = Date.now,
      hosts = [],
      subject = '',
      visibleItems = null,
      sessionActive = null,
      hasUnreadReplies = null,
    }: PushOptions = {} as PushOptions,
  ) {
    this.visibleItems =
      visibleItems ??
      ((items, account) =>
        items.filter((item) =>
          privacy ? privacy.canSeeChat(account, item.chatId) : account === WORKSPACE_OWNER,
        ));
    this.db = db;
    this.store = store;
    this.privacy = privacy;
    this.attention = attention;
    this.bus = bus;
    this.presence = presence;
    this.apns = apns;
    this.calls = calls;
    this.muted = muted;
    this.send = send;
    this.now = now;
    this.hosts = [...PUSH_HOSTS, ...hosts];
    this.sessionActive = sessionActive;
    this.hasUnreadReplies = hasUnreadReplies;
    this.subject = subject.startsWith('https:') ? subject : 'mailto:botroom@example.invalid';
    this.dataKey = deriveVapidDataKey(secret);
    this.recent = new Map();
    this.scheduled = null;
    this.expiryTimer = null;
    this.off = null;
    this.closed = false;
    migratePushSubscriptions(db, now());
    initActivePushTable(db);
    initVapidTable(db);
  }

  get available() {
    return this.dataKey !== null;
  }

  vapid(): VapidKeys {
    return loadOrCreateVapid(this.db, this.dataKey, this.now);
  }
  publicKey() {
    return this.vapid().publicKey;
  }

  subscribe(account: string, sessionContext: string, input: PushSubscriptionInput, userAgent = '') {
    return saveSubscription(this.db, this.hosts, this.now(), {
      account,
      sessionContext,
      input,
      userAgent,
    });
  }
  unsubscribe(account: string, endpoint: string) {
    if (typeof endpoint !== 'string') throw new PushError('Say which subscription to remove.');
    this.db
      .prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND account=?')
      .run(endpoint, account);
    return { subscribed: false };
  }
  endSession(sessionContext: string) {
    this.db.prepare('DELETE FROM push_subscriptions WHERE sessionContext=?').run(sessionContext);
  }
  sessionContexts(account: string): string[] {
    return (
      this.db
        .prepare(
          'SELECT DISTINCT sessionContext FROM push_subscriptions WHERE account=? AND sessionContext IS NOT NULL',
        )
        .all(account) as { sessionContext: string }[]
    ).map((row) => row.sessionContext);
  }
  devices(account: string): PushDeviceView[] {
    return this.db
      .prepare(
        'SELECT endpoint,label,created,lastSuccess FROM push_subscriptions WHERE account=? ORDER BY created',
      )
      .all(account) as PushDeviceView[];
  }
  async test(account: string, endpoint: string) {
    removeExpiredLegacy(this.db, this.now());
    const row = this.db
      .prepare('SELECT * FROM push_subscriptions WHERE endpoint=? AND account=?')
      .get(endpoint, account) as PushSubscriptionRow | undefined;
    if (!row)
      throw new PushError('This device isn’t set up for notifications. Turn them on again.', 404);
    return {
      delivered: await this.deliver(row, {
        v: 1,
        kind: 'test',
        botName: '',
        url: '/',
        tag: 'test',
      }),
    };
  }

  start(): void {
    this.db.prepare('DELETE FROM push_sent WHERE created<?').run(this.now() - SENT_KEEP_MS);
    removeExpiredLegacy(this.db, this.now());
    for (const item of this.items())
      this.db
        .prepare('INSERT OR IGNORE INTO push_sent VALUES (?,?)')
        .run(itemKey(item), this.now());
    this.off = this.bus.subscribe(
      undefined,
      (event) => ['cards.changed', 'attention.changed', 'group.updated'].includes(event.type),
      () => this.schedule(),
      { internal: true },
    );
    this.scheduleExpiry();
  }
  close(): void {
    this.closed = true;
    this.off?.();
    this.apns?.close();
    if (this.scheduled) clearImmediate(this.scheduled);
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
  }
  scheduleExpiry(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = this.closed
      ? null
      : armExpiryTimer(this.db, this.now(), () => {
          this.expiryTimer = null;
          this.schedule();
        });
  }
  schedule(): void {
    if (this.closed || this.scheduled) return;
    this.scheduled = setImmediate(() => {
      this.scheduled = null;
      this.scan().catch(() => {});
    });
  }
  items(): AttentionItem[] {
    return this.attention
      .pending()
      .filter((item) => item.kind === 'input' || item.kind === 'escalation');
  }

  async scan(): Promise<void> {
    removeExpiredLegacy(this.db, this.now());
    const items = this.items();
    await clearStalePushes(this.db, this.apns, {
      now: this.now(),
      items,
      visibleItems: this.visibleItems,
      hasUnreadReplies: this.hasUnreadReplies,
    });
    try {
      await this.apns?.syncBadges();
    } catch {}
    const fresh = items.filter(
      (item) =>
        this.db
          .prepare('INSERT OR IGNORE INTO push_sent VALUES (?,?)')
          .run(itemKey(item), this.now()).changes === 1,
    );
    for (const chatId of new Set(fresh.map((item) => item.chatId))) {
      try {
        await this.announce(
          chatId,
          fresh.filter((item) => item.chatId === chatId),
          items.filter((item) => item.chatId === chatId),
        );
      } catch {}
    }
    this.scheduleExpiry();
  }

  async announce(chatId: string, fresh: AttentionItem[], waiting: AttentionItem[]): Promise<void> {
    let chat;
    try {
      chat = this.store.chat(chatId);
    } catch {
      return;
    }
    const bot = this.store.bots().find((row) => row.id === chat.botId);
    if (!bot) return;
    const payloads = new Map<string, { payload: PushPayload; item: AttentionItem } | null>();
    const payloadFor = (account: string) => {
      if (this.muted(account, bot.id)) return null;
      if (!payloads.has(account)) {
        payloads.set(
          account,
          accountPushEntry(bot, chatId, fresh, waiting, this.visibleItems, account),
        );
      }
      return payloads.get(account);
    };
    const rows = (
      this.db.prepare('SELECT * FROM push_subscriptions').all() as PushSubscriptionRow[]
    ).filter((row) => payloadFor(row.account));
    const accounts = this.apns?.available
      ? (this.db.prepare('SELECT DISTINCT account FROM push_devices').all() as {
          account: string;
        }[])
      : [];
    await Promise.all([
      ...rows.map(async (row) => {
        const entry = payloadFor(row.account)!;
        const ok = await this.deliver(row, entry.payload);
        if (ok) recordDeliveredItem(this.db, row.account, chatId, entry, this.now());
        return ok;
      }),
      ...accounts.map(async ({ account }) => {
        const entry = payloadFor(account);
        if (!entry) return false;
        const { payload } = entry;
        const target =
          payload.cardId ??
          new URL(payload.url, 'https://botroom.invalid').searchParams.get('card');
        const apnsInput: ApnsInput & { botId: string } = {
          ...payload,
          kind: payload.kind === 'escalation' ? 'escalation' : 'input',
          botId: bot.id,
          cardId: target,
        };
        const ok = await this.apns!.announce(account, apnsInput);
        if (ok) recordDeliveredItem(this.db, account, chatId, entry, this.now());
        return ok;
      }),
    ]);
  }

  async finished({
    chatId,
    rootRunId,
    account,
    target = null,
    body,
    entryId = null,
    imageUrl = null,
  }: {
    chatId: string;
    rootRunId: string;
    account: string;
    target?: string | null;
    body?: string;
    entryId?: string | null;
    imageUrl?: string | null;
  }): Promise<boolean> {
    try {
      if (
        (!this.available && !this.apns?.available) ||
        !this.presence ||
        this.presence.present(account, chatId)
      )
        return false;
      const chat = this.store.chat(chatId);
      const bot = this.store.bots().find((row) => row.id === chat.botId);
      removeExpiredLegacy(this.db, this.now());
      const rows = this.db
        .prepare('SELECT * FROM push_subscriptions WHERE account=?')
        .all(account) as PushSubscriptionRow[];
      if (
        !bot ||
        this.muted(account, bot.id) ||
        (!rows.length && !this.apns?.devices.rows(account).length)
      )
        return false;
      if (
        this.db
          .prepare('INSERT OR IGNORE INTO push_sent VALUES (?,?)')
          .run(`result:${rootRunId}`, this.now()).changes !== 1
      )
        return false;
      const payload = resultPayload({
        botName: bot.name,
        botId: bot.id,
        chatId,
        target,
        body,
        entryId,
        imageUrl,
        timestamp: this.now(),
      });
      const apnsInput: ApnsInput & { botId: string } = { ...payload, botId: bot.id };
      const delivered = (
        await Promise.all([
          ...rows.map((row) => this.deliver(row, payload)),
          finishWithCall(this.apns, this.calls, {
            account,
            botId: bot.id,
            botName: bot.name,
            chatId,
            rootRunId,
            apnsInput,
          }),
        ])
      ).some(Boolean);
      if (delivered) {
        recordDeliveredResult(this.db, account, chatId, rootRunId, payload, this.now());
      }
      return delivered;
    } catch {
      return false;
    }
  }

  async signedIn(row: PushSubscriptionRow): Promise<boolean> {
    if (row.sessionContext === null) return true;
    if (!this.sessionActive) return false;
    if (await this.sessionActive(row.sessionContext, row.account)) return true;
    this.db
      .prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND account=? AND sessionContext=?')
      .run(row.endpoint, row.account, row.sessionContext);
    return false;
  }

  async deliver(row: PushSubscriptionRow, payload: PushPayload): Promise<boolean> {
    if (!(await this.signedIn(row))) return false;
    if (!this.allow(row.endpoint)) return this.settle(row, 'rate-limited');
    try {
      const { publicKey, privateKey } = this.vapid();
      await this.send(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        JSON.stringify(payload),
        {
          vapidDetails: { subject: this.subject, publicKey, privateKey },
          TTL: TTL_SECONDS,
          urgency: 'high',
          topic: payload.tag,
          timeout: 10_000,
        },
      );
    } catch (error) {
      return this.settle(row, pushFailureOutcome(error as PushFailure));
    }
    return this.settle(row, 'sent');
  }

  settle(row: PushSubscriptionRow, outcome: PushDeliveryOutcome): boolean {
    const { delivered, row: change } = PUSH_DELIVERY_OUTCOMES[outcome];
    try {
      if (change === 'record-success')
        this.db
          .prepare('UPDATE push_subscriptions SET lastSuccess=? WHERE endpoint=?')
          .run(this.now(), row.endpoint);
      else if (change === 'delete')
        this.db
          .prepare(
            'DELETE FROM push_subscriptions WHERE endpoint=? AND account=? AND p256dh=? AND auth=?',
          )
          .run(row.endpoint, row.account, row.p256dh, row.auth);
    } catch (error) {
      if (outcome === 'sent') return false;
      throw error;
    }
    return delivered;
  }

  allow(endpoint: string): boolean {
    const now = this.now();
    const times = (this.recent.get(endpoint) ?? []).filter((time) => now - time < RATE.windowMs);
    if (times.length >= RATE.max) {
      this.recent.set(endpoint, times);
      return false;
    }
    times.push(now);
    this.recent.set(endpoint, times);
    return true;
  }
}
