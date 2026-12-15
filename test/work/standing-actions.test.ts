import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { household } from '../support/arrival-household.ts';
import { fake } from '../support/fake.ts';
import type { Runtime } from '../../server/runtime/compose.ts';

type Household = Awaited<ReturnType<typeof household>>;
type Call = ['execute', string, string, Record<string, unknown>];

async function refOf(h: Household, id: string, accountId = h.account.accountId): Promise<string> {
  const context = fake<Parameters<Runtime['mail']['search']>[2]>({
    chatId: h.desk.id,
    botIds: [h.bot.id],
    taskId: 'ref',
    active: () => true,
  });
  const found = (await h.runtime.mail.search(
    'owner',
    { accountIds: [accountId], query: { text: 'newsletter' }, freshness: 'current' },
    context,
  )) as { groups: { messages: { messageRef: string }[] }[] };
  assert.equal(
    h.mailbox.some((mail) => mail.id === id),
    true,
  );
  return found.groups[0]!.messages.find(Boolean)!.messageRef;
}

async function arriving(h: Household, standing: string[]) {
  const schedule = h.approve(h.mailSpec({ standing }));
  await h.tick(1);
  h.mailbox.push({ id: '0f0a', subject: 'Weekly newsletter', from: 'news@example.test' });
  return schedule;
}

test('AU-25 a standing action archives the mail, is recorded with its undo, is offered only to that watch and posts nothing', async (t) => {
  const h = await household(t);
  const schedule = await arriving(h, ['mail_archive']);
  const messageRef = await refOf(h, '0f0a');
  h.mood.value = 'quiet';
  h.mood.tools = [
    { name: 'mail_archive', arguments: { accountId: h.account.accountId, messageRef } },
  ];
  await h.tick();

  const [change] = h.broker.executed('GOOGLESUPER_ADD_LABEL_TO_EMAIL') as Call[];
  assert.deepEqual(change![3], {
    user_id: 'me',
    message_id: '0f0a',
    add_label_ids: [],
    remove_label_ids: ['INBOX'],
  });
  const rows = h.runtime.standing.actions.forAccount('owner');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.watchId, schedule.id);
  assert.equal(rows[0]!.tool, 'mail_archive');
  assert.equal(rows[0]!.targetRef, '0f0a');
  assert.ok(!JSON.stringify(rows).includes('Weekly newsletter'), 'no subject in the record');
  assert.equal(h.runtime.standing.actions.undoable(rows[0]!), true);
  assert.equal(h.runtime.wake.notifications(h.desk.id).length, 0, 'a quiet wake stays quiet');
  assert.equal(h.broker.sent().length, 0, 'nothing is sent');

  const offered = h.runtime.store.db
    .prepare('SELECT tools FROM run_offered_tools')
    .all()
    .flatMap((row) => JSON.parse(String(row.tools)) as string[]);
  assert.ok(offered.includes('mail_archive'));
  for (const never of ['mail_mark_read', 'mail_label', 'calendar_hold', 'gmail_send'])
    assert.ok(!offered.includes(never), `${never} was not approved for this watch`);

  await assert.rejects(
    h.runtime.standing.run.undo('account:guest', rows[0]!.id),
    /cannot be undone/,
    'another person cannot undo it',
  );
  const [remote] = h.broker.accounts.keys();
  h.broker.failExecute.add(remote!);
  await assert.rejects(h.runtime.standing.run.undo('owner', rows[0]!.id));
  h.broker.failExecute.delete(remote!);
  await h.runtime.standing.run.undo('owner', rows[0]!.id);
  const undone = (h.broker.executed('GOOGLESUPER_ADD_LABEL_TO_EMAIL') as Call[]).at(-1);
  assert.deepEqual(undone![3].add_label_ids, ['INBOX']);
  assert.ok(h.runtime.standing.actions.get(rows[0]!.id)!.undoneAt);
  await assert.rejects(
    h.runtime.standing.run.undo('owner', rows[0]!.id),
    /cannot be undone/,
    'an undo runs once',
  );
});

test('a standing tool on another mailbox or not on the approved list does nothing', async (t) => {
  const h = await household(t);
  await h.runtime.appConnections.change('owner', {
    action: 'connect',
    app: 'googlesuper',
    services: ['gmail', 'calendar'],
  });
  await h.runtime.appConnections.change('owner', { action: 'check' });
  const second = h.runtime.mail
    .accounts(
      'owner',
      fake<Parameters<Runtime['mail']['accounts']>[1]>({ chatId: h.desk.id, botIds: [h.bot.id] }),
    )
    .accounts.find((account) => account.accountId !== h.account.accountId)!;
  await arriving(h, ['mail_mark_read']);
  const elsewhere = {
    accountId: second.accountId,
    messageRef: await refOf(h, '0f0a', second.accountId),
  };
  const messageRef = await refOf(h, '0f0a');
  h.mood.value = 'quiet';
  h.mood.tools = [
    { name: 'mail_archive', arguments: { accountId: h.account.accountId, messageRef } },
    { name: 'mail_mark_read', arguments: elsewhere },
  ];
  await h.tick();
  assert.equal(h.broker.executed('GOOGLESUPER_ADD_LABEL_TO_EMAIL').length, 0);
  assert.equal(h.runtime.standing.actions.forAccount('owner').length, 0);
});

