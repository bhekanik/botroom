import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { createEncryptedWhatsAppAuthState } from '../../server/connectors/whatsapp/auth-store.ts';
import { chunkWhatsAppText, markdownToWhatsApp } from '../../server/connectors/whatsapp/format.ts';
import { jidToPhone } from '../../server/connectors/whatsapp/phone.ts';
import { WhatsAppService } from '../../server/connectors/whatsapp/service.ts';
import { WhatsAppStore } from '../../server/connectors/whatsapp/store.ts';
import type {
  WhatsAppTransport,
  WhatsAppTransportConnectOptions,
  WhatsAppTransportHandlers,
} from '../../server/connectors/whatsapp/types.ts';
import type { NativeAdmission } from '../../server/conversation/index.ts';
import { wireWhatsAppInbound } from '../../server/runtime/wire/whatsapp-inbound.ts';
import { deriveDataKey } from '../../server/vault/index.ts';

function admission(
  chatId: string,
  requestId: string,
  runId: string,
  rootRunId = runId,
): NativeAdmission {
  return {
    kind: 'run',
    inputKind: 'botroom.input',
    originalRequestId: requestId,
    chatId,
    requestId,
    runId,
    rootRunId,
    deadline: 0,
    requester: 'owner',
  };
}

function createFakeTransport() {
  const connects: Array<{
    account: string;
    handlers: WhatsAppTransportHandlers;
    saveCreds: () => Promise<void>;
    loggedOut: boolean;
    closed: boolean;
  }> = [];
  const sent: Array<{ jid: string; text: string }> = [];
  const presences: Array<{ jid: string; state: 'composing' | 'paused' }> = [];
  const reactions: Array<{ jid: string; id: string; emoji: string }> = [];
  const warmedLids: string[] = [];
  let failNextConnect = false;
  let seq = 0;

  const transport: WhatsAppTransport = {
    async connect(options: WhatsAppTransportConnectOptions) {
      if (failNextConnect) {
        failNextConnect = false;
        throw new Error('ECONNRESET');
      }
      const record = {
        account: options.account,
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
        async sendReaction(jid: string, id: string, emoji: string) {
          reactions.push({ jid, id, emoji });
        },
        async warmLid(jid: string) {
          warmedLids.push(jid);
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

  return {
    transport,
    connects,
    sent,
    presences,
    reactions,
    warmedLids,
    setFailNextConnect(value: boolean) {
      failNextConnect = value;
    },
  };
}

describe('WhatsApp formatting, JID allowlist, and chunking', () => {
  it('converts Markdown prose, links, headings, and tables while preserving code', () => {
    const input = [
      '## Weekly summary',
      '',
      'Use **bold**, __also bold__, ~~old~~, and `**keep_code**`.',
      'Check [Docs](https://docs.example.test/guide) for details.',
      '* First item',
      '',
      '| Item | Price |',
      '| --- | --- |',
      '| Apple | £1 |',
      '| Pear | £2 |',
      '',
      '```ts',
      'const x = "**not_bold**";',
      '```',
    ].join('\n');

    const out = markdownToWhatsApp(input);
    assert.match(out, /^\*Weekly summary\*/);
    assert.match(out, /Use \*bold\*, \*also bold\*, ~old~, and `\*\*keep_code\*\*`\./);
    assert.match(out, /Docs \(https:\/\/docs\.example\.test\/guide\)/);
    assert.match(out, /^- First item/m);
    assert.match(out, /- \*Item:\* Apple · \*Price:\* £1/);
    assert.match(out, /```\nconst x = "\*\*not_bold\*\*";\n```/);
  });

  it('rejects LID and hosted LID JIDs in jidToPhone', () => {
    assert.equal(jidToPhone('447700900456:12@s.whatsapp.net'), '+447700900456');
    assert.equal(jidToPhone('447700900456@hosted'), '+447700900456');
    assert.equal(jidToPhone('123456789012345@lid'), null);
    assert.equal(jidToPhone('123456789012345@hosted.lid'), null);
    assert.equal(jidToPhone('1203630123456@g.us'), null);
  });

  it('splits long fenced code blocks with balanced fences and part headers', () => {
    const codeLines = Array.from({ length: 120 }, (_, i) => `const line_${i} = ${i};`).join('\n');
    const chunks = chunkWhatsAppText(`\`\`\`\n${codeLines}\n\`\`\``, 600);
    assert.ok(chunks.length >= 3);
    for (let i = 0; i < chunks.length; i++) {
      assert.ok(chunks[i]!.endsWith(`\n\n(${i + 1}/${chunks.length})`));
      const fences = chunks[i]!.match(/```/g) ?? [];
      assert.equal(fences.length % 2, 0);
      assert.ok(chunks[i]!.length <= 600);
    }
  });
});

describe('WhatsApp security and lifecycle hardening', () => {
  it('rejects QR self-pairing when botPhone matches ownerPhone', async () => {
    const db = new DatabaseSync(':memory:');
    const fake = createFakeTransport();
    const service = new WhatsAppService({
      db,
      secret: 'secret-value-for-self-pair-test',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
    });
    await service.startPairing('owner', { ownerPhone: '+447700900123' });
    await fake.connects[0]!.saveCreds();
    fake.connects[0]!.handlers.onOpen({
      botJid: '447700900123:1@s.whatsapp.net',
      botPhone: '+447700900123',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const view = service.view('owner');
    assert.equal(view.connected, false);
    assert.equal(view.status, 'error');
    assert.match(
      view.lastError ?? '',
      /personal WhatsApp number instead of a dedicated bot number/i,
    );
    assert.equal(service.store.hasAuthCreds('owner'), false);
    await service.close();
  });

  it('fails closed in rehearsal mode, resets stale pairing on init, and skips logout on cancel', async () => {
    const db = new DatabaseSync(':memory:');
    const fake = createFakeTransport();
    const store = new WhatsAppStore(db);
    store.upsertConnection(
      'owner',
      { ownerPhone: '+447700900123', status: 'pairing', lastError: null },
      1_700_000_000_000,
    );

    const rehearsal = new WhatsAppService({
      db,
      secret: 'secret-value-for-rehearsal-test',
      transport: fake.transport,
      rehearsal: true,
    });
    rehearsal.init();
    assert.equal(fake.connects.length, 0);
    await assert.rejects(
      () => rehearsal.startPairing('owner', { ownerPhone: '+447700900123' }),
      /rehearsal/i,
    );
    await assert.rejects(() => rehearsal.sendToOwner('owner', { message: 'Hi' }), /rehearsal/i);
    await rehearsal.close();

    const live = new WhatsAppService({
      db,
      secret: 'secret-value-for-rehearsal-test',
      transport: fake.transport,
      autoConnect: false,
    });
    live.init();
    assert.equal(live.view('owner').status, 'disconnected');

    await live.startPairing('owner', { ownerPhone: '+447700900123' });
    await live.disconnect('owner', { logout: true });
    assert.equal(fake.connects[0]!.loggedOut, false);
    assert.equal(fake.connects[0]!.closed, true);
    await live.close();
  });

  it('handles transport.connect() rejections without crashing and separates ack/reply/tool rate limits', async () => {
    const db = new DatabaseSync(':memory:');
    const fake = createFakeTransport();
    const service = new WhatsAppService({
      db,
      secret: 'secret-value-for-connect-fail-test',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
    });

    await service.startPairing('owner', { ownerPhone: '+447700900123' });
    await fake.connects[0]!.saveCreds();
    fake.connects[0]!.handlers.onOpen({
      botJid: '447700900456:1@s.whatsapp.net',
      botPhone: '+447700900456',
    });
    assert.deepEqual(fake.warmedLids, ['447700900123@s.whatsapp.net']);

    for (let i = 0; i < 10; i++) {
      await service.sendToOwner('owner', { message: `Ack ${i}`, priority: 'ack' });
    }
    for (let i = 0; i < 6; i++) {
      await service.sendToOwner('owner', { message: `Tool ${i}`, priority: 'tool' });
    }
    await assert.rejects(
      () => service.sendToOwner('owner', { message: 'Tool 7', priority: 'tool' }),
      /rate limit/i,
    );
    const replyReceipt = await service.sendToOwner('owner', {
      message: 'Reply still succeeds',
      priority: 'reply',
    });
    assert.equal(replyReceipt.status, 'sent');

    fake.setFailNextConnect(true);
    fake.connects[0]!.handlers.onClose({
      kind: 'restart_required',
      statusCode: 515,
      reason: 'restart',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(service.view('owner').status, 'reconnecting');
    await service.close();
  });

  it('uses SAVEPOINT for nested auth key writes and prunes old messages while keeping latest bot route', async () => {
    const db = new DatabaseSync(':memory:');
    const store = new WhatsAppStore(db);
    const dataKey = deriveDataKey('secret-value-for-savepoint-test');
    const auth = createEncryptedWhatsAppAuthState({ db, dataKey, account: 'owner' });

    db.exec('BEGIN');
    await auth.state.keys.set({ session: { 'peer-a': new Uint8Array([9, 8, 7]) } });
    db.exec('COMMIT');

    const loaded = await auth.state.keys.get('session', ['peer-a']);
    assert.deepEqual([...loaded['peer-a']!], [9, 8, 7]);

    store.recordMessage({
      account: 'owner',
      botId: 'bot-old',
      chatId: 'chat-old',
      waMessageId: 'msg-1',
      direction: 'outbound',
      createdAt: 1_000,
    });
    store.recordMessage({
      account: 'owner',
      botId: 'bot-latest',
      chatId: 'chat-latest',
      waMessageId: 'msg-2',
      direction: 'outbound',
      createdAt: 2_000,
    });
    const pruned = store.pruneMessages(5_000);
    assert.equal(pruned, 1);
    assert.equal(store.latestBotId('owner'), 'bot-latest');
  });

  it('blocks secret-tainted auto-replies, sends reactions, forwards quotedText, and preserves concurrent replies', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE bot_aliases (name TEXT NOT NULL, botId TEXT NOT NULL)');
    db.exec(
      'CREATE TABLE journal_entries (seq INTEGER, chatId TEXT, kind TEXT, authorKind TEXT, runId TEXT, payloadJson TEXT, createdAt INTEGER)',
    );
    const fake = createFakeTransport();
    const whatsapp = new WhatsAppService({
      db,
      secret: 'secret-value-for-inbound-security-test',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
    });
    await whatsapp.startPairing('owner', { ownerPhone: '+447700900123' });
    fake.connects[0]!.handlers.onOpen({
      botJid: '447700900456:1@s.whatsapp.net',
      botPhone: '+447700900456',
    });

    const submitted: Array<{ content: string; runId: string }> = [];
    const replies = new Map<string, string>();
    const secretRuns = new Set<string>();
    const resolvers = new Map<string, () => void>();
    let seq = 0;

    wireWhatsAppInbound({
      burst: { quietMs: 0, mediaQuietMs: 0, maxMs: 0 },
      whatsapp,
      store: {
        bots: () => [{ id: 'bot-pa', name: 'PA' }],
        db,
        log: () => {},
        readLabels: (rootRunId) =>
          secretRuns.has(rootRunId)
            ? { confidentiality: 'secret' }
            : { confidentiality: 'private' },
      },
      privacy: { canSeeBot: () => true, ownsBot: () => true },
      desks: { ensure: async () => ({ id: 'desk-pa' }) },
      submit: async (chatId, content, requestId, _parent, options) => {
        seq += 1;
        const runId = `run-${seq}`;
        submitted.push({ content, runId });
        options.onAdmitted(admission(chatId, requestId, runId));
        return {
          id: `sub-${seq}`,
          wait: () =>
            new Promise<void>((resolve) => {
              resolvers.set(runId, resolve);
            }),
        };
      },
      transcript: async () => ({
        entries: [...replies.entries()].flatMap(([runId, text]) => [
          { kind: 'botroom.input', data: { runId } },
          {
            byTaskId: `task-${runId}`,
            model: [{ role: 'assistant', stopReason: 'stop', content: text }],
          },
        ]),
      }),
      publicOrigin: () => 'https://botroom.example',
    });

    secretRuns.add('run-1');
    replies.set('run-1', 'Super secret password: 1Password-secret-999');
    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-secret',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'Read my vault',
      quotedMessageId: null,
      quotedText: 'Which key do you need?',
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.match(
      submitted[0]!.content,
      /^\[Replying to WhatsApp message: "Which key do you need\?"\]\n\nRead my vault$/,
    );
    resolvers.get('run-1')!();
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(fake.sent.length, 1);
    assert.doesNotMatch(fake.sent[0]!.text, /1Password-secret-999/);
    assert.match(fake.sent[0]!.text, /involves secret information/i);
    assert.deepEqual(
      fake.reactions.filter((r) => r.id === 'wa-secret').map((r) => r.emoji),
      ['👀', '✅'],
    );

    replies.set('run-2', 'First answer.');
    replies.set('run-3', 'Second answer.');
    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-c1',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'Question one',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-c2',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'Question two',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const pausedBeforeFinish = fake.presences.filter((p) => p.state === 'paused').length;
    resolvers.get('run-2')!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(
      fake.presences.filter((p) => p.state === 'paused').length,
      pausedBeforeFinish,
      'typing stays active while second turn is still running',
    );
    resolvers.get('run-3')!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(fake.presences.at(-1)!.state, 'paused');
    assert.equal(fake.sent.length, 3);
    assert.equal(fake.sent[1]!.text, 'First answer.');
    assert.equal(fake.sent[2]!.text, 'Second answer.');

    replies.set('run-4', 'Long paragraph. '.repeat(900));
    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-long',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'Write a report',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    resolvers.get('run-4')!();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const longCombined = fake.sent
      .slice(3)
      .map((item) => item.text)
      .join('\n');
    assert.match(
      longCombined,
      /Read the full reply in Botroom: https:\/\/botroom\.example\/b\/bot-pa/,
    );

    await whatsapp.close();
  });
});
