import test from 'node:test';
import assert from 'node:assert/strict';
import {
  annotateQuietReplies,
  doneOnly,
  quietMessages,
  resultOwed,
  waitingOnly,
  workWaitOnly,
} from '../../server/conversation/record/quiet-replies.ts';
import type { ApprovalCard, PiEntry, PiMessage } from '../../server/conversation/index.ts';

test('waitingOnly is true only when every sentence is about waiting for approval', () => {
  for (const text of [
    'Waiting for your approval.',
    'I need your permission to run that command. I’ll continue once you allow it.',
    'Approve the card and I’ll pick it up.',
    'It is pending your approval.',
  ])
    assert.equal(waitingOnly(text), true, text);
  for (const text of [
    'B complete; A needs your approval.',
    'The total is £12,400 and I’m waiting for your approval.',
    'I am not waiting for your approval.',
    'You denied the command, so I stopped.',
    'Should I confirm the dentist booking for 3pm on Tuesday?',
    'Your landlord needs your permission to enter on Friday.',
    'Waiting for your approval. Which day suits you?',
    'Once you approve, I’ll book it. The total is R12,400.',
    'See https://example.com once you approve.',
    'Approval is the only thing between me and resuming.',
    '',
    null,
  ])
    assert.equal(waitingOnly(text), false, String(text));
  assert.equal(waitingOnly(`Waiting for your approval. ${'x'.repeat(400)}`), false);
});

const reply = (text: string, timestamp: number, extra: Partial<PiMessage> = {}): PiMessage => ({
  role: 'assistant',
  content: [{ type: 'text', text }],
  timestamp,
  ...extra,
});
test('a reply that only says the bot waits for a computer, a page or a tool is quiet without any card, and news or a question never is (D-660)', () => {
  for (const text of [
    'Still waiting for the computer.',
    'The search is still running.',
    'I’ll post it as soon as it’s ready.',
  ])
    assert.equal(workWaitOnly(text), true, text);
  for (const text of [
    'Still waiting for the computer. The cheapest so far is R12,400.',
    'Still waiting for the computer. Should I try another?',
    'I couldn’t reach the computer.',
    '',
    null,
  ])
    assert.equal(workWaitOnly(text), false, String(text));
  const out = annotateQuietReplies(
    [
      {
        id: 1,
        model: [reply('Still waiting for the computer.', 1000), reply('Here it is.', 1500)],
      },
    ],
    [],
  );
  assert.deepEqual(
    out[0]!.model!.map((m) => m.quiet),
    [true, undefined],
  );
  const entries = ['Waiting for your approval.', 'Waiting for your approval.', 'B is done.'].map(
    (text, i) => ({ id: i, model: [reply(text, 1000 + i * 500)] }),
  );
  const marks = (card: Partial<ApprovalCard>) =>
    annotateQuietReplies(entries, [card as ApprovalCard]).map((e) => e.model![0]!.quiet === true);
  assert.deepEqual(marks({ created: 900, status: 'pending' }), [true, true, false]);
  assert.deepEqual(marks({ created: 1100, status: 'pending' }), [false, true, false]);
  assert.deepEqual(
    marks({ created: 900, status: 'approved', updated: 1200 }),
    [true, false, false],
    'a wait for approval is quiet only while a card was pending, and stays so after the decision',
  );
});

