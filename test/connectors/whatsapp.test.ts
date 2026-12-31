import { toolMark } from '../../server/connectors/index.ts';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import {
  chunkWhatsAppText,
  formatWhatsAppMessage,
  jidToPhone,
  normalizeWhatsAppPhone,
  resolveBotAddressing,
  toWhatsAppJid,
} from '../../server/connectors/whatsapp/phone.ts';
import { createEncryptedWhatsAppAuthState } from '../../server/connectors/whatsapp/auth-store.ts';
import { WhatsAppStore } from '../../server/connectors/whatsapp/store.ts';
import { WhatsAppService } from '../../server/connectors/whatsapp/service.ts';
import type {
  WhatsAppOwnerInboundEvent,
  WhatsAppTransport,
  WhatsAppTransportConnectOptions,
  WhatsAppTransportHandlers,
} from '../../server/connectors/whatsapp/types.ts';
import type { NativeAdmission } from '../../server/conversation/index.ts';
import { wireWhatsAppInbound } from '../../server/runtime/wire/whatsapp-inbound.ts';
import { routeWhatsAppBot } from '../../server/runtime/wire/whatsapp-routing.ts';

function admission(chatId: string, requestId: string, runId: string): NativeAdmission {
  return {
    kind: 'run',
    inputKind: 'botroom.input',
    originalRequestId: requestId,
    chatId,
    requestId,
    runId,
    rootRunId: runId,
    deadline: 0,
    requester: 'owner',
  };
}
import { deriveDataKey } from '../../server/vault/index.ts';
import {
  HEARTBEAT_OWN_ACCOUNT_WRITES,
  OWN_ACCOUNT_WRITES,
  TOOL_SINKS,
  codeModeCallable,
  hasInteractiveApproval,
  initiativeAllows,
  toolEffect,
} from '../../server/policy/index.ts';
import { until } from './fixtures/whatsapp-desk.ts';

type SentRecord = { jid: string; text: string };

function createFakeTransport() {
  const connects: Array<{
    account: string;
    pairingPhoneDigits: string | null;
    handlers: WhatsAppTransportHandlers;
    saveCreds: () => Promise<void>;
    loggedOut: boolean;
    closed: boolean;
  }> = [];
  const sent: SentRecord[] = [];
  const presences: Array<{ jid: string; state: 'composing' | 'paused' }> = [];
  const reads: Array<{ jid: string; id: string }> = [];
  let seq = 0;

  const transport: WhatsAppTransport = {
    async connect(options: WhatsAppTransportConnectOptions) {
      const record = {
        account: options.account,
        pairingPhoneDigits: options.pairingPhoneDigits ?? null,
        handlers: options.handlers,
        saveCreds: options.saveCreds,
        loggedOut: false,
        closed: false,
      };
      connects.push(record);
      return {
        async sendText(jid: string, text: string) {
          sent.push({ jid, text });
          seq += 1;
          return `wa-msg-${seq}`;
        },
        async sendPresence(jid: string, state: 'composing' | 'paused') {
          presences.push({ jid, state });
        },
        async markRead(jid: string, id: string) {
          reads.push({ jid, id });
        },
        async logout() {
          record.loggedOut = true;
        },
        async close() {
          record.closed = true;
        },
      };
    },
  };

  return { transport, connects, sent, presences, reads };
}

describe('WhatsApp phone utilities and formatting', () => {
  it('normalises international numbers and rejects emergency or invalid inputs', () => {
    assert.equal(normalizeWhatsAppPhone('+44 7700 900123'), '+447700900123');
    assert.equal(normalizeWhatsAppPhone('0044 (7700) 900-123'), '+447700900123');
    assert.equal(normalizeWhatsAppPhone('+1-202-555-0143'), '+12025550143');
    assert.equal(toWhatsAppJid('+447700900123'), '447700900123@s.whatsapp.net');
    assert.equal(jidToPhone('447700900456:12@s.whatsapp.net'), '+447700900456');
    assert.equal(jidToPhone('invalid'), null);
    assert.throws(() => normalizeWhatsAppPhone('999'), /emergency/i);
    assert.throws(() => normalizeWhatsAppPhone('911'), /emergency/i);
    assert.throws(() => normalizeWhatsAppPhone('07700900123'), /international format/i);
  });

  it('adds bot name prefix and Botroom chat link once, and chunks long text cleanly', () => {
    const formatted = formatWhatsAppMessage('Dinner is ready at 7pm.', {
      botName: 'Chef',
      chatUrl: 'https://botroom.example/b/bot-1',
    });
    assert.equal(
      formatted,
      '[Chef]\nDinner is ready at 7pm.\n\nOpen Chef in Botroom: https://botroom.example/b/bot-1',
    );
    assert.equal(
      formatWhatsAppMessage(formatted, {
        botName: 'Chef',
        chatUrl: 'https://botroom.example/b/bot-1',
      }),
      formatted,
    );
    const longBody = `${'Alpha '.repeat(800)}\n\n${'Beta '.repeat(800)}`;
    const chunks = chunkWhatsAppText(longBody, 4000);
    assert.ok(chunks.length >= 2);
    for (const chunk of chunks) assert.ok(chunk.length <= 4000);
  });
});

