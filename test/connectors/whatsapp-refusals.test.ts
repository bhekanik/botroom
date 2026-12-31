import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, it } from 'node:test';
import type { AttentionItem } from '../../server/notifications/index.ts';
import { firstWebpFrame } from '../../server/runtime/wire/whatsapp-webp.ts';
import { askCard, askQuestion, createDesk, createPhone, until } from './fixtures/whatsapp-desk.ts';

type Desk = Awaited<ReturnType<typeof createDesk>>;

async function raise(desk: Desk, card: AttentionItem) {
  desk.phone.say('m1', 'Rent the flat');
  const turn = await desk.turn(1);
  desk.pending.push(card);
  desk.finish(turn, '');
  await until(() => desk.phone.sent.length === 1);
  await sleep(5);
  return turn;
}

async function comeBack({ phone, whatsapp }: Desk) {
  phone.restore();
  await until(() => whatsapp.isConnected('owner'));
  await sleep(2_600);
  phone.restore();
}

const settingCard = (id: string) => askCard(id, 'Turn on quiet hours', { target: `setting-${id}` });

describe('A loose yes belongs to the last message', () => {
  const later: Record<string, (desk: Desk, runId: string) => Promise<unknown> | unknown> = {
    'a bot name suggestion': (desk) => desk.phone.say('x1', '@Scot is it dry?'),
    'a command suggestion': (desk) => desk.phone.say('x1', '/hlep'),
    'a settings card': (desk) => {
      desk.pending.push(settingCard('s1'));
      return desk.follow();
    },
    'a secret card': (desk, runId) => {
      desk.secrets.add(runId);
      desk.pending.push(askCard('c2', 'Use the PIN 4821'));
      return desk.follow();
    },
    'a question closed elsewhere': async (desk) => {
      desk.pending.push(askQuestion('q1', ['Yes', 'No']));
      await desk.follow();
      desk.pending.pop();
    },
    'another card approved by a reaction': async (desk) => {
      desk.pending.push(askCard('c2', 'Book the van'));
      await desk.follow();
      desk.phone.act({ kind: 'reaction', targetId: desk.phone.last().id, emoji: '👍' });
      await until(() => desk.decisions.length === 1);
    },
  };
  for (const [what, act] of Object.entries(later))
    it(`does not approve an earlier payment after ${what}`, async () => {
      const desk = await createDesk();
      const turn = await raise(desk, askCard('c1', 'Pay £900'));
      await act(desk, turn.runId);
      await until(() => desk.phone.sent.length === 2);
      await sleep(5);
      desk.phone.say('y1', 'yes');
      assert.equal((await desk.turn(2)).content, 'yes');
      assert.equal(
        desk.decisions.some(({ id }) => id === 'c1'),
        false,
      );
      await desk.close();
    });
});

