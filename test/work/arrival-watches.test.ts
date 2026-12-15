import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { household } from '../support/arrival-household.ts';

const SUBJECT = 'Your planning application BDC-8841 is decided';
const SENDER = 'Case officer <officer@westbridge.example>';

test(
  'a watch on a work item stays quiet at the baseline, wakes once for an arrival and keeps the mail itself out of every record',
  { timeout: 30000 },
  async (t) => {
    const h = await household(t);
    h.mailbox.push({ id: '19c0ffee0a01', subject: 'Old newsletter', from: 'news@example.test' });
    const item = h.openItem();
    const schedule = h.approve(
      h.mailSpec({ workItemId: item.id }, { from: 'officer@westbridge.example' }),
    );
    assert.equal(h.source(schedule.id)!.watchKind, 'work');

    await h.tick(0);
    assert.equal(h.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, 0, 'not due yet');
    await h.tick(1);
    assert.equal(h.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, 1);
    assert.equal(h.calls.length, 0, 'the first read is the baseline and wakes nobody');
    const [read] = h.broker.executed('GOOGLESUPER_FETCH_EMAILS') as [
      'execute',
      string,
      string,
      Record<string, unknown>,
    ][];
    const query = String(read![3].query);
    assert.match(query, /in:inbox -in:spam -in:trash/, 'spam and trash are left out (D-729)');
    assert.match(query, /from:"officer@westbridge\.example"/);

    h.mailbox.push({ id: '19c0ffee0b02', subject: SUBJECT, from: SENDER });
    await h.tick();
    assert.equal(h.calls.length, 1);
    const prompt = h.calls[0]!;
    assert.match(prompt, /newItems\\":1/);
    assert.match(prompt, /Wait for the council reply/, 'the work item rides along');
    assert.ok(!prompt.includes('BDC-8841'), 'no subject in the wake');
    assert.ok(!prompt.includes('Case officer'), 'no sender name in the wake');
    const notes = h.runtime.wake.notifications(h.desk.id);
    assert.equal(notes.length, 1);
    assert.match(notes[0]!, /Arrival result for "Wait for the council reply"/);
    assert.match(notes[0]!, /The council decided your application\./);

    const stored = JSON.stringify([
      h.runtime.store.db.prepare('SELECT * FROM watch_sources').all(),
      h.runtime.store.db.prepare('SELECT * FROM wake_runs').all(),
    ]);
    for (const leaked of [
      'BDC-8841',
      'Case officer',
      'Old newsletter',
      '19c0ffee0b02',
      '19c0ffee0a01',
    ])
      assert.ok(!stored.includes(leaked), `${leaked} must not be stored`);

    await h.tick();
    assert.equal(h.calls.length, 1, 'the same arrival cannot wake the bot twice');
  },
);

test('an arrival the bot finds unimportant posts nothing', { timeout: 30000 }, async (t) => {
  const h = await household(t);
  h.mood.value = 'quiet';
  h.approve(h.mailSpec());
  await h.tick(1);
  h.mailbox.push({ id: '0c03', subject: 'Weekly digest', from: 'news@example.test' });
  await h.tick();
  assert.equal(h.calls.length, 1, 'the bot still looked');
  assert.equal(h.runtime.wake.notifications(h.desk.id).length, 0, 'and said nothing');
  assert.equal(
    h.runtime.store.db
      .prepare("SELECT COUNT(*) AS n FROM wake_runs WHERE trigger='watch' AND status='recorded'")
      .get()!.n,
    1,
  );
});

test('a failed check backs off, never wakes and recovers without a repeat', async (t) => {
  const h = await household(t);
  const schedule = h.approve(h.mailSpec());
  await h.tick(1);
  h.mailbox.push({ id: '0d04', subject: 'A', from: 'a@example.test' });
  const [remote] = h.broker.accounts.keys();
  h.broker.failExecute.add(remote!);
  await h.tick();
  assert.equal(h.calls.length, 0, 'a failed read is not an arrival');
  const failed = h.source(schedule.id)!;
  assert.equal(failed.failures, 1);
  assert.ok(
    Number(failed.nextCheck) - h.clock.now >= 15 * 60_000 - 1,
    'the next check waits out the backoff',
  );
  h.broker.failExecute.delete(remote!);
  await h.tick(10);
  assert.equal(h.calls.length, 0, 'inside the backoff nothing is read');
  await h.tick(10);
  assert.equal(h.calls.length, 1, 'the mail that waited is reported once');
  assert.equal(h.source(schedule.id)!.failures, 0);
});

test('an event schedule watches the calendar and a moved event is an arrival', async (t) => {
  const h = await household(t);
  h.events.push({ id: 'ev1', updated: '2030-01-01T09:00:00Z', start: '2030-01-10T10:00:00Z' });
  const schedule = h.approve({
    type: 'arrival_watch',
    source: { tool: 'calendar_read', args: {} },
    label: 'your Google Calendar',
    everyMinutes: 5,
  });
  assert.equal(h.source(schedule.id)!.watchKind, 'schedule');
  await h.tick(1);
  assert.equal(h.calls.length, 0);
  h.events[0]!.start = '2030-01-11T10:00:00Z';
  h.events[0]!.updated = '2030-01-02T09:00:00Z';
  await h.tick();
  assert.equal(h.calls.length, 1, 'a moved event arrives as a new item');
  assert.match(h.calls[0]!, /calendar_read/);
});

test('pausing a watch stops its reads and resuming starts from a fresh baseline', async (t) => {
  const h = await household(t);
  const schedule = h.approve(h.mailSpec());
  await h.tick(1);
  h.runtime.automation.setEnabled(schedule.id, false);
  const reads = h.broker.executed('GOOGLESUPER_FETCH_EMAILS').length;
  h.mailbox.push({ id: '0e05', subject: 'During the pause', from: 'a@example.test' });
  await h.tick(10);
  assert.equal(h.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, reads);
  h.runtime.automation.setEnabled(schedule.id, true);
  await h.tick(1);
  assert.equal(h.calls.length, 0, 'mail from the pause is the new baseline, not an arrival');
});

test('pausing a Work item retains its arrival watch and resumes the undelivered arrival once', async (t) => {
  const h = await household(t);
  const item = h.openItem();
  const schedule = h.approve(h.mailSpec({ workItemId: item.id }));
  await h.tick(1);
  const reads = h.broker.executed('GOOGLESUPER_FETCH_EMAILS').length;
  const guard = { scope: 'fixture-private', stopEpoch: 0, assertResume() {} };
  const held = h.runtime.workItems.suspend(
    h.desk.id,
    'owner',
    { id: item.id, expectedRevision: item.revision, action: 'pause' },
    guard,
    'pause-arrival-item',
  ).item;
  h.mailbox.push({ id: '0f06', subject: SUBJECT, from: SENDER });
  await h.tick();
  assert.ok(h.source(schedule.id), 'pausing the item cannot delete its watch');
  assert.equal(h.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, reads);
  assert.equal(h.calls.length, 0);
  h.runtime.workItems.quiescent(item.id, held.revision);
  await h.tick();
  assert.ok(h.source(schedule.id), 'a paused item still owns its watch');
  assert.equal(h.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, reads);
  h.runtime.workItems.suspend(
    h.desk.id,
    'owner',
    { id: item.id, expectedRevision: held.revision + 1, action: 'resume' },
    guard,
    'resume-arrival-item',
  );
  await h.tick();
  assert.equal(h.calls.length, 1);
  const wake = h.runtime.store.db
    .prepare('SELECT runId FROM wake_runs WHERE watchId=?')
    .get(schedule.id);
  assert.ok(wake);
  assert.equal(h.runtime.workItems.executions.forRun(String(wake.runId))?.workItemId, item.id);
  await h.tick();
  assert.equal(h.calls.length, 1, 'the retained arrival runs only once');
});

test('closing the item removes its watch and a page watch cannot join it', async (t) => {
  const h = await household(t);
  const item = h.openItem();
  const schedule = h.approve(h.mailSpec({ workItemId: item.id }));
  assert.throws(
    () => h.approve(h.mailSpec({ workItemId: item.id })),
    /An item has one watch/,
    'a second watch on the same item is refused',
  );
  const run = h.runtime.store.beginRun(h.desk.id, 'close-watch', null)!;
  assert.throws(
    () =>
      h.runtime.watches.set(
        h.desk.id,
        'owner',
        { id: item.id, url: 'https://example.com/', everyMinutes: 5 },
        { chatId: h.desk.id, account: 'owner', runId: run.id, stopEpoch: 0, taskId: 'page-task' },
      ),
    /already has a watch on mail or a calendar/,
  );
  h.runtime.workItems.close(
    h.desk.id,
    'owner',
    { id: item.id, expectedRevision: item.revision, status: 'done', evidence: 'Reply read.' },
    { chatId: h.desk.id, account: 'owner', runId: run.id, stopEpoch: 0, taskId: 'close-task' },
  );
  h.runtime.store.finishRun(run.id, 'completed');
  assert.equal(h.source(schedule.id), undefined);
  assert.equal(
    h.runtime.automation.list().some((row) => row.id === schedule.id),
    false,
  );
});

test('the watch_arrivals tool proposes a watch with the filter and the source in the card, and starts nothing', async (t) => {
  const h = await household(t);
  h.mood.watch = {
    source: 'mail',
    accountId: h.account.accountId,
    from: 'officer@westbridge.example',
    everyMinutes: 10,
  };
  await (
    await h.runtime.submit(
      h.desk.id,
      'Keep an eye on my mail for the council.',
      randomUUID(),
      null,
      {
        source: 'owner',
        words: 'person',
        account: 'owner',
      },
    )
  ).wait(BACKGROUND_CONTEXT);
  const [proposal] = h.runtime.automation.proposals();
  assert.deepEqual(proposal!.spec, {
    type: 'arrival_watch',
    source: {
      tool: 'mail_search',
      args: { accountId: h.account.accountId, query: { from: 'officer@westbridge.example' } },
    },
    label: h.account.email,
    everyMinutes: 10,
  });
  await h.tick(30);
  assert.equal(
    h.broker.executed('GOOGLESUPER_FETCH_EMAILS').length,
    0,
    'nothing reads before approval',
  );
  assert.equal(h.runtime.automation.list().length, 0);
});

test(
  'the next arrival can compare against its last alert without copying the work log into chat',
  { timeout: 60000 },
  async (t) => {
    const h = await household(t);
    h.approve(h.mailSpec());
    await h.tick(1);
    h.mailbox.push({ id: 'a101', subject: SUBJECT, from: SENDER });
    await h.tick();
    const row = h.runtime.store.db
      .prepare("SELECT id,content,reply FROM wake_runs WHERE status='delivered'")
      .get()!;
    assert.match(String(row.content), /Read the new mail/);
    h.mood.value = 'quiet';
    h.mailbox.push({ id: 'a102', subject: 'Another update', from: SENDER });
    await h.tick();
    assert.match(h.calls[1]!, /The council decided your application/);
    assert.doesNotMatch(h.calls[1]!, /Read the new mail/);
    assert.deepEqual(h.runtime.wake.replies(h.desk.id), [row.reply]);
    const entry = h.runtime.store.db
      .prepare("SELECT json_extract(payloadJson,'$.text') AS body FROM journal_entries WHERE id=?")
      .get('result-wake-' + row.id);
    assert.equal(entry?.body, row.reply);
  },
);