test('a standing action retains its Work execution through the connector call and Pause holds later arrivals', async (t) => {
  const h = await household(t);
  const item = h.openItem();
  h.approve(h.mailSpec({ workItemId: item.id, standing: ['mail_archive'] }));
  await h.tick(1);
  h.mailbox.push({ id: '0f0a', subject: 'Weekly newsletter', from: 'news@example.test' });
  const messageRef = await refOf(h, '0f0a');
  const scopes: unknown[] = [];
  const execute = h.broker.execute.bind(h.broker);
  h.broker.execute = async (...args) => {
    if (args[0].endsWith('_ADD_LABEL_TO_EMAIL'))
      scopes.push({ ...h.runtime.workItems.executions.current.getStore() });
    return execute(...args);
  };
  h.mood.value = 'quiet';
  h.mood.tools = [
    { name: 'mail_archive', arguments: { accountId: h.account.accountId, messageRef } },
  ];
  await h.tick();
  assert.deepEqual(scopes, [{ workItemId: item.id, generation: 0 }]);
  assert.equal(h.runtime.standing.actions.forAccount('owner').length, 1);
  const current = h.runtime.workItems.row(item.id, { botId: h.bot.id, account: 'owner' });
  await h.runtime.workControls.pause('owner', item.id, {
    operationId: 'pause-standing',
    expectedRevision: current.revision,
  });
  const calls = h.calls.length;
  h.mailbox.push({ id: '0f0b', subject: 'Next newsletter', from: 'news@example.test' });
  await h.tick();
  assert.equal(h.calls.length, calls);
  assert.equal(scopes.length, 1);
  assert.equal(h.runtime.standing.actions.forAccount('owner').length, 1);
});

test('a wake does at most twenty standing actions and says so', async (t) => {
  const h = await household(t);
  await arriving(h, ['mail_mark_read']);
  const messageRef = await refOf(h, '0f0a');
  h.mood.value = 'quiet';
  h.mood.tools = Array.from({ length: 22 }, () => ({
    name: 'mail_mark_read',
    arguments: { accountId: h.account.accountId, messageRef },
  }));
  await h.tick();
  assert.equal(h.runtime.standing.actions.forAccount('owner').length, 20);
  assert.equal(h.broker.executed('GOOGLESUPER_ADD_LABEL_TO_EMAIL').length, 20);
  const [late] = h.runtime.standing.actions.forAccount('owner');
  h.clock.now += 30 * 86_400_000;
  await assert.rejects(h.runtime.standing.run.undo('owner', late!.id), /cannot be undone/);
  assert.equal(h.broker.executed('GOOGLESUPER_ADD_LABEL_TO_EMAIL').length, 20);
});

test('a calendar hold carries no guests and is undone by deleting the event', async (t) => {
  const h = await household(t);
  await arriving(h, ['calendar_hold']);
  h.mood.value = 'tell';
  h.mood.tools = [
    {
      name: 'calendar_hold',
      arguments: {
        title: 'Planning hearing',
        start: '2030-02-01T10:00:00+00:00',
        end: '2030-02-01T11:00:00+00:00',
      },
    },
  ];
  await h.tick();
  const [created] = h.broker.executed('GOOGLESUPER_CREATE_EVENT') as Call[];
  assert.equal(created![3].send_updates, 'none');
  assert.equal(created![3].attendees, undefined);
  const [row] = h.runtime.standing.actions.forAccount('owner');
  assert.equal(row!.targetRef, 'hold-1');
  assert.match(h.runtime.wake.notifications(h.desk.id)[0]!, /Done on its own: 1 standing action/);
  const alert = h.runtime.wake.deliveredEntries(h.desk.id)[0]!;
  assert.match(alert.reply!, /1 standing action.*Undo is in Settings/);
  const entry = h.runtime.store.db
    .prepare("SELECT json_extract(payloadJson,'$.text') AS body FROM journal_entries WHERE id=?")
    .get('result-wake-' + alert.id);
  assert.equal(entry?.body, alert.reply);
  await h.runtime.standing.run.undo('owner', row!.id);
  const [deleted] = h.broker.executed('GOOGLESUPER_DELETE_EVENT') as Call[];
  assert.equal(deleted![3].event_id, 'hold-1');
});

test('a watch cannot list a send, a reply, a delete or a tool the source does not allow', async (t) => {
  const h = await household(t);
  for (const standing of [
    ['gmail_send'],
    ['mail_reply'],
    ['mail_delete'],
    ['mail_archive', 'mail_archive'],
  ])
    assert.throws(() => h.approve(h.mailSpec({ standing })), /standing action/);
  assert.throws(
    () =>
      h.approve({
        type: 'arrival_watch',
        source: { tool: 'calendar_read', args: {} },
        label: 'your Google Calendar',
        everyMinutes: 5,
        standing: ['mail_archive'],
      }),
    /cannot be a standing action/,
  );
});