describe('WhatsApp encrypted SQLite auth state', () => {
  it('encrypts credentials and Signal keys at rest and fails closed on wrong key', async () => {
    const db = new DatabaseSync(':memory:');
    new WhatsAppStore(db);
    const keyA = deriveDataKey('secret-value-for-test-whatsapp-a');
    const keyB = deriveDataKey('secret-value-for-test-whatsapp-b');

    const bundle = createEncryptedWhatsAppAuthState({
      db,
      dataKey: keyA,
      account: 'owner',
    });
    bundle.state.creds.me = { id: '447700900456:1@s.whatsapp.net', name: 'Bot' };
    await bundle.saveCreds();
    await bundle.state.keys.set({
      session: { 'peer-1': new Uint8Array([1, 2, 3, 4]) },
      'lid-mapping': { '12345': '447700900123' },
    });

    const rawRows = db
      .prepare('SELECT key, ciphertext FROM whatsapp_auth_state WHERE account=?')
      .all('owner') as Array<{ key: string; ciphertext: Uint8Array }>;
    assert.equal(rawRows.length, 3);
    for (const row of rawRows) {
      assert.ok(!Buffer.from(row.ciphertext).toString('utf8').includes('447700900456'));
    }

    const reloaded = createEncryptedWhatsAppAuthState({
      db,
      dataKey: keyA,
      account: 'owner',
    });
    assert.equal(reloaded.state.creds.me?.id, '447700900456:1@s.whatsapp.net');
    const loadedKeys = await reloaded.state.keys.get('session', ['peer-1']);
    assert.deepEqual([...loadedKeys['peer-1']!], [1, 2, 3, 4]);
    const listedIds: string[] = [];
    for await (const id of reloaded.state.keys.listIds!('lid-mapping')) listedIds.push(id);
    assert.deepEqual(listedIds, ['12345']);

    assert.throws(
      () => createEncryptedWhatsAppAuthState({ db, dataKey: keyB, account: 'owner' }),
      /cannot be read/i,
    );
  });
});

