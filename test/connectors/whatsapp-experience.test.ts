import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { WhatsAppService } from '../../server/connectors/whatsapp/service.ts';
import type {
  WhatsAppTransport,
  WhatsAppTransportConnectOptions,
  WhatsAppTransportHandlers,
} from '../../server/connectors/whatsapp/types.ts';
import { withWhatsAppChannelSection } from '../../server/conversation/prompt/whatsapp-channel-context.ts';
import type { NativeAdmission } from '../../server/conversation/index.ts';
import type { AttentionItem } from '../../server/notifications/index.ts';
import { wireWhatsAppInbound } from '../../server/runtime/wire/whatsapp-inbound.ts';
import type { RunRow } from '../../server/store/index.ts';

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
  const connects: Array<{ handlers: WhatsAppTransportHandlers }> = [];
  const sent: Array<{ jid: string; text: string }> = [];
  const reactions: Array<{ jid: string; id: string; emoji: string }> = [];
  let seq = 0;

  const transport: WhatsAppTransport = {
    async connect(options: WhatsAppTransportConnectOptions) {
      connects.push({ handlers: options.handlers });
      return {
        async sendText(jid: string, text: string) {
          sent.push({ jid, text });
          seq += 1;
          return `wa-out-${seq}`;
        },
        async sendReaction(jid: string, id: string, emoji: string) {
          reactions.push({ jid, id, emoji });
        },
        async sendPresence() {},
        async markRead() {},
        async logout() {},
        async close() {},
      };
    },
  };
  return { transport, connects, sent, reactions };
}

async function setupConnectedWhatsApp() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE bot_aliases (name TEXT NOT NULL, botId TEXT NOT NULL)');
  db.exec(
    'CREATE TABLE journal_entries (seq INTEGER, chatId TEXT, kind TEXT, authorKind TEXT, runId TEXT, payloadJson TEXT, createdAt INTEGER)',
  );
  db.exec(
    'CREATE TABLE runs (id TEXT PRIMARY KEY, chatId TEXT NOT NULL, requestId TEXT NOT NULL, rootRunId TEXT NOT NULL, deadline INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL)',
  );
  db.exec(
    'CREATE TABLE run_follow_through (sourceRunId TEXT PRIMARY KEY, chatId TEXT NOT NULL, rootRunId TEXT NOT NULL, account TEXT NOT NULL, scope TEXT NOT NULL, stopEpoch INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL)',
  );
  const fake = createFakeTransport();
  const whatsapp = new WhatsAppService({
    db,
    secret: 'secret-value-for-wa-experience-test',
    transport: fake.transport,
    autoConnect: false,
    chunkDelayMs: 0,
  });
  await whatsapp.startPairing('owner', { ownerPhone: '+447700900123' });
  fake.connects[0]!.handlers.onOpen({
    botJid: '447700900456:1@s.whatsapp.net',
    botPhone: '+447700900456',
  });
  return { db, fake, whatsapp };
}

async function until(ready: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!ready()) {
    assert.ok(Date.now() < deadline, 'the message never arrived');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('WhatsApp channel prompt awareness', () => {
  it('injects <whatsapp_channel> only on wa-* runs and their continuation slices', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE runs (id TEXT PRIMARY KEY, requestId TEXT NOT NULL)');
    db.prepare('INSERT INTO runs (id, requestId) VALUES (?, ?)').run('root-wa', 'wa-msg-1');
    db.prepare('INSERT INTO runs (id, requestId) VALUES (?, ?)').run('root-web', 'web-msg-1');

    const base = [
      { role: 'system' as const, content: '', timestamp: 0, sections: { botroom: 'x' } },
    ];
    const onWeb = withWhatsAppChannelSection(
      base,
      { id: 'root-web', rootRunId: 'root-web', requestId: 'web-msg-1' },
      db,
    );
    assert.equal(onWeb[0]!.sections?.whatsapp_channel, undefined);

    const onWa = withWhatsAppChannelSection(
      base,
      { id: 'root-wa', rootRunId: 'root-wa', requestId: 'wa-msg-1' },
      db,
    );
    assert.match(String(onWa[0]!.sections?.whatsapp_channel ?? ''), /<whatsapp_channel>/);

    const onWaSlice2 = withWhatsAppChannelSection(
      base,
      { id: 'slice-2', rootRunId: 'root-wa', requestId: 'slice-root-wa-2' },
      db,
    );
    assert.match(String(onWaSlice2[0]!.sections?.whatsapp_channel ?? ''), /<whatsapp_channel>/);
  });
});

