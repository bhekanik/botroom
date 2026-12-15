import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { WorkItems } from '../../server/work/work-items.ts';

const db = new DatabaseSync(':memory:');
const work = new WorkItems(
  { db },
  {
    scopeOf: (_chatId, account) => ({ botId: 'bot', account }),
    assertCurrent: () => {},
    now: () => 1_000,
  },
);
const meta = (runId: string, taskId: string) => ({
  taskId,
  chatId: 'chat1',
  account: 'owner',
  runId,
  stopEpoch: 0,
});

const { item } = work.open(
  'chat1',
  'owner',
  { title: 'Reply to the council', doneWhen: 'Reply sent', nextAction: 'Draft', nextActionAt: 500 },
  meta('seed', 'open'),
);

const person = work.update(
  'chat1',
  'owner',
  { id: item.id, expectedRevision: 1, nextAction: 'Call the council', nextActionAt: 9_000 },
  meta('person-run', 'person-update'),
).item;
const wake = work.outcome(
  'chat1',
  'owner',
  {
    outcome: 'wait',
    reason: 'Checked the portal',
    workItemId: item.id,
    nextAction: 'Check the portal',
    wakeAt: 2_000,
  },
  { ...meta('wake-run', 'wake-outcome'), runStartedAt: 500 },
).workItem!;

const staleUpdate = (() => {
  try {
    work.update(
      'chat1',
      'owner',
      { id: item.id, expectedRevision: person.revision, nextAction: 'Person again' },
      meta('person-run', 'person-again'),
    );
    return 'accepted';
  } catch (error) {
    return (error as Error).message;
  }
})();

console.log(
  JSON.stringify(
    {
      afterPersonEdit: {
        revision: person.revision,
        nextAction: person.nextAction,
        nextActionAt: person.nextActionAt,
      },
      afterWakeOutcome: {
        revision: wake.revision,
        nextAction: wake.nextAction,
        nextActionAt: wake.nextActionAt,
      },
      personEditWithTheRevisionTheySaw: staleUpdate,
    },
    null,
    2,
  ),
);
assert.equal(
  wake.nextAction,
  'Call the council',
  'S59: the wake outcome replaced the person’s edit',
);
assert.equal(wake.nextActionAt, 9_000, 'S59: the wake outcome replaced the person’s due time');
assert.equal(staleUpdate, 'accepted', 'S59: the person’s next update was refused');
