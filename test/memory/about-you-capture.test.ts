import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { CORE_TOOLS } from '../../server/runtime/core-tools.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';

type Promotable = { title: string; body: string };
type DreamInput = {
  sources: { body: string }[];
  aboutYou?: string[];
  promotable?: Promotable[];
};
type Script = (input: DreamInput) => Record<string, unknown>;

const SAID = 'My wife is Claire and our daughter Lina was born in spring 2025.';
const NOTE_BODY =
  'BK is married to Claire (Claire). Their daughter Lina ("Lina") was born in spring 2025. Working rule: send the budget summary on Fridays.';
let script: Script = () => ({});
const inputs: DreamInput[] = [];

function models() {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model) => {
    const message: AssistantMessage & { stopReason: 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'All right.' }],
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

let shared: { runtime: Awaited<ReturnType<typeof createRuntime>>; dir: string } | undefined;
after(async () => {
  if (shared) {
    await shared.runtime.close();
    await rm(shared.dir, { recursive: true, force: true });
  }
});

let bots = 0;
async function world() {
  if (!shared) {
    const dir = await mkdtemp(join(tmpdir(), 'about-you-capture-'));
    const runtime = await createRuntime(dir, {
      models: models(),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      dreamGenerate: async ({ input }) => {
        const seen = input as DreamInput;
        inputs.push(seen);
        return JSON.stringify({ notes: [], reason: 'Scripted night.', ...script(seen) });
      },
    });
    shared = { runtime, dir };
  }
  const { runtime } = shared;
  for (const table of ['memory_proposals', 'about_you', 'about_you_blocked', 'about_you_history'])
    runtime.store.db.exec(`DELETE FROM ${table}`);
  script = () => ({});
  const bot = runtime.createBot(
    { name: `HeadBot ${++bots}`, instructions: 'Personal assistant.' },
    'owner',
  );
  const chat = await runtime.createChat(bot.id, 'Desk', null, 'owner');
  const send = async (text: string, source: 'owner' | 'internal' = 'owner') =>
    (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source,
        ...(source === 'owner' ? { words: 'person' } : {}),
        account: 'owner',
      })
    ).wait(ctx);
  let night = 0;
  const dream = async () => {
    const done = await runtime.dream.wait(
      runtime.dream.start({ chatId: chat.id, requestId: `night-${++night}` }).id,
    );
    assert.ok(done, 'the pass ended');
    return done;
  };
  const note = (body = NOTE_BODY, sources: { chatId: string; entryId: string }[] = []) =>
    runtime.knowledge.save(
      bot.id,
      { note: { title: `About BK ${randomUUID()}`, body } },
      sources.map((source) => ({ ...source, timestamp: null })),
    );
  const lines = () => runtime.aboutYou.view('owner').entries;
  const stored = (id: string) =>
    runtime.store.db.prepare('SELECT * FROM about_you WHERE id=?').get(id) as Record<
      string,
      unknown
    >;
  const proposals = () =>
    runtime.store.db.prepare('SELECT * FROM memory_proposals WHERE botId=?').all(bot.id);
  return { runtime, bot, chat, send, dream, note, lines, stored, proposals };
}

const sourceOf = (input: DreamInput, words: string) =>
  input.sources.findIndex((source) => source.body.includes(words));

test('every bot loads the About you save tool without a tool search', () => {
  assert.ok(CORE_TOOLS.has('remember_about_you'));
  assert.ok(CORE_TOOLS.has('remember'));
});

test(
  'dreaming saves a fact the person stated with their words, and a repeat only confirms it',
  { timeout: 60000 },
  async () => {
    const w = await world();
    script = (input) => {
      const index = sourceOf(input, SAID);
      return index < 0
        ? {}
        : {
            facts: [
              {
                text: 'Is married to Claire',
                category: 'family',
                quote: 'My wife is Claire',
                said: true,
                sources: [index],
              },
            ],
          };
    };
    await w.send(SAID);
    const done = await w.dream();
    assert.equal(done.status, 'completed');
    assert.equal(done.report.facts?.[0]?.status, 'saved');
    const [line] = w.lines();
    assert.ok(line, 'the fact is in About you at once');
    assert.equal(line.text, 'Is married to Claire');
    assert.equal(line.origin, 'stated');
    assert.equal(line.quote, 'My wife is Claire');
    assert.equal(line.botId, w.bot.id);
    assert.equal(line.chatId, w.chat.id);
    assert.equal(w.proposals().length, 0, 'a stated fact is not a proposal');

    await w.send(`${SAID} Again.`);
    const again = await w.dream();
    assert.equal(again.report.facts?.[0]?.status, 'known');
    assert.equal(w.lines().length, 1, 'a repeat does not duplicate the line');
    assert.ok(w.lines()[0]!.revision > line.revision, 'a repeat bumps the line');

    w.runtime.aboutYou.remove('owner', { id: line.id, expectedRevision: w.lines()[0]!.revision });
    await w.send(`${SAID} Third.`);
    const third = await w.dream();
    assert.equal(third.report.facts?.[0]?.status, 'blocked', 'an undone line does not come back');
  },
);

