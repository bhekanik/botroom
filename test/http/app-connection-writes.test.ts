import test from 'node:test';
import assert from 'node:assert/strict';
import { ComposioClient } from '../../server/connectors/managed/composio.ts';
import { FixtureComposio } from '../support/app-connections-fixture.ts';
import { runTools } from '../support/run-tools-fixture.ts';
import type { TestContext } from 'node:test';
import type { ScriptedCall } from '../support/run-tools-fixture.ts';
import {
  BARE_CR_BODIES,
  EMAIL_CASES,
  INVITE_CASES,
  LINE_BREAK_SUBJECTS,
} from '../support/send-card-cases.ts';

type WriteAnswer = {
  status: string;
  cardId: string;
  account?: string;
  repeated?: boolean;
  message: string;
};

const KEY = 'synthetic-app-writes-key';
const EMAIL = {
  to: ['friend@example.test'],
  cc: ['other@example.test'],
  subject: 'Artificial plan',
  body: 'Fictional body.\nSecond line.',
  account: 'second@example.test',
};

async function connected(t: TestContext, calls: ScriptedCall[] = [], calendar = false) {
  const broker = new FixtureComposio();
  if (calendar) broker.googleScopes += ' https://www.googleapis.com/auth/calendar.events.owned';
  let chatId!: string, botId!: string;
  const ran = await runTools(t, calls, {
    keySecret: KEY,
    appConnections: { broker },
    onRuntime: async ({ runtime, chat }) => {
      await runtime.appConnections.change('owner', {
        action: 'connect',
        app: 'googlesuper',
        services: calendar ? ['gmail', 'calendar'] : ['gmail'],
      });
      await runtime.appConnections.change('owner', {
        action: 'connect',
        app: 'googlesuper',
        services: calendar ? ['gmail', 'calendar'] : ['gmail'],
      });
      await runtime.appConnections.change('owner', { action: 'connect', app: 'github' });
      await runtime.appConnections.change('owner', { action: 'check' });
      chatId = chat.id;
      botId = runtime.store.chat(chat.id)!.botId;
    },
  });
  const { runtime } = ran;
  let task = 0;
  const context = (extra: object = {}) => ({
    botIds: [botId],
    chatId,
    taskId: `task-${++task}`,
    rootRunId: 'root-writes',
    deadline: Date.now() + 600_000,
    trust: {},
    active: () => true,
    ...extra,
  });
  const write = (name: string, input: unknown, account = 'owner', extra?: object) =>
    runtime.appConnections.write(account, name, input, context(extra)) as Promise<WriteAnswer>;
  const approve = (cardId: string, account = 'owner') => {
    const card = runtime.policy.card(cardId)!;
    return runtime.policy.decideCard(
      { id: cardId, fingerprint: card.fingerprint, decision: 'allow' },
      account,
    );
  };
  return {
    ...ran,
    broker,
    write,
    approve,
    chatId,
    cards: () =>
      (
        runtime.store.db
          .prepare(
            "SELECT COUNT(*) AS n FROM policy_cards WHERE json_extract(payload,'$.kind')='tool'",
          )
          .get() as { n: number }
      ).n,
  };
}

