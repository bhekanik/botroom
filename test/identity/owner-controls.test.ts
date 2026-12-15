import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createModels } from '@earendil-works/pi-ai/models';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { v1 } from '../support/v1-data.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { Access } from '../../server/access/index.ts';

const B = 'account:b-account';

let shared: ReturnType<typeof build> | null = null;
async function build() {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-owner-controls-'));
  const signedIn = new Set(['owner', B]),
    refreshed: string[] = [];
  const runtime = await createRuntime(dir, {
    subscriptionAccount: (account) => {
      const models = createModels();
      models.login = async (_provider, _type, { prompt }) => {
        await prompt({ type: 'manual_code', message: 'Paste the callback URL' });
        signedIn.add(account);
        return fake<Awaited<ReturnType<typeof models.login>>>({});
      };
      models.logout = async () => {
        signedIn.delete(account);
      };
      models.refresh = async () => {
        refreshed.push(account);
        return fake<Awaited<ReturnType<typeof models.refresh>>>({});
      };
      return {
        models,
        choices: () =>
          signedIn.has(account)
            ? [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted', input: ['text'] }]
            : [],
      };
    },
  });
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const as = (who: string) => ({
    post: async (path: string, input: unknown) => {
      const response = await fetch(url + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': who },
        body: JSON.stringify(input),
      });
      const json = await response.json();
      if (v1(path, { data: true }) === true)
        return { status: response.status, body: v1(path, json) };
      return {
        status: response.status,
        body:
          response.ok && json.data
            ? json.data
            : { ...json, error: json.error?.message ?? json.error },
      };
    },
    get: async (path: string) =>
      v1(path, await (await fetch(url + path, { headers: { 'x-test-account': who } })).json()),
  });
  return { runtime, signedIn, refreshed, owner: as('bk'), partner: as('b-account'), close };
}
after(async () => {
  if (shared) await (await shared).close();
});
async function workspace() {
  shared ??= build();
  const h = await shared;
  return h;
}

const fileRule = (extra = {}) => ({
  scope: 'global',
  action: 'file_write',
  decision: 'deny',
  workspaceId: 'scratch',
  pathPrefix: '.',
  ...extra,
});

test('a second account can’t add, edit or revoke rules that govern every bot or the owner’s bots', async (t) => {
  const { runtime, owner, partner } = await workspace();
  const ownersBot = runtime.createBot({ name: 'Owner Bot' });
  const rev = () => runtime.policy.revision;
  const globalDeny = await owner.post('/api/v1/policy/rules', {
    rule: fileRule(),
    expectedRevision: rev(),
  });
  assert.equal(globalDeny.status, 200);
  const id = globalDeny.body.savedRuleId;
  const theirs = runtime.createBot({ name: 'Mine' }, B);

  const forbidden: [number, string, () => object][] = [
    [403, `/api/v1/policy/rules/${id}/revoke`, () => ({ expectedRevision: rev() })],
    [
      403,
      '/api/v1/policy/rules',
      () => ({ rule: fileRule({ decision: 'allow' }), expectedRevision: rev() }),
    ],
    [
      404,
      '/api/v1/policy/rules',
      () => ({
        rule: fileRule({ scope: 'bot', botId: ownersBot.id, decision: 'allow' }),
        expectedRevision: rev(),
      }),
    ],
    [
      404,
      '/api/v1/policy/rules',
      () => ({
        rule: fileRule({ scope: 'bot', botId: 'Owner Bot', decision: 'allow' }),
        expectedRevision: rev(),
      }),
    ],
    [
      403,
      '/api/v1/policy/rules',
      () => ({ id, rule: fileRule({ scope: 'bot', botId: theirs.id }), expectedRevision: rev() }),
    ],
    [
      403,
      '/api/v1/policy/rules',
      () => ({
        rule: fileRule({ scope: 'bot', botId: { id: ownersBot.id } }),
        expectedRevision: rev(),
      }),
    ],
    [
      404,
      '/api/v1/policy/rules',
      () => ({ rule: fileRule({ scope: 'bot', botId: '__proto__' }), expectedRevision: rev() }),
    ],
  ];
  for (const [status, path, input] of forbidden) {
    const sent = input();
    const response = await partner.post(path, sent);
    assert.equal(response.status, status, `${path} ${JSON.stringify(sent)}`);
    if (status === 403) assert.match(response.body.error, /Only the workspace owner/);
  }
  assert.deepEqual(
    runtime.policy.rules().map((r) => r.id),
    [id],
    'the owner’s global Deny is untouched and nothing was added',
  );
  assert.equal(
    runtime.policy.decide({ action: 'file_write', workspaceId: 'scratch', path: 'notes.md' }, [
      ownersBot.id,
    ]).decision,
    'deny',
  );

  const ask = await owner.post('/api/v1/policy/rules', {
    rule: fileRule({ scope: 'bot', botId: ownersBot.id, decision: 'ask' }),
    expectedRevision: rev(),
  });
  assert.equal(ask.status, 200);
  assert.equal(
    (await owner.post(`/api/v1/policy/rules/${id}/revoke`, { expectedRevision: rev() })).status,
    200,
  );
  assert.equal(
    (
      await owner.post(`/api/v1/policy/rules/${ask.body.savedRuleId}/revoke`, {
        expectedRevision: rev(),
      })
    ).status,
    200,
    'the workspace is left without rules for the next test',
  );
});