describe('WhatsApp refuses a message', () => {
  it('sends a refused answer after a restart', async () => {
    let clock = Date.now();
    const phone = createPhone();
    const first = await createDesk({ phone, now: () => clock });
    phone.refuse(() => true);
    phone.say('m1', 'When is the train?');
    first.finish(await first.turn(1), 'At ten.');
    await sleep(40);
    for (let round = 0; round < 5; round++) {
      await first.follow();
      clock += 30_000;
    }
    await first.close();
    phone.refuse(null);
    const second = await createDesk({ phone, store: first.store, now: () => clock });
    await until(() => phone.sent.length === 1);
    await second.follow();
    await second.follow();
    assert.deepEqual(phone.texts(), ['[PA]\nAt ten.']);
    assert.equal(phone.reactionsOn('m1').at(-1), '✅');
    await second.close();
  });

  it('says that an answer exists when WhatsApp never accepts it', async () => {
    let clock = Date.now();
    const desk = await createDesk({ now: () => clock });
    desk.phone.refuse(({ text }) => /At ten/.test(text));
    desk.phone.say('m1', 'When is the train?');
    desk.finish(await desk.turn(1), 'At ten.');
    await sleep(40);
    for (let round = 0; round < 14; round++) {
      await desk.follow();
      clock += 301_000;
    }
    assert.equal(desk.phone.sent.length, 1);
    assert.match(desk.phone.last().text, /has an answer for you[\s\S]*botroom\.example\/b\/bot-pa/);
    assert.equal(desk.phone.reactionsOn('m1').at(-1), '❌');
    await desk.close();
  });

  it('brings the real answer if WhatsApp recovers after refusing everything', async () => {
    let clock = Date.now();
    const desk = await createDesk({ now: () => clock });
    desk.phone.refuse(() => true);
    desk.phone.say('m1', 'When is the train?');
    desk.finish(await desk.turn(1), 'At ten.');
    await sleep(40);
    for (let round = 0; round < 16; round++) {
      await desk.follow();
      clock += 301_000;
    }
    desk.phone.refuse(null);
    await desk.follow();
    await desk.follow();
    assert.deepEqual(desk.phone.texts(), ['[PA]\nAt ten.']);
    assert.equal(desk.phone.reactionsOn('m1').at(-1), '✅');
    await desk.close();
  });

  for (const trouble of ['a disconnect', 'a restart', 'one refused send'])
    it(`sends both the interim and the final reply after ${trouble}`, async () => {
      let clock = Date.now();
      const phone = createPhone();
      let desk = await createDesk({ phone, now: () => clock });
      phone.say('m1', 'Find a flat');
      const turn = await desk.turn(1);
      desk.record(turn.chatId, turn.runId, 'I am still comparing the flats.');
      desk.store.db.prepare("UPDATE runs SET status='completed' WHERE id=?").run(turn.runId);
      const last = desk.begin(turn.chatId, `${turn.requestId}-nudge`, turn.rootRunId);
      if (trouble === 'a disconnect') phone.drop();
      else if (trouble === 'a restart') await desk.close();
      else {
        let refusals = 1;
        phone.refuse(() => refusals-- > 0);
      }
      await sleep(5);
      desk.write(turn.chatId, last, '', 'input');
      desk.write(turn.chatId, last, 'FINAL: take the Camden flat.');
      desk.record(turn.chatId, last, 'FINAL: take the Camden flat.');
      desk.store.db.prepare("UPDATE runs SET status='completed' WHERE id=?").run(last);
      desk.end(turn);
      await sleep(60);
      if (trouble === 'a restart')
        desk = await createDesk({ phone, store: desk.store, now: () => clock });
      else if (trouble === 'a disconnect') await comeBack(desk);
      for (let round = 0; round < 4; round++) {
        clock += 5_000;
        await desk.follow();
      }
      const texts = phone.texts().map((text) => text.replace('[PA]\n', ''));
      assert.deepEqual(texts, ['I am still comparing the flats.', 'FINAL: take the Camden flat.']);
      assert.equal(phone.reactionsOn('m1').at(-1), '✅');
      await desk.close();
    });

  it('sends only the final reply when nothing goes wrong', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Find a flat');
    const turn = await desk.turn(1);
    desk.record(turn.chatId, turn.runId, 'I am still comparing the flats.');
    desk.store.db.prepare("UPDATE runs SET status='completed' WHERE id=?").run(turn.runId);
    const last = desk.begin(turn.chatId, `${turn.requestId}-nudge`, turn.rootRunId);
    desk.write(turn.chatId, last, '', 'input');
    desk.write(turn.chatId, last, 'FINAL: take the Camden flat.');
    desk.record(turn.chatId, last, 'FINAL: take the Camden flat.');
    desk.store.db.prepare("UPDATE runs SET status='completed' WHERE id=?").run(last);
    desk.end(turn);
    await until(() => desk.phone.sent.length === 1);
    await sleep(10);
    await desk.follow();
    await desk.follow();
    assert.deepEqual(desk.phone.texts(), ['[PA]\nFINAL: take the Camden flat.']);
    await desk.close();
  });

  it('does not repeat a voice note when only its links were cut off', async () => {
    const desk = await createDesk();
    let cut = true;
    desk.phone.refuse(({ kind }) => {
      if (kind !== 'text' || !cut) return false;
      cut = false;
      desk.phone.drop();
      return true;
    });
    desk.phone.say('v1', '', {
      media: {
        kind: 'audio',
        mime: 'audio/ogg',
        fileName: null,
        caption: '',
        download: async () => Buffer.from('Where is it?'),
      },
    });
    desk.finish(
      await desk.turn(1),
      'It is by the station. See [the map](https://example.com/map).',
    );
    await until(() => !cut);
    await sleep(60);
    await comeBack(desk);
    await desk.follow();
    await desk.follow();
    assert.deepEqual(
      desk.phone.sent.map(({ kind }) => kind),
      ['media', 'text'],
    );
    assert.match(desk.phone.last().text, /example\.com\/map/);
    await desk.close();
  });

  it('waits longer between tries when a message cannot start and its notice is refused', async () => {
    let clock = Date.now();
    let submitted = 0;
    let blocked = true;
    const desk = await createDesk({
      now: () => clock,
      beforeSubmit: () => {
        submitted++;
        if (blocked) throw new Error('The spending limit is reached');
      },
    });
    desk.phone.refuse(() => blocked);
    desk.phone.say('m1', 'Book the table');
    await until(() => submitted === 1);
    for (let pass = 0; pass < 200; pass++) {
      clock += 3_000;
      await desk.follow();
      await sleep(1);
    }
    assert.ok(submitted >= 5 && submitted <= 15, `submitted ${submitted} times in ten minutes`);
    blocked = false;
    clock += 5 * 60_000;
    await desk.follow();
    const turn = await desk.turn(1);
    assert.match(turn.content, /Book the table/);
    desk.finish(turn, 'Booked.');
    await until(() => desk.phone.texts().some((text) => text.includes('Booked.')));
    await desk.close();
  });

  async function heldMessage() {
    let clock = Date.now();
    let submitted = 0;
    let blocked = true;
    const desk = await createDesk({
      now: () => clock,
      beforeSubmit: () => {
        submitted++;
        if (blocked) throw new Error('The spending limit is reached');
      },
    });
    desk.phone.refuse(() => blocked);
    desk.phone.say('m1', 'Book the table');
    await until(() => submitted === 1);
    const pass = async (times: number) => {
      for (let count = 0; count < times; count++) {
        clock += 3_000;
        await desk.follow();
        await sleep(2);
      }
    };
    await pass(60);
    return { desk, pass, unblock: () => (blocked = false) };
  }

  it('drops a held message on /stop', async () => {
    const { desk, pass, unblock } = await heldMessage();
    unblock();
    desk.phone.say('s1', '/stop');
    await until(() => desk.phone.texts().some((text) => /Stopped/.test(text)));
    assert.equal(desk.phone.reactionsOn('m1').at(-1), '⏹️');
    await pass(150);
    assert.deepEqual(desk.turns, []);
    await desk.close();
  });

  it('sends a held message once, with its corrected words, when it is edited', async () => {
    const { desk, pass, unblock } = await heldMessage();
    unblock();
    desk.phone.act({ kind: 'edit', targetId: 'm1', text: 'Book the table for six' });
    await pass(3);
    const turn = await desk.turn(1);
    await pass(150);
    assert.equal(desk.turns.length, 1);
    assert.match(turn.content, /Book the table for six/);
    assert.doesNotMatch(turn.content, /edited my earlier/);
    await desk.close();
  });

  it('picks a held message up soon after WhatsApp accepts messages again', async () => {
    const { desk, pass, unblock } = await heldMessage();
    unblock();
    desk.phone.say('h1', '/help');
    await until(() => desk.phone.sent.length > 0);
    await pass(11);
    assert.match((await desk.turn(1)).content, /Book the table/);
    await desk.close();
  });

  it('drops a message on /stop when its first try never reached the bot', async () => {
    let broken = true;
    const desk = await createDesk({
      desks: {
        ensure: async (botId: string) => {
          if (broken) throw new Error('desk {broken}');
          return { id: `desk-${botId}` };
        },
      },
    });
    desk.phone.refuse(() => broken);
    desk.phone.say('m1', '@Scout book the table');
    await sleep(20);
    broken = false;
    desk.phone.say('s1', '/stop');
    await until(() => desk.phone.sent.length === 1);
    assert.match(desk.phone.last().text, /Stopped/);
    for (let round = 0; round < 6; round++) {
      await desk.follow();
      await sleep(3);
    }
    assert.deepEqual(desk.turns, []);
    assert.equal(desk.phone.reactionsOn('m1').at(-1), '⏹️');
    await desk.close();
  });

  it('stays silent when a stopped message then fails to start', async () => {
    let fail = () => {};
    const desk = await createDesk({
      submit: () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error('The spending limit is reached'));
        }),
    });
    desk.phone.say('m1', 'Book the table');
    await until(() => desk.whatsapp.store.openTurns('owner', 'working').length === 1);
    await sleep(10);
    desk.phone.act({ kind: 'delete', targetId: 'm1' });
    await until(() => desk.whatsapp.store.isFinished('owner', 'm1'));
    fail();
    await sleep(30);
    assert.deepEqual(desk.phone.sent, []);
    await desk.close();
  });

  it('gives one secret notice for old results, and another for each later one', async () => {
    let clock = Date.now();
    const desk = await createDesk({ now: () => clock });
    desk.phone.say('m1', 'Pay the two bills');
    const turn = await desk.turn(1);
    desk.secrets.add(turn.runId);
    desk.finish(turn, 'I need your approval for the first bill.');
    await until(() => desk.phone.sent.length === 1);
    assert.match(desk.phone.last().text, /I have an answer for you.*secret information/);
    await desk.follow();
    assert.equal(desk.phone.sent.length, 1);
    for (const text of ['Paid with PIN 4821.', 'The second bill failed: sign in again.']) {
      await sleep(5);
      clock = Date.now();
      const before: number = desk.phone.sent.length;
      const run = desk.begin(turn.chatId, `${turn.requestId}-${text.length}`, turn.rootRunId);
      desk.store.db.prepare("UPDATE runs SET status='completed' WHERE id=?").run(run);
      desk.record(turn.chatId, run, text);
      await sleep(5);
      clock = Date.now();
      await desk.follow();
      await desk.follow();
      assert.equal(desk.phone.sent.length, before + 1);
    }
    await sleep(5);
    const runs = [1, 2].map((n) =>
      desk.begin(turn.chatId, `${turn.requestId}-old-${n}`, turn.rootRunId),
    );
    for (const run of runs) desk.record(turn.chatId, run, 'Kept until now.');
    await sleep(5);
    clock = Date.now();
    await desk.follow();
    await desk.follow();
    assert.equal(desk.phone.sent.length, 4);
    assert.doesNotMatch(desk.phone.texts().join(' '), /4821|sign in again|Kept/);
    await desk.close();
  });

  it('shows the other waiting cards in /pending when one is refused', async () => {
    let clock = Date.now();
    const desk = await createDesk({ now: () => clock });
    let tries = 0;
    desk.phone.refuse(({ text }) => /broken card/.test(text) && Boolean(++tries));
    desk.pending.push(askCard('c0', 'Good card'), askCard('c1', 'broken card'));
    desk.phone.say('p1', '/pending');
    await until(() => desk.phone.reactionsOn('p1').at(-1) === '✅');
    assert.ok(desk.phone.texts().some((text) => /Good card/.test(text)));
    assert.match(desk.phone.last().text, /1 more is waiting in Botroom/);
    for (let round = 0; round < 20; round++) {
      await desk.follow();
      clock += 3_000;
    }
    assert.ok(tries <= 5, `${tries} tries in a minute`);
    assert.equal(desk.phone.sent.length, 2);
    await desk.close();
  });

  it('blames WhatsApp, not a model, when it refuses the reply to a command', async () => {
    const desk = await createDesk();
    let refusals = 3;
    desk.phone.refuse(() => refusals-- > 0);
    desk.phone.say('h1', '/help');
    await sleep(20);
    for (let round = 0; round < 5; round++) {
      await desk.follow();
      await sleep(3);
    }
    assert.deepEqual(desk.phone.texts(), [
      'WhatsApp did not accept my answer to this. Send it again if you still need it.',
    ]);
    await desk.close();
  });

  it('explains one failure while WhatsApp refuses the notice of another', async () => {
    let clock = Date.now();
    const desk = await createDesk({ multiSliceMaxWaitMs: 5, now: () => clock });
    let tries = 0;
    desk.phone.refuse(({ text }) => /PA stopped/.test(text) && Boolean(++tries));
    desk.phone.say('m1', 'Hello');
    const first = await desk.turn(1);
    desk.phone.say('m2', '@Scout hello');
    const second = await desk.turn(2);
    for (const turn of [first, second]) {
      desk.failures.set(turn.runId, 'credits');
      desk.finish(turn, '', 'failed');
    }
    await sleep(30);
    for (let round = 0; round < 20; round++) {
      await desk.follow();
      clock += 3_000;
    }
    assert.ok(desk.phone.texts().some((text) => /Scout stopped/.test(text)));
    assert.ok(tries <= 3, `${tries} tries in a minute`);
    desk.phone.refuse(null);
    clock += 120_000;
    await desk.follow();
    assert.ok(desk.phone.texts().some((text) => /PA stopped/.test(text)));
    await desk.close();
  });

  it('shows all of a long card again in /pending', async () => {
    const desk = await createDesk();
    desk.pending.push(askCard('c1', `START ${'word '.repeat(1_500)}END`));
    desk.phone.say('p1', '/pending');
    await until(() => desk.phone.reactionsOn('p1').at(-1) === '✅');
    const parts = desk.phone.sent.length;
    assert.ok(parts > 1);
    await sleep(5);
    desk.phone.say('p2', '/pending');
    await until(() => desk.phone.reactionsOn('p2').at(-1) === '✅');
    assert.equal(desk.phone.sent.length, parts * 2);
    await desk.close();
  });

  it('gives up on a command whose reply WhatsApp refuses', async () => {
    const desk = await createDesk();
    let tries = 0;
    desk.phone.refuse(() => Boolean(++tries));
    desk.phone.say('h1', '/help');
    await sleep(20);
    for (let round = 0; round < 10; round++) {
      await desk.follow();
      await sleep(3);
    }
    assert.ok(tries <= 4, `${tries} tries`);
    assert.equal(desk.phone.reactionsOn('h1').at(-1), '❌');
    await desk.close();
  });

  it('keeps other cards and answers moving past a refused card', async () => {
    let clock = Date.now();
    const desk = await createDesk({ now: () => clock });
    desk.phone.say('m1', 'Hello');
    desk.finish(await desk.turn(1), 'Hi.');
    await until(() => desk.phone.sent.length === 1);
    let tries = 0;
    desk.phone.refuse(({ text }) => /broken card/.test(text) && Boolean(++tries));
    desk.pending.push(askCard('c0', 'Good card'));
    desk.pending.push(askCard('c1', 'broken card'));
    for (let round = 0; round < 20; round++) {
      await desk.follow();
      clock += 3_000;
    }
    assert.ok(desk.phone.texts().some((text) => /Good card/.test(text)));
    assert.ok(tries <= 5, `${tries} tries in a minute`);
    desk.phone.refuse(null);
    clock += 300_000;
    await desk.follow();
    assert.match(desk.phone.last().text, /broken card/);
    await desk.close();
  });

  it('brings a reminder while an earlier turn still works', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Long work');
    const turn = await desk.turn(1);
    desk.record(turn.chatId, turn.runId, 'First part.');
    desk.record(turn.chatId, null, 'Your train leaves in ten minutes.', {
      kind: 'outcome',
      origin: 'schedule',
    });
    await desk.follow();
    await desk.follow();
    assert.deepEqual(desk.phone.texts(), ['[PA]\nYour train leaves in ten minutes.']);
    desk.finish(turn, 'All done.');
    await until(() => desk.phone.sent.length === 2);
    await desk.follow();
    assert.equal(desk.phone.sent.length, 2);
    await desk.close();
  });

  it('explains a message that cannot start, and stops trying', async () => {
    const desk = await createDesk({
      desks: {
        ensure: async () => {
          throw new Error('desk {broken}');
        },
      },
    });
    desk.phone.say('m1', 'Hello');
    await sleep(20);
    for (let round = 0; round < 6; round++) {
      await desk.follow();
      await sleep(3);
    }
    assert.equal(desk.phone.sent.length, 1);
    assert.match(desk.phone.last().text, /couldn’t finish this/);
    assert.equal(desk.phone.reactionsOn('m1').at(-1), '❌');
    await desk.close();
  });
});