test('a message that only says the work is done is quiet after the request already showed a reply (D-722)', () => {
  for (const text of [
    'Done.',
    'Done ✔️',
    'All set.',
    'The task is complete.',
    'Done. Let me know if you need anything else.',
  ])
    assert.equal(doneOnly(text), true, text);
  for (const text of [
    'Done. The total is R12,400.',
    'Done with the first three; two to go.',
    'I couldn’t finish.',
    'Done. Should I send it to Sam?',
    'Not done yet.',
    'Done \uFE0F',
    '',
    null,
  ])
    assert.equal(doneOnly(text), false, String(text));
  const user = (at: number): PiMessage => ({ role: 'user', content: 'Book it', timestamp: at });
  const flags = (...messages: PiMessage[]) => {
    const quiet = quietMessages([{ id: 1, model: messages }]);
    return messages.filter((m) => m.role === 'assistant').map((m) => quiet.has(m));
  };
  assert.deepEqual(
    flags(user(0), reply('Booked: Tuesday 3pm with Dr Patel.', 1000), reply('Done.', 2000)),
    [false, true],
  );
  assert.deepEqual(flags(user(0), reply('Done.', 1000)), [false]);
  assert.deepEqual(
    flags(user(0), reply('On it. I’ll book the earliest slot.', 500), reply('Done.', 1000)),
    [false, false],
  );
  assert.deepEqual(
    flags(
      user(0),
      reply('Found four of six. I’ll send it when it’s ready.', 200_000),
      reply('Done.', 300_000),
    ),
    [false, false],
  );
  assert.deepEqual(
    flags(
      user(0),
      reply('On it. I’ll book the earliest slot.', 500),
      reply('Booked: Tuesday 3pm.', 900),
      reply('All done!', 1000),
    ),
    [false, false, true],
  );
  assert.deepEqual(flags(user(0), reply('Still working on it.', 500), reply('Done.', 1000)), [
    true,
    false,
  ]);
  assert.deepEqual(flags(user(0), reply('Booked.', 1000), user(5000), reply('Done.', 6000)), [
    false,
    false,
  ]);
  assert.deepEqual(flags(reply('Done.', 1000)), [false]);
  const note = 'Found four of the six so far; reading the rest now. I’ll send it when it’s ready.';
  const changed = 'The sixth listing is gone. I’m comparing five. I’ll send it when it’s ready.';
  assert.deepEqual(
    flags(
      user(0),
      reply(note, 30_000),
      reply(changed, 40_000),
      reply(changed, 240_000),
      reply('Here it is.', 300_000),
    ),
    [false, false, true, false],
    'changed progress stays visible and only an exact repeat is quiet (D-785)',
  );
  assert.deepEqual(
    flags(user(0), reply(note, 180_000), user(500_000), reply(note, 700_000)),
    [false, false],
    'a new message from the person starts progress over',
  );
});

test('a request that showed only its plan, a progress note, a wait or nothing owes a result; a reply or a failure row does not (D-722)', () => {
  const input = (runId: string, at: number) => ({
    id: `in-${runId}`,
    kind: 'botroom.input',
    data: { runId },
    model: [{ role: 'user', content: 'Compare the six flats', timestamp: at }],
  });
  const said = (id: number, ...messages: PiMessage[]) => ({ id, model: messages });
  const tool: PiMessage = {
    role: 'toolResult',
    content: [{ type: 'text', text: 'six tabs' }],
    timestamp: 1100,
  };
  const owed = (...entries: PiEntry[]) => resultOwed(entries, ['r1', 'r2']);
  assert.equal(
    owed(
      input('r1', 1000),
      said(2, reply('On it. I’ll open the six listings in my browser.', 1010), tool),
    ),
    true,
    'the plan sentence and then silence',
  );
  assert.equal(owed(input('r1', 1000), said(2, tool)), true, 'nothing at all');
  assert.equal(
    owed(
      input('r1', 1000),
      said(2, reply('On it.', 1010)),
      input('r2', 200000),
      said(3, reply('Still on it: two listings read. I’ll send it when it’s ready.', 200010)),
    ),
    true,
    'a continuation that only gave the progress note',
  );
  assert.equal(
    owed(input('r1', 1000), said(2, reply('Still working on it.', 1010))),
    true,
    'a wait the transcript hides',
  );
  assert.equal(
    owed(
      input('r1', 1000),
      said(2, reply('On it.', 1010)),
      input('r2', 2000),
      said(3, reply('The second flat wins: R12,400, closest to the station.', 2010)),
    ),
    false,
    'the result came in a later run of the request',
  );
  assert.equal(
    owed(
      input('r1', 1000),
      said(2, reply('On it.', 1010), reply('', 1020, { errorMessage: 'rate limited' })),
    ),
    false,
    'a failure row says what happened',
  );
  assert.equal(
    owed(
      input('r1', 1000),
      said(
        2,
        reply(
          'Sure. The second flat is cheapest at R12,400; the first is nearest the station; the third has parking.',
          1010,
        ),
      ),
    ),
    false,
    'a long reply that opens like a plan is the answer',
  );
  const saved = (status: string): PiMessage => ({
    role: 'toolResult',
    toolName: 'propose_schedule',
    content: [{ type: 'text', text: JSON.stringify({ status, schedule: { id: 's1' } }) }],
    timestamp: 1005,
  });
  const reminder = reply('I’ll remind you here today at 4pm to call the bank.', 1010);
  assert.equal(
    owed(input('r1', 1000), said(2, saved('scheduled'), reminder)),
    false,
    'the confirmation of a saved reminder is the result',
  );
  assert.equal(
    owed(input('r1', 1000), said(2, saved('needs_owner_approval'), reminder)),
    true,
    'a reminder that is not saved is only a promise',
  );
  assert.equal(
    owed(input('r1', 1000), said(2, reminder, saved('scheduled'))),
    true,
    'a promise before the save does not confirm it',
  );
  assert.equal(
    owed(input('r1', 1000), said(2, reply('On it.', 1010))),
    true,
    '"On it." alone promises work',
  );
  for (const text of ['Okay.', 'Got it.', 'Sure!'])
    assert.equal(
      owed(input('r1', 1000), said(2, reply(text, 1010))),
      false,
      `"${text}" alone answers a message such as "remember this"`,
    );
  assert.equal(
    owed(input('r9', 1000), said(2, reply('On it.', 1010))),
    false,
    'no run of this request is on the page',
  );
  assert.equal(
    owed(
      input('r9', 1000),
      said(2, reply('On it.', 1010)),
      input('r1', 3000),
      said(3, reply('Here it is: https://sheet.example/1', 3010)),
    ),
    false,
  );
});

