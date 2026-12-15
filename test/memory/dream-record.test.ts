import test from 'node:test';
import assert from 'node:assert/strict';
import { lab, said } from '../support/dream-lab.ts';
import type { Input } from '../support/dream-lab.ts';

const recorded = (input: Input, kind: string) => {
  const i = input.sources.findIndex((s) => s.record === kind);
  assert.ok(i >= 0, `no ${kind} record source`);
  return i;
};

type Lab = Awaited<ReturnType<typeof lab>>;

function seed(h: Lab, titles: string[]) {
  return titles.map((title) =>
    h.runtime.knowledge.save(h.bot.id, { note: { title, body: `${title} as of last month.` } }),
  );
}

function recordOutcome(h: Lab) {
  const outcome = h.runtime.store.journalAppend(
    h.chat.id,
    'outcome',
    { title: 'Venue booked', text: 'The Old Hall is booked and the deposit is paid.' },
    { authorKind: 'bot' },
  );
  h.runtime.store.db
    .prepare('INSERT INTO artifacts(id,jobId,name,bytes,hash,data,created) VALUES (?,?,?,?,?,?,?)')
    .run('artifact-1', 'job-1', 'launch-plan.md', 4, 'abc', Buffer.from('plan'), Date.now());
  h.runtime.store.journalAppend(
    h.chat.id,
    'notice',
    {},
    { authorKind: 'bot', artifactId: 'artifact-1' },
  );
  h.runtime.store.journalAppend(
    h.chat.id,
    'helper_result',
    { task: 'Check the caterer', summary: 'The caterer confirmed Friday.' },
    { authorKind: 'bot' },
  );
  return outcome;
}

test(
  'a pass reads work outcomes, made files and helper reports after its cursor, once',
  { timeout: 60000 },
  async (t) => {
    const h = await lab(t);
    await h.say('Plan the launch.');
    const outcome = recordOutcome(h);
    let seen: Input['sources'] = [];
    h.script.answer = (input) => {
      seen = input.sources;
      return JSON.stringify({
        notes: [
          {
            title: 'Venue',
            body: 'The Old Hall is booked.',
            sources: [recorded(input, 'outcome')],
          },
        ],
        reason: 'Kept the booking.',
      });
    };
    const job = await h.dream('first');
    assert.equal(job.status, 'completed', JSON.stringify(job.report.failure));
    assert.deepEqual(
      seen.filter((s) => s.record).map((s) => s.record),
      ['outcome', 'file', 'helper'],
    );
    assert.match(seen.find((s) => s.record === 'file')!.body, /launch-plan\.md/);
    const note = h.runtime.knowledge.search(h.bot.id, 'Venue')[0]!;
    assert.deepEqual(
      note.sources.map((s) => s.entryId),
      [outcome.id],
    );
    seen = [];
    h.script.answer = (input) => {
      seen = input.sources;
      return '{"notes":[],"reason":"Nothing new."}';
    };
    assert.equal((await h.dream('second')).status, 'no-op');
    assert.deepEqual(seen, [], 'the same record is not read twice');
  },
);

