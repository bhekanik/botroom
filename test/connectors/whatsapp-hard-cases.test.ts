import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { describe, it } from 'node:test';
import { proto } from 'baileys';
import {
  extractMedia,
  extractTextFromContent,
} from '../../server/connectors/whatsapp/baileys-message.ts';
import { ffmpegMediaReader } from '../../server/runtime/wire/whatsapp-media-read.ts';
import { isDeliveryNote } from '../../server/runtime/wire/whatsapp-replies.ts';
import { friendlyWhatsAppError } from '../../server/runtime/wire/whatsapp-send-errors.ts';
import { askCard, askQuestion, createDesk, createPhone, until } from './fixtures/whatsapp-desk.ts';

const HOUR = 60 * 60_000;
const slow = { quietMs: 80, mediaQuietMs: 80, maxMs: 300 };
const note = (words: string, download?: () => Promise<Buffer>) => ({
  kind: 'audio' as const,
  mime: 'audio/ogg',
  fileName: null,
  caption: '',
  seconds: 4,
  download: download ?? (async () => Buffer.from(words)),
});

describe('WhatsApp words decide only what the person saw', () => {
  it('never approves a card that was not shown, and passes the yes to the bot', async () => {
    const desk = await createDesk();
    desk.phone.say('u1', '/updates off');
    await until(() => desk.phone.sent.length === 1);
    desk.pending.push(askCard('c1', 'Pay £900'));
    desk.phone.say('m1', '@Scout is it dry?');
    const weather = await desk.turn(1);
    desk.finish(weather, 'Want me to check the forecast?');
    await until(() => desk.phone.sent.length === 2);
    desk.phone.say('y1', 'yes');
    const answer = await desk.turn(2);
    assert.deepEqual([answer.chatId, answer.content], ['desk-bot-scout', 'yes']);
    assert.equal(desk.decisions.length, 0);
    await desk.close();
  });

  it('gives a loose yes to the latest question, and still takes a clear approve', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Rent the flat');
    const rent = await desk.turn(1);
    desk.pending.push(askCard('c1', 'Pay the deposit'));
    desk.finish(rent, 'I need your approval to pay.');
    await until(() => desk.phone.sent.length === 2);
    await sleep(5);
    desk.phone.say('m2', 'Any news from the agent?');
    const news = await desk.turn(2);
    desk.finish(news, 'No. Shall I chase them?');
    await until(() => desk.phone.sent.length === 3);
    desk.phone.say('y1', 'ok');
    const chase = await desk.turn(3);
    assert.equal(chase.content, 'ok');
    assert.equal(desk.decisions.length, 0);
    desk.phone.say('y2', 'approve');
    await until(() => desk.decisions.length === 1);
    assert.deepEqual(desk.decisions[0], { id: 'c1', decision: 'allow' });
    await desk.close();
  });

  it('gives typed words, edits and photos to the bot while a question is open', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Book the barber');
    const turn = await desk.turn(1);
    desk.pending.push(askQuestion('q1', ['Friday', 'Monday']));
    desk.finish(turn, '');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.say('a1', 'Sunday after church');
    assert.equal((await desk.turn(2)).content, 'Sunday after church');
    desk.phone.act({ kind: 'edit', targetId: 'm1', text: 'Book the dentist' });
    assert.match((await desk.turn(3)).content, /Book the dentist$/);
    desk.phone.say('p1', '', {
      media: { ...note('photo'), kind: 'image', mime: 'image/jpeg' },
    });
    desk.phone.say('p2', 'What plant is this?');
    const plant = await desk.turn(4);
    assert.match(plant.content, /What plant is this\?/);
    assert.equal(desk.decisions.length, 0);
    desk.phone.say('a2', 'Saturday', { quotedMessageId: 'out-1' });
    await until(() => desk.decisions.length === 1);
    assert.equal(desk.decisions[0]!.decision, 'Saturday');
    await desk.close();
  });

  it('never lets a yes to another message, or to a closing question, approve a payment', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Plan the evening');
    const turn = await desk.turn(1);
    desk.finish(turn, 'Shall I book dinner?');
    await until(() => desk.phone.sent.length === 1);
    desk.pending.push(askCard('c1', 'Pay £900'));
    await desk.follow();
    assert.match(desk.phone.last().text, /Pay £900/);
    desk.phone.say('y1', 'yes', { quotedMessageId: 'out-1' });
    assert.match((await desk.turn(2)).content, /yes/);
    desk.phone.say('y2', 'approve', { quotedMessageId: 'out-1' });
    assert.match((await desk.turn(3)).content, /approve/);
    assert.equal(desk.decisions.length, 0);
    await desk.whatsapp.sendToOwner('owner', {
      message: 'Shall I also tell the agent?',
      botId: 'bot-pa',
      botName: 'PA',
      chatId: turn.chatId,
      runId: turn.runId,
    });
    desk.phone.say('y3', 'yes');
    await desk.turn(4);
    assert.equal(desk.decisions.length, 0);
    const before = desk.phone.sent.length;
    desk.phone.say('p1', '/pending');
    await until(() => desk.phone.sent.length > before);
    await sleep(5);
    desk.phone.say('y4', 'yes');
    await until(() => desk.decisions.length === 1);
    await desk.close();
  });

  it('puts the card after the words that lead to it, so a yes means the card', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Pay the deposit');
    const turn = await desk.turn(1);
    desk.pending.push(askCard('c1', 'Pay £900'));
    desk.finish(turn, 'I need your approval first.');
    await until(() => desk.phone.sent.length === 2);
    assert.match(desk.phone.last().text, /Pay £900/);
    desk.phone.say('y1', 'yes');
    await until(() => desk.decisions.length === 1);
    assert.deepEqual(desk.decisions[0], { id: 'c1', decision: 'allow' });
    desk.phone.act({ kind: 'reaction', targetId: 'out-2', emoji: '👍' });
    await until(() => desk.phone.sent.length === 3);
    assert.match(desk.phone.last().text, /already/);
    assert.equal(desk.decisions.length, 1);
    await desk.close();
  });

  it('takes a swipe-reply after a restart', async () => {
    const phone = createPhone();
    const first = await createDesk({ phone });
    phone.say('m1', 'Email the vendor');
    const turn = await first.turn(1);
    first.pending.push(askCard('c1'), askCard('c2', 'Book the van'));
    first.finish(turn, '');
    await until(() => phone.sent.length === 2);
    await first.close();
    const second = await createDesk({ phone, store: first.store, pending: [...first.pending] });
    const van = phone.sent.find(({ text }) => /Book the van/.test(text))!;
    phone.say('d1', 'no', { quotedMessageId: van.id });
    await until(() => second.decisions.length === 1);
    assert.deepEqual(second.decisions, [{ id: 'c2', decision: 'deny' }]);
    await second.close();
  });

  it('confirms a decision on a card that is too old to edit', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Email the vendor');
    const turn = await desk.turn(1);
    desk.pending.push(askCard('c1'));
    desk.finish(turn, '');
    await until(() => desk.phone.sent.length === 1);
    desk.store.db.prepare('UPDATE whatsapp_asks SET createdAt=createdAt-1200000').run();
    desk.phone.act({ kind: 'reaction', targetId: 'out-1', emoji: '👎' });
    await until(() => desk.phone.sent.length === 2);
    assert.match(desk.phone.last().text, /\*Denied:\* Send the email/);
    assert.equal(desk.phone.edits.length, 0);
    await desk.close();
  });

  it('brings an approval for WhatsApp work with updates off, and hides a secret one', async () => {
    const desk = await createDesk({ multiSliceMaxWaitMs: 5 });
    desk.phone.say('u1', '/updates off');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.say('m1', 'Renew the policy');
    const turn = await desk.turn(1);
    desk.end(turn);
    await sleep(40);
    desk.pending.push(askCard('c1', 'Pay £120'));
    await until(async () => {
      await desk.follow();
      return /Pay £120/.test(desk.phone.last().text);
    });

    desk.secrets.add(turn.runId);
    desk.pending.push(askCard('c2', 'Use the PIN 4821'));
    await desk.follow();
    await desk.follow();
    assert.equal(desk.phone.sent.length, 3);
    assert.match(desk.phone.last().text, /secret information/);
    assert.doesNotMatch(desk.phone.last().text, /4821/);
    desk.phone.act({ kind: 'reaction', targetId: desk.phone.last().id, emoji: '👍' });
    desk.phone.say('a1', 'approve', { quotedMessageId: desk.phone.last().id });
    await until(() => desk.phone.sent.length === 5);
    assert.match(desk.phone.last().text, /secret information\. Open Botroom to finish it/);
    assert.equal(desk.decisions.length, 0);
    desk.phone.say('p1', '/pending');
    await until(() => desk.phone.sent.length > 5);
    await sleep(20);
    assert.doesNotMatch(desk.phone.texts().join('\n'), /4821/);
    await desk.close();
  });
});