describe('A gesture always gets a true answer', () => {
  it('says where an open settings card is finished', async () => {
    const desk = await createDesk();
    await raise(desk, settingCard('s1'));
    desk.phone.act({ kind: 'reaction', targetId: 'out-1', emoji: '👍' });
    await until(() => desk.phone.sent.length === 2);
    desk.phone.say('y1', 'yes', { quotedMessageId: 'out-1' });
    await until(() => desk.phone.sent.length === 3);
    for (const text of desk.phone.texts().slice(1)) assert.match(text, /Open Botroom to finish it/);
    await desk.close();
  });

  it('explains a thumbs-up on a question and a decision that fails', async () => {
    const pending = [askQuestion('q1', [])];
    const desk = await createDesk({
      pending,
      policy: {
        decide: () => ({ decision: 'allow' }),
        card: (id: string) => ({ id, fingerprint: 'print', status: 'pending' }),
        decideCard: () => {
          throw new Error('fingerprint_mismatch: {"a":1}');
        },
      },
    });
    desk.phone.say('p1', '/pending');
    await until(() => desk.phone.sent.length === 1);
    desk.phone.act({ kind: 'reaction', targetId: 'out-1', emoji: '👍' });
    await until(() => desk.phone.sent.length === 2);
    assert.match(desk.phone.last().text, /is a question/);
    pending.push(askCard('c1', 'Pay £900'));
    desk.phone.say('p2', '/pending');
    const payment = () => desk.phone.sent.find(({ text }) => /Pay £900/.test(text));
    await until(payment);
    await sleep(5);
    desk.phone.act({ kind: 'reaction', targetId: payment()!.id, emoji: '👍' });
    await until(() => /Could not apply/.test(desk.phone.last().text));
    assert.match(desk.phone.last().text, /Open Botroom and decide it there/);
    assert.doesNotMatch(desk.phone.last().text, /null|fingerprint/);
    await desk.close();
  });

  it('uses the last of several edits, even back to the first words', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Book Friday');
    await desk.turn(1);
    desk.phone.act({ kind: 'edit', targetId: 'm1', text: 'Book Monday' });
    assert.match((await desk.turn(2)).content, /Book Monday$/);
    desk.phone.act({
      kind: 'edit',
      targetId: 'm1',
      text: 'Book Friday',
      timestampMs: Date.now() + 5,
    });
    assert.match((await desk.turn(3)).content, /Book Friday$/);
    await desk.close();
  });

  it('refuses a WebP with a flood of chunks', () => {
    const chunk = Buffer.from('ANMF\0\0\0\0', 'latin1');
    const body = Buffer.concat([
      Buffer.from('WEBP'),
      ...Array.from({ length: 50_000 }, () => chunk),
    ]);
    const head = Buffer.alloc(8);
    head.write('RIFF');
    head.writeUInt32LE(body.length, 4);
    const started = performance.now();
    try {
      firstWebpFrame(Buffer.concat([head, body]));
    } catch {}
    assert.ok(performance.now() - started < 200);
  });
});

