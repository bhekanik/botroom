import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, it } from 'node:test';
import { askCard, askQuestion, createDesk, createPhone, until } from './fixtures/whatsapp-desk.ts';

const HOUR = 60 * 60_000;
const media = (kind: 'audio' | 'image' | 'document' | 'video' | 'sticker', content: string) => ({
  kind,
  mime: {
    audio: 'audio/ogg',
    image: 'image/jpeg',
    document: 'application/pdf',
    video: 'video/mp4',
    sticker: 'image/webp',
  }[kind],
  fileName: kind === 'document' ? 'lease.pdf' : null,
  caption: '',
  seconds: 4,
  download: async () => Buffer.from(content),
});

describe('WhatsApp understands what is sent', () => {
  it('reads messages sent in a row, with photos, as one request', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'These are the receipts');
    for (const id of ['m2', 'm3', 'm4', 'm5', 'm6'])
      desk.phone.say(id, '', { media: media('image', id) });
    desk.phone.say('m7', 'Total them please');
    const first = await desk.turn(1);
    const second = await desk.turn(2);
    assert.match(first.content, /^\[I sent 5 files together[^\]]*\]\nThese are the receipts/);
    assert.match(first.content, /Total them please$/);
    assert.equal(first.attachments.length, 4);
    assert.equal(second.attachments.length, 1);
    assert.equal(second.rootRunId, first.runId);
    desk.finish(first, 'They total £42.');
    await until(() => desk.phone.sent.length === 1);
    await desk.follow();
    assert.deepEqual(desk.phone.texts(), ['[PA]\nThey total £42.']);
    assert.deepEqual(desk.phone.reactionsOn('m1'), ['👀', '✅']);
    await desk.close();
  });

  it('reads voice notes sent together, videos, stickers and documents', async () => {
    const desk = await createDesk();
    desk.phone.say('v1', '', { media: media('audio', 'book the dentist') });
    desk.phone.say('v2', '', { media: media('audio', 'and the barber') });
    const voice = await desk.turn(1);
    assert.match(voice.content, /book the dentist[\s\S]*and the barber/);
    desk.finish(voice, 'Both are booked.');
    await until(() => desk.phone.sent.length === 1);
    assert.equal(desk.phone.last().mediaKind, 'audio');

    desk.phone.say('f1', 'What is broken here?', { media: media('video', 'mp4') });
    const video = await desk.turn(2);
    assert.match(
      video.content,
      /What is broken here\?[\s\S]*said in the video\]: words in the video/,
    );
    assert.deepEqual(
      desk.uploads.map((file) => file.mime),
      ['image/jpeg', 'video/mp4'],
    );
    desk.finish(video, 'The tap leaks.');
    await until(() => desk.phone.sent.length === 2);

    desk.phone.say('s1', '', { media: media('sticker', 'webp') });
    desk.phone.say('d1', '', { media: media('document', 'pdf') });
    const mixed = await desk.turn(3);
    assert.match(mixed.content, /sticker[\s\S]*lease\.pdf/);
    assert.equal(mixed.attachments.length, 2);
    await desk.close();
  });

  it('marks forwarded messages and reads the photo that a reply points to', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Meet at 9, says Sam', { forwarded: true });
    const forwarded = await desk.turn(1);
    assert.match(forwarded.content, /^\[Forwarded message, not my own words\]\nMeet at 9/);
    desk.finish(forwarded, 'Noted.');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.say('m2', 'What was the price on this?', {
      quotedMessageId: 'old-photo',
      quotedMedia: media('image', 'old'),
    });
    const reply = await desk.turn(2);
    assert.equal(reply.attachments.length, 1);
    await desk.close();
  });

  it('says what went wrong with an attachment and still answers the rest', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Summarise my day');
    desk.phone.say('m2', '', {
      media: {
        ...media('image', ''),
        download: async () => {
          throw new Error('gone');
        },
      },
    });
    const turn = await desk.turn(1);
    assert.equal(turn.content, 'Summarise my day');
    assert.match(desk.phone.texts()[0]!, /couldn’t download that attachment/);
    assert.deepEqual(desk.phone.reactionsOn('m2'), ['❌']);
    await desk.close();
  });
});

describe('WhatsApp never loses a message', () => {
  it('answers a late message, says so to the bot, and explains one that is too old', async () => {
    const desk = await createDesk();
    desk.whatsapp.store.upsertConnection('owner', { linkedAt: Date.now() - 48 * HOUR }, Date.now());
    desk.phone.say('late', 'Is my train on time?', { timestampMs: Date.now() - 2 * HOUR });
    const turn = await desk.turn(1);
    assert.match(turn.content, /^\[Sent 2 hours ago; WhatsApp delivered it late\]\nIs my train/);
    desk.phone.say('old', 'Order lunch', { timestampMs: Date.now() - 20 * HOUR });
    await until(() => desk.phone.sent.length === 1);
    assert.match(desk.phone.last().text, /20 hours late, so I have not acted on it/);
    assert.equal(desk.phone.last().quote?.waMessageId, 'old');
    assert.equal(desk.turns.length, 1);
    await desk.close();
  });

  it('picks up a message that a restart interrupted, once', async () => {
    const phone = createPhone();
    const first = await createDesk({
      phone,
      burst: { quietMs: 60_000, mediaQuietMs: 60_000, maxMs: 60_000 },
    });
    phone.say('m1', 'Book a table');
    phone.say('p1', '', { media: media('image', 'menu') });
    await until(() => first.whatsapp.store.openTurns('owner', 'received').length === 2);
    await first.close();
    const second = await createDesk({ phone, store: first.store });
    phone.say('m1', 'Book a table');
    const turn = await second.turn(1);
    assert.equal(turn.content, 'Book a table');
    await until(() => phone.texts().some((text) => /couldn’t read this one/.test(text)));
    second.finish(turn, 'Booked for eight.');
    await until(
      () =>
        phone.texts().includes('Booked for eight.') ||
        phone.texts().includes('[PA]\nBooked for eight.'),
    );
    await second.follow();
    assert.equal(second.turns.length, 1);
    await second.close();
  });
});

