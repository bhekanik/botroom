import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { Apns, apnsNotification } from '../../server/notifications/apns.ts';
import {
  describePolicyCardPayload,
  formatQuestionNotificationBody,
} from '../../server/notifications/push-messages.ts';
import { Devices } from '../../server/identity/devices.ts';
import { Presence } from '../../server/notifications/presence.ts';
import type { TestContext } from 'node:test';
import type { Notification, ProviderOptions } from '@parse/node-apn';
import type { DeviceRegistration } from '../../server/identity/index.ts';
import type { ApnsInput, ApnsOptions } from '../../server/notifications/index.ts';

type Compiled = Notification & { compile(): string; headers(): Record<string, unknown> };
type Payload = { aps: { badge?: number; category?: string; alert: { body: string } } };

const topic = 'xyz.planetaryescape.Botroom';
const input = {
  kind: 'input',
  botId: 'b1',
  botName: 'Butler',
  tag: 'chat-tag',
  url: '/b/b1/c/c1?card=approval-1',
  cardId: 'approval-1',
  asks: 1,
};
const registration = (n: number, extra: Partial<DeviceRegistration> = {}): DeviceRegistration => ({
  token: n.toString(16).padStart(64, '0'),
  platform: 'ios',
  environment: 'production',
  bundleId: topic,
  appBuild: '202611131009',
  ...extra,
});
function world(t: TestContext, options: Partial<ApnsOptions> = {}) {
  const db = new DatabaseSync(':memory:');
  const devices = new Devices({ db });
  const dir = mkdtempSync(join(tmpdir(), 'botroom-apns-'));
  const keyFile = join(dir, 'fixture.p8');
  writeFileSync(
    keyFile,
    generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }),
  );
  let now = Date.now();
  const sent: { token: string; notification: Notification; payload: Payload }[] = [],
    providers: { settings: ProviderOptions; closed: boolean }[] = [],
    logs: string[] = [],
    waits: number[] = [];
  const sender = new Apns({
    devices,
    config: { topic, keyFile, keyId: 'KEYID12345', teamId: 'TEAMID1234' },
    provider: (settings) => {
      const provider = {
        settings,
        closed: false,
        shutdown() {
          this.closed = true;
        },
        async send(notification: Notification, token: string) {
          sent.push({
            token,
            notification,
            payload: JSON.parse((notification as Compiled).compile()),
          });
          return { sent: [{ device: token }], failed: [] };
        },
      };
      providers.push(provider);
      return provider;
    },
    sessionActive: () => true,
    now: () => now,
    log: (line) => logs.push(line),
    sleep: (async (ms: number) => waits.push(ms)) as unknown as NonNullable<ApnsOptions['sleep']>,
    ...options,
  });
  t.after(() => {
    sender.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const add = (n = 1, account = 'owner', extra = {}) =>
    devices.register(account, `session-${n}`, registration(n, extra)).data.id;
  return {
    db,
    devices,
    sender,
    add,
    sent,
    providers,
    logs,
    waits,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test('payloads project explicit message previews, strip unknown fields, and set APNs headers', () => {
  const secret = 'UNMAPPED-RAW-SECRET';
  for (const kind of ['input', 'escalation', 'result', 'test']) {
    const n = apnsNotification(
      {
        ...input,
        kind,
        body: kind === 'test' ? undefined : '**Send** the invoice to Sam?',
        subtitle: kind === 'escalation' ? 'Weekend trip' : undefined,
        chatId: 'c1',
        expiresAt: kind === 'input' ? 1_600_000 : undefined,
        text: secret,
        card: secret,
        file: secret,
        toolArguments: secret,
      } as ApnsInput,
      { badge: 3, topic, now: 1_000_000 },
    ) as Compiled;
    const p = JSON.parse(n.compile());
    assert.equal(JSON.stringify(p).includes(secret), false);
    assert.deepEqual(
      Object.keys(p).sort(),
      [
        'aps',
        ...(kind !== 'test' ? ['body'] : []),
        'botId',
        'botName',
        'cardId',
        'chatId',
        ...(kind === 'input' ? ['expiresAt'] : []),
        'kind',
        'tag',
        'url',
        'v',
      ].sort(),
    );
    assert.equal(p.aps.badge, 3);
    assert.equal(p.aps['mutable-content'], 1);
    assert.equal(p.aps['content-available'], kind === 'test' ? undefined : 1);
    assert.equal(p.aps.sound, 'default');
    assert.match(p.aps['thread-id'], /^chat:[A-Za-z0-9_-]{22}$/);
    assert.equal(p.aps['filter-criteria'], 'bot:b1');
    assert.equal(p.aps['target-content-id'], 'chat:c1');
    assert.equal(
      p.aps.alert.body,
      kind === 'test' ? 'Notifications are on for this device.' : 'Send the invoice to Sam?',
    );
    if (kind === 'escalation') assert.equal(p.aps.alert.subtitle, 'Weekend trip');
    assert.equal(
      p.aps.category,
      kind === 'input' ? 'approval' : kind === 'escalation' || kind === 'result' ? 'reply' : 'open',
    );
    assert.equal(p.aps['interruption-level'], 'active');
    assert.equal(p.aps['relevance-score'], kind === 'test' ? 0.5 : 0.65);
    assert.deepEqual(n.headers(), {
      'apns-priority': 10,
      'apns-collapse-id': n.collapseId,
      'apns-expiration': kind === 'input' ? 1600 : 4600,
      'apns-topic': topic,
      'apns-push-type': 'alert',
    });
  }
  const fallback = JSON.parse((apnsNotification(input, { topic }) as Compiled).compile());
  assert.equal(fallback.aps.alert.body, 'Needs you');
  const grouped = JSON.parse(
    (
      apnsNotification({ ...input, asks: 200, body: 'Approve deployment?' }, { topic }) as Compiled
    ).compile(),
  );
  assert.equal(grouped.aps.alert.body, 'Approve deployment?');
  assert.equal(grouped.aps.alert.subtitle, '99 asks waiting');
  assert.equal(grouped.aps.category, 'open');
  assert.equal(
    JSON.parse(
      (apnsNotification({ ...input, cardId: 'policy-1' }, { topic }) as Compiled).compile(),
    ).aps.category,
    'policy',
  );
  assert.equal(
    JSON.parse(
      (apnsNotification({ ...input, cardId: 'setting-1' }, { topic }) as Compiled).compile(),
    ).aps.category,
    'setting',
  );
  const questionPush = JSON.parse(
    (
      apnsNotification(
        {
          ...input,
          cardId: 'intent-1',
          options: ['08:15', '09:30'],
          imageUrl: 'https://cdn.example/chart.png',
        },
        { topic },
      ) as Compiled
    ).compile(),
  );
  assert.equal(questionPush.aps.category, 'question');
  assert.deepEqual(questionPush.options, ['08:15', '09:30']);
  assert.equal(questionPush.imageUrl, 'https://cdn.example/chart.png');
  const passivePush = JSON.parse(
    (
      apnsNotification(
        { ...input, cardId: 'skill-1', priority: 'passive', body: 'New skill draft ready' },
        { topic },
      ) as Compiled
    ).compile(),
  );
  assert.equal(passivePush.aps['interruption-level'], 'passive');
  assert.equal(passivePush.aps['relevance-score'], 0.25);
  assert.equal(passivePush.aps.sound, undefined);
  const groupPush = JSON.parse(
    (
      apnsNotification(
        { ...input, kind: 'escalation', groupId: 'g1', chatId: 'c1', body: 'Confirm Friday' },
        { topic },
      ) as Compiled
    ).compile(),
  );
  assert.match(groupPush.aps['thread-id'], /^group:[A-Za-z0-9_-]{22}$/);
  assert.equal(groupPush.aps['target-content-id'], 'group:g1');
  assert.equal(groupPush.aps['content-available'], undefined);
  const badge = apnsNotification({ kind: 'badge', text: secret } as ApnsInput, {
    topic,
    badge: 0,
  }) as Compiled;
  assert.deepEqual(JSON.parse(badge.compile()), { aps: { badge: 0 } });
  assert.equal(badge.priority, 5);
  assert.equal(badge.collapseId, 'badge');

  const clear = apnsNotification(
    {
      kind: 'clear',
      clearedTags: ['chat-tag'],
      clearedCardIds: ['approval-1'],
      clearedChatIds: ['c1'],
    },
    { topic, badge: 0 },
  ) as Compiled;
  assert.deepEqual(JSON.parse(clear.compile()), {
    aps: { badge: 0, 'content-available': 1 },
    v: 1,
    kind: 'clear',
    clearedTags: ['chat-tag'],
    clearedCardIds: ['approval-1'],
    clearedChatIds: ['c1'],
  });
  assert.equal(clear.headers()['apns-push-type'], 'background');
  assert.equal(clear.headers()['apns-priority'], 5);
});

test('permanent APNs token failures prune only that registration', async (t) => {
  for (const failed of [
    { status: 410, response: { reason: 'Unregistered' } },
    { status: 400, response: { reason: 'BadDeviceToken' } },
    { status: 400, response: { reason: 'DeviceTokenNotForTopic' } },
  ]) {
    const w = world(t, {
      provider: () => ({ shutdown() {}, send: async () => ({ sent: [], failed: [failed] }) }),
    });
    w.add();
    w.add(2, 'other');
    assert.equal(await w.sender.announce('owner', input), false);
    assert.equal(w.devices.rows('owner').length, 0);
    assert.equal(w.devices.rows('other').length, 1);
  }
});

test('provider tokens renew inside Apple’s 20 to 60 minute bounds, a refused one is replaced once, and environments stay separate', async (t) => {
  const MIN = 60_000;
  const tokens: { production: boolean; made: number; open: boolean; revoked: boolean }[] = [];
  const refused: string[] = [],
    delivered: string[] = [];
  let at = 0,
    refuseAll = false;
  const w = world(t, {
    provider: (settings) => {
      const token = { production: settings.production!, made: at, open: true, revoked: refuseAll };
      const before = tokens.findLast((old) => old.production === token.production);
      assert.ok(!before || before.revoked || at - before.made >= 20 * MIN, 'renewed too early');
      tokens.push(token);
      return {
        shutdown() {
          token.open = false;
        },
        send: async (_notification, device) => {
          const reason =
            token.revoked || at - token.made >= 60 * MIN
              ? 'ExpiredProviderToken'
              : token.production !== device.endsWith('1')
                ? 'BadDeviceToken'
                : null;
          if (reason) {
            refused.push(reason);
            return { sent: [], failed: [{ status: 403, response: { reason } }] };
          }
          delivered.push(device.at(-1)!);
          return { sent: [{ device }], failed: [] };
        },
      };
    },
  });
  const advance = (ms: number) => {
    at += ms;
    w.advance(ms);
  };
  w.add();
  w.add(2, 'owner', { environment: 'sandbox', platform: 'macos' });
  for (let i = 0; i < 13; i++) {
    delivered.length = 0;
    assert.equal(await w.sender.announce('owner', input), true);
    assert.deepEqual(delivered.sort(), ['1', '2'], `${i * 15} minutes in`);
    advance(15 * MIN);
  }
  assert.deepEqual(refused, []);
  assert.equal(tokens.filter((token) => token.open).length, 2);

  for (const token of tokens) token.revoked = true;
  delivered.length = 0;
  assert.equal(await w.sender.announce('owner', input), true);
  assert.deepEqual(delivered.sort(), ['1', '2'], 'a refused credential is replaced');
  for (const token of tokens) token.revoked = true;
  refuseAll = true;
  assert.equal(await w.sender.announce('owner', input), false);
  assert.equal(w.sender.available, false, 'credentials Apple keeps refusing stop the sender');
  assert.equal(w.devices.rows('owner').length, 2);
});

test('mute, expired sessions, per-device rate and falling badges apply without leaking across accounts', async (t) => {
  let badge = 2,
    active = true;
  const w = world(t, { badgeFor: async () => badge, sessionActive: () => active });
  w.add();
  w.add(2, 'other');
  for (let n = 0; n < 7; n++) await w.sender.announce('owner', input);
  assert.equal(w.sent.length, 6);
  assert.equal(w.devices.list('owner').devices[0]!.lastSuccessAt !== null, true);
  w.advance(60_000);
  w.sender.muted = () => true;
  await w.sender.announce('owner', input);
  assert.equal(w.sent.length, 6);
  w.sender.muted = () => false;
  await w.sender.syncBadges();
  w.sent.length = 0;
  badge = 0;
  await w.sender.syncBadges();
  assert.equal(w.sent.length, 2);
  assert.deepEqual(w.sent[0]!.payload, { aps: { badge: 0 } });
  active = false;
  await w.sender.announce('owner', input);
  assert.equal(w.devices.rows('owner').length, 0);
});

test('an iPhone stream cannot swallow alerts and a background report cannot borrow another session’s stream', async (t) => {
  const presence = new Presence();
  const w = world(t, { activeMacs: (account: string) => presence.activeMacs(account) });
  w.add();
  const offPhone = presence.connected('owner', { mode: 'foreground', context: 'session-1' });
  await w.sender.announce('owner', input);
  assert.equal(w.sent.length, 1);
  presence.report('owner', 'mac-window', 'c1', 'mac-session');
  const offMac = presence.connected('owner', { mode: 'background', context: 'mac-session' });
  assert.equal(presence.present('owner', 'c1'), false);
  presence.report('owner', 'phone-window', 'c1', 'session-1');
  assert.equal(presence.present('owner', 'c1'), true);
  offPhone();
  assert.equal(presence.present('owner', 'c1'), false);
  offMac();
});

test('a view counts as watching for 60 seconds, and closing one stream twice leaves the other', () => {
  let at = 1_000_000;
  const presence = new Presence({ now: () => at });
  const first = presence.connected('owner');
  const second = presence.connected('owner');
  presence.report('owner', 'tab', 'c1');
  at += 59_999;
  assert.equal(presence.present('owner', 'c1'), true);
  at += 1;
  assert.equal(presence.present('owner', 'c1'), false);
  presence.report('owner', 'tab', 'c1');
  first();
  first();
  assert.equal(presence.present('owner', 'c1'), true);
  second();
  assert.equal(presence.present('owner', 'c1'), false);
});

test('a stale send cannot delete a token registered by a newer session', async (t) => {
  const w = world(t, {
    provider: () => ({
      shutdown() {},
      send: async () => {
        w.devices.register('owner', 'new-session', registration(1));
        return { sent: [], failed: [{ status: 410, response: { reason: 'Unregistered' } }] };
      },
    }),
  });
  w.add();
  await w.sender.announce('owner', input);
  assert.equal(w.devices.rows('owner')[0]!.sessionContext, 'new-session');
});

test('a sender without its access adapter does not prune registrations during startup', async (t) => {
  const w = world(t, { sessionActive: null });
  w.add();
  assert.equal(await w.sender.announce('owner', input), false);
  assert.equal(w.sent.length, 0);
  assert.equal(w.devices.rows('owner').length, 1);
});

test('an APNs success that cannot be recorded ends as a failed delivery and is not sent again (SM-107)', async (t) => {
  const w = world(t);
  w.add();
  w.db.exec(
    `CREATE TRIGGER no_success BEFORE UPDATE OF lastSuccessAt ON push_devices BEGIN SELECT RAISE(ABORT, 'disk full'); END;`,
  );
  assert.equal(await w.sender.announce('owner', input), false);
  assert.equal(
    w.sent.length,
    1,
    'Apple took it once; a failed write is not a reason to send it again',
  );
  assert.equal(w.devices.rows('owner').length, 1);
});

test('message formatters include concise choices and concrete tool summaries', () => {
  assert.equal(
    formatQuestionNotificationBody('Which train should I book?', ['08:15', '09:30']),
    'Which train should I book? (08:15 / 09:30)',
  );
  assert.equal(
    describePolicyCardPayload({
      kind: 'tool',
      tool: 'google_calendar_create_event',
      args: { summary: 'Dentist appointment' },
    }),
    'Calendar event: Dentist appointment',
  );
  assert.equal(
    describePolicyCardPayload({
      kind: 'tool',
      tool: 'github_create_issue',
      args: { repo: 'planetaryescape/botroom', title: 'Fix stale pushes' },
    }),
    'GitHub (planetaryescape/botroom): Fix stale pushes',
  );
});
