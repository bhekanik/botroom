import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fake } from '../support/fake.ts';
import { FixtureComposio } from '../support/app-connections-fixture.ts';
import type { TestContext } from 'node:test';
import type { AddressInfo } from 'node:net';

const origin = 'http://localhost:4331';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
const every = { type: 'interval', minutes: 60 };

async function household(t: TestContext, extra: Record<string, unknown> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-schedules-http-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    dreamGenerate: async () => '{"notes":[],"reason":"nothing new"}',
    ...extra,
  });
  runtime.store.setTimezone('Europe/London');
  const access = await createAccess({
    path: join(dir, 'access.sqlite'),
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const call = async (
    path: string,
    {
      json,
      auth = {},
      method,
    }: { json?: unknown; auth?: Record<string, string>; method?: string } = {},
  ) => {
    const response = await fetch(url + path, {
      method: method ?? (json === undefined ? 'GET' : 'POST'),
      headers: {
        ...(json === undefined ? {} : { 'content-type': 'application/json', origin }),
        ...auth,
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body:
        text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text,
    };
  };
  const owner = {
    cookie: cookies(
      await fetch(url + '/api/access/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, 'tailscale-user-login': ownerLogin },
        body: JSON.stringify({ name: 'Alex', password }),
      }),
    ),
  };
  const invite = (
    await call('/api/access/invite', { json: { email: 'naledi@example.test' }, auth: owner })
  ).body;
  const naledi = {
    cookie: cookies(
      await fetch(url + '/api/access/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({
          invite: new URL(invite.url).hash.slice(8),
          name: 'Naledi',
          password,
        }),
      }),
    ),
  };
  const token = async (input?: object) => {
    const made = await call('/api/v1/tokens', {
      json: { name: 'curl', scopes: ['read', 'chat'], bots: null, days: 7, ...input },
      auth: owner,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return { authorization: `Bearer ${made.body.data.token}` };
  };
  const make = async (name: string) => {
    const bot = (
      await call('/api/v1/bots', { json: { name, instructions: `${name} helps.` }, auth: owner })
    ).body.data;
    const desk = (await call('/api/v1/desks', { json: { botId: bot.id }, auth: owner })).body.data;
    return { bot, chatId: desk.chatId };
  };
  return { call, owner, naledi, token, make, runtime };
}

test('a session previews, creates, pauses, edits and deletes a schedule, and a retried confirm returns the first', async (t) => {
  const h = await household(t);
  const { bot, chatId } = await h.make('Larder');
  const path = `/api/v1/chats/${chatId}/schedules`,
    requestId = 'confirm-once-1';
  const body = { prompt: 'Check the pantry', spec: every, confirmed: true, requestId };

  const preview = await h.call('/api/v1/schedules/preview', {
    json: { spec: every },
    auth: h.owner,
  });
  assert.deepEqual([preview.status, preview.body.data.occurrences.length], [200, 3]);
  assert.equal(
    (await h.call('/api/v1/schedules/preview', { json: { spec: every, extra: 1 }, auth: h.owner }))
      .status,
    400,
    'a field the contract does not name',
  );

  const first = await h.call(path, { json: body, auth: h.owner });
  assert.deepEqual(
    [
      first.status,
      first.body.data.replayed,
      first.body.data.schedule.enabled,
      first.body.data.schedule.runsAsYou,
    ],
    [201, false, true, true],
  );
  const id = first.body.data.schedule.id;
  const again = await h.call(path, { json: body, auth: h.owner });
  assert.deepEqual(
    [again.status, again.body.data.replayed, again.body.data.schedule.id],
    [200, true, id],
    'a retry returns the schedule the first made',
  );
  assert.equal(
    (await h.call(path, { json: { ...body, prompt: 'Something else' }, auth: h.owner })).status,
    409,
    'the same identity for another schedule',
  );
  for (const bad of [
    { confirmed: false },
    { requestId: 'x' },
    { requestId: undefined },
    { surprise: 1 },
  ])
    assert.equal(
      (await h.call(path, { json: { ...body, ...bad }, auth: h.owner })).status,
      400,
      JSON.stringify(bad),
    );
  assert.equal((await h.call(path, { json: body })).status, 401);

  const listed = (await h.call(`/api/v1/bots/${bot.id}/schedules`, { auth: h.owner })).body.data;
  assert.deepEqual(
    [listed.schedules.length, listed.schedules[0].revision, listed.proposals, listed.changes],
    [1, 0, [], []],
  );

  const paused = await h.call(`/api/v1/schedules/${id}/enabled`, {
    json: { enabled: false },
    auth: h.owner,
  });
  assert.deepEqual([paused.status, paused.body.data.enabled], [200, false]);
  const edit = { prompt: 'Check the pantry and the fridge', expectedRevision: 0 };
  const edited = await h.call(`/api/v1/schedules/${id}/edit`, { json: edit, auth: h.owner });
  assert.deepEqual(
    [
      edited.status,
      edited.body.data.changed,
      edited.body.data.schedule.enabled,
      typeof edited.body.data.auditId,
    ],
    [200, true, false, 'number'],
    'an edit keeps a paused schedule paused',
  );
  const revision = edited.body.data.revision;
  assert.equal(
    (
      await h.call(`/api/v1/schedules/${id}/edit`, {
        json: { prompt: edit.prompt, expectedRevision: revision },
        auth: h.owner,
      })
    ).body.data.changed,
    false,
    'saying the same again changes nothing',
  );
  assert.equal(
    (
      await h.call(`/api/v1/schedules/${id}/edit`, {
        json: { ...edit, prompt: 'Stale' },
        auth: h.owner,
      })
    ).status,
    409,
    'an edit against an older revision',
  );
  assert.equal(
    (
      await h.call(`/api/v1/schedules/${id}/edit`, {
        json: { expectedRevision: revision },
        auth: h.owner,
      })
    ).status,
    400,
    'nothing to change',
  );

  const gone = await h.call(`/api/v1/schedules/${id}/delete`, {
    json: { expectedRevision: revision },
    auth: h.owner,
  });
  assert.deepEqual([gone.status, gone.body.data.deleted], [200, true]);
  assert.equal(
    (await h.call(`/api/v1/schedules/${id}/delete`, { json: {}, auth: h.owner })).body.data.auditId,
    gone.body.data.auditId,
    'deleting twice reports the same deletion',
  );
  assert.equal(
    (await h.call(`/api/v1/schedules/${id}/enabled`, { json: { enabled: true }, auth: h.owner }))
      .status,
    404,
    'a deleted schedule cannot be resumed',
  );
  assert.equal(
    (await h.call('/api/v1/schedules/nope/delete', { json: {}, auth: h.owner })).status,
    404,
  );
});

test('a private conversation owner can exclude it from Dream and re-include it', async (t) => {
  const h = await household(t);
  const { bot, chatId } = await h.make('Dream privacy');
  const path = `/api/v1/chats/${chatId}/dream/exclusion`;
  const current = h.runtime.conversationLife.metadata(chatId);
  const json = { excluded: true, expectedRevision: current.revision, actionId: 'exclude-dream-1' };
  assert.equal((await h.call(path, { json, auth: h.naledi })).status, 404);
  assert.equal((await h.call(path, { json, auth: await h.token() })).status, 403);
  const saved = await h.call(path, { json, auth: h.owner });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data.excluded, true);
  assert.deepEqual((await h.call(path, { json, auth: h.owner })).body.data, saved.body.data);
  const start = { json: { requestId: 'privacy-check' }, auth: h.owner };
  assert.equal((await h.call(`/api/v1/chats/${chatId}/dream`, start)).status, 403);
  const preview = await h.call(`/api/v1/bots/${bot.id}/dream/preview`, {
    json: { time: '03:00' },
    auth: h.owner,
  });
  assert.equal(
    (
      await h.call(`/api/v1/bots/${bot.id}/dream/configure`, {
        json: { previewId: preview.body.data.id, confirmed: true },
        auth: h.owner,
      })
    ).body.data.enabled,
    true,
    'the nightly setting is separate from conversation exclusion',
  );
  const included = await h.call(path, {
    json: {
      excluded: false,
      expectedRevision: saved.body.data.revision,
      actionId: 'include-dream-1',
    },
    auth: h.owner,
  });
  assert.equal(included.body.data.excluded, false);
  assert.equal((await h.call(`/api/v1/chats/${chatId}/dream`, start)).status, 202);
});

