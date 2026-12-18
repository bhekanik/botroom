import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readTool, writeTool } from '../../server/connectors/managed/catalog.ts';
import { ComposioClient } from '../../server/connectors/managed/composio.ts';
import { GOOGLE_READS } from '../../server/connectors/google-reads.ts';
import { createModelRouting } from '../../server/models/routing.ts';
import { applyHomeOrPublicExemption } from '../../server/policy/home-read-exemption.ts';
import { isDuplicateBlocker, isMetaOnlyReply } from '../../server/work/silent-ok.ts';
import { Store } from '../../server/store/index.ts';
import { WorkItems } from '../../server/work/work-items.ts';
import { fake } from '../support/fake.ts';
import type { ModelRoutingDeps } from '../../server/models/routing.ts';

test('isMetaOnlyReply catches internal run narration and duplicate suppression without hiding real alerts', () => {
  for (const noise of [
    "The run is closed as 'continue' with no action needed.",
    'The PR watch is closed as done.',
    'Exact same blocker already delivered at 08:00; suppress repeat.',
    'No new deadline alert is due.',
    'Nothing new to report since last check.',
  ]) {
    assert.equal(isMetaOnlyReply(noise), true, noise);
  }
  for (const real of [
    'BA 56 lands at 07:35; Nobue and Minnie arrive at LHR T5.',
    'Kindle payment failed (£4.99); update card in Amazon.',
    'No new deadline alert, except council tax moved to £210 on 18 Dec.',
    'CI failed on main: https://github.com/planetaryescape/botroom/actions/runs/1',
    'Should I renew the car insurance before Friday?',
  ]) {
    assert.equal(isMetaOnlyReply(real), false, real);
  }
});

test('isDuplicateBlocker suppresses repeated schedule blockers and passes genuinely new ones', () => {
  const recent = [
    {
      text: 'Google Calendar connection for bhekanik@gmail.com needs reconnect in Settings before morning sweep can read events.',
    },
  ];
  assert.equal(
    isDuplicateBlocker('Exact same blocker already delivered at 08:00; suppress repeat.', recent),
    true,
  );
  assert.equal(
    isDuplicateBlocker(
      'Google Calendar connection for bhekanik@gmail.com still needs reconnect in Settings to read events.',
      recent,
    ),
    true,
  );
  assert.equal(
    isDuplicateBlocker(
      'Starling API token expired; FinanceBot cannot reconcile December budget transactions.',
      recent,
    ),
    false,
  );
});

test('applyHomeOrPublicExemption permits non-secret public lookups across runs while gating secrets and explicit denies', () => {
  const ask = { step: 9, decision: 'ask', reason: 'Private taint', capabilityId: null };
  const heartbeatAllowed = applyHomeOrPublicExemption(
    ask,
    'web_search',
    null,
    {
      initiative: true,
      heartbeat: true,
      labels: { confidentiality: 'private', integrity: 'untrusted' },
    },
    true,
  );
  assert.equal(heartbeatAllowed.decision, 'allow');

  const arrivalAllowed = applyHomeOrPublicExemption(
    ask,
    'web_search',
    null,
    { initiative: true, labels: { confidentiality: 'private', integrity: 'untrusted' } },
    true,
  );
  assert.equal(arrivalAllowed.decision, 'allow');

  const explicitDeny = applyHomeOrPublicExemption(
    { step: 3, decision: 'deny', reason: 'Explicit deny', capabilityId: null },
    'web_search',
    null,
    { initiative: true, labels: { confidentiality: 'private', integrity: 'untrusted' } },
    true,
  );
  assert.equal(explicitDeny.decision, 'deny');

  const secretGated = applyHomeOrPublicExemption(
    ask,
    'web_search',
    null,
    {
      initiative: true,
      heartbeat: true,
      labels: { confidentiality: 'secret', integrity: 'untrusted' },
    },
    true,
  );
  assert.equal(secretGated.decision, 'ask');
});

test('Google Calendar and Gmail connectors support secondary calendars, transparency, and HTML email', () => {
  const clock = { now: Date.UTC(2026, 11, 16, 9, 0, 0), zone: 'Europe/London' };
  const mapped = GOOGLE_READS.calendar_read.toApp(
    { from: '2026-12-16', to: '2026-12-17', calendar: 'khumalos@group.calendar.google.com' },
    clock,
  );
  assert.equal('problem' in mapped, false);
  assert.equal(
    (mapped as Record<string, unknown>).calendarId,
    'khumalos@group.calendar.google.com',
  );

  const calEvents = readTool('google_calendar_events')!;
  const parsedRead = calEvents.input.parse({
    calendarId: 'khumalos@group.calendar.google.com',
    from: '2026-12-16T00:00:00Z',
    to: '2026-12-17T00:00:00Z',
  });
  assert.equal(calEvents.args(parsedRead).calendarId, 'khumalos@group.calendar.google.com');

  const calCreate = writeTool('google_calendar_create_event')!;
  const parsedCreate = calCreate.input.parse({
    calendarId: 'khumalos@group.calendar.google.com',
    title: 'Nobue & Minnie — BA 56',
    start: '2026-12-16T07:35:00Z',
    end: '2026-12-16T08:35:00Z',
    transparency: 'transparent',
  });
  const createArgs = calCreate.args(calCreate.change(parsedCreate), null);
  assert.equal(createArgs.calendar_id, 'khumalos@group.calendar.google.com');
  assert.equal(createArgs.transparency, 'transparent');

  const gmailSend = writeTool('gmail_send')!;
  const parsedHtml = gmailSend.input.parse({
    to: ['bk@example.test'],
    subject: 'Morning Brief',
    body: '<h1>Today</h1><p>All clear.</p>',
    isHtml: true,
  });
  assert.equal(gmailSend.args(gmailSend.change(parsedHtml), 'bk@example.test').is_html, true);

  const parsedPlain = gmailSend.input.parse({
    to: ['bk@example.test'],
    subject: 'Plain note',
    body: 'Hello.',
  });
  assert.equal(gmailSend.args(gmailSend.change(parsedPlain), 'bk@example.test').is_html, false);
});