const say = async (h: Household, text: string, chatId = h.desk.id) =>
  (
    await h.runtime.submit(chatId, text, randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(BACKGROUND_CONTEXT);

test('S84 an arrival run offers no send, reply, forward or delete tool, and every standing action has an audit row', async (t) => {
  const h = await household(t);
  await arriving(h, ['mail_archive', 'mail_mark_read']);
  const messageRef = await refOf(h, '0f0a');
  h.mood.value = 'quiet';
  const target = { accountId: h.account.accountId, messageRef };
  h.mood.tools = [
    { name: 'mail_archive', arguments: target },
    { name: 'mail_mark_read', arguments: target },
    { name: 'gmail_send', arguments: { to: ['x@example.test'], subject: 'Hi', body: 'Hi' } },
    { name: 'mail_label', arguments: { ...target, label: 'Newsletters' } },
  ];
  await h.tick();

  const offered = h.runtime.store.db
    .prepare(
      "SELECT tools FROM run_offered_tools WHERE json_extract(tools,'$') LIKE '%run_outcome%'",
    )
    .all()
    .flatMap((row) => JSON.parse(String(row.tools)) as string[]);
  assert.ok(offered.length > 0, 'the arrival run has a journal of offered tools');
  const risky = offered.filter(
    (name) =>
      /send|reply|forward|delete|trash/i.test(name) ||
      name === 'google_calendar_create_event' ||
      name === 'google_sheets_update',
  );
  assert.deepEqual(risky, [], 'no ungranted send, reply, forward or delete tool');
  const standing = offered.filter((name) =>
    ['mail_archive', 'mail_mark_read', 'mail_label', 'calendar_hold'].includes(name),
  );
  assert.deepEqual(standing.sort(), ['mail_archive', 'mail_mark_read']);

  assert.equal(h.broker.sent().length, 0);
  const rows = h.runtime.standing.actions.forAccount('owner');
  assert.deepEqual(rows.map((row) => row.tool).sort(), ['mail_archive', 'mail_mark_read']);
  assert.equal(
    h.broker.executed('GOOGLESUPER_ADD_LABEL_TO_EMAIL').length,
    rows.length,
    'one audit row for each change made',
  );
});

test('a standing tool called in an ordinary conversation is refused and changes nothing', async (t) => {
  const h = await household(t);
  await arriving(h, ['calendar_hold']);
  h.mood.human = {
    name: 'calendar_hold',
    arguments: {
      title: 'Planning hearing',
      start: '2030-02-01T10:00:00+00:00',
      end: '2030-02-01T11:00:00+00:00',
    },
  };
  await say(h, 'Run the scripted tool');
  assert.equal(h.broker.executed('GOOGLESUPER_CREATE_EVENT').length, 0);
  assert.equal(h.runtime.standing.actions.forAccount('owner').length, 0);
});

test('the first read of a connected inbox offers the whole-inbox watch once, and declining never offers it again', async (t) => {
  const h = await household(t);
  h.mood.human = {
    name: 'mail_search',
    arguments: {
      accountIds: [h.account.accountId],
      freshness: 'current',
      query: { text: 'newsletter' },
    },
  };
  await say(h, 'Run the scripted tool');
  const [offer] = h.runtime.automation.proposals();
  assert.equal(h.runtime.automation.proposals().length, 1);
  assert.deepEqual(offer!.spec, {
    type: 'arrival_watch',
    source: { tool: 'mail_search', args: { accountId: h.account.accountId } },
    label: h.account.email,
    everyMinutes: 5,
  });
  h.runtime.automation.decide(offer!.id, false, 'owner');
  const reads = h.broker.executed('GOOGLESUPER_FETCH_EMAILS').length;
  const fresh = await h.runtime.createChat(h.bot.id, 'Another', null, 'owner');
  await say(h, 'Run the scripted tool', fresh.id);
  assert.equal(h.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, reads + 1, 'it read again');
  assert.equal(h.runtime.automation.proposals().length, 0, 'declining ends the offer');
  assert.equal(h.runtime.automation.list().length, 0);
});

test('removing a bot removes the watch and what it did on its own', async (t) => {
  const h = await household(t);
  const schedule = await arriving(h, ['mail_archive']);
  const messageRef = await refOf(h, '0f0a');
  h.mood.value = 'quiet';
  h.mood.tools = [
    { name: 'mail_archive', arguments: { accountId: h.account.accountId, messageRef } },
  ];
  await h.tick();
  assert.equal(h.runtime.standing.actions.forAccount('owner').length, 1);
  await h.runtime.deleteBot({ botId: h.bot.id, confirmName: h.bot.name, account: 'owner' });
  assert.equal(h.runtime.standing.actions.forAccount('owner').length, 0);
  assert.equal(
    h.runtime.automation.list().some((row) => row.id === schedule.id),
    false,
  );
});