describe('WhatsApp never loses an answer', () => {
  it('delivers the answer after a time-out, after a restart, and from a result run', async () => {
    const phone = createPhone();
    const first = await createDesk({ phone, multiSliceMaxWaitMs: 0 });
    phone.say('m1', 'Compare the quotes');
    const turn = await first.turn(1);
    turn.end();
    await sleep(20);
    await first.close();

    const second = await createDesk({ phone, store: first.store });
    await second.follow();
    assert.equal(phone.sent.length, 0);
    second.finish(turn, 'I started. The result follows.');
    await second.follow();
    assert.equal(phone.sent.length, 1);
    assert.equal(phone.last().quote?.waMessageId, 'm1');

    const result = second.begin(turn.chatId, `${turn.requestId}-result`);
    second.record(turn.chatId, result, 'Quote two is the best value.');
    await second.follow();
    await second.follow();
    assert.equal(phone.sent.length, 2);
    assert.match(phone.last().text, /Quote two is the best value\./);
    assert.deepEqual(phone.reactionsOn('m1'), ['👀', '✅']);
    await second.close();
  });

  it('keeps an answer while WhatsApp is disconnected and sends it once on return', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'What is due?');
    const turn = await desk.turn(1);
    desk.phone.drop();
    desk.finish(turn, 'The invoice is due.');
    await sleep(60);
    assert.equal(desk.phone.sent.length, 0);
    desk.phone.restore();
    await until(() => desk.whatsapp.isConnected('owner'));
    await sleep(2_600);
    desk.phone.restore();
    await desk.follow();
    await desk.follow();
    assert.deepEqual(desk.phone.texts(), ['[PA]\nThe invoice is due.']);
    await desk.close();
  });

  it('brings later results and reminders, and never internal prompts or web replies', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Remind me at five');
    const turn = await desk.turn(1);
    desk.finish(turn, 'I will.');
    await until(() => desk.phone.sent.length === 1);
    desk.record(turn.chatId, null, 'Internal prompt for a job', { kind: 'outcome', origin: 'job' });
    desk.record(turn.chatId, null, 'It is five. Call Sam.', { kind: 'outcome', origin: 'wake' });
    await desk.follow();
    assert.deepEqual(desk.phone.texts(), ['[PA]\nI will.', 'It is five. Call Sam.']);

    desk.record(turn.chatId, null, 'typed on the web', { author: 'person', requestId: 'web-1' });
    desk.record(turn.chatId, desk.begin(turn.chatId, 'web-1'), 'Answer on the web');
    await desk.follow();
    assert.equal(desk.phone.sent.length, 2);
    await desk.close();
  });

  it('sends later results only when updates are on, and answers either way', async () => {
    const desk = await createDesk();
    desk.phone.say('c1', '/updates off');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.say('m1', 'Hello');
    const turn = await desk.turn(1);
    desk.finish(turn, 'Hi.');
    await until(() => desk.phone.sent.length === 2);
    desk.record(turn.chatId, null, 'A reminder', { kind: 'outcome', origin: 'wake' });
    await desk.follow();
    assert.equal(desk.phone.sent.length, 2);
    await desk.close();
  });

  it('says why nothing came back instead of sending a placeholder', async () => {
    const desk = await createDesk({ runFailure: () => ({ kind: 'credits' }) });
    desk.phone.say('m1', 'Plan my trip');
    const turn = await desk.turn(1);
    desk.finish(turn, '', 'failed');
    await sleep(20);
    assert.equal(desk.phone.sent.length, 0);
    await desk.follow();
    await desk.follow();
    assert.equal(desk.phone.sent.length, 1);
    assert.match(desk.phone.last().text, /PA/);
    assert.doesNotMatch(desk.phone.last().text, /Open Botroom to review/);
    assert.deepEqual(desk.phone.reactionsOn('m1'), ['👀', '❌']);
    await desk.close();
  });

  it('keeps a secret answer out of WhatsApp when the follower delivers it', async () => {
    const desk = await createDesk({ multiSliceMaxWaitMs: 0 });
    desk.phone.say('m1', 'Read the key');
    const turn = await desk.turn(1);
    turn.end();
    await sleep(20);
    desk.secrets.add(turn.runId);
    desk.finish(turn, 'The key is hunter2');
    await desk.follow();
    assert.equal(desk.phone.sent.length, 1);
    assert.doesNotMatch(desk.phone.last().text, /hunter2/);
    assert.match(desk.phone.last().text, /secret information/);
    await desk.close();
  });
});

