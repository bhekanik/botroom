import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { WhatsAppService } from '../../server/connectors/whatsapp/service.ts';
import type {
  WhatsAppOutboundMediaPayload,
  WhatsAppTransportHandlers,
} from '../../server/connectors/whatsapp/types.ts';
import { VoiceError } from '../../server/voice/speech-errors.ts';
import { withWhatsAppChannelSection } from '../../server/conversation/prompt/whatsapp-channel-context.ts';
import { wireWhatsAppInbound } from '../../server/runtime/wire/whatsapp-inbound.ts';
import {
  prepareVoiceReply,
  speechFailure,
} from '../../server/runtime/wire/whatsapp-voice-replies.ts';

const OGG_OPUS = Buffer.concat([
  Buffer.from('OggS'),
  Buffer.alloc(24),
  Buffer.from('OpusHead'),
  Buffer.alloc(16),
]);

async function setup(
  t: TestContext,
  reply: string,
  options: { speechFails?: boolean; secret?: boolean } = {},
) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE bot_aliases (name TEXT NOT NULL, botId TEXT NOT NULL)');
  db.exec(
    'CREATE TABLE journal_entries (seq INTEGER, chatId TEXT, kind TEXT, authorKind TEXT, runId TEXT, payloadJson TEXT, createdAt INTEGER)',
  );
  const texts: string[] = [];
  const media: WhatsAppOutboundMediaPayload[] = [];
  const spoken: string[] = [];
  const requestIds: string[] = [];
  const logs: string[] = [];
  let handlers: WhatsAppTransportHandlers | undefined;
  let sequence = 0;
  const whatsapp = new WhatsAppService({
    db,
    secret: 'secret-value-for-wa-voice-reply-test',
    autoConnect: false,
    chunkDelayMs: 0,
    transport: {
      async connect(connection) {
        handlers = connection.handlers;
        return {
          async sendText(_jid, text) {
            texts.push(text);
            return `out-${(sequence += 1)}`;
          },
          async sendMedia(_jid, payload) {
            media.push(payload);
            return `out-${(sequence += 1)}`;
          },
          async logout() {},
          async close() {},
        };
      },
    },
  });
  t.after(() => whatsapp.close());
  await whatsapp.startPairing('owner', { ownerPhone: '+447700900123' });
  handlers!.onOpen({ botJid: '447700900456:1@s.whatsapp.net', botPhone: '+447700900456' });

  let finished: () => void = () => {};
  wireWhatsAppInbound({
    burst: { quietMs: 0, mediaQuietMs: 0, maxMs: 0 },
    whatsapp,
    store: {
      bots: () => [{ id: 'bot-pa', name: 'PA' }],
      db,
      log: (_chatId, _kind, text) => {
        logs.push(text);
      },
      readLabels: () => (options.secret ? { confidentiality: 'secret' } : null),
    },
    privacy: { canSeeBot: () => true, ownsBot: () => true },
    desks: { ensure: async () => ({ id: 'desk-pa' }) },
    voice: { transcribe: async () => ({ text: 'What is on today?' }) },
    synthesizeVoiceNote: async ({ text }) => {
      spoken.push(text);
      if (options.speechFails) throw new Error('speech provider is down');
      return { bytes: OGG_OPUS, fileName: 'voice-note.ogg', mime: 'audio/ogg' };
    },
    submit: async (chatId, _content, requestId, _parent, submission) => {
      requestIds.push(requestId);
      submission.onAdmitted({
        kind: 'run',
        inputKind: 'botroom.input',
        originalRequestId: requestId,
        chatId,
        requestId,
        runId: 'run-1',
        rootRunId: 'run-1',
        deadline: 0,
        requester: 'owner',
      });
      return { id: 'run-1', wait: async () => {} };
    },
    transcript: async () => ({
      entries: [
        { kind: 'botroom.input', data: { runId: 'run-1' } },
        { id: 'e-1', model: [{ role: 'assistant', stopReason: 'stop', content: reply }] },
      ],
    }),
    publicOrigin: () => 'https://botroom.example',
  });
  whatsapp.sendReaction = async (_account, _target, emoji) => {
    if (emoji !== '👀') finished();
  };

  const receive = async (kind: 'audio' | 'text') => {
    const done = new Promise<void>((resolve) => {
      finished = resolve;
    });
    handlers!.onInboundMessage!({
      waMessageId: `IN-${kind}`,
      senderJid: '447700900123@s.whatsapp.net',
      senderPhone: '+447700900123',
      text: kind === 'text' ? 'What is on today?' : '',
      quotedMessageId: null,
      media:
        kind === 'audio'
          ? {
              kind: 'audio',
              mime: 'audio/ogg; codecs=opus',
              fileName: null,
              caption: '',
              download: async () => Buffer.from('incoming-voice-note'),
            }
          : null,
      timestampMs: Date.now(),
    });
    await done;
  };
  return { receive, texts, media, spoken, requestIds, logs };
}