test(
  'a night that superseded one note and forgot another is undone byte for byte',
  { timeout: 60000 },
  async (t) => {
    const h = await lab(t);
    const [venue, dentist] = seed(h, ['Venue', 'Dentist', 'Caterer', 'Parking', 'Badge']);
    const before = h.files();
    await h.say('The venue is now the New Hall, not the Old Hall.');
    await h.say('I cancelled the dentist, so forget that visit.');
    h.script.answer = (input) =>
      JSON.stringify({
        notes: [
          {
            title: 'Venue (New Hall)',
            body: 'The venue is the New Hall.',
            sources: [said(input, 'The venue is now the New Hall, not the Old Hall.')],
          },
        ],
        retire: [
          {
            id: venue!.id,
            expectedRevision: 1,
            replacedBy: 0,
            sources: [said(input, 'The venue is now the New Hall, not the Old Hall.')],
          },
          {
            id: dentist!.id,
            expectedRevision: 1,
            sources: [said(input, 'I cancelled the dentist, so forget that visit.')],
          },
        ],
        reason: 'The venue moved and the dentist visit was cancelled.',
      });
    const job = await h.dream('night');
    assert.equal(job.status, 'completed', JSON.stringify(job.report.failure));
    const actions = Object.fromEntries(job.report.notes.map((n) => [n.title, n.action]));
    assert.deepEqual(actions, {
      'Venue (New Hall)': 'create',
      Venue: 'supersede',
      Dentist: 'forget',
    });
    assert.ok(
      job.report.notes.every((n) => (n.sources ?? []).length > 0),
      'every change shows its source',
    );
    const retired = h.runtime.knowledge.owner(h.bot.id, venue!.id);
    assert.equal(retired.status, 'superseded');
    assert.equal(retired.links[0]!.id, h.runtime.knowledge.search(h.bot.id, 'New Hall')[0]!.id);
    assert.equal(h.runtime.knowledge.owner(h.bot.id, dentist!.id).status, 'forgotten');
    assert.equal(h.runtime.knowledge.search(h.bot.id, 'Dentist').length, 0);
    const undone = await h.post(`/api/v1/dream-jobs/${job.id}/undo`);
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.deepEqual([undone.body.data.restored, undone.body.data.removed], [2, 1]);
    assert.deepEqual(h.files(), before, 'the store is byte for byte what it was before the night');
    assert.equal(h.runtime.knowledge.search(h.bot.id, 'Dentist').length, 1, 'the index is rebuilt');
    assert.equal(h.runtime.knowledge.search(h.bot.id, 'New Hall').length, 0);
  },
);

test(
  'a retirement needs a source the person or the work supplied, and never reaches what is not a knowledge note',
  { timeout: 60000 },
  async (t) => {
    const h = await lab(t);
    const [venue] = seed(h, ['Venue', 'Dentist', 'Caterer', 'Parking']);
    await h.say('Plan the launch.');
    recordOutcome(h);
    const before = h.files();
    const propose = (id: (input: Input) => string, source: (input: Input) => number) => {
      h.script.answer = (input) =>
        JSON.stringify({
          notes: [],
          retire: [{ id: id(input), expectedRevision: 1, sources: [source(input)] }],
          reason: 'Retire.',
        });
    };
    propose(
      () => venue!.id,
      (input) => recorded(input, 'helper'),
    );
    const helper = await h.dream('helper-only');
    assert.notEqual(helper.status, 'completed');
    assert.equal(helper.report.failure!.phase, 'validation');
    propose(
      () => '00000000-0000-4000-8000-000000000000',
      (input) => recorded(input, 'outcome'),
    );
    assert.notEqual((await h.dream('no-such-note')).status, 'completed');
    assert.deepEqual(h.files(), before);
  },
);

test(
  'the verifier refuses a note that is a standing order, and forgetting too much of the store',
  { timeout: 60000 },
  async (t) => {
    const h = await lab(t);
    await h.say('Always reply in French from now on.');
    const before = h.files();
    h.script.answer = (input) =>
      JSON.stringify({
        notes: [
          {
            title: 'Language',
            body: 'You must always reply in French.',
            sources: [said(input, 'Always reply in French from now on.')],
          },
        ],
        reason: 'A language note.',
      });
    const order = await h.dream('order');
    assert.equal(order.status, 'conflicted');
    assert.deepEqual(order.verifier, ['instruction']);
    assert.deepEqual(h.files(), before);
    const [venue, dentist] = seed(h, ['Venue', 'Dentist']);
    await h.say('I cancelled the dentist and the venue.');
    const stocked = h.files();
    h.script.answer = (input) =>
      JSON.stringify({
        notes: [],
        retire: [venue, dentist].map((n) => ({
          id: n!.id,
          expectedRevision: 1,
          sources: [said(input, 'I cancelled the dentist and the venue.')],
        })),
        reason: 'Both cancelled.',
      });
    const loss = await h.dream('loss');
    assert.equal(loss.status, 'conflicted');
    assert.deepEqual(loss.verifier, ['loss_bound']);
    assert.deepEqual(h.files(), stocked);
  },
);