test('Run now starts one ordinary occurrence for the person it runs as, a retry is the same run, and the next time does not move (D-729)', async (t) => {
  const h = await household(t);
  const { chatId } = await h.make('Larder');
  const created = await h.call(`/api/v1/chats/${chatId}/schedules`, {
    json: {
      prompt: 'Check the pantry',
      spec: every,
      confirmed: true,
      requestId: 'confirm-run-now',
    },
    auth: h.owner,
  });
  const { id, nextDue } = created.body.data.schedule;
  const run = await h.call(`/api/v1/schedules/${id}/run`, {
    json: { operationId: 'run-1' },
    auth: h.owner,
  });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.deepEqual([run.body.data.scheduleId, run.body.data.replayed], [id, false]);
  assert.match(
    run.body.data.occurrenceId,
    new RegExp(`^schedule-${id}-run-`),
    'an ordinary occurrence of this schedule',
  );
  const again = await h.call(`/api/v1/schedules/${id}/run`, {
    json: { operationId: 'run-1' },
    auth: h.owner,
  });
  assert.deepEqual(
    [again.body.data.occurrenceId, again.body.data.replayed],
    [run.body.data.occurrenceId, true],
    'a double click is one run',
  );
  const occurrence = h.runtime.store.db
    .prepare('SELECT scheduleId,status FROM schedule_occurrences WHERE id=?')
    .get(run.body.data.occurrenceId) as { scheduleId: string; status: string };
  assert.equal(occurrence.scheduleId, id);
  assert.notEqual(occurrence.status, 'missed');
  assert.equal(
    (
      h.runtime.store.db.prepare('SELECT nextDue FROM schedules WHERE id=?').get(id) as {
        nextDue: number | null;
      }
    ).nextDue,
    nextDue,
    'the schedule keeps its next time',
  );

  await h.call(`/api/v1/schedules/${id}/enabled`, { json: { enabled: false }, auth: h.owner });
  assert.equal(
    (await h.call(`/api/v1/schedules/${id}/run`, { json: { operationId: 'run-2' }, auth: h.owner }))
      .body.data.replayed,
    false,
    'a paused schedule can be tried once',
  );
  for (const bad of [{}, { operationId: '' }, { operationId: 'x', extra: 1 }])
    assert.equal(
      (await h.call(`/api/v1/schedules/${id}/run`, { json: bad, auth: h.owner })).status,
      400,
      JSON.stringify(bad),
    );
  assert.equal(
    (
      await h.call(`/api/v1/schedules/${id}/run`, {
        json: { operationId: 'run-3' },
        auth: h.naledi,
      })
    ).status,
    404,
    'another account cannot see it',
  );
  assert.equal(
    (await h.call('/api/v1/schedules/nope/run', { json: { operationId: 'run-4' }, auth: h.owner }))
      .status,
    404,
  );
  assert.equal(
    (await h.call(`/api/v1/schedules/${id}/run`, { json: { operationId: 'run-5' } })).status,
    401,
  );
});