test('an implied fact stays a proposal and is not saved', { timeout: 60000 }, async () => {
  const w = await world();
  const implied = 'I do the school run every weekday.';
  script = (input) => {
    const index = sourceOf(input, implied);
    return index < 0
      ? {}
      : {
          facts: [
            {
              text: 'Has a school-age child',
              category: 'family',
              quote: 'I do the school run every weekday',
              said: false,
              sources: [index],
            },
          ],
        };
  };
  await w.send(implied);
  const done = await w.dream();
  assert.equal(done.report.facts?.[0]?.status, 'proposed');
  assert.equal(w.lines().length, 0);
  assert.equal(w.proposals().length, 1);
});

test(
  'words from an automatic run are not the person’s, so dreaming saves nothing from them',
  { timeout: 60000 },
  async () => {
    const w = await world();
    script = (input) => {
      const index = sourceOf(input, SAID);
      return index < 0
        ? {}
        : {
            facts: [
              {
                text: 'Is married to Claire',
                category: 'family',
                quote: 'My wife is Claire',
                said: true,
                sources: [index],
              },
            ],
          };
    };
    await w.send(SAID, 'internal');
    const done = await w.dream();
    assert.notEqual(done.status, 'completed');
    assert.equal(w.lines().length, 0);
  },
);

test(
  'dreaming moves a person fact from the bot’s own note into About you with the note as its source',
  { timeout: 60000 },
  async () => {
    const w = await world();
    const note = w.note();
    script = (input) =>
      input.promotable?.length
        ? {
            promote: [
              {
                note: 0,
                text: 'Is married to Claire (Claire)',
                category: 'family',
                excerpt: 'BK is married to Claire (Claire).',
              },
              {
                note: 0,
                text: 'Daughter Lina (Lina) was born in spring 2025',
                category: 'family',
                excerpt: 'Their daughter Lina ("Lina") was born in spring 2025.',
              },
              {
                note: 0,
                text: 'Sends the budget summary on Fridays',
                category: 'work',
                excerpt: 'send the budget summary every Friday',
              },
            ],
          }
        : {};
    const done = await w.dream();
    assert.equal(done.status, 'completed');
    assert.deepEqual(
      inputs.at(-1)!.promotable,
      [{ title: note.title, body: NOTE_BODY }],
      'the model reads the whole note, not its first 400 characters',
    );
    assert.deepEqual(
      done.report.promotions?.map((row) => row.status),
      ['not_in_note', 'saved', 'saved'],
      'an excerpt that is not the note’s own words is dropped',
    );
    const lines = w.lines();
    assert.equal(lines.length, 2);
    const wife = lines.find((line) => line.text.startsWith('Is married'))!;
    assert.equal(wife.origin, 'note');
    assert.equal(wife.botId, w.bot.id);
    assert.equal(wife.chatId, null);
    assert.equal(wife.quote, 'BK is married to Claire (Claire).');
    assert.equal(w.stored(wife.id).noteId, note.id);
    assert.equal(w.stored(wife.id).noteRevision, note.revision);

    const asked = inputs.length;
    const next = await w.dream();
    assert.equal(next.status, 'no-op');
    assert.equal(inputs.length, asked, 'a note already read is not read again');
  },
);