test('a send shows its exact fields on a card, sends once after approval, and a changed argument needs a new card', async (t) => {
  const f = await connected(t, [['gmail_send', EMAIL]]);
  assert.equal((f.parsed[0] as { status: string }).status, 'needs_owner_approval');
  assert.equal(f.broker.sent().length, 0);

  const asked = await f.write('gmail_send', EMAIL);
  assert.equal(asked.status, 'needs_owner_approval');
  assert.equal(
    (await f.write('gmail_send', { ...EMAIL, subject: `  ${EMAIL.subject}  ` })).cardId,
    asked.cardId,
    'bot subject whitespace still normalizes before review',
  );
  const card = f.runtime.policy.card(asked.cardId)!;
  assert.deepEqual(
    { ...card.payload.args, connectionId: undefined },
    {
      connectionId: undefined,
      from: 'second@example.test',
      to: ['friend@example.test'],
      cc: ['other@example.test'],
      subject: 'Artificial plan',
      body: 'Fictional body.\nSecond line.',
    },
  );
  assert.equal(card.payload.review!.write, true);
  assert.equal(card.payload.review!.title, 'Send “Artificial plan”');
  assert.match(card.payload.review!.reason as string, /2 people/);
  assert.equal(card.payload.capabilityOffer, undefined, 'a change never offers a grant');
  assert.equal(
    (await f.write('gmail_send', EMAIL)).cardId,
    asked.cardId,
    'the same call waits on the same card',
  );
  assert.throws(() =>
    f.runtime.policy.decideCard(
      { id: asked.cardId, fingerprint: card.fingerprint, decision: 'allow', remember: true },
      'owner',
    ),
  );
  assert.throws(() => f.approve(asked.cardId, 'naledi'), /Only the owner/);

  f.approve(asked.cardId);
  const sent = await f.write('gmail_send', EMAIL);
  assert.deepEqual([sent.status, sent.account], ['done', 'second@example.test']);
  const [call] = f.broker.sent('GOOGLESUPER_SEND_EMAIL');
  assert.equal(
    f.broker.accounts.get(call![2] as string)!.identity,
    'second@example.test',
    'sent from the account on the card',
  );
  assert.deepEqual(call![3], {
    user_id: 'me',
    from_email: 'second@example.test',
    recipient_email: 'friend@example.test',
    cc: ['other@example.test'],
    subject: 'Artificial plan',
    body: 'Fictional body.\nSecond line.',
    is_html: false,
    include_signature: false,
  });
  assert.equal(f.runtime.policy.card(asked.cardId)!.payload.outcome, 'done');

  const again = await f.write('gmail_send', EMAIL);
  assert.deepEqual([again.status, again.repeated], ['done', true]);
  f.approve(asked.cardId);
  await f.write('gmail_send', EMAIL);
  assert.equal(f.broker.sent().length, 1);

  const changed = await f.write('gmail_send', { ...EMAIL, subject: 'Artificial plan, changed' });
  assert.equal(changed.status, 'needs_owner_approval');
  assert.notEqual(changed.cardId, asked.cardId);
  assert.equal(f.broker.sent().length, 1);
});

test('an edited Gmail approval sends only the reviewed edit, once, from the original account', async (t) => {
  const f = await connected(t);
  const asked = await f.write('gmail_send', EMAIL);
  const { fingerprint } = f.runtime.policy.card(asked.cardId)!;
  const edit = {
    to: ['revision@example.test'],
    bcc: ['copy@example.test'],
    subject: 'Edited subject',
    body: 'Edited text.\n\nWith  spaces.',
  };
  const answer = (extra?: object, account = 'owner') =>
    f.runtime.policy.decideCard(
      { id: asked.cardId, fingerprint, decision: 'allow', emailEdit: edit, ...extra },
      account,
    );
  assert.throws(() => answer({}, 'naledi'), /Only the owner/);
  assert.throws(
    () => answer({ emailEdit: { ...edit, from: 'other@example.test' } }),
    /Check the recipients/,
  );
  assert.throws(() => answer({ decision: 'deny' }), /Only Send/);
  assert.throws(() => answer({ fingerprint: 'stale-fingerprint' }), /stale/i);
  assert.equal(f.broker.sent().length, 0);
  assert.equal(answer()!.payload.args!.body, edit.body);
  assert.equal(answer()!.status, 'approved');
  assert.throws(
    () => answer({ emailEdit: { ...edit, body: 'Different text.' } }),
    /already decided/,
  );
  assert.equal(
    (
      await f.write('gmail_send', EMAIL, 'owner', {
        trust: { labels: { confidentiality: 'secret', integrity: 'trusted' } },
      })
    ).status,
    'denied',
  );
  assert.equal(f.broker.sent().length, 0);
  assert.equal((await f.write('gmail_send', EMAIL)).status, 'done');
  const [call] = f.broker.sent('GOOGLESUPER_SEND_EMAIL');
  assert.equal(f.broker.accounts.get(call![2] as string)!.identity, 'second@example.test');
  assert.deepEqual(call![3], {
    user_id: 'me',
    from_email: 'second@example.test',
    recipient_email: edit.to[0],
    bcc: edit.bcc,
    subject: edit.subject,
    body: edit.body,
    is_html: false,
    include_signature: false,
  });
  assert.equal((await f.write('gmail_send', { ...edit, account: EMAIL.account })).repeated, true);
  const recorded = await f.write('gmail_send', EMAIL, 'owner', {
    trust: { labels: { confidentiality: 'secret', integrity: 'trusted' } },
  });
  assert.deepEqual([recorded.status, recorded.repeated], ['done', true]);
  assert.equal(f.broker.sent().length, 1);
});