test('skills: global and other people’s bots are the owner’s; a second account changes its own bot’s', async (t) => {
  const { runtime, owner, partner } = await workspace();
  const ownersBot = runtime.createBot({ name: 'Owner Bot 3' });
  const mine = runtime.createBot({ name: 'Gift Ideas 3' }, B);
  const change = async (who: typeof owner, botId?: string) => {
    const view = runtime.skills.inspect(botId ?? null);
    const skill = view.skills[0]!;
    const input: {
      id: string;
      enabled: boolean;
      expectedRevision: number;
      expectedGlobalRevision: number;
      botId?: string;
    } = {
      id: skill.id,
      enabled: !skill.enabled,
      expectedRevision: view.revision,
      expectedGlobalRevision: view.globalRevision,
    };
    if (botId) input.botId = botId;
    return who.post('/api/v1/skills/change', input);
  };
  const before = JSON.stringify(runtime.skills.inspect(null).skills);
  assert.equal((await change(partner)).status, 403, 'global skills');
  assert.equal(
    (await change(partner, ownersBot.id)).status,
    404,
    'the owner’s bot is not even visible to them',
  );
  assert.equal(JSON.stringify(runtime.skills.inspect(null).skills), before);
  assert.equal((await change(partner, mine.id)).status, 200, 'its own bot');
  assert.equal((await change(owner)).status, 200, 'the owner changes global skills');
  assert.equal((await change(owner, ownersBot.id)).status, 200);
});

test('each account manages only its own ChatGPT sign-in; timezone stays shared', async (t) => {
  const { runtime, signedIn, refreshed, owner, partner } = await workspace();
  const flows = '/api/v1/providers/subscription/flows';
  const status = async (who: typeof owner) => who.get('/api/v1/providers/subscription');
  const callback = 'http://127.0.0.1:1455/auth/callback?code=c&state=s&client_id=i';
  for (const [mine, me, theirs, them] of [
    [partner, B, owner, 'owner'],
    [owner, 'owner', partner, B],
  ] as const) {
    assert.deepEqual([...signedIn].sort(), [B, 'owner'].sort());
    refreshed.length = 0;
    assert.equal((await mine.post('/api/v1/providers/subscription/refresh', {})).status, 200);
    assert.deepEqual(refreshed, [me]);

    assert.equal((await mine.post('/api/v1/providers/subscription/sign-out', {})).status, 200);
    assert.deepEqual([...signedIn], [them], `${me} signed out only themselves`);

    assert.equal((await mine.post(flows, {})).status, 202);
    const started = (await status(mine)).flow;
    assert.equal(started.status, 'pending');
    assert.notEqual((await status(theirs)).flow?.id, started.id);
    const answer = { promptId: started.prompt.id, value: callback };
    for (const [path, input] of [
      [`${flows}/${started.id}/respond`, answer],
      [`${flows}/${started.id}/cancel`, {}],
    ] as const)
      assert.equal((await theirs.post(path, input)).status, 400, `${them} ${path}`);
    assert.equal((await status(mine)).flow.status, 'pending');
    assert.equal((await mine.post(`${flows}/${started.id}/cancel`, {})).status, 200);
    assert.equal((await status(mine)).flow.status, 'cancelled');
    assert.deepEqual([...signedIn], [them]);

    const entry = await runtime.subscriptions.load(me);
    await entry.login.flow!.done;
    assert.equal((await mine.post(flows, {})).status, 202);
    const again = (await status(mine)).flow;
    assert.equal(
      (
        await mine.post(`${flows}/${again.id}/respond`, {
          promptId: again.prompt.id,
          value: callback,
        })
      ).status,
      200,
    );
    await entry.login.flow!.done;
    assert.equal((await status(mine)).flow.status, 'completed');
  }
  assert.deepEqual(
    [...signedIn].sort(),
    [B, 'owner'].sort(),
    'each person signed themselves back in',
  );
  const tz = await partner.post('/api/v1/settings/timezone', { timezone: 'Pacific/Kiritimati' });
  assert.equal(tz.status, 200, JSON.stringify(tz.body));
  assert.equal(runtime.store.settings().timezone, 'Pacific/Kiritimati');
});