test(
  'a forgotten fact does not come back from the same note, and a rewritten note may bring a reworded one',
  { timeout: 60000 },
  async () => {
    const w = await world();
    const note = w.note();
    let text = 'Is married to Claire (Claire)';
    script = (input) =>
      input.promotable?.length
        ? {
            promote: [
              { note: 0, text, category: 'family', excerpt: 'BK is married to Claire (Claire).' },
            ],
          }
        : {};
    await w.dream();
    const [line] = w.lines();
    assert.ok(line);
    w.runtime.aboutYou.forget('owner', { id: line.id, expectedRevision: line.revision });

    w.runtime.store.db.prepare('DELETE FROM dream_note_reads WHERE botId=?').run(w.bot.id);
    const same = await w.dream();
    assert.equal(same.report.promotions?.[0]?.status, 'blocked', 'the same words are refused');

    w.runtime.store.db.prepare('DELETE FROM dream_note_reads WHERE botId=?').run(w.bot.id);
    text = 'Wife is called Claire';
    const reworded = await w.dream();
    assert.equal(
      reworded.report.promotions?.[0]?.status,
      'blocked',
      'other words from the same note revision are refused too',
    );
    assert.equal(w.lines().length, 0);

    w.runtime.knowledge.save(w.bot.id, {
      id: note.id,
      expectedRevision: note.revision,
      note: { title: note.title, body: `${NOTE_BODY} Updated.` },
    });
    const rewritten = await w.dream();
    assert.equal(
      rewritten.report.promotions?.[0]?.status,
      'saved',
      'a new revision in new words is a new fact, as the decision says',
    );
  },
);

test(
  'notes from a shared or group conversation, and secrets, never reach About you',
  { timeout: 60000 },
  async () => {
    const w = await world();
    const { runtime, bot } = w;
    runtime.setPeople(() => [
      { key: 'owner', name: 'BK' } as never,
      { key: 'account:naledi', name: 'Naledi' } as never,
    ]);
    runtime.store.db
      .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
      .run(bot.id, 'account:naledi', Date.now());
    const theirs = await runtime.desks.ensure(bot.id, 'account:naledi');
    const room = runtime.groupRunner.create({
      account: 'owner',
      name: 'Household',
      people: ['account:naledi'],
      botIds: [bot.id],
      persistent: true,
      actionId: randomUUID(),
    });
    const groupChat = runtime.store.addChat(randomUUID(), bot.id, 'Group · Household');
    runtime.groups.setBackingChat(room.id, bot.id, groupChat.id);
    w.note('Naledi said BK is married to Claire.', [{ chatId: theirs.id, entryId: 'e1' }]);
    w.note('In the room BK said his daughter is Lina.', [{ chatId: groupChat.id, entryId: 'e2' }]);
    const own = w.note('BK pays with card 4111 1111 1111 1111. BK lives in Leeds.');
    script = (input) => ({
      promote: (input.promotable ?? []).flatMap((_, index) => [
        {
          note: index,
          text: 'Card 4111 1111 1111 1111',
          category: 'finances',
          excerpt: 'BK pays with card 4111 1111 1111 1111.',
        },
        { note: index, text: 'Lives in Leeds', category: 'home', excerpt: 'BK lives in Leeds.' },
      ]),
    });
    const done = await w.dream();
    assert.deepEqual(
      inputs.at(-1)!.promotable?.map((note) => note.body),
      [own.body],
      'only the note from the person’s own private chat is offered',
    );
    assert.deepEqual(
      done.report.promotions?.map((row) => row.status),
      ['refused', 'saved'],
    );
    assert.deepEqual(
      w.lines().map((line) => line.text),
      ['Lives in Leeds'],
    );
  },
);

test(
  'with About you off, dreaming leaves notes unread and saves nothing',
  { timeout: 60000 },
  async () => {
    const w = await world();
    w.note();
    script = (input) => ({
      ...(input.promotable?.length
        ? {
            promote: [
              {
                note: 0,
                text: 'Is married to Claire (Claire)',
                category: 'family',
                excerpt: 'BK is married to Claire (Claire).',
              },
            ],
          }
        : {}),
    });
    w.runtime.aboutYou.setEnabled('owner', { enabled: false });
    try {
      await w.send('Thanks.');
      await w.dream();
      assert.equal(inputs.at(-1)!.promotable, undefined);
      assert.equal(w.lines().length, 0);
    } finally {
      w.runtime.aboutYou.setEnabled('owner', { enabled: true });
    }
    const on = await w.dream();
    assert.equal(on.report.promotions?.[0]?.status, 'saved', 'the note waits until it is on');
  },
);

test(
  'dreaming reads a bot’s summary notes before older imported notes',
  { timeout: 60000 },
  async () => {
    const w = await world();
    const chunk = w.runtime.knowledge.save(
      w.bot.id,
      { note: { title: 'Conversation history part 1', body: 'Imported chat.', type: 'fact' } },
      [],
    );
    const summary = w.runtime.knowledge.save(
      w.bot.id,
      { note: { title: 'About BK', body: NOTE_BODY, type: 'synthesis' } },
      [],
    );
    script = () => ({});
    await w.dream();
    assert.deepEqual(
      inputs.at(-1)!.promotable?.map((note) => note.title),
      [summary.title, chunk.title],
    );
  },
);