test('a message that only repeats the question on its own card is quiet, whatever the card’s state; anything more stays (D-722 rule 3)', () => {
  const card = {
    created: 1500,
    status: 'answered',
    question: 'Which date works for the dentist: Tuesday or Thursday?',
  };
  const request = (...messages: PiMessage[]): PiEntry[] => [
    {
      id: 1,
      kind: 'botroom.input',
      data: { runId: 'r1' },
      model: [{ role: 'user', content: 'Book the dentist', timestamp: 1000 }],
    },
    { id: 2, model: messages },
  ];
  const marks = (cards: ApprovalCard[], ...texts: string[]) => {
    const entries = request(...texts.map((text, i) => reply(text, 1400 + i * 100)));
    const quiet = quietMessages(entries, cards);
    return entries[1]!.model!.map((m) => quiet.has(m));
  };
  assert.deepEqual(
    marks([card], 'Which date works for the dentist: Tuesday or Thursday?'),
    [true],
    'the same question',
  );
  assert.deepEqual(
    marks(
      [card],
      'Quick question. Which date works for the dentist, Tuesday or Thursday? Please answer in the card.',
    ),
    [true],
    'the question with filler',
  );
  assert.deepEqual(marks([card], 'Which date works?'), [true], 'part of the question');
  assert.deepEqual(
    marks([card], 'Dr Patel has two slots. Which date works for the dentist: Tuesday or Thursday?'),
    [false],
    'a fact the card does not show',
  );
  assert.deepEqual(marks([card], 'Should I also book a cleaning?'), [false], 'another question');
  assert.deepEqual(
    marks([], 'Which date works for the dentist: Tuesday or Thursday?'),
    [false],
    'no card: the question is the message',
  );
  assert.deepEqual(
    marks([{ ...card, created: 900 }], 'Which date works for the dentist: Tuesday or Thursday?'),
    [false],
    'a card from an earlier request',
  );
  assert.deepEqual(
    marks(
      [
        {
          created: 1500,
          status: 'pending',
          payload: { question: 'Which folder should this stay inside?' },
        },
      ],
      'Which folder should this stay inside?',
    ),
    [true],
    'a policy card’s question',
  );
});
