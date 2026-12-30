import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { WhatsAppService } from '../../server/connectors/whatsapp/service.ts';
import type {
  WhatsAppOutboundMediaPayload,
  WhatsAppTransport,
  WhatsAppTransportConnectOptions,
  WhatsAppTransportHandlers,
} from '../../server/connectors/whatsapp/types.ts';
import { withWhatsAppChannelSection } from '../../server/conversation/prompt/whatsapp-channel-context.ts';
import type { WhatsAppApprovalBridge } from '../../server/runtime/wire/whatsapp-approvals.ts';
import {
  extractStandaloneSvg,
  extractTurnHtmlCards,
  renderWhatsAppHtmlCards,
} from '../../server/runtime/wire/whatsapp-html-cards.ts';
import { createWhatsAppReplyDeliverer } from '../../server/runtime/wire/whatsapp-replies.ts';

const DUCK_SVG_HTML = `<div style="max-width:800px;margin:0 auto;border-radius:16px;overflow:hidden">
<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 800 600" role="img" aria-label="A yellow duck on a pond">
  <rect width="800" height="600" fill="#8fd3ff"/>
  <ellipse cx="400" cy="480" rx="340" ry="90" fill="#329dca"/>
  <ellipse cx="370" cy="346" rx="180" ry="100" fill="#ffd02e"/>
  <circle cx="518" cy="214" r="84" fill="#ffe978"/>
</svg>
</div>`;

const INTERACTIVE_CARD_HTML = `<div class="calc">
  <h2>Budget calculator</h2>
  <input type="range" min="1" max="100" value="50"/>
  <button>Apply</button>
</div>`;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function createFakeTransport(options: { withMedia?: boolean; failMedia?: boolean } = {}) {
  const { withMedia = true, failMedia = false } = options;
  const connects: Array<{ handlers: WhatsAppTransportHandlers }> = [];
  const sentText: Array<{ jid: string; text: string }> = [];
  const sentMedia: Array<{ jid: string; media: WhatsAppOutboundMediaPayload }> = [];
  let seq = 0;

  const transport: WhatsAppTransport = {
    async connect(connectOptions: WhatsAppTransportConnectOptions) {
      connects.push({ handlers: connectOptions.handlers });
      return {
        async sendText(jid: string, text: string) {
          sentText.push({ jid, text });
          seq += 1;
          return `wa-text-${seq}`;
        },
        ...(withMedia
          ? {
              async sendMedia(jid: string, media: WhatsAppOutboundMediaPayload) {
                if (failMedia) throw new Error('media upload failed');
                sentMedia.push({ jid, media });
                seq += 1;
                return `wa-media-${seq}`;
              },
            }
          : {}),
        async sendPresence() {},
        async markRead() {},
        async logout() {},
        async close() {},
      };
    },
  };
  return { transport, connects, sentText, sentMedia };
}