describe('WhatsApp answers survive bad luck', () => {
  it('sends the answer again after one failed send, without calling it a failure', async () => {
    const desk = await createDesk();
    let failures = 1;
    desk.phone.refuse(() => failures-- > 0);
    desk.phone.say('m1', 'When is the train?');
    const turn = await desk.turn(1);
    desk.finish(turn, 'At ten.');
    await until(() => failures < 1);
    await sleep(20);
    await desk.follow();
    await desk.follow();
    assert.deepEqual(desk.phone.texts(), ['[PA]\nAt ten.']);
    assert.deepEqual(desk.phone.reactionsOn('m1'), ['👀', '✅']);
    await desk.close();
  });

  it('sends later results and approvals while one result cannot be sent', async () => {
    let clock = Date.now();
    const desk = await createDesk({ now: () => clock });
    desk.phone.say('m1', 'Hello');
    desk.finish(await desk.turn(1), 'Hi.');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.refuse(({ text }) => /poison/.test(text));
    const outcome = { kind: 'outcome', origin: 'schedule' };
    desk.record('desk-bot-pa', null, 'poison', outcome);
    desk.record('desk-bot-pa', null, 'Your train leaves in an hour.', outcome);
    desk.pending.push(askCard('c1', 'Pay now'));
    await desk.follow();
    assert.match(desk.phone.last().text, /Pay now/);
    for (let round = 0; round < 4; round++) {
      clock += 15_000;
      await desk.follow();
    }
    assert.equal(desk.phone.texts().filter((text) => /Your train/.test(text)).length, 1);
    desk.phone.refuse(() => false);
    clock += 60_000;
    await desk.follow();
    await desk.follow();
    assert.equal(desk.phone.texts().filter((text) => /poison/.test(text)).length, 1);
    await desk.close();
  });

  it('continues a long scheduled result that belongs to no run', async () => {
    let clock = Date.now();
    const desk = await createDesk({ now: () => clock });
    desk.phone.say('m1', 'Hello');
    desk.finish(await desk.turn(1), 'Hi.');
    await until(() => desk.phone.sent.length === 1);
    let failed = false;
    desk.phone.refuse(({ text }) => {
      if (failed || !/\(2\/\d\)$/.test(text)) return false;
      failed = true;
      return true;
    });
    desk.record('desk-bot-pa', null, 'word '.repeat(1_500), {
      kind: 'outcome',
      origin: 'schedule',
    });
    await desk.follow();
    clock += 10_000;
    await desk.follow();
    const parts = desk.phone.texts().flatMap((text) => /\(\d\/\d\)$/.exec(text)?.[0] ?? []);
    assert.ok(failed && parts.length >= 2);
    assert.equal(new Set(parts).size, parts.length);
    await desk.close();
  });

  it('answers the next message when a voice note never downloads', async () => {
    const desk = await createDesk();
    desk.phone.say('v1', '', {
      media: note('', () => new Promise<Buffer>(() => {})),
    });
    await sleep(40);
    desk.phone.say('m1', '@Scout hello');
    desk.phone.act({ kind: 'delete', targetId: 'v1' });
    assert.equal((await desk.turn(1)).chatId, 'desk-bot-scout');
    await desk.close();
  });

  it('explains a failure even when an old request still waits', async () => {
    const desk = await createDesk({ multiSliceMaxWaitMs: 5 });
    desk.pending.push(askCard('old', 'An old card', { at: Date.now() - 72 * HOUR }));
    desk.phone.say('m1', 'Hello');
    const turn = await desk.turn(1);
    desk.failures.set(turn.runId, 'credits');
    desk.finish(turn, '', 'failed');
    await sleep(40);
    await desk.follow();
    await sleep(20);
    await desk.follow();
    assert.ok(desk.phone.texts().some((text) => /credit/.test(text)));
    await desk.close();
  });

  it('continues a long answer at the part that failed', async () => {
    const desk = await createDesk();
    const long = Array.from({ length: 90 }, (_, at) => `Line ${at} ${'word '.repeat(14)}`).join(
      '\n\n',
    );
    let failed = false;
    desk.phone.refuse(({ text }) => {
      if (failed || !/\(2\/\d\)$/.test(text)) return false;
      failed = true;
      return true;
    });
    desk.phone.say('m1', 'Write it all');
    const turn = await desk.turn(1);
    desk.finish(turn, long);
    await until(() => failed);
    await sleep(20);
    await desk.follow();
    const parts = desk.phone.texts().map((text) => /\((\d)\/(\d)\)$/.exec(text));
    assert.deepEqual(
      parts.map((part) => Number(part?.[1])),
      parts.map((_, index) => index + 1),
    );
    assert.equal(parts.length, Number(parts[0]![2]));
    const all = desk.phone.texts().join('\n');
    for (let at = 0; at < 90; at++) assert.equal(all.split(`Line ${at} `).length, 2);
    assert.equal(desk.phone.reactionsOn('m1').at(-1), '✅');
    await desk.close();
  });

  it('keeps one request’s failure away from another request’s answer', async () => {
    const phone = createPhone();
    const first = await createDesk({ phone, multiSliceMaxWaitMs: 5 });
    phone.say('m1', 'Find a flat');
    const turn = await first.turn(1);
    first.end(turn);
    await sleep(40);
    await first.whatsapp.sendToOwner('owner', {
      message: 'PA couldn’t finish this.',
      botId: 'bot-pa',
      botName: 'PA',
      chatId: turn.chatId,
      runId: null,
      includeLink: false,
      priority: 'reply',
    });
    first.finish(turn, 'I found three.');
    await first.follow();
    assert.equal(phone.last().text, 'I found three.');
    await first.close();
  });

  it('sends the words that go with a map pin, and leaves out a bare “sent”', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Nearest chemist?');
    const turn = await desk.turn(1);
    await desk.tool(turn, 'Boots pin');
    desk.finish(turn, 'Boots is open until 23:00. Bring your prescription.');
    await until(() => desk.phone.sent.length === 2);
    assert.match(desk.phone.last().text, /Bring your prescription/);
    desk.phone.say('m2', 'And the bank?');
    const bank = await desk.turn(2);
    await desk.tool(bank, 'Bank pin');
    desk.finish(bank, 'I’ve sent you the pin.');
    await until(() => desk.phone.reactionsOn('m2').at(-1) === '✅');
    await desk.follow();
    assert.equal(desk.phone.sent.length, 3);
    for (const text of ['Done.', 'Here is the PDF.', 'Your file is above.', ''])
      assert.equal(isDeliveryNote(text), true, text);
    for (const text of [
      'Done. The rent is due on Friday.',
      'The bank closes at five.',
      'Here’s Boots, open until 23:00, and the number is 020 7946 0000.',
      'Sent, but the gate changed to B12',
      'All shared costs come to £42 each',
      'I’ve sent the deposit to the landlord.',
      'No message was sent.',
      'The wrong file was sent.',
      'The deposit reminder is on its way.',
      'I’ve sent the message.',
      'The document has been sent.',
    ])
      assert.equal(isDeliveryNote(text), false, text);
    await desk.close();
  });

  it('keeps one bot’s broken item away from another bot’s reminder', async () => {
    const desk = await createDesk();
    for (const [id, text] of [
      ['m1', 'Hello'],
      ['m2', '@Scout hello'],
    ] as const) {
      desk.phone.say(id, text);
      const turn = await desk.turn(id === 'm1' ? 1 : 2);
      desk.finish(turn, 'Hi.');
      await until(() => desk.phone.reactionsOn(id).at(-1) === '✅');
    }
    desk.phone.refuse(({ text }) => /Which day/.test(text));
    desk.pending.push(askQuestion('q1', ['Friday', 'Monday']));
    desk.record('desk-bot-scout', null, 'Your train leaves in an hour.', {
      kind: 'outcome',
      origin: 'schedule',
    });
    await desk.follow();
    assert.match(desk.phone.last().text, /Your train leaves in an hour/);
    await desk.close();
  });

  it('brings a teammate’s result and work that ends in the background', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Ask Scout to compare hotels');
    const turn = await desk.turn(1);
    desk.finish(turn, 'Scout is on it.');
    await until(() => desk.phone.sent.length === 1);
    desk.record(turn.chatId, null, 'Scout says the Grand is cheapest.', {
      kind: 'outcome',
      origin: 'teammate',
    });
    desk.record(turn.chatId, null, 'The report is ready.', {
      kind: 'outcome',
      origin: 'computer',
    });
    await desk.follow();
    assert.deepEqual(desk.phone.texts().slice(1), [
      'Scout says the Grand is cheapest.',
      'The report is ready.',
    ]);
    await desk.close();
  });

  it('sends the whole answer when the record holds a shortened copy', async () => {
    const desk = await createDesk({ multiSliceMaxWaitMs: 5 });
    desk.phone.say('m1', 'Explain it');
    const turn = await desk.turn(1);
    desk.end(turn);
    await sleep(40);
    const full = `${'All of it matters. '.repeat(500)}The end.`;
    desk.write(turn.chatId, turn.runId, full);
    desk.record(turn.chatId, turn.runId, full);
    desk.store.db.prepare("UPDATE runs SET status='completed'").run();
    await desk.follow();
    assert.match(desk.phone.last().text, /The end\./);
    await desk.close();
  });

  it('answers messages that arrive when the connection returns', async () => {
    const desk = await createDesk();
    desk.whatsapp.store.upsertConnection('owner', { linkedAt: Date.now() - HOUR }, Date.now());
    desk.phone.drop();
    await sleep(10);
    await until(() => desk.whatsapp.view('owner').status === 'connecting');
    desk.phone.restore();
    await until(() => desk.whatsapp.isConnected('owner'));
    desk.phone.say('m1', 'Are you back?', { timestampMs: Date.now() - 5 * 60_000 });
    const turn = await desk.turn(1);
    assert.equal(turn.content, 'Are you back?');
    desk.finish(turn, 'Yes.');
    await until(() => desk.phone.sent.length === 1);
    await desk.close();
  });

  it('sends /pending once when WhatsApp limits the rate', async () => {
    const desk = await createDesk();
    for (let at = 0; at < 8; at++)
      await desk.whatsapp.sendToOwner('owner', { message: `n${at}`, priority: 'reply' });
    for (let at = 0; at < 6; at++) desk.pending.push(askCard(`c${at}`, `Card ${at}`));
    desk.phone.say('p1', '/pending');
    await until(() => desk.phone.sent.length === 12);
    for (let round = 0; round < 5; round++) await desk.follow();
    const cards = desk.phone.texts().filter((text) => /Card \d/.test(text));
    assert.equal(new Set(cards).size, cards.length);
    await desk.close();
  });
});

