import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import apn from '@parse/node-apn';
import type { Notification, ProviderOptions } from '@parse/node-apn';
import { PUSH_DELIVERY_OUTCOMES } from './push.ts';
import type { PushDeliveryOutcome } from './push.ts';
import { apnsNotification, liveActivityNotification, voipNotification } from './apns-payloads.ts';
import type { ApnsInput, LiveActivityContent, VoipInput } from './apns-payloads.ts';

export { apnsNotification, voipNotification } from './apns-payloads.ts';
export type { ApnsInput, VoipInput } from './apns-payloads.ts';

const REFRESH_MS = 40 * 60_000;
const deadReasons = new Set<string | undefined>([
  'Unregistered',
  'BadDeviceToken',
  'DeviceTokenNotForTopic',
]);
const authReasons = new Set<string | undefined>(['ExpiredProviderToken', 'InvalidProviderToken']);

export type ApnsConfig = { keyId: string; teamId: string; keyFile: string; topic: string };
export type PushDeviceRow = {
  id: string;
  token: string;
  account: string;
  sessionContext: string;
  platform: string;
  environment: string;
  voipToken?: string | null;
};
export type VoipSendResult = {
  sentDeviceIds: string[];
  deadDeviceIds: string[];
  failedDeviceIds: string[];
};
export type PushDevices = {
  db: DatabaseSync;
  rows(account: string): PushDeviceRow[];
  voipRows?(account: string): (PushDeviceRow & { voipToken: string })[];
  clearVoipToken?(row: PushDeviceRow & { voipToken: string }): void;
  current(row: PushDeviceRow): boolean;
  prune(row: PushDeviceRow): void;
};
type ApnsFailure = {
  status?: number | string;
  error?: { message: string };
  response?: { reason?: string };
};
type ApnsResult = { sent?: unknown[]; failed?: ApnsFailure[] } | null | undefined;
export type ApnsProvider = {
  send(notification: Notification, token: string): Promise<ApnsResult>;
  shutdown(): void;
};
export type ApnsOptions = {
  devices: PushDevices;
  config?: ApnsConfig | null;
  provider?: (options: ProviderOptions) => ApnsProvider;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
  sessionActive?: ((sessionContext: string, account: string) => boolean | Promise<boolean>) | null;
  badgeFor?: (account: string) => number | Promise<number>;
  activeMacs?: (account: string) => ReadonlySet<string | null>;
  muted?: (account: string, botId: string) => boolean;
};

function apnsConfig(env = process.env): ApnsConfig | null {
  const keyId = env.BOTROOM_APNS_KEY_ID,
    teamId = env.BOTROOM_APNS_TEAM_ID;
  const keyFile = env.BOTROOM_APNS_KEY_FILE,
    topic = env.BOTROOM_APNS_TOPIC;
  return keyId && teamId && keyFile && topic ? { keyId, teamId, keyFile, topic } : null;
}