describe('WhatsApp voice replies', () => {
  it('answers a voice note with a voice note and sends its links as text', async (t) => {
    const chat = await setup(
      t,
      'Two things today.\n\n- **Dentist** at 12:20\n- Read [the brief](https://example.org/brief)',
    );
    await chat.receive('audio');
    assert.deepEqual(chat.spoken, ['PA here. Two things today. Dentist at 12:20. Read the brief.']);
    assert.equal(chat.media.length, 1);
    assert.equal(chat.media[0]!.kind, 'audio');
    assert.deepEqual(chat.texts, ['[PA]\nthe brief: https://example.org/brief']);
    assert.deepEqual(chat.requestIds, ['wa-vn-IN-audio']);
  });

  it('answers a typed message with text', async (t) => {
    const chat = await setup(t, 'Nothing is booked.');
    await chat.receive('text');
    assert.deepEqual(chat.texts, ['[PA]\nNothing is booked.']);
    assert.equal(chat.media.length, 0);
    assert.deepEqual(chat.requestIds, ['wa-IN-text']);
  });

  it('sends the text once and logs why when speech fails', async (t) => {
    const chat = await setup(t, 'Nothing is booked.', { speechFails: true });
    await chat.receive('audio');
    assert.deepEqual(chat.texts, ['[PA]\nNothing is booked.']);
    assert.equal(chat.media.length, 0);
    assert.ok(chat.logs.some((line) => line.includes('speech provider is down')));

    const both = new VoiceError('The first voice took too long.');
    both.failures = ['One: took too long.', 'Two: limit reached.'];
    assert.equal(speechFailure(both), 'One: took too long. Two: limit reached.');
  });

  it('never speaks an answer that used a secret', async (t) => {
    const chat = await setup(t, 'The code is 4821.', { secret: true });
    await chat.receive('audio');
    assert.deepEqual(chat.spoken, []);
    assert.equal(chat.media.length, 0);
    assert.ok(!chat.texts.join('\n').includes('4821'));
  });

  it('keeps answers that need a screen as text', () => {
    assert.equal(prepareVoiceReply('Run this:\n\n```sh\nnpm test\n```'), null);
    assert.equal(prepareVoiceReply('| Day | Plan |\n| --- | --- |\n| Mon | Gym |'), null);
    assert.equal(prepareVoiceReply('Long answer. '.repeat(200)), null);
    assert.equal(prepareVoiceReply(''), null);
    assert.equal(
      prepareVoiceReply('See https://example.org/a and https://example.org/a')?.links,
      'https://example.org/a',
    );
  });

  it('tells the bot to write for listening across continuation slices of a voice note', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE runs (id TEXT PRIMARY KEY, requestId TEXT NOT NULL)');
    const insert = db.prepare('INSERT INTO runs (id, requestId) VALUES (?, ?)');
    insert.run('voice', 'wa-vn-1');
    insert.run('typed', 'wa-1');
    const sectionFor = (rootRunId: string) =>
      String(
        withWhatsAppChannelSection(
          [{ role: 'system', content: '', timestamp: 0, sections: { botroom: 'x' } }],
          { id: 'slice', rootRunId, requestId: 'continuation' },
          db,
        )[0]!.sections?.whatsapp_channel ?? '',
      );
    assert.match(sectionFor('voice'), /<whatsapp_voice_note>/);
    assert.doesNotMatch(sectionFor('typed'), /<whatsapp_voice_note>/);
  });
});