describe('WhatsApp voice notes, photos, documents, and unsupported media', () => {
  it('transcribes voice notes, uploads photos/documents, and replies cleanly on unsupported media', async () => {
    const { db, fake, whatsapp } = await setupConnectedWhatsApp();
    const submitted: Array<{ content: string; attachmentIds?: string[] }> = [];
    const uploaded: Array<{ name: string; mime: string; bytes: number }> = [];
    let sttMode: 'ok' | 'browser' = 'ok';

    wireWhatsAppInbound({
      burst: { quietMs: 0, mediaQuietMs: 0, maxMs: 0 },
      whatsapp,
      store: {
        bots: () => [{ id: 'bot-pa', name: 'PA' }],
        chat: (chatId) => ({ id: chatId, botId: 'bot-pa', lineage: [] }),
        db,
        log: () => {},
      },
      privacy: { canSeeBot: () => true, ownsBot: () => true },
      desks: { ensure: async () => ({ id: 'desk-pa' }) },
      voice: {
        transcribe: async () =>
          sttMode === 'ok' ? { text: 'Book the dentist for Friday.' } : { mode: 'browser' },
      },
      attachments: {
        upload: async ({ name, mime, bytes }) => {
          uploaded.push({ name, mime, bytes: bytes.length });
          return { id: `att-${uploaded.length}` };
        },
      },
      policy: {
        decide: () => ({ decision: 'allow' }),
        card: () => null,
        decideCard: () => null,
      },
      submit: async (chatId, content, requestId, _parent, options) => {
        submitted.push({ content, attachmentIds: options.attachmentIds });
        options.onAdmitted(admission(chatId, requestId, `run-${submitted.length}`));
        return { id: `sub-${submitted.length}`, wait: async () => {} };
      },
      transcript: async () => ({
        entries: [
          { kind: 'botroom.input', data: { runId: `run-${submitted.length}` } },
          {
            id: `e-${submitted.length}`,
            model: [{ role: 'assistant', stopReason: 'stop', content: 'Handled it.' }],
          },
        ],
      }),
      publicOrigin: () => 'https://botroom.example',
    });

    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-voice-1',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: '',
      quotedMessageId: null,
      media: {
        kind: 'audio',
        mime: 'audio/ogg; codecs=opus',
        fileName: null,
        caption: '',
        download: async () => Buffer.from('fake-ogg-bytes-1234567890'),
      },
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0]!.content, '[Voice note transcript]: Book the dentist for Friday.');
    assert.equal(fake.sent[0]!.text, '[PA]\nHandled it.');

    sttMode = 'browser';
    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-voice-2',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: '',
      quotedMessageId: null,
      media: {
        kind: 'audio',
        mime: 'audio/ogg',
        fileName: null,
        caption: '',
        download: async () => Buffer.from('fake-ogg-bytes-1234567890'),
      },
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.match(fake.sent[1]!.text, /speech-to-text provider/i);

    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-photo-1',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: '',
      quotedMessageId: null,
      media: {
        kind: 'image',
        mime: 'image/jpeg',
        fileName: null,
        caption: '',
        download: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      },
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(uploaded.length, 1);
    assert.equal(uploaded[0]!.name, 'whatsapp-photo.jpg');
    assert.deepEqual(submitted[1]!.attachmentIds, ['att-1']);
    assert.equal(submitted[1]!.content, 'I sent a photo via WhatsApp.');

    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-sticker-1',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: '',
      quotedMessageId: null,
      media: {
        kind: 'unsupported',
        mime: null,
        fileName: null,
        caption: '',
      },
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.match(fake.sent.at(-1)!.text, /can’t open that kind of WhatsApp message/i);
    await whatsapp.close();
  });
});