test('a watch stays private to the person it runs as and shows a failed check', async (t) => {
  const h = await household(t);
  const { chatId, bot } = await h.make('Alpha');
  const db = h.runtime.store.db;
  const watch = (id: string, runsAs: string, failures: number) => {
    db.prepare(
      'INSERT INTO schedules(id,botId,chatId,prompt,spec,nextDue) VALUES (?,?,?,?,?,NULL)',
    ).run(
      id,
      bot.id,
      chatId,
      'Watch',
      JSON.stringify({
        type: 'arrival_watch',
        source: { tool: 'mail_search', args: { accountId: `mail_${'a'.repeat(43)}` } },
        label: 'owner@example.test',
        everyMinutes: 5,
      }),
    );
    h.runtime.automation.requesters!.recordSchedule(id, runsAs);
    db.prepare(
      `INSERT INTO watch_sources(watchId,watchKind,botId,account,chatId,tool,argsJson,everyMinutes,salt,nextCheck,failures,created)
       VALUES (?,'schedule',?,?,?,'mail_search','{}',5,'s',1,?,1)`,
    ).run(id, bot.id, runsAs, chatId, failures);
  };
  const account = h.runtime.automation.requester(
    (
      await h.call(`/api/v1/chats/${chatId}/schedules`, {
        json: { prompt: 'Look', spec: every, confirmed: true, requestId: 'watch-ordinary' },
        auth: h.owner,
      })
    ).body.data.schedule.id,
  );
  watch('theirs', 'account:someone-else', 2);
  watch('mine', account!, 2);
  const listed = (
    await h.call(`/api/v1/bots/${bot.id}/schedules`, { auth: h.owner })
  ).body.data.schedules.map((row: { id: string }) => row.id);
  assert.ok(listed.includes('mine'));
  assert.ok(!listed.includes('theirs'), 'a mailbox watch stays private from everyone else');
  const row = (
    await h.call(`/api/v1/bots/${bot.id}/schedules`, { auth: h.owner })
  ).body.data.schedules.find((entry: { id: string }) => entry.id === 'mine');
  assert.equal(row.watchProblem, 'read_failed');
  const shown = (await h.call('/api/v1/workspace', { auth: h.owner })).body.data.schedules.find(
    (entry: { id: string }) => entry.id === 'mine',
  );
  assert.equal(shown.watchProblem, 'read_failed', 'the Work panel reads this response');
  assert.equal(
    (await h.call('/api/v1/schedules/theirs/enabled', { json: { enabled: false }, auth: h.owner }))
      .status,
    404,
  );
});