test('declining an email does not send it or approve a revised draft', async (t) => {
  const f = await connected(t);
  const { cardId } = await f.write('gmail_send', EMAIL);
  const { fingerprint } = f.runtime.policy.card(cardId)!;
  f.runtime.policy.decideCard({ id: cardId, fingerprint, decision: 'deny' }, 'owner');
  assert.equal((await f.write('gmail_send', EMAIL)).status, 'denied');
  const next = await f.write('gmail_send', { ...EMAIL, body: 'A new draft.' });
  assert.equal(next.status, 'needs_owner_approval');
  assert.notEqual(next.cardId, cardId);
  assert.equal(f.broker.sent().length, 0);
});

test('a send whose answer is lost is needs_review and is never sent again; a refusal is a failure', async (t) => {
  const f = await connected(t);
  const issue = {
    owner: 'octo-org',
    repo: 'fixture',
    title: 'Artificial issue',
    body: 'Fictional.',
  };
  f.broker.sendOutcome = 'lost';
  const lost = await f.write('github_create_issue', issue);
  assert.equal(lost.status, 'needs_review');
  assert.match(lost.message, /Do not retry/);
  f.broker.sendOutcome = 'ok';
  const repeated = await f.write('github_create_issue', issue);
  assert.deepEqual([repeated.status, repeated.repeated], ['needs_review', true]);
  assert.equal(f.broker.sent().length, 1, 'one call, never a second');

  const refusedIssue = { ...issue, title: 'Artificial refused issue' };
  f.broker.sendOutcome = 'refused';
  const refused = await f.write('github_create_issue', refusedIssue);
  assert.equal(refused.status, 'failed');
  assert.match(refused.message, /refused this change/);
});

test('another person, another person’s bot and a shared conversation cannot make a change: no card and no call', async (t) => {
  const f = await connected(t);
  const before = f.cards();
  await assert.rejects(f.write('gmail_send', EMAIL, 'naledi'), { reason: 'private_mail_required' });
  const audience = f.runtime.privacy.chatAudience.bind(f.runtime.privacy);
  f.runtime.privacy.chatAudience = (id: string) =>
    id === f.chatId ? new Set(['owner', 'naledi']) : audience(id);
  await assert.rejects(f.write('gmail_send', EMAIL), { reason: 'private_mail_required' });
  f.runtime.privacy.chatAudience = audience;
  assert.equal(
    (await f.write('gmail_send', EMAIL, 'owner', { trust: { scheduled: true } })).status,
    'denied',
  );
  assert.equal(f.cards(), before);
  assert.equal(f.broker.sent().length, 0);
});

test('bounds are checked before any card', async (t) => {
  const f = await connected(t);
  const many = Array.from({ length: 21 }, (_, i) => `p${i}@example.test`);
  assert.equal((await f.write('gmail_send', { ...EMAIL, to: many })).status, 'invalid_input');
  assert.equal(
    (await f.write('gmail_send', { ...EMAIL, attachment: 'x' })).status,
    'invalid_input',
  );
  assert.equal(
    (await f.write('gmail_send', { ...EMAIL, account: undefined })).status,
    'choose_account',
    'two accounts: the sender is never guessed',
  );
  assert.equal(
    (
      await f.write('github_create_pull_request', {
        owner: 'o',
        repo: 'r',
        head: 'main',
        base: 'main',
        title: 'x',
      })
    ).status,
    'invalid_input',
  );
  assert.equal(f.cards(), 0);
});

test('the client sends a change once with no retry, and marks an unknown outcome', async () => {
  let calls = 0;
  const client = (status: number | 'network') =>
    new ComposioClient({
      key: 'synthetic-key',
      fetch: async () => {
        calls++;
        if (status === 'network') throw new TypeError('socket hang up');
        return new Response(
          JSON.stringify(
            status === 200
              ? { successful: true, data: { id: 'x' } }
              : { error: 'Secret provider detail' },
          ),
          { status },
        );
      },
    });
  assert.deepEqual(await client(200).send('GMAIL_SEND_EMAIL', 'ca_1', 'u', {}), { id: 'x' });
  for (const status of ['network', 500] as const)
    await assert.rejects(client(status).send('GMAIL_SEND_EMAIL', 'ca_1', 'u', {}), {
      reason: 'outcome_unknown',
    });
  await assert.rejects(
    client(400).send('GMAIL_SEND_EMAIL', 'ca_1', 'u', {}),
    (error: { reason: string; message: string }) =>
      error.reason === 'provider_unavailable' && !error.message.includes('Secret'),
  );
  const unsuccessful = new ComposioClient({
    key: 'synthetic-key',
    fetch: async () => {
      calls++;
      return new Response(
        JSON.stringify({ successful: false, data: {}, error: 'Secret provider detail' }),
      );
    },
  });
  await assert.rejects(unsuccessful.send('GMAIL_SEND_EMAIL', 'ca_1', 'u', {}), {
    reason: 'outcome_unknown',
  });
  assert.equal(calls, 5, 'each send is one request');
});