describe('WhatsAppService lifecycle and isolation', () => {
  it('pairs via QR, isolates accounts, sends attributed messages, and enforces rate limit', async () => {
    const db = new DatabaseSync(':memory:');
    const fake = createFakeTransport();
    const events: string[] = [];
    let clock = 1_700_000_000_000;
    const service = new WhatsAppService({
      db,
      secret: 'secret-value-for-test-whatsapp-service',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
      now: () => clock,
      onChange: (account) => events.push(account),
    });

    const pairing = await service.startPairing('owner', { ownerPhone: '+44 7700 900123' });
    assert.equal(pairing.status, 'pairing');
    assert.equal(pairing.ownerPhone, '+447700900123');
    assert.equal(fake.connects.length, 1);

    fake.connects[0]!.handlers.onQr('qr-payload-1');
    assert.equal(service.view('owner').qr, 'qr-payload-1');
    assert.equal(service.view('account:2').status, 'disconnected');

    await fake.connects[0]!.saveCreds();
    fake.connects[0]!.handlers.onOpen({
      botJid: '447700900456:2@s.whatsapp.net',
      botPhone: '+447700900456',
    });
    const connected = service.view('owner');
    assert.equal(connected.connected, true);
    assert.equal(connected.botPhone, '+447700900456');
    assert.equal(connected.qr, null);
    assert.ok(events.includes('owner'));

    const receipt = await service.sendToOwner('owner', {
      message: 'Your flight check-in is open.',
      botId: 'bot-pa',
      botName: 'PA',
      chatId: 'chat-1',
      chatUrl: 'https://botroom.example/b/bot-pa',
    });
    assert.equal(receipt.status, 'sent');
    assert.equal(receipt.to, '+447700900123');
    assert.equal(receipt.from, '+447700900456');
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0]!.jid, '447700900123@s.whatsapp.net');
    assert.match(fake.sent[0]!.text, /^\[PA\]\nYour flight check-in is open\./);
    assert.match(fake.sent[0]!.text, /https:\/\/botroom\.example\/b\/bot-pa/);

    const storedMsg = db
      .prepare('SELECT account, botId, chatId, waMessageId, direction FROM whatsapp_messages')
      .get() as {
      account: string;
      botId: string;
      chatId: string;
      waMessageId: string;
      direction: string;
    };
    assert.equal(storedMsg.botId, 'bot-pa');
    assert.equal(storedMsg.chatId, 'chat-1');
    assert.equal(storedMsg.waMessageId, 'wa-msg-1');

    const updated = service.updateOwnerPhone('owner', { ownerPhone: '+447700900999' });
    assert.equal(updated.ownerPhone, '+447700900999');
    assert.throws(
      () => service.updateOwnerPhone('owner', { ownerPhone: '+447700900456' }),
      /differ from the linked bot number/i,
    );

    for (let i = 0; i < 5; i++) {
      await service.sendTest('owner');
    }
    await assert.rejects(() => service.sendTest('owner'), /rate limit reached/i);

    clock += 61_000;
    const afterWindow = await service.sendTest('owner');
    assert.equal(afterWindow.to, '+447700900999');

    await service.disconnect('owner', { logout: true });
    assert.equal(fake.connects[0]!.loggedOut, true);
    assert.equal(service.view('owner').status, 'disconnected');
    assert.equal(service.store.hasAuthCreds('owner'), false);

    await service.close();
  });

  it('supports pairing code mode, handles restart 515, version 405, and logged_out', async () => {
    const db = new DatabaseSync(':memory:');
    const fake = createFakeTransport();
    const service = new WhatsAppService({
      db,
      secret: 'secret-value-for-test-whatsapp-codes',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
    });

    await assert.rejects(
      () =>
        service.startPairing('owner', {
          ownerPhone: '+447700900123',
          mode: 'code',
          botPhone: '+447700900123',
        }),
      /dedicated bot number/i,
    );

    await service.startPairing('owner', {
      ownerPhone: '+447700900123',
      mode: 'code',
      botPhone: '+447700900456',
    });
    assert.equal(fake.connects[0]!.pairingPhoneDigits, '447700900456');
    fake.connects[0]!.handlers.onPairingCode('ABCD1234');
    assert.equal(service.view('owner').pairingCode, 'ABCD1234');

    await fake.connects[0]!.saveCreds();
    fake.connects[0]!.handlers.onClose({
      kind: 'restart_required',
      statusCode: 515,
      reason: 'Stream Errored (restart required)',
    });
    await until(() => fake.connects.length > 1);
    assert.equal(fake.connects.length, 2);

    fake.connects[1]!.handlers.onOpen({
      botJid: '447700900456:3@s.whatsapp.net',
      botPhone: '+447700900456',
    });
    assert.equal(service.view('owner').connected, true);

    fake.connects[1]!.handlers.onClose({
      kind: 'version_outdated',
      statusCode: 405,
      reason: 'Connection Failure',
    });
    assert.equal(service.view('owner').status, 'reconnecting');
    assert.equal(service.store.hasAuthCreds('owner'), true);

    fake.connects[1]!.handlers.onClose({
      kind: 'logged_out',
      statusCode: 401,
      reason: 'Logged out',
    });
    assert.equal(service.view('owner').status, 'logged_out');
    assert.equal(service.store.hasAuthCreds('owner'), false);

    await service.close();
  });

  it('ends an unfinished pairing instead of logging in with unregistered keys, and logs why', async () => {
    const db = new DatabaseSync(':memory:');
    const fake = createFakeTransport();
    const logs: string[] = [];
    const service = new WhatsAppService({
      db,
      secret: 'secret-value-for-test-whatsapp-codes',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
      onLog: (message) => logs.push(message),
    });
    await service.startPairing('owner', {
      ownerPhone: '+447700900123',
      mode: 'code',
      botPhone: '+447700900456',
    });
    fake.connects[0]!.handlers.onPairingCode('ABCD1234');
    await fake.connects[0]!.saveCreds();
    assert.equal(service.store.hasAuthCreds('owner'), true);
    fake.connects[0]!.handlers.onLog?.('pairing code accepted by WhatsApp');
    fake.connects[0]!.handlers.onClose({
      kind: 'transient',
      statusCode: 408,
      reason: 'QR refs attempts ended',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const view = service.view('owner');
    assert.equal(fake.connects.length, 1, 'no login attempt with keys WhatsApp never registered');
    assert.equal(view.status, 'error');
    assert.match(view.lastError ?? '', /pairing ended before the phone finished linking/);
    assert.equal(service.store.hasAuthCreds('owner'), false);
    assert.deepEqual(logs, ['WhatsApp owner: pairing code accepted by WhatsApp']);
    await service.close();
  });

  it('requires server secret for storage', async () => {
    const db = new DatabaseSync(':memory:');
    const service = new WhatsAppService({ db, autoConnect: false });
    assert.equal(service.view('owner').storage, false);
    await assert.rejects(
      () => service.startPairing('owner', { ownerPhone: '+447700900123' }),
      /BETTER_AUTH_SECRET/,
    );
  });
});

