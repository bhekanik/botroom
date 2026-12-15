import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { buildMeetingPrompt } from '../../server/work/index.ts';

test('buildMeetingPrompt formats title, duration, structured sections, and transcript', () => {
  const prompt = buildMeetingPrompt({
    title: 'Q3 Roadmap Sync',
    durationSec: 185,
    transcript: 'We agreed to ship Calling v2 on Friday and BK will review TestFlight.',
  });
  assert.ok(prompt.includes('Q3 Roadmap Sync'));
  assert.ok(prompt.includes('(3 min)'));
  assert.ok(prompt.includes('Action items'));
  assert.ok(prompt.includes('We agreed to ship Calling v2'));
});

test('HTTP meeting capture: create, idempotent replay, account isolation, list, audio context guard, and delete', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-meetings-http-'));
  const origin = 'http://localhost:4339';
  const password = 'only-a-test-password-7731';
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    keySecret: 'disposable-test-secret-0123456789abcdef',
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  const access = await createAccess({
    path: join(dir, 'access.sqlite'),
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin: 'owner@example.test',
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await access.close();
    await rm(dir, { recursive: true, force: true });
  });

  const cookiesOf = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((v) => v.split(';')[0])
      .join('; ');
  const req = async (path: string, { json, cookie }: { json?: unknown; cookie?: string } = {}) => {
    const res = await fetch(url + path, {
      method: json === undefined ? 'GET' : 'POST',
      headers: {
        ...(json === undefined ? {} : { 'content-type': 'application/json', origin }),
        ...(cookie ? { cookie } : {}),
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  const ownerCookie = cookiesOf(
    await fetch(url + '/api/access/register', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin,
        'tailscale-user-login': 'owner@example.test',
      },
      body: JSON.stringify({ name: 'BK', email: 'owner@example.test', password }),
    }),
  );
  const invite = (
    await req('/api/access/invite', { json: { email: 'other@example.test' }, cookie: ownerCookie })
  ).body;
  const otherCookie = cookiesOf(
    await fetch(url + '/api/access/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({
        name: 'Other',
        email: 'other@example.test',
        password,
        invite: new URL(invite.url).hash.slice(8),
      }),
    }),
  );

  const bot = await runtime.createBot({ name: 'PA', instructions: 'Personal assistant' });
  const operationId = '88888888-8888-4888-8888-888888888888';

  const created = await req('/api/v1/meetings', {
    cookie: ownerCookie,
    json: {
      botId: bot.id,
      title: 'Weekly Standup',
      durationSec: 420,
      transcript: 'BK will ship the release and review the roadmap tomorrow.',
      operationId,
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.replayed, false);
  const meetingId = created.body.data.meeting.id;
  assert.equal(created.body.data.meeting.title, 'Weekly Standup');
  assert.equal(created.body.data.meeting.durationSec, 420);

  const replayed = await req('/api/v1/meetings', {
    cookie: ownerCookie,
    json: {
      botId: bot.id,
      title: 'Weekly Standup',
      durationSec: 420,
      transcript: 'BK will ship the release and review the roadmap tomorrow.',
      operationId,
    },
  });
  assert.equal(replayed.status, 200);
  assert.equal(replayed.body.data.replayed, true);
  assert.equal(replayed.body.data.meeting.id, meetingId);

  const listed = await req(`/api/v1/meetings?botId=${encodeURIComponent(bot.id)}`, {
    cookie: ownerCookie,
  });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.data.meetings.length, 1);

  const otherList = await req('/api/v1/meetings', { cookie: otherCookie });
  assert.equal(otherList.status, 200);
  assert.equal(otherList.body.data.meetings.length, 0);

  const otherDelete = await req(`/api/v1/meetings/${meetingId}/delete`, {
    cookie: otherCookie,
    json: {},
  });
  assert.equal(otherDelete.status, 404);

  const staleAudio = await fetch(
    `${url}/api/v1/meetings/audio?botId=${encodeURIComponent(bot.id)}&operationId=99999999-9999-4999-8999-999999999999`,
    {
      method: 'POST',
      headers: {
        'content-type': 'audio/mp4',
        origin,
        cookie: ownerCookie,
        'x-botroom-context': 'wrong-context',
      },
      body: Buffer.from('fake-audio'),
    },
  );
  assert.equal(staleAudio.status, 409);

  const deleted = await req(`/api/v1/meetings/${meetingId}/delete`, {
    cookie: ownerCookie,
    json: {},
  });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.data.deleted, true);
});