async function setupWhatsApp(options?: { withMedia?: boolean; failMedia?: boolean }) {
  const db = new DatabaseSync(':memory:');
  const fake = createFakeTransport(options);
  const whatsapp = new WhatsAppService({
    db,
    secret: 'secret-value-for-wa-html-cards-test',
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

const emptyApprovals = {
  listPending: () => [],
  surfaceNewAsks: async () => [],
} as unknown as WhatsAppApprovalBridge;

describe('WhatsApp show_html visual card delivery', () => {
  it('extracts standalone SVG cards, skips interactive HTML, and renders valid PNG bytes', () => {
    const svg = extractStandaloneSvg(DUCK_SVG_HTML);
    assert.ok(svg?.startsWith('<svg '));
    assert.equal(extractStandaloneSvg(INTERACTIVE_CARD_HTML), null);
    assert.equal(
      extractStandaloneSvg(
        `<div><p>${'Long narrative text outside the icon. '.repeat(6)}</p><svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg></div>`,
      ),
      null,
    );

    const rendered = renderWhatsAppHtmlCards([
      { title: 'A sunny duck on a pond', html: DUCK_SVG_HTML },
      { title: 'Budget calculator', html: INTERACTIVE_CARD_HTML },
    ]);
    assert.equal(rendered.images.length, 1);
    assert.equal(rendered.hasUnrenderedCards, true);
    assert.equal(rendered.images[0]!.fileName, 'a-sunny-duck-on-a-pond.png');
    assert.ok(rendered.images[0]!.png.subarray(0, 8).equals(PNG_MAGIC));
  });

  it('sends standalone SVG show_html cards as WhatsApp PNG images with the reply caption', async () => {
    const { db, fake, whatsapp } = await setupWhatsApp();
    const entries = [
      { id: '1', kind: 'botroom.input', data: { runId: 'run-duck' } },
      {
        id: '2',
        model: [
          {
            role: 'assistant',
            stopReason: 'toolUse',
            content: [
              {
                type: 'toolCall',
                id: 'call-duck',
                name: 'show_html',
                arguments: { title: 'A sunny duck on a pond', html: DUCK_SVG_HTML },
              },
            ],
          },
        ],
      },
      {
        id: '3',
        model: [
          {
            role: 'toolResult',
            toolCallId: 'call-duck',
            toolName: 'show_html',
            isError: false,
            content: [{ type: 'text', text: '{"shown":true}' }],
          },
        ],
      },
      {
        id: '4',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: 'Here is a cheerful yellow duck enjoying a sunny pond.',
          },
        ],
      },
    ];
    assert.equal(extractTurnHtmlCards(entries, new Set(['run-duck'])).length, 1);

    const deliverer = createWhatsAppReplyDeliverer({
      whatsapp,
      store: { db, log: () => {} },
      transcript: async () => ({ entries }),
      approvals: emptyApprovals,
      botUrl: (id) => `https://botroom.example/b/${id}`,
      now: () => Date.now(),
      multiSlicePollMs: 5,
      multiSliceMaxWaitMs: 50,
      continuationWaitMs: 50,
    });

    await deliverer.deliverRunReply({
      account: 'owner',
      chatId: 'chat-1',
      bot: { id: 'bot-acc', name: 'AccountantBot' },
      rootRunId: 'run-duck',
      primaryRunId: 'run-duck',
      sliceIds: ['run-duck'],
      startedAt: Date.now() - 1000,
      preAskKeys: new Set(),
    });

    assert.equal(fake.sentMedia.length, 1);
    assert.equal(fake.sentText.length, 0);
    assert.equal(fake.sentMedia[0]!.media.kind, 'image');
    assert.equal(fake.sentMedia[0]!.media.mime, 'image/png');
    assert.equal(fake.sentMedia[0]!.media.fileName, 'a-sunny-duck-on-a-pond.png');
    assert.ok(fake.sentMedia[0]!.media.bytes.subarray(0, 8).equals(PNG_MAGIC));
    assert.equal(
      fake.sentMedia[0]!.media.caption,
      '[AccountantBot]\nHere is a cheerful yellow duck enjoying a sunny pond.',
    );
    await whatsapp.close();
  });

  it('includes a Botroom link for interactive show_html cards and falls back cleanly when media send fails', async () => {
    const interactive = await setupWhatsApp();
    const interactiveDeliverer = createWhatsAppReplyDeliverer({
      whatsapp: interactive.whatsapp,
      store: { db: interactive.db, log: () => {} },
      transcript: async () => ({
        entries: [
          { id: '1', kind: 'botroom.input', data: { runId: 'run-calc' } },
          {
            id: '2',
            model: [
              {
                role: 'assistant',
                stopReason: 'toolUse',
                content: [
                  {
                    type: 'toolCall',
                    id: 'call-calc',
                    name: 'show_html',
                    arguments: { title: 'Budget calculator', html: INTERACTIVE_CARD_HTML },
                  },
                ],
              },
            ],
          },
          {
            id: '3',
            model: [{ role: 'toolResult', toolCallId: 'call-calc', isError: false, content: [] }],
          },
          {
            id: '4',
            model: [{ role: 'assistant', stopReason: 'stop', content: 'Calculator is ready.' }],
          },
        ],
      }),
      approvals: emptyApprovals,
      botUrl: (id) => `https://botroom.example/b/${id}`,
      now: () => Date.now(),
      multiSlicePollMs: 5,
      multiSliceMaxWaitMs: 50,
      continuationWaitMs: 50,
    });

    await interactiveDeliverer.deliverRunReply({
      account: 'owner',
      chatId: 'chat-1',
      bot: { id: 'bot-acc', name: 'AccountantBot' },
      rootRunId: 'run-calc',
      primaryRunId: 'run-calc',
      sliceIds: ['run-calc'],
      startedAt: Date.now() - 1000,
      preAskKeys: new Set(),
    });
    assert.equal(interactive.fake.sentMedia.length, 0);
    assert.equal(interactive.fake.sentText.length, 1);
    assert.match(interactive.fake.sentText[0]!.text, /Calculator is ready\./);
    assert.match(interactive.fake.sentText[0]!.text, /https:\/\/botroom\.example\/b\/bot-acc/);
    await interactive.whatsapp.close();

    const failing = await setupWhatsApp({ failMedia: true });
    const fallbackDeliverer = createWhatsAppReplyDeliverer({
      whatsapp: failing.whatsapp,
      store: { db: failing.db, log: () => {} },
      transcript: async () => ({
        entries: [
          { id: '1', kind: 'botroom.input', data: { runId: 'run-fb' } },
          {
            id: '2',
            model: [
              {
                role: 'assistant',
                stopReason: 'toolUse',
                content: [
                  {
                    type: 'toolCall',
                    id: 'call-fb',
                    name: 'show_html',
                    arguments: { title: 'Duck', html: DUCK_SVG_HTML },
                  },
                ],
              },
            ],
          },
          {
            id: '3',
            model: [{ role: 'toolResult', toolCallId: 'call-fb', isError: false, content: [] }],
          },
          {
            id: '4',
            model: [{ role: 'assistant', stopReason: 'stop', content: 'Here is your duck.' }],
          },
        ],
      }),
      approvals: emptyApprovals,
      botUrl: (id) => `https://botroom.example/b/${id}`,
      now: () => Date.now(),
      multiSlicePollMs: 5,
      multiSliceMaxWaitMs: 50,
      continuationWaitMs: 50,
    });
    await fallbackDeliverer.deliverRunReply({
      account: 'owner',
      chatId: 'chat-1',
      bot: { id: 'bot-acc', name: 'AccountantBot' },
      rootRunId: 'run-fb',
      primaryRunId: 'run-fb',
      sliceIds: ['run-fb'],
      startedAt: Date.now() - 1000,
      preAskKeys: new Set(),
    });
    assert.equal(failing.fake.sentText.length, 1);
    assert.match(failing.fake.sentText[0]!.text, /Here is your duck\./);
    assert.match(failing.fake.sentText[0]!.text, /https:\/\/botroom\.example\/b\/bot-acc/);
    await failing.whatsapp.close();
  });

  it('does not send the acknowledgement again when the turn ends without another answer', async () => {
    const line = 'I’ll look for the contract first.';
    const { db, fake, whatsapp } = await setupWhatsApp();
    let asked = 1;
    const deliverer = createWhatsAppReplyDeliverer({
      whatsapp,
      store: { db, log: () => {} },
      transcript: async () => ({
        entries: [
          { id: '1', kind: 'botroom.input', data: { runId: 'run-ack' } },
          { id: '2', model: [{ role: 'assistant', stopReason: 'toolUse', content: line }] },
        ],
      }),
      approvals: {
        ...emptyApprovals,
        surfaceNewAsks: async () => Array.from({ length: asked }, () => ({})),
      } as unknown as WhatsAppApprovalBridge,
      botUrl: () => null,
      now: () => Date.now(),
      multiSlicePollMs: 5,
      multiSliceMaxWaitMs: 50,
      continuationWaitMs: 50,
    });
    const deliver = () =>
      deliverer.deliverRunReply({
        account: 'owner',
        chatId: 'chat-1',
        bot: { id: 'bot-pa', name: 'PA' },
        rootRunId: 'run-ack',
        primaryRunId: 'run-ack',
        sliceIds: ['run-ack'],
        startedAt: Date.now() - 1000,
        preAskKeys: new Set(),
        acknowledgement: line,
      });
    await deliver();
    assert.equal(fake.sentText.length, 0);
    asked = 0;
    await deliver();
    assert.deepEqual(
      fake.sentText.map((sent) => sent.text),
      ['[PA]\nDone. Open Botroom to review.'],
    );
    await whatsapp.close();
  });

  it('tells bots in <whatsapp_channel> that interactive show_html cards do not render inline on WhatsApp', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE runs (id TEXT PRIMARY KEY, requestId TEXT NOT NULL)');
    const messages = withWhatsAppChannelSection(
      [{ role: 'system', content: '', timestamp: 0, sections: { botroom: 'x' } }],
      { id: 'r1', rootRunId: 'r1', requestId: 'wa-123' },
      db,
    );
    const section = String(messages[0]!.sections?.whatsapp_channel ?? '');
    assert.match(section, /show_html/);
    assert.match(section, /SVG/i);
  });
});