const CAR_LINE = 'Lives at 4 Mill Lane and drives a silver hybrid SUV';
const CAR_NOTE = 'BK drives a Meridian 3, registration ZZ21 KLM.';
const carConflict: Script = (input) =>
  input.promotable?.length
    ? {
        promote: [
          {
            note: input.promotable.findIndex((note) => note.body === CAR_NOTE),
            text: 'Drives a Meridian 3, registration ZZ21 KLM',
            category: 'home',
            excerpt: CAR_NOTE,
            conflicts: input.aboutYou!.indexOf(CAR_LINE),
          },
        ],
      }
    : {};

test(
  'a note that disagrees with About you becomes a question, and a yes corrects only the wrong part',
  { timeout: 60000 },
  async () => {
    const w = await world();
    const old = w.runtime.aboutYou.add('owner', { text: CAR_LINE, category: 'home' });
    w.note(CAR_NOTE);
    script = carConflict;
    const done = await w.dream();
    assert.equal(done.report.promotions?.[0]?.status, 'proposed');
    assert.deepEqual(
      w.lines().map((line) => line.text),
      [CAR_LINE],
      'nothing changes until the person answers',
    );
    const [pending] = w.runtime.memoryProposals.pending(w.chat.id, 'owner');
    assert.equal(pending?.disagreesWith, CAR_LINE);
    assert.match(w.runtime.memoryProposals.context(w.chat.id, 'owner')!, /Ask which is right/);

    const answer = { human: true, chatId: w.chat.id };
    assert.throws(
      () => w.runtime.memoryProposals.decide(w.bot.id, 'owner', { id: pending!.id }, true, answer),
      /Pass keep/,
      'the other facts in the old line are never dropped silently',
    );
    assert.equal(w.lines().length, 1);
    w.runtime.memoryProposals.decide(w.bot.id, 'owner', { id: pending!.id }, true, {
      ...answer,
      keep: 'Lives at 4 Mill Lane',
    });
    assert.deepEqual(
      w
        .lines()
        .map((line) => line.text)
        .sort(),
      ['Drives a Meridian 3, registration ZZ21 KLM', 'Lives at 4 Mill Lane'],
    );
    assert.equal(w.lines().find((line) => line.id === old.id)?.earlier[0]?.text, CAR_LINE);
  },
);

test(
  'a disagreement stays unread while too many questions wait, and an unknown line index is refused',
  { timeout: 60000 },
  async () => {
    const w = await world();
    w.runtime.aboutYou.add('owner', { text: CAR_LINE, category: 'home' });
    const note = w.note(CAR_NOTE);
    for (const text of ['Has a cat', 'Plays the cello', 'Likes tea'])
      w.runtime.memoryProposals.addFromDream(w.bot.id, 'owner', {
        text,
        category: 'other',
        quote: text,
        source: { chatId: w.chat.id, entryId: 'e1' },
      });
    script = carConflict;
    const full = await w.dream();
    assert.equal(full.report.promotions?.[0]?.status, 'full');
    const read = () =>
      w.runtime.store.db.prepare('SELECT * FROM dream_note_reads WHERE noteId=?').get(note.id);
    assert.equal(read(), undefined);

    w.runtime.store.db.exec('DELETE FROM memory_proposals');
    script = (input) => {
      const { promote } = carConflict(input) as { promote: Record<string, unknown>[] };
      return {
        promote: [99, 'length', null].flatMap((conflicts) =>
          promote.map((entry) => ({ ...entry, conflicts })),
        ),
      };
    };
    const wrong = await w.dream();
    assert.deepEqual(
      wrong.report.promotions?.map((row) => row.status),
      ['invalid', 'invalid', 'invalid'],
    );
    assert.equal(w.lines().length, 1);
  },
);

test(
  'notes read under older rules are read once more, after the notes never read',
  { timeout: 60000 },
  async () => {
    const w = await world();
    const before = w.note('BK keeps bees.');
    script = () => ({});
    await w.dream();
    w.runtime.store.db
      .prepare('UPDATE dream_note_reads SET reader=1 WHERE noteId=?')
      .run(before.id);
    const unread = w.note('BK plays chess.');
    await w.dream();
    assert.deepEqual(
      inputs.at(-1)!.promotable?.map((note) => note.title),
      [unread.title, before.title],
    );
    const asked = inputs.length;
    await w.dream();
    assert.equal(inputs.length, asked, 'each note is read once under the current rules');
  },
);