test('a proposal a bot made is approved or declined by name, and only once', async (t) => {
  const h = await household(t);
  const { bot, chatId } = await h.make('Larder');
  const proposal = (id: string) =>
    h.runtime.automation.propose({ chatId, prompt: `Water the plants ${id}`, spec: every });
  const [a, b] = [proposal('a'), proposal('b')];
  assert.equal(
    (await h.call(`/api/v1/bots/${bot.id}/schedules`, { auth: h.owner })).body.data.proposals
      .length,
    2,
  );
  const approved = await h.call(`/api/v1/schedule-proposals/${a.id}/decision`, {
    json: { approved: true },
    auth: h.owner,
  });
  assert.deepEqual(
    [approved.status, approved.body.data.approved, approved.body.data.schedule.prompt],
    [200, true, `Water the plants a`],
  );
  const declined = await h.call(`/api/v1/schedule-proposals/${b.id}/decision`, {
    json: { approved: false },
    auth: h.owner,
  });
  assert.deepEqual([declined.status, declined.body.data.schedule], [200, null]);
  assert.equal(
    (
      await h.call(`/api/v1/schedule-proposals/${a.id}/decision`, {
        json: { approved: true },
        auth: h.owner,
      })
    ).status,
    400,
    'a decided proposal is not pending',
  );
  assert.equal(
    (
      await h.call('/api/v1/schedule-proposals/nope/decision', {
        json: { approved: true },
        auth: h.owner,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await h.call(`/api/v1/schedule-proposals/${a.id}/decision`, {
        json: { approved: 'yes' },
        auth: h.owner,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await h.call('/api/v1/schedule-changes/nope/decision', {
        json: { approved: true },
        auth: h.owner,
      })
    ).status,
    404,
  );
});

test('a session starts, stops and configures dreaming for a bot it owns; another account sees none of it', async (t) => {
  const h = await household(t);
  const { bot, chatId } = await h.make('Larder');
  const start = await h.call(`/api/v1/chats/${chatId}/dream`, {
    json: { requestId: 'dream-once-1' },
    auth: h.owner,
  });
  assert.deepEqual(
    [start.status, start.body.data.botId, start.body.data.chatId],
    [202, bot.id, chatId],
  );
  assert.equal(
    (
      await h.call(`/api/v1/chats/${chatId}/dream`, {
        json: { requestId: 'dream-once-1' },
        auth: h.owner,
      })
    ).body.data.id,
    start.body.data.id,
    'the same request is the same pass',
  );
  assert.equal(
    (await h.call(`/api/v1/chats/${chatId}/dream`, { json: { requestId: '' }, auth: h.owner }))
      .status,
    400,
  );
  const stopped = await h.call(`/api/v1/dream-jobs/${start.body.data.id}/stop`, {
    json: {},
    auth: h.owner,
  });
  assert.equal(stopped.status, 200);

  const preview = await h.call(`/api/v1/bots/${bot.id}/dream/preview`, {
    json: { time: '02:15' },
    auth: h.owner,
  });
  assert.deepEqual(
    [preview.status, preview.body.data.spec.time, preview.body.data.occurrences.length],
    [200, '02:15', 3],
  );
  const on = await h.call(`/api/v1/bots/${bot.id}/dream/configure`, {
    json: { previewId: preview.body.data.id, confirmed: true },
    auth: h.owner,
  });
  assert.deepEqual([on.status, on.body.data.enabled], [200, true]);
  assert.equal(
    (
      await h.call(`/api/v1/bots/${bot.id}/dream/configure`, {
        json: { previewId: preview.body.data.id, confirmed: true },
        auth: h.owner,
      })
    ).status,
    400,
    'a preview confirms once',
  );
  assert.equal(
    (
      await h.call(`/api/v1/bots/${bot.id}/dream/configure`, {
        json: { previewId: 'p', enabled: false },
        auth: h.owner,
      })
    ).status,
    400,
    'one shape or the other',
  );
  assert.equal(
    (
      await h.call(`/api/v1/bots/${bot.id}/dream/configure`, {
        json: { enabled: false },
        auth: h.owner,
      })
    ).body.data.enabled,
    false,
  );

  for (const [path, json] of [
    [`/api/v1/chats/${chatId}/dream`, { requestId: 'dream-other-1' }],
    [`/api/v1/dream-jobs/${start.body.data.id}/stop`, {}],
    [`/api/v1/bots/${bot.id}/dream/preview`, { time: '02:15' }],
    [`/api/v1/bots/${bot.id}/dream/configure`, { enabled: false }],
    [`/api/v1/bots/${bot.id}/schedules`],
  ] satisfies [string, object?][]) {
    assert.equal(
      (await h.call(path, { json, auth: h.naledi })).status,
      404,
      `${path} for another account`,
    );
  }
});

test('no token reaches an operation that schedules work or starts a dream, however wide its scopes', async (t) => {
  const h = await household(t);
  const { bot, chatId } = await h.make('Alpha');
  const id = (
    await h.call(`/api/v1/chats/${chatId}/schedules`, {
      json: { prompt: 'Look', spec: every, confirmed: true, requestId: 'confirm-token' },
      auth: h.owner,
    })
  ).body.data.schedule.id;
  const wide = await h.token({ scopes: ['read', 'chat'] });
  const session: [string, object][] = [
    ['/api/v1/schedules/preview', { spec: every }],
    [
      `/api/v1/chats/${chatId}/schedules`,
      { prompt: 'x', spec: every, confirmed: true, requestId: 'confirm-other' },
    ],
    [`/api/v1/schedules/${id}/enabled`, { enabled: false }],
    [`/api/v1/schedules/${id}/run`, { operationId: 'run-token' }],
    [`/api/v1/schedules/${id}/edit`, { prompt: 'x', expectedRevision: 0 }],
    [`/api/v1/schedules/${id}/delete`, {}],
    [`/api/v1/schedules/${id}/standing`, { standing: [], expectedRevision: 0 }],
    ['/api/v1/standing-actions/a/undo', {}],
    ['/api/v1/schedule-proposals/p/decision', { approved: true }],
    ['/api/v1/schedule-changes/c/decision', { approved: true }],
    [`/api/v1/chats/${chatId}/dream`, { requestId: 'dream-token-1' }],
    [`/api/v1/chats/${chatId}/dream/exclusion`, { excluded: true }],
    ['/api/v1/dream-jobs/j/stop', {}],
    ['/api/v1/dream-jobs/j/undo', {}],
    [`/api/v1/bots/${bot.id}/dream/preview`, { time: '02:15' }],
    [`/api/v1/bots/${bot.id}/dream/configure`, { enabled: false }],
    ['/api/v1/dream-all', { requestId: 'dream-token-2' }],
    ['/api/v1/dream-all/runs/r/stop', {}],
    ['/api/v1/dream-all/preview', { time: '02:15' }],
    ['/api/v1/dream-all/configure', { enabled: false }],
  ];
  for (const [path, json] of session)
    assert.equal((await h.call(path, { json, auth: wide })).status, 403, path);
  assert.equal(
    (await h.call(`/api/v1/bots/${bot.id}/schedules`, { auth: h.owner })).body.data.schedules[0]
      .prompt,
    'Look',
    'nothing changed',
  );
});

test('a watch is created, listed, paused, resumed and removed through the schedule operations, and a source that cannot be watched is refused', async (t) => {
  const h = await household(t, {
    keySecret: 'fixture-schedules-http-key',
    appConnections: { broker: new FixtureComposio() },
  });
  const { bot, chatId } = await h.make('Alpha');
  const account = h.runtime.automation.requester(
    (
      await h.call(`/api/v1/chats/${chatId}/schedules`, {
        json: { prompt: 'Look', spec: every, confirmed: true, requestId: 'parity-ordinary' },
        auth: h.owner,
      })
    ).body.data.schedule.id,
  )!;
  await h.runtime.appConnections.change(account, {
    action: 'connect',
    app: 'googlesuper',
    services: ['gmail'],
  });
  await h.runtime.appConnections.change(account, { action: 'check' });
  const [mailbox] = h.runtime.mail.accounts(
    account,
    fake<Parameters<typeof h.runtime.mail.accounts>[1]>({ chatId, botIds: [bot.id] }),
  ).accounts;
  const spec = {
    type: 'arrival_watch',
    source: { tool: 'mail_search', args: { accountId: mailbox!.accountId } },
    label: mailbox!.email,
    everyMinutes: 5,
  };
  const create = (body: unknown, requestId: string) =>
    h.call(`/api/v1/chats/${chatId}/schedules`, {
      json: { prompt: 'Watch', spec: body, confirmed: true, requestId },
      auth: h.owner,
    });
  assert.equal(
    (await create({ ...spec, source: { tool: 'work_update', args: {} } }, 'parity-bad')).status,
    400,
  );
  const created = await create(spec, 'parity-watch');
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.data.schedule.id as string;
  assert.equal(created.body.data.schedule.spec.type, 'arrival_watch');
  const list = async () =>
    (await h.call(`/api/v1/bots/${bot.id}/schedules`, { auth: h.owner })).body.data.schedules.find(
      (row: { id: string }) => row.id === id,
    );
  assert.equal((await list()).enabled, true);
  const paused = await h.call(`/api/v1/schedules/${id}/enabled`, {
    json: { enabled: false },
    auth: h.owner,
  });
  assert.equal(paused.body.data.enabled, false);
  assert.equal(
    (await h.call(`/api/v1/schedules/${id}/enabled`, { json: { enabled: true }, auth: h.owner }))
      .body.data.enabled,
    true,
  );
  const removed = await h.call(`/api/v1/schedules/${id}/delete`, { json: {}, auth: h.owner });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(await list(), undefined);
  assert.equal(
    h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM watch_sources').get()!.n,
    0,
    'removing the watch removes its source row',
  );
});

test('a person sets what a watch may do on its own and undoes one of its actions; a token and another account cannot', async (t) => {
  const broker = new FixtureComposio();
  broker.googleScopes += ' https://www.googleapis.com/auth/gmail.modify';
  const h = await household(t, {
    keySecret: 'fixture-schedules-standing-key',
    appConnections: { broker },
  });
  const { bot, chatId } = await h.make('Alpha');
  const account = h.runtime.automation.requester(
    (
      await h.call(`/api/v1/chats/${chatId}/schedules`, {
        json: { prompt: 'Look', spec: every, confirmed: true, requestId: 'standing-ordinary' },
        auth: h.owner,
      })
    ).body.data.schedule.id,
  )!;
  await h.runtime.appConnections.change(account, {
    action: 'connect',
    app: 'googlesuper',
    services: ['gmail'],
  });
  await h.runtime.appConnections.change(account, { action: 'check' });
  const [mailbox] = h.runtime.mail.accounts(
    account,
    fake<Parameters<typeof h.runtime.mail.accounts>[1]>({ chatId, botIds: [bot.id] }),
  ).accounts;
  const created = await h.call(`/api/v1/chats/${chatId}/schedules`, {
    json: {
      prompt: 'Watch',
      spec: {
        type: 'arrival_watch',
        source: { tool: 'mail_search', args: { accountId: mailbox!.accountId } },
        label: mailbox!.email,
        everyMinutes: 5,
      },
      confirmed: true,
      requestId: 'standing-watch',
    },
    auth: h.owner,
  });
  const id = created.body.data.schedule.id as string;
  const set = (standing: string[], revision: number, auth: Record<string, string> = h.owner) =>
    h.call(`/api/v1/schedules/${id}/standing`, {
      json: { standing, expectedRevision: revision },
      auth,
    });
  const revision = () => h.runtime.automation.revision(id);

  const refused = await set(['gmail_send'], revision());
  assert.equal(refused.status, 400, 'a send can never be a standing action');
  const token = await h.token();
  assert.equal((await set(['mail_archive'], revision(), token)).status, 403, 'a token cannot');
  assert.equal((await set(['mail_archive'], revision(), h.naledi)).status, 404);
  assert.equal((await set(['mail_archive'], revision() + 9)).status, 409, 'a stale revision');

  const done = await set(['mail_archive', 'mail_mark_read'], revision());
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body.data.schedule.spec.standing, ['mail_archive', 'mail_mark_read']);
  const cleared = await set([], revision());
  assert.equal(cleared.body.data.schedule.spec.standing, undefined);

  const record = h.runtime.standing.actions.record({
    watchId: id,
    wakeKey: 'k',
    runId: null,
    botId: bot.id,
    chatId,
    account,
    tool: 'mail_archive',
    targetRef: 'abc123',
    words: 'Archived a message',
    connectionId: [...h.runtime.store.db.prepare('SELECT id FROM app_connections').all()][0]!
      .id as string,
    undoJson: JSON.stringify({
      slug: 'GMAIL_ADD_LABEL_TO_EMAIL',
      args: { user_id: 'me', message_id: 'abc123', add_label_ids: ['INBOX'], remove_label_ids: [] },
    }),
  });
  const trust = await h.call('/api/v1/trust', { auth: h.owner });
  assert.equal(trust.body.data.standing.length, 1);
  assert.equal(trust.body.data.standing[0].undoable, true);
  assert.equal(
    (
      await h.call(`/api/v1/standing-actions/${record.id}/undo`, {
        method: 'POST',
        json: {},
        auth: h.naledi,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await h.call(`/api/v1/standing-actions/${record.id}/undo`, {
        method: 'POST',
        json: {},
        auth: token,
      })
    ).status,
    403,
  );
  const undone = await h.call(`/api/v1/standing-actions/${record.id}/undo`, {
    json: {},
    auth: h.owner,
  });
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal(undone.body.data.action.undoable, false);
  const again = await h.call(`/api/v1/standing-actions/${record.id}/undo`, {
    json: {},
    auth: h.owner,
  });
  assert.equal(again.status, 400, 'an undo runs once');
  assert.equal(broker.executed('GOOGLESUPER_ADD_LABEL_TO_EMAIL').length, 1);
});