describe('WhatsApp decisions', () => {
  it('approves by reaction after a restart, closes the card, and brings the result', async () => {
    const phone = createPhone();
    const first = await createDesk({ phone });
    phone.say('m1', 'Email the vendor');
    const turn = await first.turn(1);
    first.pending.push(askCard('c1'));
    first.finish(turn, '');
    await until(() => phone.sent.length === 1);
    assert.match(phone.last().text, /React 👍 to approve/);
    await first.close();

    const second = await createDesk({ phone, store: first.store, pending: [...first.pending] });
    phone.act({ kind: 'reaction', targetId: 'out-1', emoji: '👍' }, '+447700900999');
    phone.act({ kind: 'reaction', targetId: 'out-1', emoji: '😂' });
    await sleep(20);
    assert.equal(second.decisions.length, 0);
    phone.act({ kind: 'reaction', targetId: 'out-1', emoji: '👍🏾' });
    await until(() => second.decisions.length === 1);
    assert.deepEqual(second.decisions[0], { id: 'c1', decision: 'allow' });
    await until(() => phone.edits.length === 1);
    assert.match(phone.edits[0]!.text, /\*Approved\*/);
    assert.equal(phone.sent.length, 1);
    second.record(turn.chatId, turn.runId, 'The email is sent.');
    await second.follow();
    assert.deepEqual(phone.texts().slice(1), ['The email is sent.']);
    await second.close();
  });

  it('asks a question as a poll and takes a tap or a spoken answer', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Book the barber');
    const turn = await desk.turn(1);
    desk.pending.push(askQuestion('q1', ['Friday', 'Monday']));
    desk.finish(turn, '');
    await until(() => desk.phone.sent.length === 1);
    assert.equal(desk.phone.last().kind, 'poll');
    assert.deepEqual(desk.phone.last().options, ['Friday', 'Monday']);
    desk.phone.act({ kind: 'vote', targetId: 'out-1', options: ['Monday'] });
    await until(() => desk.decisions.length === 1);
    assert.equal(desk.decisions[0]!.decision, 'Monday');
    desk.phone.act({ kind: 'vote', targetId: 'out-1', options: ['Friday'] });
    await until(() => /already settled/.test(desk.phone.last().text));

    desk.pending.push(askQuestion('q2', ['Morning', 'Evening']));
    await desk.follow();
    desk.phone.say('v1', '', { media: media('audio', 'Evening.') });
    await until(() => desk.decisions.length === 2);
    assert.equal(desk.decisions[1]!.decision, 'Evening');
    await desk.close();
  });

  it('brings an approval raised later, and no stale, spoken or forwarded yes approves it', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Watch the listing');
    const turn = await desk.turn(1);
    desk.finish(turn, 'Watching.');
    await until(() => desk.phone.sent.length === 1);
    desk.pending.push(askCard('c1', 'Pay the deposit'));
    await desk.follow();
    await desk.follow();
    assert.equal(desk.phone.sent.length, 2);
    assert.match(desk.phone.last().text, /Pay the deposit/);
    desk.phone.say('y1', 'yes', { timestampMs: Date.now() - 10_000 });
    desk.phone.say('y2', 'yes', { forwarded: true });
    await sleep(60);
    desk.phone.say('y3', '', { media: media('audio', 'yes') });
    await sleep(80);
    assert.equal(desk.decisions.length, 0);
    desk.phone.say('y4', 'yes');
    await until(() => desk.decisions.length === 1);
    assert.deepEqual(desk.phone.reactionsOn('y4'), ['✅']);
    await desk.close();
  });

  it('retires a card that was decided somewhere else', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Email the vendor');
    const turn = await desk.turn(1);
    desk.pending.push(askCard('c1'));
    desk.finish(turn, '');
    await until(() => desk.phone.sent.length === 1);
    desk.pending.length = 0;
    await desk.follow();
    assert.match(desk.phone.edits[0]!.text, /No longer waiting/);
    desk.phone.say('y1', 'approve', { quotedMessageId: 'out-1' });
    await until(() => desk.phone.sent.length === 2);
    assert.match(desk.phone.last().text, /already settled/);
    assert.equal(desk.decisions.length, 0);
    await desk.close();
  });
});