describe('WhatsApp stops, deletes and restarts cleanly', () => {
  it('stops a message that is still being read, and says so honestly when nothing runs', async () => {
    const desk = await createDesk({ burst: slow });
    desk.phone.say('m1', 'Order lunch');
    await sleep(10);
    desk.phone.say('s1', 'stop');
    await until(() => desk.phone.sent.length === 1);
    assert.match(desk.phone.last().text, /Stopped active work for \*PA\*/);
    await sleep(120);
    assert.equal(desk.turns.length, 0);
    assert.equal(desk.phone.reactionsOn('m1').at(-1), '⏹️');
    desk.phone.say('s2', '/stop');
    await until(() => desk.phone.sent.length === 2);
    assert.match(desk.phone.last().text, /isn’t working on anything/);
    assert.deepEqual(desk.stopped, []);
    await desk.close();
  });

  it('takes a plain stop as stop, not as a no to a waiting card', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Hello');
    const hello = await desk.turn(1);
    desk.pending.push(askCard('c1'));
    desk.finish(hello, '');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.say('m2', '@Scout find a hotel');
    await desk.turn(2);
    desk.phone.say('s1', 'stop');
    await until(() => desk.stopped.length > 0);
    assert.ok(desk.stopped.includes('desk-bot-scout'));
    assert.equal(desk.decisions.length, 0);
    await desk.close();
  });

  it('drops a voice note deleted while it is read', async () => {
    let release = (_bytes: Buffer) => {};
    const desk = await createDesk();
    desk.phone.say('v1', '', {
      media: note('', () => new Promise<Buffer>((resolve) => (release = resolve))),
    });
    await sleep(40);
    desk.phone.act({ kind: 'delete', targetId: 'v1' });
    await until(() => desk.whatsapp.store.isFinished('owner', 'v1'));
    release(Buffer.from('email my boss I quit'));
    await sleep(40);
    assert.equal(desk.turns.length, 0);
    await desk.close();
  });

  it('keeps the edit, the forwarded mark and the swipe across a restart', async () => {
    const phone = createPhone();
    const waiting = { quietMs: 60_000, mediaQuietMs: 60_000, maxMs: 60_000 };
    const first = await createDesk({ phone, burst: waiting });
    const flight = await first.whatsapp.sendToOwner('owner', {
      message: 'Your flight is at ten.',
      botId: 'bot-scout',
      botName: 'Scout',
      chatId: 'desk-bot-scout',
    });
    first.whatsapp.updateOwnerPhone('owner', { defaultBotId: 'bot-pa' });
    phone.say('m2', 'Meet at nien');
    phone.say('m3', 'Send me the money', { forwarded: true });
    phone.say('m1', 'Which gate?', { quotedMessageId: flight.messageIds[0]! });
    await until(() => first.whatsapp.store.openTurns('owner', 'received').length === 3);
    phone.act({ kind: 'edit', targetId: 'm2', text: 'Meet at nine' });
    await until(() => first.whatsapp.store.turn('owner', 'm2')!.body!.includes('nine'));
    await first.close();
    const second = await createDesk({ phone, store: first.store });
    await until(() => second.turns.length === 2);
    const all = second.turns.map(({ chatId, content }) => `${chatId}: ${content}`).join('\n');
    assert.match(all, /desk-bot-scout: [\s\S]*Which gate\?/);
    assert.match(all, /Meet at nine/);
    assert.match(all, /\[Forwarded message, not my own words\]\nSend me the money/);
    await second.close();
  });

  it('gives one notice for a pile of very late messages', async () => {
    const desk = await createDesk();
    desk.whatsapp.store.upsertConnection('owner', { linkedAt: Date.now() - 48 * HOUR }, Date.now());
    for (let at = 0; at < 6; at++)
      desk.phone.say(`old${at}`, `Order ${at}`, { timestampMs: Date.now() - 20 * HOUR });
    await until(() => desk.phone.reactionsOn('old5').length === 1);
    assert.equal(desk.phone.sent.length, 1);
    assert.equal(desk.turns.length, 0);
    await desk.close();
  });
});