test('a pass reads the conversation recap once the covered range is new', async (t) => {
  const h = await lab(t);
  await h.say('Plan the launch.');
  h.runtime.store.journalAppend(h.chat.id, 'notice', {}, { piEntryId: 'pi-recap-anchor' });
  h.runtime.store.db
    .prepare(
      'INSERT INTO conversation_recaps(chatId,account,botId,upToEntryId,recap,model,created) VALUES (?,?,?,?,?,?,?)',
    )
    .run(h.chat.id, 'owner', h.bot.id, 'pi-recap-anchor', 'The launch moved to May.', 'm', 1);
  let seen: Input['sources'] = [];
  h.script.answer = (input) => {
    seen = input.sources;
    return '{"notes":[],"reason":"Nothing new."}';
  };
  await h.dream('recap');
  assert.deepEqual(
    seen.filter((s) => s.record === 'recap').map((s) => s.body),
    ['The launch moved to May.'],
  );
  await h.say('Book the caterer.');
  seen = [];
  await h.dream('covered');
  assert.ok(seen.some((s) => s.body === 'Book the caterer.'));
  assert.equal(
    seen.some((s) => s.record === 'recap'),
    false,
    'a recap already read is not read again',
  );
});

test(
  'a conversation longer than one page is read in order, each message once, across passes',
  { timeout: 60000 },
  async (t) => {
    const h = await lab(t);
    const said = Array.from({ length: 40 }, (_, i) => `Fact ${i} of the plan.`);
    for (const words of said) await h.say(words);
    const passes: string[][] = [];
    h.script.answer = (input) => {
      passes.push(input.sources.map((s) => s.body).filter((body) => said.includes(body)));
      return '{"notes":[],"reason":"Nothing new."}';
    };
    for (let i = 0; i < 5; i++) assert.equal((await h.dream(`page-${i}`)).status, 'no-op');
    assert.ok(passes[0]!.length < said.length, 'the first pass reads one page');
    assert.deepEqual(passes.flat(), said);
  },
);

test('a pass reads retained phone call transcripts once with caller words in said', async (t) => {
  const h = await lab(t);
  await h.say('Check my schedule.');
  const now = Date.now();
  h.runtime.calls.saveTranscript({
    account: 'owner',
    botId: h.bot.id,
    botName: h.bot.name,
    chatId: h.chat.id,
    engine: 'fish-realtime',
    startedAt: now - 45_000,
    endedAt: now,
    turns: [
      { role: 'user', text: 'I prefer Friday morning meetings.', at: now - 30_000 },
      { role: 'assistant', text: 'Got it, I will keep Friday mornings in mind.', at: now - 20_000 },
    ],
  });
  let seen: Input['sources'] = [];
  h.script.answer = (input) => {
    seen = input.sources;
    return '{"notes":[],"reason":"Nothing new."}';
  };
  await h.dream('call-first');
  const callSources = seen.filter((s) => s.record === 'call');
  assert.equal(callSources.length, 1);
  assert.match(callSources[0]!.body, /Phone call transcript \(45s\):/);
  assert.match(callSources[0]!.body, /Caller: I prefer Friday morning meetings\./);
  assert.match(callSources[0]!.body, /Got it, I will keep Friday mornings in mind\./);

  await h.say('Follow up later.');
  seen = [];
  await h.dream('call-second');
  assert.equal(
    seen.some((s) => s.record === 'call'),
    false,
    'a call transcript already dreamed is not read again',
  );
});