describe('A bot asks with a poll', () => {
  const ask = (desk: Desk, chatId: string, runId: string) =>
    desk.whatsapp.sendCardToOwner(
      'owner',
      { poll: { question: 'Which day suits you?', options: ['Friday', 'Monday'] } },
      { botId: 'bot-pa', botName: 'PA', chatId, runId: `${runId}#tool-poll`, priority: 'tool' },
    );

  it('brings the tapped option back as the next message, and a changed vote too', async () => {
    const desk = await createDesk();
    desk.phone.say('m1', 'Book the barber');
    const turn = await desk.turn(1);
    await ask(desk, turn.chatId, turn.runId);
    desk.finish(turn, 'Sent.');
    await until(() => desk.phone.reactionsOn('m1').at(-1) === '✅');
    assert.deepEqual(desk.phone.last().options, ['Friday', 'Monday']);
    assert.equal(desk.phone.sent.length, 1);
    await desk.follow();
    desk.phone.act({ kind: 'vote', targetId: 'out-1', options: ['Friday'] });
    const answer = await desk.turn(2);
    assert.equal(answer.chatId, turn.chatId);
    assert.match(answer.content, /Which day suits you\?[\s\S]*Friday$/);
    desk.finish(answer, 'Friday it is.');
    await until(() => desk.phone.sent.length === 2);
    desk.phone.act({
      kind: 'vote',
      targetId: 'out-1',
      options: ['Monday'],
      timestampMs: Date.now() + 5,
    });
    assert.match((await desk.turn(3)).content, /Monday$/);
    await desk.close();
  });

  it('counts polls in the limit for what a bot sends by itself', async () => {
    const desk = await createDesk();
    for (let sent = 0; sent < 6; sent++) await ask(desk, 'desk-bot-pa', `run-${sent}`);
    await assert.rejects(() => ask(desk, 'desk-bot-pa', 'run-7'), /minute|limit|wait/i);
    desk.phone.say('m1', 'Hello');
    desk.finish(await desk.turn(1), 'Hi.');
    await until(() => desk.phone.sent.length === 7);
    assert.equal(desk.phone.last().text, 'Hi.');
    await desk.close();
  });

  it('takes a repeated copy of one vote once', async () => {
    const desk = await createDesk();
    await ask(desk, 'desk-bot-pa', 'run-x');
    const vote = { kind: 'vote', targetId: 'out-1', options: ['Friday'], timestampMs: Date.now() };
    desk.phone.act(vote);
    desk.finish(await desk.turn(1), 'Friday it is.');
    await until(() => desk.phone.sent.length === 2);
    await sleep(10);
    desk.phone.act(vote);
    await sleep(40);
    assert.equal(desk.turns.length, 1);
    desk.phone.say('s1', '/stop');
    await until(() => desk.phone.sent.length === 3);
    assert.doesNotMatch(desk.phone.last().text, /Stopped/);
    await desk.close();
  });

  it('never lets a poll vote or a yes to a poll decide a card', async () => {
    const desk = await createDesk();
    const turn = await raise(desk, askCard('c1', 'Pay £900'));
    await desk.whatsapp.sendCardToOwner(
      'owner',
      { poll: { question: 'Shall I also book dinner?', options: ['yes', 'approve'] } },
      { botId: 'bot-pa', botName: 'PA', chatId: turn.chatId, runId: 'x#tool-poll' },
    );
    desk.phone.act({ kind: 'vote', targetId: 'out-2', options: ['approve'] });
    assert.match((await desk.turn(2)).content, /approve$/);
    desk.phone.say('y1', 'yes', { quotedMessageId: 'out-2' });
    assert.match((await desk.turn(3)).content, /yes$/);
    assert.equal(desk.decisions.length, 0);
    assert.equal(desk.phone.sent.length, 2);
    await desk.close();
  });
});