describe('WhatsApp explains failures in words', () => {
  it('names the reason and the next step for every kind of model failure', async () => {
    for (const [kind, words] of [
      ['credits', /out of credit.*Add credit/],
      ['quota', /usage limit.*raise the limit/],
      ['outage', /Try again in a few minutes/],
      ['authentication', /Sign in again/],
      ['context', /Start a new conversation/],
      ['something_new', /Send it again/],
    ] as const) {
      const desk = await createDesk({ multiSliceMaxWaitMs: 5 });
      desk.phone.say('m1', 'Hello');
      const turn = await desk.turn(1);
      desk.failures.set(turn.runId, kind);
      desk.finish(turn, '', 'failed');
      await sleep(15);
      await desk.follow();
      await desk.follow();
      assert.match(desk.phone.last().text, words);
      assert.doesNotMatch(desk.phone.last().text, new RegExp(`: ${kind}\\b`));
      assert.equal(desk.phone.reactionsOn('m1').at(-1), '❌');
      await desk.close();
    }
    assert.doesNotMatch(friendlyWhatsAppError('PA', new Error('ERR_X_FAILED {"a":1}')), /ERR_X/);
  });
});

describe('WhatsApp reads real media and message types', () => {
  const run = promisify(execFile);

  it('turns real videos, sound and moving stickers into something a bot can read', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'wa-media-'));
    const make = async (name: string, args: string[]) => {
      const file = path.join(folder, name);
      await run('ffmpeg', ['-v', 'error', ...args, file]);
      return readFile(file);
    };
    const picture = ['-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=5:duration=2'];
    const tone = ['-f', 'lavfi', '-i', 'sine=duration=2'];
    try {
      const video = await make('a.mkv', [
        ...picture,
        ...tone,
        '-c:v',
        'mjpeg',
        '-c:a',
        'pcm_s16le',
      ]);
      const jpeg = Buffer.from([0xff, 0xd8]);
      assert.deepEqual((await ffmpegMediaReader.frames(video, 2))!.subarray(0, 2), jpeg);
      assert.equal((await ffmpegMediaReader.sound(video))!.toString('latin1', 0, 4), 'OggS');
      const encoders = (await run('ffmpeg', ['-hide_banner', '-encoders'])).stdout;
      if (/libwebp_anim/.test(encoders)) {
        const sticker = await make('a.webp', [...picture, '-c:v', 'libwebp_anim']);
        const still = await ffmpegMediaReader.picture(sticker);
        assert.equal(still!.toString('latin1', 1, 4), 'PNG');
      }
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('turns a location, a contact, a poll and an event into words', () => {
    const words = (content: proto.IMessage) => extractTextFromContent(content);
    assert.match(
      words({
        locationMessage: { degreesLatitude: 51.5, degreesLongitude: -0.12, name: 'Big Ben' },
      }),
      /Big Ben[\s\S]*51\.5/,
    );
    assert.match(
      words({
        contactMessage: {
          displayName: 'Sam Vendor',
          vcard: 'BEGIN:VCARD\nVERSION:3.0\nFN:Sam Vendor\nTEL:+447700900789\nEND:VCARD',
        },
      }),
      /Sam Vendor[\s\S]*\+447700900789/,
    );
    assert.match(
      words({
        pollCreationMessageV3: {
          name: 'Which day?',
          options: [{ optionName: 'Friday' }, { optionName: 'Monday' }],
        },
      }),
      /Which day\?[\s\S]*Friday[\s\S]*Monday/,
    );
    assert.match(words({ eventMessage: { name: 'Team lunch' } }), /Team lunch/);
  });

  it('reads a round video note as a video', () => {
    const round = { ptvMessage: { mimetype: 'video/mp4', seconds: 3 } };
    const media = extractMedia(
      { key: { id: 'v1', remoteJid: 'x' }, message: round } as never,
      round,
      async (message) => message,
      { level: 'silent', child: () => null } as never,
    );
    assert.equal(media?.kind, 'video');
  });
});