test('ComposioClient.send classifies deterministic 4xx refusals as tool_failed and keeps ambiguous errors as outcome_unknown', async () => {
  const sendWith = (payload: Record<string, unknown>) =>
    new ComposioClient({
      key: 'synthetic-key',
      fetch: async () => new Response(JSON.stringify(payload), { status: 200 }),
    }).send('GOOGLECALENDAR_UPDATE_EVENT', 'ca_1', 'u1', {});

  await assert.rejects(
    sendWith({
      successful: false,
      data: { status: 400, message: 'Cannot modify fromGmail event type.' },
    }),
    { reason: 'tool_failed' },
  );
  await assert.rejects(
    sendWith({
      successful: false,
      data: { status: 403, message: 'Insufficient permissions for calendar.' },
    }),
    { reason: 'permission_missing' },
  );
  await assert.rejects(
    sendWith({
      successful: false,
      data: { status: 429, message: 'Rate limit exceeded.' },
    }),
    { reason: 'rate_limited' },
  );
  await assert.rejects(
    sendWith({
      successful: false,
      data: {},
      error: 'Opaque upstream failure',
    }),
    { reason: 'outcome_unknown' },
  );
});

test('createModelRouting prefers a live same-provider subscription successor over weak fallback models', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const routing = createModelRouting(
    fake<ModelRoutingDeps>({
      store,
      subscriptions: {
        choicesOf: () => [
          { provider: 'openai', id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', input: ['text'] },
          { provider: 'openai', id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', input: ['text'] },
        ],
      },
      openrouter: {
        choices: () => [
          {
            provider: 'openrouter',
            id: 'anthropic/claude-haiku-5.5',
            name: 'Claude Haiku 5.5',
            input: ['text'],
          },
        ],
        knows: (_account: string, id: unknown) => id === 'anthropic/claude-haiku-5.5',
        canonicalSlug: () => null,
        catalog: async () => null,
      },
      customProviders: {
        choices: () => [],
        knows: () => false,
        nameOf: () => null,
        piModel: () => undefined,
      },
      credentials: {
        forAccount: () => ({ credential: { keyId: 'k1', get: () => 'key' } }),
      },
      guardedModels: {
        getModel: (provider: string, id: string | null | undefined) =>
          id ? { provider, id, name: id, input: ['text'] } : undefined,
      },
      choices: [],
      live: { touch: () => {} },
    }),
  );

  const routes = routing.routesNow('owner', { provider: 'openai', model: 'gpt-6.1-sol' });
  assert.deepEqual(routes, [{ provider: 'openai', model: 'gpt-6.2-sol' }]);
  assert.deepEqual(routing.routesNow('owner', { provider: 'openai', model: 'gpt-nope' }), []);
  assert.deepEqual(routing.routesNow('owner', { provider: 'openai', model: 'missing' }), []);
  assert.deepEqual(routing.routesNow('owner', { provider: 'openai', model: 'gpt-6.2-mini' }), []);
});

test('work items reopen cleanly via work_open with matching dedupeKey', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const work = new WorkItems(
    { db },
    {
      scopeOf: () => ({ botId: 'bot-fin', account: 'owner' }),
      assertCurrent: () => {},
      now: () => 10_000,
    },
  );

  const opened = work.open(
    'chat-1',
    'owner',
    { title: 'Investing watch', doneWhen: 'Daily tracking', dedupeKey: 'investing-watch' },
    { chatId: 'chat-1', account: 'owner', taskId: 't1', runId: 'run-1' },
  );
  work.close(
    'chat-1',
    'owner',
    {
      id: opened.item.id,
      expectedRevision: opened.item.revision,
      status: 'done',
      evidence: 'Mistake',
    },
    { chatId: 'chat-1', account: 'owner', taskId: 't2', runId: 'run-1' },
  );
  const reopened = work.open(
    'chat-1',
    'owner',
    {
      title: 'Investing watch',
      doneWhen: 'Daily tracking',
      nextAction: 'Resume morning check',
      dedupeKey: 'investing-watch',
    },
    { chatId: 'chat-1', account: 'owner', taskId: 't3', runId: 'run-1' },
  );
  assert.equal(reopened.item.id, opened.item.id);
  assert.equal(reopened.item.status, 'open');
  assert.equal(reopened.item.nextAction, 'Resume morning check');
  assert.equal(reopened.reopened, true);
});