describe('WhatsApp multi-slice turns, dream turns, closing-race retry, commands, and approvals', () => {
  it('waits for multi-slice completion, handles dream turns, and retries closing-run races', async () => {
    const { db, fake, whatsapp } = await setupConnectedWhatsApp();
    let sliceList: RunRow[] = [
      {
        id: 'run-ms-1',
        chatId: 'desk-pa',
        requestId: 'wa-multi-1',
        rootRunId: 'run-ms-1',
        deadline: Date.now() + 60_000,
        status: 'completed',
        created: Date.now(),
      },
      {
        id: 'run-ms-2',
        chatId: 'desk-pa',
        requestId: 'slice-run-ms-1-2',
        rootRunId: 'run-ms-1',
        deadline: Date.now() + 60_000,
        status: 'running',
        created: Date.now() + 10,
      },
    ];
    let attempts = 0;

    wireWhatsAppInbound({
      burst: { quietMs: 0, mediaQuietMs: 0, maxMs: 0 },
      whatsapp,
      store: {
        bots: () => [{ id: 'bot-pa', name: 'PA' }],
        slicesOf: (rootId) => (rootId === 'run-ms-1' ? sliceList : []),
        db,
        log: () => {},
      },
      privacy: { canSeeBot: () => true, ownsBot: () => true },
      desks: { ensure: async () => ({ id: 'desk-pa' }) },
      submit: async (chatId, content, requestId, _parent, options) => {
        attempts += 1;
        if (content === 'race-test' && attempts === 1) {
          throw new Error('This run is already closing.');
        }
        if (content === 'dream now') {
          return { id: 'dream-1', dream: true, wait: async () => ({ status: 'done' }) };
        }
        const runId = content === 'multi-slice' ? 'run-ms-1' : `run-${attempts}`;
        options.onAdmitted(admission(chatId, requestId, runId));
        return { id: `sub-${attempts}`, wait: async () => {} };
      },
      transcript: async () => ({
        entries: [
          { kind: 'botroom.input', data: { runId: 'run-ms-1' } },
          {
            id: 'e-1',
            model: [{ role: 'assistant', stopReason: 'toolUse', content: 'Checking prices...' }],
          },
          { kind: 'botroom.input', data: { runId: 'run-ms-2' } },
          {
            id: 'e-2',
            model: [{ role: 'assistant', stopReason: 'stop', content: 'Best option is £42.' }],
          },
          { kind: 'botroom.input', data: { runId: 'run-2' } },
          {
            id: 'e-3',
            model: [{ role: 'assistant', stopReason: 'stop', content: 'Recovered after retry.' }],
          },
        ],
      }),
      publicOrigin: () => 'https://botroom.example',
      multiSlicePollMs: 15,
    });

    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-race',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'race-test',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await until(() => fake.sent.length > 0);
    assert.equal(fake.sent[0]!.text, '[PA]\nRecovered after retry.');

    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-dream',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'dream now',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await until(() => fake.sent.length > 1);
    assert.equal(fake.sent[1]!.text, 'Memory update finished for PA.');

    setTimeout(() => {
      sliceList = sliceList.map((row) => ({ ...row, status: 'completed' }));
    }, 40);
    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-multi-1',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'multi-slice',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await until(() => fake.sent.length > 2);
    assert.equal(fake.sent[2]!.text, 'Best option is £42.');
    await whatsapp.close();
  });

  it('surfaces approvals and intent questions, applies WhatsApp replies, delivers continuations, and runs quick commands', async () => {
    const { db, fake, whatsapp } = await setupConnectedWhatsApp();
    let pendingItems: AttentionItem[] = [];
    const decisions: Array<unknown> = [];
    let woke = 0;
    let stoppedChats: string[] = [];
    let latestRunRow: RunRow | null = null;
    const bots = [
      { id: 'bot-pa', name: 'PA' },
      { id: 'bot-chef', name: 'Chef' },
    ];

    wireWhatsAppInbound({
      burst: { quietMs: 0, mediaQuietMs: 0, maxMs: 0 },
      whatsapp,
      store: {
        bots: () => bots,
        chat: (chatId) => ({
          id: chatId,
          botId: chatId === 'desk-bot-chef' ? 'bot-chef' : 'bot-pa',
          lineage: [],
        }),
        latestRun: () => latestRunRow,
        slicesOf: (rootId) =>
          latestRunRow && latestRunRow.rootRunId === rootId ? [latestRunRow] : [],
        db,
        log: () => {},
      },
      privacy: { canSeeBot: () => true, ownsBot: () => true },
      desks: { ensure: async (botId) => ({ id: `desk-${botId}` }) },
      attention: { pending: () => pendingItems },
      policy: {
        decide: () => ({ decision: 'allow' }),
        card: (id) =>
          id === 'card-1' ? { id: 'card-1', fingerprint: 'fp-1', status: 'pending' } : null,
        decideCard: (input, account) => {
          decisions.push({ kind: 'policy', input, account });
          pendingItems = [];
          setTimeout(() => {
            latestRunRow = {
              id: 'run-cont-1',
              chatId: 'desk-bot-pa',
              requestId: 'action-result-card-1',
              rootRunId: 'run-orig-1',
              deadline: Date.now() + 60_000,
              status: 'completed',
              created: Date.now(),
            };
          }, 25);
        },
      },
      interactions: {
        question: (id) =>
          id === 'q-1'
            ? {
                id: 'q-1',
                chatId: 'desk-bot-pa',
                status: 'pending',
                fingerprint: 'qfp-1',
                revision: 2,
                step: 0,
                questions: [{ question: 'Pick a time', options: ['Morning', 'Afternoon'] }],
              }
            : null,
        updateQuestion: (input) => {
          decisions.push({ kind: 'intent', input });
          pendingItems = [];
        },
      },
      stopTree: async (chatId) => {
        stoppedChats.push(chatId);
      },
      wakeContinuations: () => {
        woke += 1;
      },
      submit: async (chatId, _content, requestId, _parent, options) => {
        options.onAdmitted(admission(chatId, requestId, 'run-orig-1'));
        latestRunRow = {
          id: 'run-orig-1',
          chatId,
          requestId,
          rootRunId: 'run-orig-1',
          deadline: Date.now() + 60_000,
          status: 'completed',
          created: Date.now(),
        };
        pendingItems = [
          {
            id: 'card-1',
            chatId,
            kind: 'input',
            target: 'policy-card-1',
            body: 'Send email to vendor@example.test',
            at: Date.now(),
          },
        ];
        return { id: 'sub-orig-1', wait: async () => {} };
      },
      transcript: async () => ({
        entries: [
          { kind: 'botroom.input', data: { runId: 'run-orig-1' } },
          { kind: 'botroom.input', data: { runId: 'run-cont-1' } },
          {
            id: 'e-cont-1',
            model: [{ role: 'assistant', stopReason: 'stop', content: 'Email sent to vendor.' }],
          },
        ],
      }),
      publicOrigin: () => 'https://botroom.example',
      multiSlicePollMs: 15,
    });

    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-cmd-bots',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: '/bots',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.match(fake.sent.at(-1)!.text, /\*Your bots\*/);
    assert.match(fake.sent.at(-1)!.text, /\*Chef\*/);

    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-cmd-default',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: '/default Chef',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(whatsapp.defaultBotIdOf('owner'), 'bot-chef');

    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-typo',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: '@Cheff dinner please',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.match(fake.sent.at(-1)!.text, /Did you mean \*@Chef\*\?/);

    latestRunRow = {
      id: 'run-chef-1',
      chatId: 'desk-bot-chef',
      requestId: 'chef-1',
      rootRunId: 'run-chef-1',
      deadline: Date.now() + 60_000,
      status: 'running',
      created: Date.now(),
    };
    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-cmd-stop',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: '/stop Chef',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.deepEqual(stoppedChats, ['desk-bot-chef']);
    latestRunRow = null;

    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-trigger-card',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: '@PA email the vendor',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.match(fake.sent.at(-1)!.text, /\*Approval needed:\* Send email to vendor@example\.test/);

    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-approve-card',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: 'approve',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(woke, 1);
    assert.equal(decisions.length, 1);
    db.prepare(
      "INSERT INTO journal_entries VALUES (1,'desk-bot-pa','message','bot','run-after-approval',?,?)",
    ).run(JSON.stringify({ role: 'bot', text: 'Email sent to vendor.' }), Date.now());
    await whatsapp.runFollower('owner');
    assert.equal(fake.sent.at(-1)!.text, 'Email sent to vendor.');

    pendingItems = [
      {
        id: 'q-1',
        chatId: 'desk-bot-pa',
        kind: 'input',
        target: 'intent-q-1',
        body: 'Pick a time',
        options: ['Morning', 'Afternoon'],
        at: Date.now(),
      },
    ];
    await whatsapp.runFollower('owner');
    fake.connects[0]!.handlers.onInboundMessage!({
      waMessageId: 'wa-answer-q',
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: '2',
      quotedMessageId: null,
      timestampMs: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(decisions.length, 2);
    assert.deepEqual((decisions[1] as { input: { answer: string } }).input.answer, 'Afternoon');

    await whatsapp.close();
  });
});