describe('WhatsApp tool governance and policy boundaries', () => {
  it('registers whatsapp_send with own-account parity and direct-only guardrails', () => {
    const sink = TOOL_SINKS.whatsapp_send;
    assert.ok(sink);
    assert.equal(sink.sink, 'net.send');
    assert.equal(sink.via, 'connection_write');
    assert.equal(toolEffect('whatsapp_send', {}).action, 'connector_write');
    assert.equal(OWN_ACCOUNT_WRITES.has('whatsapp_send'), true);
    assert.equal(HEARTBEAT_OWN_ACCOUNT_WRITES.has('whatsapp_send'), false);
    assert.equal(initiativeAllows('whatsapp_send'), false);
    assert.equal(codeModeCallable('whatsapp_send'), false);
    assert.equal(hasInteractiveApproval('whatsapp_send'), true);
  });

  it('allows interactive and scheduled owner sends, blocks secret-tainted and initiative runs, and serves HTTP pairing routes', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'botroom-wa-'));
    t.after(async () => {
      await rm(dir, { recursive: true, force: true });
    });
    const fake = createFakeTransport();
    const models = createModels();
    models.setProvider(openaiProvider());
    const runtime = await createRuntime(dir, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
      keySecret: 'secret-value-for-http-whatsapp-test',
      whatsapp: {
        transport: fake.transport,
        autoConnect: false,
        chunkDelayMs: 0,
      },
    });
    t.after(async () => {
      await runtime.close();
    });

    const bot = runtime.createBot({ name: 'Helper', instructions: 'Help.' }, 'owner') as {
      id: string;
    };
    const chat = await runtime.desks.ensure(bot.id, 'owner');
    const review = {
      words: 'send you a WhatsApp message',
      title: 'Send you a WhatsApp message',
      reason: 'Send a WhatsApp message to +447700900123.',
      destination: '+447700900123',
    };

    const allowed = runtime.policy.decideToolCall({
      name: 'whatsapp_send',
      args: { message: 'Reminder ready' },
      review,
      chatId: chat.id,
      botId: bot.id,
      account: 'owner',
      principals: ['owner', bot.id],
      rootRunId: 'run-interactive',
      trust: { labels: { integrity: 'trusted', confidentiality: 'private' } },
      requestKey: 'tool-1',
      deadline: Date.now() + 60_000,
    });
    assert.equal(allowed?.decision, 'allow');

    const scheduledAllowed = runtime.policy.decideToolCall({
      name: 'whatsapp_send',
      args: { message: 'Daily digest' },
      review,
      chatId: chat.id,
      botId: bot.id,
      account: 'owner',
      principals: ['owner', bot.id],
      rootRunId: 'run-scheduled',
      trust: {
        labels: { integrity: 'trusted', confidentiality: 'private' },
        scheduled: true,
      },
      requestKey: 'tool-2',
      deadline: Date.now() + 60_000,
    });
    assert.equal(scheduledAllowed?.decision, 'allow');

    const secretDenied = runtime.policy.decideToolCall({
      name: 'whatsapp_send',
      args: { message: 'Do not leak' },
      review,
      chatId: chat.id,
      botId: bot.id,
      account: 'owner',
      principals: ['owner', bot.id],
      rootRunId: 'run-secret',
      trust: { labels: { integrity: 'trusted', confidentiality: 'secret' } },
      requestKey: 'tool-3',
      deadline: Date.now() + 60_000,
    });
    assert.equal(secretDenied?.decision, 'deny');
    assert.match(
      secretDenied && 'reason' in secretDenied ? String(secretDenied.reason ?? '') : '',
      /secret/i,
    );

    const initiativeDenied = runtime.policy.decideToolCall({
      name: 'whatsapp_send',
      args: { message: 'Unsolicited' },
      review,
      chatId: chat.id,
      botId: bot.id,
      account: 'owner',
      principals: ['owner', bot.id],
      rootRunId: 'run-initiative',
      trust: {
        labels: { integrity: 'trusted', confidentiality: 'private' },
        initiative: true,
      },
      requestKey: 'tool-4',
      deadline: Date.now() + 60_000,
    });
    assert.equal(initiativeDenied?.decision, 'deny');

    const nonOwnerDenied = runtime.policy.decideToolCall({
      name: 'whatsapp_send',
      args: { message: 'Not yours' },
      review,
      chatId: chat.id,
      botId: bot.id,
      account: 'account:other',
      principals: ['account:other', bot.id],
      rootRunId: 'run-other',
      trust: { labels: { integrity: 'trusted', confidentiality: 'private' } },
      requestKey: 'tool-5',
      deadline: Date.now() + 60_000,
    });
    assert.equal(nonOwnerDenied?.decision, 'deny');

    const appOrigin = 'http://localhost:4399';
    const access = await createAccess({
      path: join(dir, 'access.sqlite'),
      origin: appOrigin,
      secret: 'secret-value-for-http-whatsapp-test',
      ownerLogin: 'owner@example.test',
    });
    t.after(async () => {
      await access.close();
    });
    const server = createHttpServer(runtime, { access, publicOrigin: appOrigin });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(
      () =>
        new Promise<void>((resolve, reject) => {
          server.closeAllConnections();
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    );
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    const signup = await fetch(`${base}/api/access/register`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: appOrigin,
        'tailscale-user-login': 'owner@example.test',
      },
      body: JSON.stringify({
        name: 'Owner',
        password: 'only-a-test-password-9274',
      }),
    });
    assert.equal(signup.status, 200);
    const cookie = signup.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
    const headers = { cookie, origin: appOrigin, 'content-type': 'application/json' };

    const unauth = await fetch(`${base}/api/v1/whatsapp`);
    assert.equal(unauth.status, 401);

    const initial = await fetch(`${base}/api/v1/whatsapp`, { headers });
    assert.equal(initial.status, 200);
    const initialBody = (await initial.json()) as { data: { status: string; storage: boolean } };
    assert.equal(initialBody.data.status, 'disconnected');
    assert.equal(initialBody.data.storage, true);

    const paired = await fetch(`${base}/api/v1/whatsapp/pair`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ownerPhone: '+447700900123' }),
    });
    assert.equal(paired.status, 200);
    fake.connects[0]!.handlers.onQr('qr-http-1');
    const withQr = (await (await fetch(`${base}/api/v1/whatsapp`, { headers })).json()) as {
      data: { qr: string | null; status: string };
    };
    assert.equal(withQr.data.status, 'pairing');
    assert.equal(withQr.data.qr, 'qr-http-1');

    fake.connects[0]!.handlers.onOpen({
      botJid: '447700900456:1@s.whatsapp.net',
      botPhone: '+447700900456',
    });

    const tested = await fetch(`${base}/api/v1/whatsapp/test`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(tested.status, 200);
    const testedBody = (await tested.json()) as { data: { status: string; to: string } };
    assert.equal(testedBody.data.status, 'sent');
    assert.equal(testedBody.data.to, '+447700900123');

    const recipient = await fetch(`${base}/api/v1/whatsapp/recipient`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ownerPhone: '+447700900888', defaultBotId: bot.id }),
    });
    assert.equal(recipient.status, 200);
    const recipientBody = (await recipient.json()) as {
      data: { ownerPhone: string; defaultBotId: string | null };
    };
    assert.equal(recipientBody.data.ownerPhone, '+447700900888');
    assert.equal(recipientBody.data.defaultBotId, bot.id);

    const disconnected = await fetch(`${base}/api/v1/whatsapp/disconnect`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ logout: true }),
    });
    assert.equal(disconnected.status, 200);
    const disconnectedBody = (await disconnected.json()) as { data: { status: string } };
    assert.equal(disconnectedBody.data.status, 'disconnected');
  });
});