export class Apns {
  declare devices: PushDevices;
  declare config: ApnsConfig | null;
  declare makeProvider: (options: ProviderOptions) => ApnsProvider;
  declare now: () => number;
  declare sleep: (ms: number) => Promise<void>;
  declare log: (message: string) => void;
  declare sessionActive: NonNullable<ApnsOptions['sessionActive']> | null;
  declare badgeFor: (account: string) => number | Promise<number>;
  declare activeMacs: (account: string) => ReadonlySet<string | null>;
  declare muted: (account: string, botId: string) => boolean;
  declare providers: Map<string, { provider: ApnsProvider; at: number }>;
  declare recent: Map<string, number[]>;
  declare badges: Map<string, number>;
  declare disabled: boolean;
  constructor(
    {
      devices,
      config = apnsConfig(),
      provider = (options) => new apn.Provider(options),
      now = Date.now,
      sleep = delay,
      log = (message) => console.warn(message),
      sessionActive = null,
      badgeFor = async () => 0,
      activeMacs = () => new Set(),
      muted = () => false,
    }: ApnsOptions = {} as ApnsOptions,
  ) {
    this.devices = devices;
    this.config = config;
    this.makeProvider = provider;
    this.now = now;
    this.sleep = sleep;
    this.log = log;
    this.sessionActive = sessionActive;
    this.badgeFor = badgeFor;
    this.activeMacs = activeMacs;
    this.muted = muted;
    this.providers = new Map();
    this.recent = new Map();
    this.badges = new Map();
    this.disabled = false;
    if (!config)
      log(
        'APNs is off: configure BOTROOM_APNS_KEY_ID, BOTROOM_APNS_TEAM_ID, BOTROOM_APNS_KEY_FILE and BOTROOM_APNS_TOPIC.',
      );
  }
  get available() {
    return Boolean(this.config) && !this.disabled;
  }
  provider(environment: string): ApnsProvider {
    const old = this.providers.get(environment);
    if (old && this.now() - old.at < REFRESH_MS) return old.provider;
    old?.provider.shutdown();
    const provider = this.makeProvider({
      token: {
        key: readFileSync(this.config!.keyFile),
        keyId: this.config!.keyId,
        teamId: this.config!.teamId,
      },
      production: environment === 'production',
      connectionRetryLimit: 0,
      requestTimeout: 10_000,
    });
    this.providers.set(environment, { provider, at: this.now() });
    return provider;
  }
  close(): void {
    for (const { provider } of this.providers.values()) provider.shutdown();
    this.providers.clear();
  }
  async targets(account: string, alert = false): Promise<PushDeviceRow[]> {
    if (!this.sessionActive) return [];
    const rows = this.devices.rows(account),
      live: PushDeviceRow[] = [];
    for (const row of rows) {
      if (await this.sessionActive(row.sessionContext, account)) live.push(row);
      else this.devices.prune(row);
    }
    const nearby = alert ? this.activeMacs(account) : new Set();
    const macs = live.filter((row) => row.platform === 'macos' && nearby.has(row.sessionContext));
    return macs.length ? macs : live;
  }
  async announce(
    account: string,
    input: ApnsInput & { botId: string },
    options: { excludeDeviceIds?: ReadonlySet<string>; onlyDeviceIds?: ReadonlySet<string> } = {},
  ): Promise<boolean> {
    if (!this.available || this.muted(account, input.botId)) return false;
    const badge = await this.badgeFor(account);
    const all = await this.targets(account, !options.onlyDeviceIds);
    const rows = all.filter((row) => {
      if (options.excludeDeviceIds?.has(row.id)) return false;
      if (options.onlyDeviceIds && !options.onlyDeviceIds.has(row.id)) return false;
      return true;
    });
    if (!rows.length) return false;
    return (await Promise.all(rows.map((row) => this.deliver(row, input, badge)))).some(Boolean);
  }
  async voipTargets(account: string): Promise<(PushDeviceRow & { voipToken: string })[]> {
    if (!this.sessionActive || !this.available) return [];
    const candidates = this.devices.voipRows
      ? this.devices.voipRows(account)
      : (this.devices
          .rows(account)
          .filter((row) => row.platform === 'ios' && Boolean(row.voipToken))
          .slice(0, 3) as (PushDeviceRow & { voipToken: string })[]);
    const live: (PushDeviceRow & { voipToken: string })[] = [];
    for (const row of candidates) {
      if (await this.sessionActive(row.sessionContext, account)) live.push(row);
      else this.devices.prune(row);
    }
    return live;
  }
  async sendVoip(account: string, input: VoipInput): Promise<VoipSendResult> {
    const out: VoipSendResult = { sentDeviceIds: [], deadDeviceIds: [], failedDeviceIds: [] };
    if (!this.available) return out;
    const rows = await this.voipTargets(account);
    if (!rows.length) return out;
    const notification = voipNotification(input, { topic: this.config!.topic });
    await Promise.all(
      rows.map(async (row) => {
        const status = await this.deliverVoip(row, notification);
        if (status === 'sent') out.sentDeviceIds.push(row.id);
        else if (status === 'dead') out.deadDeviceIds.push(row.id);
        else out.failedDeviceIds.push(row.id);
      }),
    );
    return out;
  }
  async deliverVoip(
    row: PushDeviceRow & { voipToken: string },
    notification: Notification,
  ): Promise<'sent' | 'dead' | 'failed'> {
    if (!this.available || !this.sessionActive || !this.devices.current(row)) return 'failed';
    if (!(await this.sessionActive(row.sessionContext, row.account))) {
      this.devices.prune(row);
      return 'failed';
    }
    const outcome = await this.push(row.environment, row.voipToken, notification);
    if (outcome === 'sent') {
      try {
        this.devices.db
          .prepare('UPDATE push_devices SET lastSuccessAt=? WHERE id=? AND sessionContext=?')
          .run(this.now(), row.id, row.sessionContext);
      } catch {}
    } else if (outcome === 'dead') this.devices.clearVoipToken?.(row);
    return outcome;
  }
  async sendLiveActivity(
    target: { environment: string; token: string },
    content: LiveActivityContent,
  ): Promise<'sent' | 'dead' | 'failed'> {
    if (!this.available) return 'failed';
    return this.push(
      target.environment,
      target.token,
      liveActivityNotification(content, { topic: this.config!.topic, now: this.now() }),
    );
  }
  private async push(
    environment: string,
    token: string,
    notification: Notification,
  ): Promise<'sent' | 'dead' | 'failed'> {
    let authRetried = false;
    for (;;) {
      let result: ApnsResult;
      try {
        result = await this.provider(environment).send(notification, token);
      } catch {
        result = null;
      }
      if (result?.sent?.length) return 'sent';
      const failed: ApnsFailure = result?.failed?.[0] ?? { status: 0 };
      const status = Number(failed.status ?? 0);
      const reason =
        failed.response?.reason ??
        (authReasons.has(failed.error?.message) ? failed.error!.message : undefined);
      if (status === 410 || deadReasons.has(reason)) return 'dead';
      if (status === 403 && authReasons.has(reason)) {
        if (!authRetried) {
          authRetried = true;
          this.providers.get(environment)?.provider.shutdown();
          this.providers.delete(environment);
          continue;
        }
        this.disabled = true;
        this.close();
        this.log(
          'APNs stopped: Apple refused the provider credentials. Check the APNs configuration.',
        );
      }
      return 'failed';
    }
  }
  async syncBadges(): Promise<void> {
    if (!this.available) return;
    const accounts = this.devices.db.prepare('SELECT DISTINCT account FROM push_devices').all() as {
      account: string;
    }[];
    for (const { account } of accounts) {
      const badge = await this.badgeFor(account),
        before = this.badges.get(account);
      this.badges.set(account, badge);
      if (before !== undefined && badge >= before) continue;
      const rows = await this.targets(account);
      await Promise.all(rows.map((row) => this.deliver(row, { kind: 'badge' }, badge)));
    }
  }
  async clearNotifications(
    account: string,
    clear: { clearedTags?: string[]; clearedCardIds?: string[]; clearedChatIds?: string[] },
  ): Promise<boolean> {
    if (!this.available) return false;
    const hasAny =
      Boolean(clear.clearedTags?.length) ||
      Boolean(clear.clearedCardIds?.length) ||
      Boolean(clear.clearedChatIds?.length);
    if (!hasAny) return false;
    const badge = await this.badgeFor(account);
    this.badges.set(account, badge);
    const rows = await this.targets(account);
    if (!rows.length) return false;
    return (
      await Promise.all(rows.map((row) => this.deliver(row, { kind: 'clear', ...clear }, badge)))
    ).some(Boolean);
  }
  async test(account: string, id: string) {
    const row = (await this.targets(account)).find((row) => row.id === id);
    return {
      delivered: Boolean(
        row &&
        (await this.deliver(
          row,
          { kind: 'test', botId: '', botName: '', tag: 'test', url: '/' },
          await this.badgeFor(account),
        )),
      ),
    };
  }
  allow(id: string): boolean {
    const times = (this.recent.get(id) ?? []).filter((time) => this.now() - time < 60_000);
    if (times.length >= 6) return false;
    times.push(this.now());
    this.recent.set(id, times);
    return true;
  }
  async deliver(row: PushDeviceRow, input: ApnsInput, badge: number): Promise<boolean> {
    if (!this.available) return false;
    const backgroundControl = input.kind === 'clear' || input.kind === 'badge';
    if (!backgroundControl && !this.allow(row.id)) return this.settle(row, 'rate-limited');
    const notification = apnsNotification(input, {
      badge,
      topic: this.config!.topic,
      now: this.now(),
    });
    let authRetried = false;
    for (let retry = 0; retry <= 2; retry++) {
      if (!this.sessionActive || !this.devices.current(row)) return false;
      if (!(await this.sessionActive(row.sessionContext, row.account))) {
        this.devices.prune(row);
        return false;
      }
      let result: ApnsResult;
      try {
        result = await this.provider(row.environment).send(notification, row.token);
      } catch {
        result = null;
      }
      if (result?.sent?.length) return this.settle(row, 'sent');
      const failed: ApnsFailure = result?.failed?.[0] ?? { status: 0 };
      const status = Number(failed.status ?? 0);
      const reason =
        failed.response?.reason ??
        (authReasons.has(failed.error?.message) ? failed.error!.message : undefined);
      if (status === 410 || deadReasons.has(reason)) return this.settle(row, 'gone');
      if (status === 403 && authReasons.has(reason)) {
        if (!authRetried) {
          authRetried = true;
          this.providers.get(row.environment)?.provider.shutdown();
          this.providers.delete(row.environment);
          retry--;
          continue;
        }
        this.disabled = true;
        this.close();
        this.log(
          'APNs stopped: Apple refused the provider credentials. Check the APNs configuration.',
        );
        return this.settle(row, 'failed');
      }
      if (![0, 429, 500, 503].includes(status) || retry === 2) {
        this.log(`APNs delivery failed (status ${status}).`);
        return this.settle(row, 'failed');
      }
      await this.sleep(retry === 0 ? 1000 : 4000);
    }
    return false;
  }

  settle(row: PushDeviceRow, outcome: PushDeliveryOutcome): boolean {
    const { delivered, row: change } = PUSH_DELIVERY_OUTCOMES[outcome];
    try {
      if (change === 'record-success')
        this.devices.db
          .prepare('UPDATE push_devices SET lastSuccessAt=? WHERE id=? AND sessionContext=?')
          .run(this.now(), row.id, row.sessionContext);
      else if (change === 'delete') this.devices.prune(row);
    } catch (error) {
      if (outcome === 'sent') return false;
      throw error;
    }
    return delivered;
  }
}