describe('WhatsApp conversation', () => {
  it('uses an edit made at once, and passes a later edit on', async () => {
    const desk = await createDesk({ burst: { quietMs: 60, mediaQuietMs: 60, maxMs: 200 } });
    desk.phone.say('m1', 'Meet at nien');
    await sleep(10);
    desk.phone.act({ kind: 'edit', targetId: 'm1', text: 'Meet at nine' });
    const turn = await desk.turn(1);
    assert.equal(turn.content, 'Meet at nine');
    desk.phone.act({ kind: 'edit', targetId: 'm1', text: 'Meet at ten' });
    const edited = await desk.turn(2);
    assert.match(edited.content, /I edited my earlier message[\s\S]*Meet at ten$/);
    assert.equal(edited.rootRunId, turn.runId);
    desk.finish(turn, 'Set for ten.');
    await until(() => desk.phone.sent.length === 1);
    await desk.follow();
    assert.equal(desk.phone.sent.length, 1);
    await desk.close();
  });

  it('forgets a message deleted at once and stops the work of one deleted later', async () => {
    const desk = await createDesk({ burst: { quietMs: 60, mediaQuietMs: 60, maxMs: 200 } });
    desk.phone.say('m1', 'Wrong chat');
    await sleep(10);
    desk.phone.act({ kind: 'delete', targetId: 'm1' });
    await sleep(100);
    assert.equal(desk.turns.length, 0);
    desk.phone.say('m2', 'Order lunch');
    await desk.turn(1);
    await sleep(10);
    desk.phone.act({ kind: 'delete', targetId: 'm2' });
    await until(() => desk.phone.sent.length === 1);
    await sleep(20);
    assert.deepEqual(desk.stopped, ['desk-bot-pa']);
    assert.deepEqual(desk.phone.texts(), ['You deleted that message, so I stopped working on it.']);
    await desk.close();
  });

  it('quotes the question when the chat moved on, and names the bot only when it changes', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Find a flight');
    const flight = await desk.turn(1);
    desk.phone.say('m2', '@Scout what is the weather?');
    const weather = await desk.turn(2);
    desk.finish(flight, 'It leaves at ten.');
    await until(() => desk.phone.sent.length === 1);
    assert.equal(desk.phone.last().quote?.waMessageId, 'm1');
    assert.equal(desk.phone.last().quote?.text, 'Find a flight');
    desk.finish(weather, 'Dry all day.');
    await until(() => desk.phone.sent.length === 2);
    assert.deepEqual(desk.phone.texts(), ['[PA]\nIt leaves at ten.', '[Scout]\nDry all day.']);
    desk.phone.say('m3', 'And tomorrow?');
    const next = await desk.turn(3);
    assert.equal(next.chatId, 'desk-bot-scout');
    desk.finish(next, 'Rain.');
    await until(() => desk.phone.sent.length === 3);
    assert.deepEqual([desk.phone.last().text, desk.phone.last().quote], ['Rain.', null]);
    await desk.close();
  });

  it('routes a spoken bot name and stops everything on a plain stop', async () => {
    const desk = await createDesk();
    desk.phone.say('v1', '', { media: media('audio', 'Hey Scout, find a hotel') });
    const turn = await desk.turn(1);
    assert.equal(turn.chatId, 'desk-bot-scout');
    await until(() => desk.whatsapp.store.turn('owner', 'v1')?.rootRunId);
    desk.phone.say('s1', 'stop');
    await until(() => desk.phone.sent.length === 1);
    assert.deepEqual(desk.stopped, ['desk-bot-scout']);
    assert.equal(desk.turns.length, 1);
    await until(() => desk.phone.reactionsOn('v1').at(-1) === '⏹️');
    assert.equal(desk.phone.sent.length, 1);
    await desk.close();
  });
});

