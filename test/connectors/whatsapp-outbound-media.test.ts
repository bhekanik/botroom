import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { Type } from 'typebox';
import {
  WHATSAPP_MAX_IMAGE_BYTES,
  classifyWhatsAppMediaKind,
  detectWhatsAppMediaMime,
  isOggOpus,
} from '../../server/connectors/whatsapp/media-mime.ts';
import { createWhatsAppVoiceNoteSynthesizer } from '../../server/connectors/whatsapp/voice-note.ts';
import { WhatsAppService } from '../../server/connectors/whatsapp/service.ts';
import { buildWhatsAppTools } from '../../server/connectors/whatsapp/tools.ts';
import type {
  WhatsAppOutboundMediaPayload,
  WhatsAppTransport,
  WhatsAppTransportConnectOptions,
  WhatsAppTransportHandlers,
} from '../../server/connectors/whatsapp/types.ts';
import { createWhatsAppMediaResolver } from '../../server/runtime/wire/whatsapp-outbound-media.ts';
import type { RunRow } from '../../server/store/index.ts';

function createFakeMediaTransport() {
  const connects: Array<{ handlers: WhatsAppTransportHandlers }> = [];
  const sentText: Array<{ jid: string; text: string }> = [];
  const sentMedia: Array<{ jid: string; media: WhatsAppOutboundMediaPayload }> = [];
  let seq = 0;

  const transport: WhatsAppTransport = {
    async connect(options: WhatsAppTransportConnectOptions) {
      connects.push({ handlers: options.handlers });
      return {
        async sendText(jid: string, text: string) {
          sentText.push({ jid, text });
          seq += 1;
          return `wa-text-${seq}`;
        },
        async sendMedia(jid: string, media: WhatsAppOutboundMediaPayload) {
          sentMedia.push({ jid, media });
          seq += 1;
          return `wa-media-${seq}`;
        },
        async sendPresence() {},
        async markRead() {},
        async logout() {},
        async close() {},
      };
    },
  };
  return { transport, connects, sentText, sentMedia };
}

describe('WhatsApp outbound media MIME detection and classification', () => {
  it('detects MIME from hints, filenames, and magic bytes, and falls back large images to documents', () => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const pdfBytes = Buffer.from('%PDF-1.7\n1 0 obj\n', 'utf8');
    const oggBytes = Buffer.from('OggS\x00\x02', 'binary');

    assert.equal(detectWhatsAppMediaMime('chart.png', Buffer.from('x')), 'image/png');
    assert.equal(detectWhatsAppMediaMime('report.pdf', Buffer.from('x')), 'application/pdf');
    assert.equal(detectWhatsAppMediaMime('no-extension', pngBytes), 'image/png');
    assert.equal(detectWhatsAppMediaMime('no-extension', pdfBytes), 'application/pdf');
    assert.equal(detectWhatsAppMediaMime('no-extension', oggBytes), 'audio/ogg');

    assert.equal(classifyWhatsAppMediaKind('image/png', 1024), 'image');
    assert.equal(classifyWhatsAppMediaKind('image/png', WHATSAPP_MAX_IMAGE_BYTES + 1), 'document');
    assert.equal(classifyWhatsAppMediaKind('application/pdf', 2048), 'document');
    assert.equal(classifyWhatsAppMediaKind('audio/ogg', 2048), 'audio');
  });
});