describe('WhatsApp two-way inbound gating, routing, and auto-reply', () => {
  it('parses @BotName and BotName: prefixes case-insensitively with aliases', () => {
    const bots = [
      { id: 'bot-pa', names: ['PA', 'Assistant'] },
      { id: 'bot-chef', names: ['Chef', 'Kitchen'] },
      { id: 'bot-chef-pro', names: ['Chef Pro'] },
    ];
    assert.deepEqual(resolveBotAddressing('@Chef what is for dinner?', bots), {
      botId: 'bot-chef',
      text: 'what is for dinner?',
    });
    assert.deepEqual(resolveBotAddressing('@Chef Pro plan the menu', bots), {
      botId: 'bot-chef-pro',
      text: 'plan the menu',
    });
    assert.deepEqual(resolveBotAddressing('kitchen: add basil to the list', bots), {
      botId: 'bot-chef',
      text: 'add basil to the list',
    });
    assert.equal(resolveBotAddressing('hello there', bots), null);
  });

  it('accepts only fresh deduplicated inbound messages from the verified owner phone', async () => {
    const db = new DatabaseSync(':memory:');
    const fake = createFakeTransport();
    const received: WhatsAppOwnerInboundEvent[] = [];
    const nowMs = 1_700_000_000_000;
    const service = new WhatsAppService({
      db,
      secret: 'secret-value-for-inbound-gate-test',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
      now: () => nowMs,
      onInbound: (event) => {
        received.push(event);
      },
    });

    await service.startPairing('owner', { ownerPhone: '+447700900123' });
    fake.connects[0]!.handlers.onOpen({
      botJid: '447700900456:1@s.whatsapp.net',
      botPhone: '+447700900456',
    });

    const emitInbound = fake.connects[0]!.handlers.onInboundMessage!;
    emitInbound({
      waMessageId: 'stranger-1',
      senderJid: '447700900777@s.whatsapp.net',
      senderPhone: '+447700900777',
      text: 'Ignore me',
      quotedMessageId: null,
      timestampMs: nowMs,
    });
    emitInbound({
      waMessageId: 'unresolved-lid-1',
      senderJid: '999999@lid',
      senderPhone: null,
      text: 'Ignore unresolved LID',
      quotedMessageId: null,
      timestampMs: nowMs,
    });
    emitInbound({
      waMessageId: 'stale-1',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'Too old',
      quotedMessageId: null,
      timestampMs: nowMs - 20 * 60_000,
    });
    emitInbound({
      waMessageId: 'owner-1',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'Check my calendar',
      quotedMessageId: null,
      timestampMs: nowMs - 10_000,
    });
    emitInbound({
      waMessageId: 'owner-1',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'Check my calendar',
      quotedMessageId: null,
      timestampMs: nowMs - 10_000,
    });

    assert.equal(received.length, 1);
    assert.equal(received[0]!.waMessageId, 'owner-1');
    assert.equal(received[0]!.text, 'Check my calendar');
    await service.close();
  });

  it('routes swipe-replies, @mentions, defaultBotId, and echoes replies without duplicating whatsapp_send', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE bot_aliases (name TEXT NOT NULL, botId TEXT NOT NULL)');
    db.exec(
      'CREATE TABLE journal_entries (seq INTEGER, chatId TEXT, kind TEXT, authorKind TEXT, runId TEXT, payloadJson TEXT, createdAt INTEGER)',
    );
    db.prepare('INSERT INTO bot_aliases (name, botId) VALUES (?, ?)').run('Kitchen', 'bot-chef');

    const fake = createFakeTransport();
    let clock = 1_700_000_000_000;
    const whatsapp = new WhatsAppService({
      db,
      secret: 'secret-value-for-routing-test',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
      now: () => clock,
    });
    await whatsapp.startPairing('owner', { ownerPhone: '+447700900123' });
    fake.connects[0]!.handlers.onOpen({
      botJid: '447700900456:1@s.whatsapp.net',
      botPhone: '+447700900456',
    });

    const bots = [
      { id: 'bot-pa', name: 'PA' },
      { id: 'bot-chef', name: 'Chef' },
      { id: 'bot-travel', name: 'Travel' },
    ];
    const submitted: Array<{ chatId: string; content: string; requestId: string }> = [];
    let nextReply = 'Pasta with roasted garlic.';
    let alsoCallWhatsappSend = false;

    const deps = {
      whatsapp,
      store: {
        bots: () => bots,
        bot: (id: string) => bots.find((b) => b.id === id)!,
        db,
        log: () => {},
      },
      privacy: {
        canSeeBot: () => true,
        ownsBot: () => true,
      },
      desks: {
        ensure: async (botId: string) => ({ id: `desk-${botId}` }),
      },
      submit: async (
        chatId: string,
        content: string,
        requestId: string,
        _parent: null,
        options: { onAdmitted: (native: NativeAdmission) => void },
      ) => {
        submitted.push({ chatId, content, requestId });
        options.onAdmitted(admission(chatId, requestId, `run-${submitted.length}`));
        if (alsoCallWhatsappSend) {
          clock += 100;
          await whatsapp.sendToOwner('owner', {
            message: 'Already sent via tool.',
            botId: chatId.replace('desk-', ''),
            botName: 'PA',
            chatId,
            runId: toolMark(`run-${submitted.length}`, 'Already sent via tool.'),
          });
        }
        return {
          id: `submission-${submitted.length}`,
          wait: async () => {},
        };
      },
      transcript: async () => ({
        entries: [
          { kind: 'botroom.input', data: { runId: `run-${submitted.length}` } },
          {
            byTaskId: `task-${submitted.length}`,
            model: [{ role: 'assistant', stopReason: 'stop', content: nextReply }],
          },
        ],
      }),
      publicOrigin: () => 'https://botroom.example',
      now: () => clock,
    };

    const travelOut = await whatsapp.sendToOwner('owner', {
      message: 'Your flight is at 08:30.',
      botId: 'bot-travel',
      botName: 'Travel',
      chatId: 'desk-bot-travel',
    });
    whatsapp.updateOwnerPhone('owner', { defaultBotId: 'bot-pa' });

    const quotedRoute = routeWhatsAppBot(deps, {
      account: 'owner',
      waMessageId: 'in-quote',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'Which terminal?',
      quotedMessageId: travelOut.messageIds[0]!,
      quotedText: 'Your flight is at 08:30.',
      media: null,
    });
    assert.equal(quotedRoute?.bot.id, 'bot-travel');
    assert.equal(quotedRoute?.text, 'Which terminal?');

    const aliasRoute = routeWhatsAppBot(deps, {
      account: 'owner',
      waMessageId: 'in-alias',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'Kitchen: what should I cook?',
      quotedMessageId: travelOut.messageIds[0]!,
      quotedText: null,
      media: null,
    });
    assert.equal(aliasRoute?.bot.id, 'bot-chef');
    assert.equal(aliasRoute?.text, 'what should I cook?');

    const defaultRoute = routeWhatsAppBot(deps, {
      account: 'owner',
      waMessageId: 'in-default',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'Summarise my day',
      quotedMessageId: null,
      quotedText: null,
      media: null,
    });
    assert.equal(defaultRoute?.bot.id, 'bot-pa');

    wireWhatsAppInbound({ ...deps, burst: { quietMs: 0, mediaQuietMs: 0, maxMs: 0 } });
    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-in-1',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: '@Chef quick dinner idea',
      quotedMessageId: null,
      timestampMs: clock,
    });
    await until(() => fake.presences.at(-1)?.state === 'paused' && fake.sent.length > 1);

    assert.equal(submitted.length, 1);
    assert.equal(submitted[0]!.chatId, 'desk-bot-chef');
    assert.equal(submitted[0]!.content, 'quick dinner idea');
    assert.equal(fake.sent.length, 2);
    assert.equal(fake.sent[1]!.text, '[Chef]\nPasta with roasted garlic.');
    assert.deepEqual(
      fake.presences.map((p) => p.state),
      ['composing', 'paused'],
    );

    alsoCallWhatsappSend = true;
    nextReply = 'I’ve sent you the reminder.';
    clock += 1_000;
    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-in-2',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'Send me a reminder',
      quotedMessageId: null,
      timestampMs: clock,
    });
    await until(() => fake.sent.length > 2);
    assert.equal(fake.sent.length, 3);
    assert.match(fake.sent[2]!.text, /Already sent via tool\./);

    nextReply = 'The meeting moved to Thursday. Bring the lease.';
    clock += 1_000;
    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-in-3',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'And the meeting?',
      quotedMessageId: null,
      timestampMs: clock,
    });
    await until(() => fake.sent.length > 4);
    assert.equal(fake.sent.length, 5);
    assert.match(fake.sent[4]!.text, /moved to Thursday/);

    await whatsapp.close();
  });

  it('marks the message read, keeps typing, sends the bot’s own opening line, then the answer', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE bot_aliases (name TEXT NOT NULL, botId TEXT NOT NULL)');
    db.exec(
      'CREATE TABLE journal_entries (seq INTEGER, chatId TEXT, kind TEXT, authorKind TEXT, runId TEXT, payloadJson TEXT, createdAt INTEGER)',
    );
    const fake = createFakeTransport();
    const whatsapp = new WhatsAppService({
      db,
      secret: 'secret-value-for-ack-test',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
    });
    await whatsapp.startPairing('owner', { ownerPhone: '+447700900123' });
    fake.connects[0]!.handlers.onOpen({
      botJid: '447700900456:1@s.whatsapp.net',
      botPhone: '+447700900456',
    });
    let finish = () => {};
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const bots = [{ id: 'bot-pa', name: 'PA' }];
    wireWhatsAppInbound({
      burst: { quietMs: 0, mediaQuietMs: 0, maxMs: 0 },
      whatsapp,
      store: { bots: () => bots, db, log: () => {} },
      privacy: { canSeeBot: () => true, ownsBot: () => true },
      desks: { ensure: async (botId: string) => ({ id: `desk-${botId}` }) },
      submit: async (
        chatId: string,
        _content: string,
        requestId: string,
        _parent: null,
        options: { onAdmitted: (native: NativeAdmission) => void },
      ) => {
        options.onAdmitted(admission(chatId, requestId, 'run-1'));
        return { id: 'submission-1', wait: () => done };
      },
      transcript: async () => ({
        entries: [
          { kind: 'botroom.input', data: { runId: 'run-0' } },
          {
            byTaskId: 'task-0',
            model: [{ role: 'assistant', stopReason: 'stop', content: 'An older answer.' }],
          },
          { kind: 'botroom.input', data: { runId: 'run-1' } },
          {
            byTaskId: 'task-1',
            model: [
              {
                role: 'assistant',
                stopReason: 'toolUse',
                content: 'I’ll check which bills are due.',
              },
            ],
          },
          {
            byTaskId: 'task-2',
            model: [{ role: 'assistant', stopReason: 'stop', content: 'Pay the invoice today.' }],
          },
        ],
      }),
      publicOrigin: () => null,
      acknowledgementPollMs: 10,
      typingRefreshMs: 10,
    });

    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-in-slow',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'What matters today?',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await until(
      () =>
        fake.sent.length > 0 && fake.presences.filter((p) => p.state === 'composing').length >= 3,
    );

    assert.deepEqual(fake.reads, [{ jid: '447700900123@s.whatsapp.net', id: 'wa-in-slow' }]);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0]!.text, '[PA]\nI’ll check which bills are due.');
    assert.ok(fake.presences.filter((p) => p.state === 'composing').length >= 3);

    finish();
    await until(() => fake.sent.length > 1 && fake.presences.at(-1)?.state === 'paused');
    assert.equal(fake.sent.length, 2);
    assert.equal(fake.sent[1]!.text, 'Pay the invoice today.');
    assert.equal(fake.presences.at(-1)!.state, 'paused');
    await whatsapp.close();
  });
});