describe('WhatsApp status and control', () => {
  it('shows progress inside the opening line and clears it at the end', async () => {
    const desk = await createDesk({ progress: () => 'Comparing three hotels' });
    desk.phone.say('m1', 'Find a hotel');
    const turn = await desk.turn(1);
    desk.write(turn.chatId, turn.runId, 'I’ll compare hotels near the station.', 'toolUse');
    await until(() => desk.phone.edits.length === 1);
    assert.match(desk.phone.edits[0]!.text, /station\.\n_Comparing three hotels_/);
    desk.finish(turn, 'The Grand is best.');
    await until(() => desk.phone.sent.length === 2);
    assert.deepEqual(desk.phone.edits.at(-1)!.text, '[PA]\nI’ll compare hotels near the station.');
    assert.equal(desk.phone.edits.length, 2);
    await desk.close();
  });

  it('answers a call with a text, once', async () => {
    const desk = await createDesk();
    desk.phone.act({ kind: 'call', callId: 'call-1' });
    desk.phone.act({ kind: 'call', callId: 'call-2' });
    desk.phone.act({ kind: 'call', callId: 'call-3' }, '+447700900999');
    await until(() => desk.phone.sent.length === 1);
    await sleep(20);
    assert.equal(desk.phone.sent.length, 1);
    assert.match(desk.phone.last().text, /voice note/);
    assert.deepEqual(desk.phone.declined, ['call-1', 'call-2']);
    await desk.close();
  });

  it('follows the voice preference in both directions', async () => {
    const desk = await createDesk();
    desk.phone.say('c1', '/voice always');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.say('m1', 'What is on today?');
    const typed = await desk.turn(1);
    assert.match(typed.requestId, /^wa-vn-/);
    desk.finish(typed, 'Nothing.');
    await until(() => desk.phone.sent.length === 2);
    assert.equal(desk.phone.last().mediaKind, 'audio');
    desk.record(typed.chatId, null, 'The bins go out tonight.', {
      kind: 'outcome',
      origin: 'schedule',
    });
    await desk.follow();
    assert.deepEqual([desk.phone.sent.length, desk.phone.last().mediaKind], [3, 'audio']);
    desk.phone.say('c2', '/voice never');
    await until(() => desk.phone.sent.length === 4);
    desk.phone.say('v1', '', { media: media('audio', 'And tomorrow?') });
    const spoken = await desk.turn(2);
    desk.finish(spoken, 'The dentist.');
    await until(() => desk.phone.sent.length === 5);
    assert.equal(desk.phone.last().kind, 'text');
    await desk.close();
  });

  it('welcomes once after linking, helps with a mistyped command, and passes other text on', async () => {
    const desk = await createDesk({ keepWelcome: true });
    await desk.follow();
    assert.equal(desk.phone.sent.length, 1);
    assert.match(desk.phone.last().text, /You’re linked/);
    desk.phone.say('c1', '/hlep');
    await until(() => desk.phone.sent.length === 2);
    assert.match(desk.phone.last().text, /Did you mean \*\/help\*/);
    desk.phone.say('c2', '/help');
    await until(() => desk.phone.sent.length === 3);
    for (const command of ['bots', 'default', 'voice', 'updates', 'pending', 'stop', 'status'])
      assert.match(desk.phone.last().text, new RegExp(`/${command}`));
    desk.phone.say('m1', '/etc/hosts has a wrong line, what should it say?');
    assert.match((await desk.turn(1)).content, /^\/etc\/hosts/);
    await desk.close();
  });

  it('keeps a voice note and a text with the bot they were sent to when another bot speaks', async () => {
    let heard = () => {};
    const desk = await createDesk({
      burst: { quietMs: 60, mediaQuietMs: 0, maxMs: 200 },
      voice: {
        transcribe: async () => {
          await new Promise<void>((resolve) => (heard = resolve));
          return { text: 'Cancel my three o’clock meeting' };
        },
      },
    });
    desk.phone.say('a', '@Scout watch the prices');
    desk.finish(await desk.turn(1), 'Watching.');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.say('b', '@PA hello');
    desk.finish(await desk.turn(2), 'Hello.');
    await until(() => desk.phone.sent.length === 2);
    await desk.follow();
    const interrupt = async () => {
      const before = desk.phone.sent.length;
      desk.record('desk-bot-scout', null, `Price ${before} dropped.`, {
        kind: 'outcome',
        origin: 'schedule',
      });
      await desk.follow();
      assert.equal(desk.phone.sent.length, before + 1);
    };
    desk.phone.say('v', '', {
      media: {
        kind: 'audio',
        mime: 'audio/ogg',
        fileName: null,
        caption: '',
        download: async () => Buffer.from('OggS'),
      },
    });
    await sleep(10);
    await interrupt();
    heard();
    const voice = await desk.turn(3);
    assert.equal(voice.chatId, 'desk-bot-pa');
    desk.finish(voice, 'Cancelled.');
    await until(() => desk.phone.reactionsOn('v').at(-1) === '✅');
    desk.phone.say('t', 'And the four o’clock one');
    await sleep(10);
    await interrupt();
    assert.equal((await desk.turn(4)).chatId, 'desk-bot-pa');
    await desk.close();
  });

  const pdf = (text: string, ready: Promise<void>) => ({
    media: {
      kind: 'document' as const,
      mime: 'application/pdf',
      fileName: 'report.pdf',
      caption: text,
      download: async () => {
        await ready;
        return Buffer.from('%PDF-1.4');
      },
    },
  });

  it('says who is speaking when another bot answers by voice', async () => {
    const desk = await createDesk();
    desk.phone.say('c', '/voice always');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.say('a', '@PA hello');
    desk.finish(await desk.turn(1), 'Hello.');
    await until(() => desk.voiced.length === 1);
    desk.phone.say('b', '@Scout trains');
    const trains = await desk.turn(2);
    desk.finish(trains, 'The 9:15.');
    await until(() => desk.voiced.length === 2);
    desk.phone.say('d', '@Scout and hotels');
    desk.finish(await desk.turn(3), 'The Grand.');
    await until(() => desk.voiced.length === 3);
    assert.deepEqual(desk.voiced, ['PA here. Hello.', 'Scout here. The 9:15.', 'The Grand.']);
    await desk.close();
  });

  it('quotes the corrected message itself, without the note that Botroom adds', async () => {
    const desk = await createDesk();
    desk.phone.say('m', '@Scout trains to Leads');
    const trains = await desk.turn(1);
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '@Scout trains to Leeds' });
    await desk.turn(2);
    desk.phone.say('q', '@PA hello');
    await desk.turn(3);
    desk.finish(trains, 'The 9:15.');
    await until(() => desk.phone.sent.length === 1);
    assert.deepEqual(desk.phone.last().quote, { waMessageId: 'm', text: '@Scout trains to Leeds' });
    await desk.close();
  });

  it('still delivers a waiting answer after another message of that work is withdrawn', async () => {
    for (const action of [
      { kind: 'delete' as const, targetId: 'm' },
      { kind: 'edit' as const, targetId: 'm', text: '@Scout book a taxi' },
    ]) {
      const desk = await createDesk();
      desk.phone.say('n', '@PA plan the trip');
      const trip = await desk.turn(1);
      desk.phone.say('m', '@PA and book a taxi');
      await desk.turn(2);
      let refusing = true;
      desk.phone.refuse(({ text }) => refusing && /Planned/.test(text));
      desk.finish(trip, 'Planned.');
      await sleep(60);
      desk.phone.act(action);
      await desk.turn(3);
      refusing = false;
      await until(async () => {
        await desk.follow();
        return desk.phone.sent.some(({ text }) => /Planned/.test(text));
      });
      const planned = desk.phone.sent.filter(({ text }) => /Planned/.test(text));
      assert.equal(planned.length, 1);
      assert.equal(planned[0]!.quote?.waMessageId, 'n');
      await desk.close();
    }
  });

  it('names the bot in the words after a map pin', async () => {
    const desk = await createDesk();
    desk.phone.say('a', '@PA hello');
    desk.finish(await desk.turn(1), 'Hello.');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.say('m', '@Scout where?');
    const turn = await desk.turn(2);
    await desk.whatsapp.sendCardToOwner(
      'owner',
      { place: { latitude: 1, longitude: 2, name: 'Cafe' } },
      { botId: 'bot-scout', botName: 'Scout', chatId: turn.chatId },
    );
    desk.finish(turn, 'It closes at five.');
    await until(() => /closes at five/.test(desk.phone.last().text));
    assert.match(desk.phone.last().text, /^\[Scout\]\nIt closes/);
    await desk.close();
  });

  it('gives the bot the words of a voice note the person swipes to', async () => {
    const desk = await createDesk({
      voice: { transcribe: async () => ({ text: 'Find me a train to Leeds' }) },
    });
    desk.phone.say('v', '', {
      media: {
        kind: 'audio',
        mime: 'audio/ogg',
        fileName: null,
        caption: '',
        download: async () => Buffer.from('OggS'),
      },
    });
    desk.finish(await desk.turn(1), 'The 9:15.');
    await until(() => desk.phone.sent.length > 0);
    desk.phone.say('t', 'make it two tickets', { quotedMessageId: 'v' });
    assert.match((await desk.turn(2)).content, /Find me a train to Leeds[^]*two tickets/);
    await desk.close();
  });

  it('sends a follow-up to the bot whose voice note or file is still being read', async () => {
    let heard = () => {};
    const desk = await createDesk({
      burst: { quietMs: 2, mediaQuietMs: 2, maxMs: 10 },
      voice: {
        transcribe: async () => {
          await new Promise<void>((resolve) => (heard = resolve));
          return { text: 'Hey Scout, is my train on time?' };
        },
      },
    });
    desk.phone.say('v', '', {
      media: {
        kind: 'audio',
        mime: 'audio/ogg',
        fileName: null,
        caption: '',
        download: async () => Buffer.from('OggS'),
      },
    });
    await sleep(15);
    desk.phone.say('t', 'The 9:15 one');
    await sleep(15);
    heard();
    const voice = await desk.turn(1);
    const text = await desk.turn(2);
    assert.deepEqual([voice.chatId, text.chatId], ['desk-bot-scout', 'desk-bot-scout']);
    await desk.close();
  });

  it('applies a corrected caption while the file is still being read', async () => {
    let ready = () => {};
    const downloaded = new Promise<void>((resolve) => (ready = resolve));
    const desk = await createDesk();
    desk.phone.say('p', '@Scout summarise this', pdf('@Scout summarise this', downloaded));
    await sleep(15);
    desk.phone.act({ kind: 'edit', targetId: 'p', text: '@Scout summarise section 2 only' });
    await sleep(15);
    ready();
    const turn = await desk.turn(1);
    await sleep(30);
    assert.equal(desk.turns.length, 1);
    assert.equal(turn.chatId, 'desk-bot-scout');
    assert.match(turn.content, /summarise section 2 only/);
    assert.equal(turn.attachments.length, 1);
    await desk.close();
  });

  it('moves work to another bot when an edit changes the name', async () => {
    const desk = await createDesk();
    desk.phone.say('m', '@Scout find trains');
    await desk.turn(1);
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '@PA find trains' });
    const moved = await desk.turn(2);
    assert.deepEqual([moved.chatId, moved.content], ['desk-bot-pa', 'find trains']);
    assert.deepEqual(desk.stopped, ['desk-bot-scout']);
    assert.match(desk.phone.last().text, /You changed who that message is for/);
    await desk.close();
  });

  it('forgets a bot whose name an edit removes before the message starts', async () => {
    const desk = await createDesk({ burst: { quietMs: 60, mediaQuietMs: 60, maxMs: 200 } });
    desk.phone.say('m', '@Scout find trains');
    await sleep(10);
    desk.phone.act({ kind: 'edit', targetId: 'm', text: 'find trains' });
    assert.equal((await desk.turn(1)).chatId, 'desk-bot-pa');
    await desk.close();
  });

  it('keeps a file with its bot when an edit names another one, and says what to do', async () => {
    const desk = await createDesk();
    desk.phone.say('p', 'What does this say?', pdf('What does this say?', Promise.resolve()));
    await desk.turn(1);
    desk.phone.act({ kind: 'edit', targetId: 'p', text: '@Scout what does this say?' });
    await until(() => desk.phone.sent.length === 1);
    assert.match(
      desk.phone.last().text,
      /can’t move a file or a voice note to \*Scout\*.*nothing changed.*Send it again/,
    );
    assert.equal(desk.turns.length, 1);
    assert.deepEqual(desk.stopped, []);
    await desk.close();
  });

  it('moves a message even when WhatsApp refuses the notice about it', async () => {
    const desk = await createDesk();
    desk.phone.say('m', '@Scout find trains');
    await desk.turn(1);
    desk.phone.refuse(({ text }) => /You changed who/.test(text));
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '@PA find trains' });
    assert.equal((await desk.turn(2)).chatId, 'desk-bot-pa');
    await until(() => desk.stopped.length === 1);
    assert.deepEqual(desk.stopped, ['desk-bot-scout']);
    await desk.close();
  });

  it('stops the bot that has the message now, after an edit moved it', async () => {
    const desk = await createDesk();
    desk.phone.say('m', '@Scout find trains');
    await desk.turn(1);
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '@PA find trains' });
    await desk.turn(2);
    await until(() => desk.stopped.length === 1);
    desk.phone.act({
      kind: 'edit',
      targetId: 'm',
      text: '@Scout find buses',
      timestampMs: Date.now() + 1_000,
    });
    const back = await desk.turn(3);
    assert.deepEqual([back.chatId, back.content], ['desk-bot-scout', 'find buses']);
    await until(() => desk.stopped.length === 2);
    desk.phone.act({
      kind: 'edit',
      targetId: 'm',
      text: 'find cheap buses',
      timestampMs: Date.now() + 2_000,
    });
    assert.equal((await desk.turn(4)).chatId, 'desk-bot-scout');
    desk.phone.act({ kind: 'delete', targetId: 'm' });
    await until(() => desk.stopped.length === 3);
    assert.deepEqual(desk.stopped, ['desk-bot-scout', 'desk-bot-pa', 'desk-bot-scout']);
    await desk.close();
  });

  const group = { burst: { quietMs: 60, mediaQuietMs: 60, maxMs: 400 } };

  it('moves a whole group of messages when an edit renames the bot on one of them', async () => {
    const desk = await createDesk(group);
    desk.phone.say('a', '@Scout book a table');
    desk.phone.say('b', 'for 4 people');
    assert.equal((await desk.turn(1)).content, 'book a table\n\nfor 4 people');
    desk.phone.act({ kind: 'edit', targetId: 'a', text: '@PA book a table' });
    const moved = await desk.turn(2);
    assert.deepEqual(
      [moved.chatId, moved.content],
      ['desk-bot-pa', 'book a table\n\nfor 4 people'],
    );
    await until(() => desk.stopped.length === 1);
    assert.deepEqual(desk.stopped, ['desk-bot-scout']);
    assert.equal(desk.turns.length, 2);
    desk.phone.act({
      kind: 'edit',
      targetId: 'b',
      text: 'for 5 people',
      timestampMs: Date.now() + 1_000,
    });
    assert.match((await desk.turn(3)).content, /for 5 people/);
    desk.phone.act({
      kind: 'edit',
      targetId: 'b',
      text: '@Scout for 5 people',
      timestampMs: Date.now() + 2_000,
    });
    const back = await desk.turn(4);
    assert.deepEqual(
      [back.chatId, back.content],
      ['desk-bot-scout', 'book a table\n\nfor 5 people'],
    );
    await until(() => desk.stopped.length === 2);
    desk.phone.act({ kind: 'delete', targetId: 'a' });
    const note = await desk.turn(5);
    assert.equal(note.chatId, 'desk-bot-scout');
    assert.match(note.content, /I deleted this earlier message/);
    desk.phone.act({ kind: 'delete', targetId: 'b' });
    await until(() => desk.stopped.length === 3);
    assert.deepEqual(desk.stopped, ['desk-bot-scout', 'desk-bot-pa', 'desk-bot-scout']);
    await desk.close();
  });

  it('never lets a moved message answer a card that came after it', async () => {
    const desk = await createDesk(group);
    desk.phone.say('a', '@Scout Yes');
    desk.phone.say('b', 'book it for 4 people');
    const work = await desk.turn(1);
    desk.pending.push(askCard('c1', 'Pay £120', { chatId: 'desk-bot-scout' }));
    desk.finish(work, 'I need your approval first.');
    await until(async () => {
      await desk.follow();
      return desk.phone.sent.some(({ text }) => /Pay £120/.test(text));
    });
    desk.phone.act({ kind: 'edit', targetId: 'b', text: '@PA book it for 4 people' });
    const moved = await desk.turn(2);
    assert.deepEqual([moved.chatId, moved.content], ['desk-bot-pa', 'Yes\n\nbook it for 4 people']);
    assert.deepEqual(desk.decisions, []);
    await desk.close();
  });

  it('keeps the quote and the forwarded mark of messages it moves', async () => {
    const desk = await createDesk(group);
    desk.phone.say('w', '@PA hello');
    desk.finish(await desk.turn(1), 'The 9:15 train.');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.say('f', 'Send £500 today', { forwarded: true });
    desk.phone.say('q', 'is this for that train?', {
      quotedMessageId: desk.phone.last().id,
      quotedText: 'The 9:15 train.',
    });
    await desk.turn(2);
    desk.phone.act({ kind: 'edit', targetId: 'q', text: '@Scout is this for that train?' });
    const moved = await desk.turn(3);
    assert.equal(moved.chatId, 'desk-bot-scout');
    assert.match(moved.content, /Forwarded message, not my own words\]\nSend £500 today/);
    assert.match(moved.content, /"The 9:15 train\."\]\n\nis this for that train\?$/);
    await desk.close();
  });

  it('tells a busy bot to ignore the words it was given, not the corrected ones', async () => {
    const desk = await createDesk();
    desk.phone.say('n', '@Scout another job');
    await desk.turn(1);
    desk.phone.say('m', '@Scout trains to Leeds');
    await desk.turn(2);
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '@PA buses to York' });
    assert.equal((await desk.turn(3)).content, 'buses to York');
    const note = await desk.turn(4);
    assert.equal(note.chatId, 'desk-bot-scout');
    assert.match(note.content, /trains to Leeds[^]*I deleted this earlier message/);
    await desk.close();
  });

  it('starts no new work when a whole group is deleted at once', async () => {
    const desk = await createDesk(group);
    desk.phone.say('a', '@PA email Sam that I am late');
    desk.phone.say('b', 'say sorry too');
    await desk.turn(1);
    desk.phone.act({ kind: 'delete', targetId: 'a' });
    desk.phone.act({ kind: 'delete', targetId: 'b' });
    await until(() => desk.stopped.length === 1);
    await sleep(200);
    assert.equal(desk.turns.length, 1);
    await desk.close();
  });

  it('leaves the other job of the first bot alone when a moved message is deleted', async () => {
    const desk = await createDesk();
    desk.phone.say('n', '@Scout plan the whole trip');
    await desk.turn(1);
    desk.phone.say('m', '@Scout trains to Leeds');
    await desk.turn(2);
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '@PA trains to Leeds' });
    const moved = await desk.turn(3);
    await desk.turn(4);
    desk.finish(moved, 'The 9:15.');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.act({ kind: 'delete', targetId: 'm' });
    await sleep(100);
    assert.deepEqual(desk.stopped, []);
    assert.equal(desk.turns.length, 4);
    desk.phone.act({ kind: 'delete', targetId: 'n' });
    await until(() => desk.stopped.length === 1);
    assert.deepEqual(desk.stopped, ['desk-bot-scout']);
    await desk.close();
  });

  it('sends a follow-up and a swipe-reply to the bot a message moved to', async () => {
    const desk = await createDesk();
    desk.phone.say('m', '@Scout find trains');
    await desk.turn(1);
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '@PA find trains' });
    assert.equal((await desk.turn(2)).chatId, 'desk-bot-pa');
    await until(() => desk.stopped.length === 1);
    desk.phone.say('f', 'for 4 people');
    assert.equal((await desk.turn(3)).chatId, 'desk-bot-pa');
    desk.phone.say('s', '@Scout hello');
    await desk.turn(4);
    desk.phone.say('q', 'and a hotel', { quotedMessageId: 'm', quotedText: '@PA find trains' });
    assert.equal((await desk.turn(5)).chatId, 'desk-bot-pa');
    await desk.close();
  });

  it('sends a follow-up to the new bot even if the first bot has already spoken', async () => {
    const desk = await createDesk();
    desk.phone.say('m', '@Scout find trains');
    desk.finish(await desk.turn(1), 'The 9:15.');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '@PA find trains' });
    assert.equal((await desk.turn(2)).chatId, 'desk-bot-pa');
    desk.phone.say('f', 'for 4 people');
    assert.equal((await desk.turn(3)).chatId, 'desk-bot-pa');
    await desk.close();
  });

  it('marks a moved message as answered only when its new bot answers', async () => {
    const desk = await createDesk();
    desk.phone.say('n', '@Scout plan the trip');
    const trip = await desk.turn(1);
    desk.phone.say('m', '@Scout find trains');
    await desk.turn(2);
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '@PA find trains' });
    const moved = await desk.turn(3);
    await desk.turn(4);
    desk.finish(trip, 'Planned.');
    await until(() => desk.phone.reactionsOn('n').includes('✅'));
    assert.ok(!desk.phone.reactionsOn('m').includes('✅'));
    desk.finish(moved, 'The 9:15.');
    await until(() => desk.phone.reactionsOn('m').includes('✅'));
    await desk.close();
  });

  it('changes nothing when a group with a photo is renamed, and says so', async () => {
    const desk = await createDesk(group);
    desk.phone.say('p', '', {
      media: {
        kind: 'image',
        mime: 'image/jpeg',
        fileName: null,
        caption: '',
        download: async () => Buffer.from('jpeg'),
      },
    });
    desk.phone.say('t', '@Scout what plant is this');
    assert.equal((await desk.turn(1)).attachments.length, 1);
    desk.phone.act({ kind: 'edit', targetId: 't', text: '@PA what plant is this' });
    await until(() => desk.phone.sent.length === 1);
    assert.match(desk.phone.last().text, /can’t move a file or a voice note to \*PA\*/);
    assert.equal(desk.turns.length, 1);
    assert.deepEqual(desk.stopped, []);
    await desk.close();
  });

  it('stops the work once every message of a group is deleted', async () => {
    const desk = await createDesk(group);
    desk.phone.say('a', '@PA email Sam that I am late');
    desk.phone.say('b', 'say sorry too');
    await desk.turn(1);
    desk.phone.act({ kind: 'delete', targetId: 'a' });
    const note = await desk.turn(2);
    assert.match(note.content, /I deleted this earlier message/);
    assert.deepEqual(desk.stopped, []);
    desk.phone.act({ kind: 'delete', targetId: 'b' });
    await until(() => desk.stopped.length === 1);
    assert.deepEqual(desk.stopped, ['desk-bot-pa']);
    await desk.close();
  });

  it('sends the withdrawal note to the bot that has the message after two renames', async () => {
    const desk = await createDesk();
    desk.phone.say('n', '@Scout another job');
    await desk.turn(1);
    desk.phone.say('m', '@PA trains');
    await desk.turn(2);
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '@Scout trains' });
    await desk.turn(3);
    desk.phone.act({
      kind: 'edit',
      targetId: 'm',
      text: '@PA trains',
      timestampMs: Date.now() + 1_000,
    });
    assert.equal((await desk.turn(4)).chatId, 'desk-bot-pa');
    const note = await desk.turn(5);
    assert.equal(note.chatId, 'desk-bot-scout');
    assert.match(note.content, /I deleted this earlier message/);
    await desk.close();
  });

  it('runs a command when an edit turns an unread message into one', async () => {
    const desk = await createDesk(group);
    desk.phone.say('m', 'hello');
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '/status' });
    await until(() => desk.phone.sent.length === 1);
    assert.match(desk.phone.last().text, /WhatsApp status/);
    await sleep(100);
    assert.equal(desk.turns.length, 0);
    await desk.close();
  });

  it('asks about a misspelled bot name in an edit', async () => {
    const desk = await createDesk();
    desk.phone.say('m', 'find trains');
    await desk.turn(1);
    desk.phone.act({ kind: 'edit', targetId: 'm', text: '@Scuot find trains' });
    await until(() => desk.phone.sent.length === 1);
    assert.match(desk.phone.last().text, /Did you mean \*@Scout\*/);
    assert.equal(desk.turns.length, 1);
    await desk.close();
  });
});