describe('WhatsAppService outbound media delivery', () => {
  it('sends images, PDFs, audio with follow-up caption, and oversized captions cleanly', async () => {
    const db = new DatabaseSync(':memory:');
    const fake = createFakeMediaTransport();
    const service = new WhatsAppService({
      db,
      secret: 'secret-value-for-outbound-media-test',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
    });
    await service.startPairing('owner', { ownerPhone: '+447700900123' });
    fake.connects[0]!.handlers.onOpen({
      botJid: '447700900456:1@s.whatsapp.net',
      botPhone: '+447700900456',
    });

    const imgResult = await service.sendMediaToOwner('owner', {
      bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      fileName: 'chart.png',
      caption: '**Q4 chart** ready.',
      botId: 'bot-pa',
      botName: 'PA',
      chatId: 'chat-1',
      runId: 'run-1',
    });
    assert.equal(imgResult.mediaKind, 'image');
    assert.equal(imgResult.mime, 'image/png');
    assert.equal(fake.sentMedia.length, 1);
    assert.equal(fake.sentMedia[0]!.media.kind, 'image');
    assert.equal(fake.sentMedia[0]!.media.caption, '[PA]\n*Q4 chart* ready.');

    const pdfResult = await service.sendMediaToOwner('owner', {
      bytes: Buffer.from('%PDF-1.7\nbody', 'utf8'),
      fileName: 'invoice.pdf',
      caption: 'Invoice attached.',
      botId: 'bot-pa',
      botName: 'PA',
      chatId: 'chat-1',
      runId: 'run-2',
    });
    assert.equal(pdfResult.mediaKind, 'document');
    assert.equal(pdfResult.mime, 'application/pdf');
    assert.equal(fake.sentMedia[1]!.media.fileName, 'invoice.pdf');

    const audioResult = await service.sendMediaToOwner('owner', {
      bytes: Buffer.from('OggS-audio-data'),
      fileName: 'summary.ogg',
      caption: 'Here is the voice summary.',
      botId: 'bot-pa',
      botName: 'PA',
      chatId: 'chat-1',
      runId: 'run-3',
    });
    assert.equal(audioResult.mediaKind, 'audio');
    assert.equal(audioResult.messageIds.length, 2);
    assert.equal(fake.sentMedia[2]!.media.caption, undefined);
    assert.equal(fake.sentText[0]!.text, 'Here is the voice summary.');

    const longCaption = 'Detail line. '.repeat(120);
    const longResult = await service.sendMediaToOwner('owner', {
      bytes: Buffer.from('%PDF-1.7\nlong', 'utf8'),
      fileName: 'brief.pdf',
      caption: longCaption,
      botId: 'bot-pa',
      botName: 'PA',
      chatId: 'chat-1',
      runId: 'run-4',
    });
    assert.equal(longResult.messageIds.length, 2);
    assert.equal(fake.sentMedia[3]!.media.caption, undefined);
    assert.match(fake.sentText[1]!.text, /Detail line\./);

    await assert.rejects(
      () =>
        service.sendMediaToOwner('owner', {
          bytes: Buffer.alloc(26 * 1024 * 1024),
          fileName: 'huge.pdf',
        }),
      /25 MB/i,
    );

    await service.close();
  });

  it('resolves artifacts, attachments, and bot computer files with scope and vault-leak guards', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'botroom-wa-media-'));
    t.after(async () => {
      await rm(dir, { recursive: true, force: true });
    });
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE execution_jobs (id TEXT PRIMARY KEY, chatId TEXT NOT NULL, botId TEXT NOT NULL);
      CREATE TABLE artifacts (id TEXT PRIMARY KEY, jobId TEXT NOT NULL, name TEXT NOT NULL, bytes INTEGER NOT NULL, hash TEXT NOT NULL, data BLOB NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE artifact_saves (artifactId TEXT PRIMARY KEY, botId TEXT NOT NULL, chatId TEXT NOT NULL, entryId TEXT NOT NULL, account TEXT NOT NULL, key TEXT NOT NULL);
    `);

    const pdfData = Buffer.from('%PDF-1.7\nsaved-report', 'utf8');
    const secretTxt = Buffer.from('API_KEY=super-secret-token-999', 'utf8');
    db.prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)').run(
      'art-1',
      'saved:art-1',
      'report.pdf',
      pdfData.length,
      createHash('sha256').update(pdfData).digest('hex'),
      pdfData,
      Date.now(),
    );
    db.prepare('INSERT INTO artifact_saves VALUES (?,?,?,?,?,?)').run(
      'art-1',
      'bot-pa',
      'chat-1',
      'entry-1',
      'owner',
      'k-1',
    );
    db.prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)').run(
      'art-secret',
      'saved:art-secret',
      'notes.txt',
      secretTxt.length,
      createHash('sha256').update(secretTxt).digest('hex'),
      secretTxt,
      Date.now(),
    );
    db.prepare('INSERT INTO artifact_saves VALUES (?,?,?,?,?,?)').run(
      'art-secret',
      'bot-pa',
      'chat-1',
      'entry-2',
      'owner',
      'k-2',
    );
    db.prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)').run(
      'art-other',
      'saved:art-other',
      'other.pdf',
      pdfData.length,
      createHash('sha256').update(pdfData).digest('hex'),
      pdfData,
      Date.now(),
    );
    db.prepare('INSERT INTO artifact_saves VALUES (?,?,?,?,?,?)').run(
      'art-other',
      'bot-other',
      'chat-other',
      'entry-3',
      'account:other',
      'k-3',
    );

    const fake = createFakeMediaTransport();
    const whatsapp = new WhatsAppService({
      db,
      secret: 'secret-value-for-tool-media-test',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
    });
    await whatsapp.startPairing('owner', { ownerPhone: '+447700900123' });
    fake.connects[0]!.handlers.onOpen({
      botJid: '447700900456:1@s.whatsapp.net',
      botPhone: '+447700900456',
    });

    const resolveMedia = createWhatsAppMediaResolver({
      store: { db },
      execution: {
        artifact: (id) => db.prepare('SELECT * FROM artifacts WHERE id=?').get(String(id)) as never,
        artifactVisibleTo: (id, account) => {
          const row = db
            .prepare('SELECT account FROM artifact_saves WHERE artifactId=?')
            .get(id) as { account?: string } | undefined;
          return row?.account === account;
        },
      },
      attachments: {
        bytes: async (_chatId, id) => {
          assert.equal(id, 'att-photo-1');
          return {
            row: {
              id: 'att-photo-1',
              chatId: 'chat-1',
              accountId: 'owner',
              name: 'receipt.jpg',
              mime: 'image/jpeg',
              bytes: 4,
              hash: 'h',
              details: '{}',
              created: 0,
              expires: Date.now() + 60_000,
              status: 'ready',
            },
            bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
          };
        },
      },
      policy: {
        decide: () => ({
          decision: 'allow',
          reason: 'allowed in test',
          reasons: [],
          categories: [],
          revision: 1,
        }),
      },
      cloud: {
        readFile: async ({ path }) => ({
          name: path.split('/').at(-1) ?? 'out.pdf',
          bytes: Buffer.from('%PDF-1.7\nfrom-computer', 'utf8'),
        }),
      },
    });

    const runRow: RunRow = {
      id: 'run-1',
      chatId: 'chat-1',
      requestId: 'req-1',
      rootRunId: 'run-1',
      deadline: Date.now() + 60_000,
      status: 'running',
      created: Date.now(),
    };
    type ToolRunner = (
      args: Record<string, unknown>,
      api: { taskId: string },
      ctx: { abortSignal?: AbortSignal },
      chat: { id: string; lineage: string[] },
      bot: { id: string; name: string },
      capture: { run: RunRow; stopEpoch: number; route: string },
    ) => unknown;
    let runWhatsAppSend: ToolRunner | null = null;
    buildWhatsAppTools({
      tool: (_name, _desc, _params, run) => {
        runWhatsAppSend = run as ToolRunner;
        return {};
      },
      Type,
      whatsapp,
      resolveMedia,
      vault: {
        leaks: (_account, text) => text.includes('super-secret-token-999'),
      },
      accountOf: () => 'owner',
      policy: { decideToolCall: () => ({ decision: 'allow' }) },
      trustOfRoot: () => ({ labels: { integrity: 'trusted', confidentiality: 'private' } }),
      scheduledRoot: () => false,
      initiativeRoot: () => false,
      store: { run: () => runRow },
      continuations: { watchExternal: () => {} },
      publicOrigin: () => 'https://botroom.example',
    });

    assert.ok(runWhatsAppSend);
    const invoke = async (args: Record<string, unknown>) =>
      await runWhatsAppSend!(
        args,
        { taskId: randomUUID() },
        {},
        { id: 'chat-1', lineage: [] },
        { id: 'bot-pa', name: 'PA' },
        { run: runRow, stopEpoch: 0, route: '' },
      );

    const r1 = (await invoke({ artifactId: 'art-1', message: 'Monthly report' })) as {
      status: string;
      fileName: string;
    };
    assert.equal(r1.status, 'sent');
    assert.equal(r1.fileName, 'report.pdf');

    const r2 = (await invoke({ attachmentId: 'att-photo-1' })) as {
      status: string;
      mediaKind: string;
    };
    assert.equal(r2.status, 'sent');
    assert.equal(r2.mediaKind, 'image');

    const r3 = (await invoke({ path: 'charts/summary.pdf', jobId: 'job-1' })) as {
      status: string;
      fileName: string;
    };
    assert.equal(r3.status, 'sent');
    assert.equal(r3.fileName, 'summary.pdf');

    await assert.rejects(() => invoke({ artifactId: 'art-other' }), /not found/i);
    await assert.rejects(() => invoke({ artifactId: 'art-secret' }), /saved secret/i);
    await assert.rejects(() => invoke({ path: 'file.pdf' }), /jobId/i);
    await assert.rejects(() => invoke({}), /message or a file/i);
    const poll = { question: 'Which day?', options: ['Friday', 'Friday'] };
    await assert.rejects(() => invoke({ poll }), /different words/i);
    await assert.rejects(
      () => invoke({ poll: { ...poll, options: ['Friday', 'Monday'] }, artifactId: 'art-1' }),
      /separate calls/i,
    );
    await assert.rejects(
      () => invoke({ poll: { ...poll, options: ['Friday', 'super-secret-token-999'] } }),
      /saved secret/i,
    );

    await whatsapp.close();
  });

  it('detects Ogg Opus headers and synthesizes built-in TTS voice notes cleanly via whatsapp_send', async () => {
    const opusHeader = Buffer.concat([
      Buffer.from('OggS', 'ascii'),
      Buffer.alloc(24, 0),
      Buffer.from('OpusHead', 'ascii'),
      Buffer.alloc(16, 0),
    ]);
    const vorbisHeader = Buffer.concat([
      Buffer.from('OggS', 'ascii'),
      Buffer.alloc(24, 0),
      Buffer.from('\x01vorbis', 'binary'),
      Buffer.alloc(16, 0),
    ]);
    assert.equal(isOggOpus(opusHeader), true);
    assert.equal(isOggOpus(vorbisHeader), false);
    assert.equal(isOggOpus(Buffer.from('RIFF0000WAVE')), false);

    const speakCalls: Array<{ account: string; text: string; botId?: string | null }> = [];
    const synthOpus = createWhatsAppVoiceNoteSynthesizer(
      {
        async speak(account, input) {
          speakCalls.push({ account, text: input.text, botId: input.botId });
          return { bytes: Buffer.from('fake-mp3-bytes'), type: 'audio/mpeg' };
        },
      },
      { transcode: async () => opusHeader },
    );
    const opusOut = await synthOpus({
      account: 'owner',
      text: '**Morning brief:** Check [your calendar](https://example.com).',
      botId: 'bot-pa',
      chatId: 'chat-1',
    });
    assert.equal(opusOut.fileName, 'voice-note.ogg');
    assert.equal(opusOut.mime, 'audio/ogg');
    assert.equal(isOggOpus(opusOut.bytes), true);
    assert.equal(speakCalls[0]!.text, 'Morning brief: Check your calendar.');

    const synthFallback = createWhatsAppVoiceNoteSynthesizer(
      {
        async speak() {
          return { bytes: Buffer.from('fake-mp3-bytes'), type: 'audio/mpeg' };
        },
      },
      { transcode: async () => null },
    );
    const mp3Out = await synthFallback({
      account: 'owner',
      text: 'Quick update',
      botId: 'bot-pa',
      chatId: 'chat-1',
    });
    assert.equal(mp3Out.fileName, 'voice-note.mp3');
    assert.equal(mp3Out.mime, 'audio/mpeg');

    const db = new DatabaseSync(':memory:');
    const fake = createFakeMediaTransport();
    const whatsapp = new WhatsAppService({
      db,
      secret: 'secret-value-for-voice-note-test',
      transport: fake.transport,
      autoConnect: false,
      chunkDelayMs: 0,
    });
    await whatsapp.startPairing('owner', { ownerPhone: '+447700900123' });
    fake.connects[0]!.handlers.onOpen({
      botJid: '447700900456:1@s.whatsapp.net',
      botPhone: '+447700900456',
    });
    const runRow: RunRow = {
      id: 'run-voice-1',
      chatId: 'chat-1',
      requestId: 'wa-req-1',
      rootRunId: 'run-voice-1',
      deadline: Date.now() + 60_000,
      status: 'running',
      created: Date.now(),
    };
    type ToolRunner = (
      args: Record<string, unknown>,
      api: { taskId: string },
      ctx: { abortSignal?: AbortSignal },
      chat: { id: string; lineage: string[] },
      bot: { id: string; name: string },
      capture: { run: RunRow; stopEpoch: number; route: string },
    ) => unknown;
    let runWhatsAppSend: ToolRunner | null = null;
    let synthCount = 0;
    buildWhatsAppTools({
      tool: (_name, _desc, _params, run) => {
        runWhatsAppSend = run as ToolRunner;
        return {};
      },
      Type,
      whatsapp,
      synthesizeVoiceNote: async (input) => {
        synthCount += 1;
        return synthOpus(input);
      },
      vault: {
        leaks: (_account, text) => text.includes('super-secret-token-999'),
      },
      accountOf: () => 'owner',
      policy: { decideToolCall: () => ({ decision: 'allow' }) },
      trustOfRoot: () => ({ labels: { integrity: 'trusted', confidentiality: 'private' } }),
      scheduledRoot: () => false,
      initiativeRoot: () => false,
      store: { run: () => runRow },
      continuations: { watchExternal: () => {} },
      publicOrigin: () => 'https://botroom.example',
    });
    const invoke = async (args: Record<string, unknown>) =>
      await runWhatsAppSend!(
        args,
        { taskId: randomUUID() },
        {},
        { id: 'chat-1', lineage: [] },
        { id: 'bot-pa', name: 'PA' },
        { run: runRow, stopEpoch: 0, route: '' },
      );

    const res = (await invoke({ message: 'Here is your brief.', voiceNote: true })) as {
      status: string;
      mediaKind: string;
      mime: string;
      fileName: string;
    };
    assert.equal(res.status, 'sent');
    assert.equal(res.mediaKind, 'audio');
    assert.equal(res.mime, 'audio/ogg');
    assert.equal(res.fileName, 'voice-note.ogg');
    assert.equal(synthCount, 1);
    assert.equal(fake.sentMedia.length, 1);
    assert.equal(speakCalls.at(-1)!.text, 'PA here. Here is your brief.');
    assert.equal(fake.sentMedia[0]!.media.kind, 'audio');

    await assert.rejects(
      () => invoke({ message: 'Token super-secret-token-999', voiceNote: true }),
      /saved secret/i,
    );
    assert.equal(synthCount, 1);
    await assert.rejects(() => invoke({ voiceNote: true }), /message text/i);
    await assert.rejects(
      () => invoke({ message: 'Hi', voiceNote: true, artifactId: 'art-1' }),
      /Cannot combine voiceNote/i,
    );

    await whatsapp.close();
  });
});