const present = (fields: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(fields).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)),
  );

test('every email sends exactly the fields its card shows, byte for byte', async (t) => {
  const f = await connected(t);
  for (const { name, email } of EMAIL_CASES) {
    const externalEmail = {
      ...email,
      to: email.to.map((addr) => (addr === 'first@example.test' ? 'friend@example.test' : addr)),
    };
    const input = { ...externalEmail, account: EMAIL.account };
    const asked = await f.write('gmail_send', input);
    assert.equal(asked.status, 'needs_owner_approval', name);
    const shown = f.runtime.policy.card(asked.cardId)!.payload.args!;
    assert.deepEqual(
      present({ ...shown, connectionId: undefined }),
      present({ ...externalEmail, from: EMAIL.account }),
      `${name}: the card holds what the bot wrote`,
    );
    f.approve(asked.cardId);
    assert.equal((await f.write('gmail_send', input)).status, 'done', name);
    const call = f.broker.sent('GOOGLESUPER_SEND_EMAIL').at(-1)!;
    const to = shown.to as string[];
    const expected = present({
      user_id: 'me',
      from_email: shown.from,
      recipient_email: to[0],
      extra_recipients: to.slice(1),
      cc: shown.cc,
      bcc: shown.bcc,
      subject: shown.subject,
      body: shown.body,
      is_html: false,
      include_signature: false,
    });
    assert.equal(JSON.stringify(call[3]), JSON.stringify(expected), `${name}: the request body`);
    assert.ok(
      Buffer.from(call[3]!.body as string).equals(Buffer.from(externalEmail.body)),
      `${name}: the text is the same bytes`,
    );
  }
  assert.equal(f.broker.sent().length, EMAIL_CASES.length);
});

test('a subject with a line break or tab, or a body with a bare carriage return, is refused before any card; a padded subject shows trimmed', async (t) => {
  const f = await connected(t);
  for (const body of BARE_CR_BODIES)
    assert.equal(
      (await f.write('gmail_send', { ...EMAIL, body })).status,
      'invalid_input',
      JSON.stringify(body),
    );
  for (const subject of LINE_BREAK_SUBJECTS)
    assert.equal(
      (await f.write('gmail_send', { ...EMAIL, subject })).status,
      'invalid_input',
      JSON.stringify(subject),
    );
  assert.equal(f.cards(), 0);
  const asked = await f.write('gmail_send', { ...EMAIL, subject: '\u00a0 Padded \t' });
  assert.equal(f.runtime.policy.card(asked.cardId)!.payload.args!.subject, 'Padded');
});

test('a calendar invitation sends exactly the fields its card shows, and says Google emails the attendees', async (t) => {
  const f = await connected(t, [], true);
  for (const { name, event } of INVITE_CASES) {
    const input = { ...event, account: EMAIL.account };
    const asked = await f.write('google_calendar_create_event', input);
    assert.equal(asked.status, 'needs_owner_approval', name);
    const card = f.runtime.policy.card(asked.cardId)!;
    const shown = card.payload.args!;
    assert.deepEqual(
      present({ ...shown, connectionId: undefined, account: undefined }),
      present(event),
      `${name}: the card holds what the bot wrote`,
    );
    assert.match(
      card.payload.review!.reason as string,
      /emails an invitation to \d+ (person|people)/,
    );
    f.approve(asked.cardId);
    assert.equal((await f.write('google_calendar_create_event', input)).status, 'done', name);
    const call = f.broker.sent('GOOGLESUPER_CREATE_EVENT').at(-1)!;
    assert.equal(
      JSON.stringify(call[3]),
      JSON.stringify(
        present({
          calendar_id: 'primary',
          summary: shown.title,
          start_datetime: shown.start,
          end_datetime: shown.end,
          attendees: shown.attendees,
          location: shown.location,
          description: shown.description,
          send_updates: 'all',
          create_meeting_room: false,
        }),
      ),
      `${name}: the request body`,
    );
  }
});
