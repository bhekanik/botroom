import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createRuntime } from '../../server/runtime/compose.ts';
import {
  ASTRA,
  LUNA,
  SOL,
  household,
  scripted,
  toolResults,
} from '../support/delegation-fixture.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { ToolResultMessage } from '@earendil-works/pi-ai';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';
import type { ModelCall, Script } from '../support/delegation-fixture.ts';

type Household = Awaited<ReturnType<typeof household>>;
type HelperRow = { childChatId: string; authorityJson: string | null; toolsJson: string };

const lead = (h: Household) =>
  h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' }, 'owner');
const chef = (h: Household) =>
  h.runtime.createBot({ name: 'Chef', provider: 'openai', model: 'gpt-6-astra' }, 'owner');
const pa = (h: Household) =>
  h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6-sol' }, 'owner');
const deny = (h: Household, botId: string, resource: string) =>
  h.runtime.policy.save({
    rule: { scope: 'bot', botId, action: 'inspect', resource, decision: 'deny' },
    expectedRevision: h.runtime.policy.revision,
  }).savedRuleId;
const isHelper = (call: ModelCall) => /You are a helper doing a job/.test(call.input);
const isRequest = (call: ModelCall) => /^Request from bot/.test(call.input);
const childOf = (h: Household, parentId: string, botId: string) =>
  h.runtime.store.chats().find((c) => c.parentId === parentId && c.botId === botId)!;
const stored = (h: Household, childChatId: string) =>
  JSON.parse(
    (
      h.runtime.store.db
        .prepare(
          'SELECT authorityJson FROM delegated_runs WHERE childChatId=? ORDER BY startedAt DESC LIMIT 1',
        )
        .get(childChatId) as { authorityJson: string | null } | undefined
    )?.authorityJson ?? 'null',
  );
const helperRow = (h: Household) =>
  h.runtime.store.db
    .prepare('SELECT * FROM helper_runs ORDER BY createdAt DESC, rowid DESC LIMIT 1')
    .get() as HelperRow | undefined;
const helperChat = (h: Household) => helperRow(h)?.childChatId!;
const text = (result: ToolResultMessage | undefined) =>
  result!.content.map((part) => (part as { text?: string }).text ?? '').join('');
async function reading(t: TestContext) {
  const fetched: string[] = [],
    script: Script = { current: () => undefined };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-attenuation-'));
  const runtime = await createRuntime(dir, {
    models: scripted([], script),
    modelChoices: [LUNA, SOL, ASTRA],
    keySecret: 'test-secret-that-is-long-enough-1234',
    webRead: {
      fetchImpl: (async (url: unknown) => {
        fetched.push(String(url));
        return new Response('<p>Page</p>', { headers: { 'content-type': 'text/html' } });
      }) as unknown as NonNullable<NonNullable<RuntimeOptions['webRead']>['fetchImpl']>,
    },
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const send = async (account: string, chatId: string, content: string) =>
    (
      await runtime.submit(chatId, content, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      })
    ).wait(ctx);
  return { ...fake<Household>({ runtime, script, send }), fetched };
}
const WIDER = /wider than the turn that asked for this task/;

test('a nested teammate narrows further, and its ceiling holds after the rule that cut it is removed', async (t) => {
  const h = await household(t);
  const sender = lead(h),
    middle = chef(h),
    last = pa(h);
  const cut = deny(h, middle.id, 'datetime');
  deny(h, last.id, 'weather');
  const chat = await h.runtime.createChat(sender.id);
  h.script.current = (call) => {
    if (call.id === 'gpt-6-sol' && !isRequest(call) && call.step === 0)
      return { tool: ['message_bot', { bot: 'Chef', message: 'Ask PA the time.' }] };
    if (call.id === 'gpt-6-astra' && isRequest(call) && call.step === 0)
      return { tool: ['message_bot', { bot: 'PA', message: 'What time is it?' }] };
    if (call.id === 'gpt-6-sol' && isRequest(call) && call.step === 0) {
      h.runtime.policy.revoke({ id: cut, expectedRevision: h.runtime.policy.revision });
      return { tool: ['datetime', {}] };
    }
    return undefined;
  };
  assert.equal((await h.send('owner', chat.id, 'go')).status, 'done');
  const first = childOf(h, chat.id, middle.id),
    second = childOf(h, first.id, last.id);
  const outer = stored(h, first.id),
    inner = stored(h, second.id);
  assert.ok(outer && inner);
  assert.ok(
    Object.keys(inner.tools).every((name) => Object.hasOwn(outer.tools, name)),
    'the inner ceiling is inside the outer one',
  );
  assert.equal(Object.hasOwn(outer.tools, 'datetime'), false);
  assert.equal(outer.tools.weather, 'allow', 'Chef keeps weather');
  assert.equal(Object.hasOwn(inner.tools, 'weather'), false, 'PA narrows further');
  assert.deepEqual(inner.principals, [sender.id, middle.id, last.id]);
  const [time] = await toolResults(h, second.id);
  assert.equal(time!.isError, true);
  assert.match(text(time), WIDER, text(time));
});

test("a teammate keeps its own grants and not its caller's (D-796); its helper carries the teammate's and never the caller's (D-831)", async (t) => {
  const h = await reading(t);
  const sender = lead(h),
    mate = chef(h);
  const grant = (botId: string) =>
    h.runtime.policy.grantCapability({
      account: 'owner',
      botId,
      sink: 'net.read',
      scope: { hosts: [`${botId}.example.com`], methods: ['GET'] },
      dataClass: 'private',
      expiresAt: Date.now() + 600_000,
      createdBy: 'owner',
    });
  const own = grant(mate.id),
    callers = grant(sender.id);
  const chat = await h.runtime.createChat(sender.id);
  const ownPage = `https://${mate.id}.example.com/a`,
    callersPage = `https://${sender.id}.example.com/a`;
  h.script.current = (call) => {
    if (isHelper(call))
      return (
        [
          { tool: ['web_read', { url: ownPage }] as [string, { url: string }] },
          { tool: ['web_read', { url: callersPage }] as [string, { url: string }] },
        ][call.step] ?? { text: 'Stopped.' }
      );
    if (call.id === 'gpt-6-sol' && call.step === 0) {
      h.runtime.store.markLabels(h.runtime.store.latestRun(chat.id)!.rootRunId, {
        integrity: 'untrusted',
        confidentiality: 'private',
        sources: [],
      });
      return { tool: ['message_bot', { bot: 'Chef', message: 'Check.' }] };
    }
    if (call.id === 'gpt-6-astra' && isRequest(call)) {
      if (call.step === 0) return { tool: ['web_read', { url: ownPage }] };
      if (call.step === 1) return { tool: ['web_read', { url: callersPage }] };
      if (call.step === 2)
        return {
          tool: [
            'helper_run',
            { task: 'Read it', mode: 'inline', model: { provider: 'openai', id: 'gpt-6-sol' } },
          ],
        };
    }
    return undefined;
  };
  assert.equal((await h.send('owner', chat.id, 'go')).status, 'done');
  const asTeammate = await toolResults(h, childOf(h, chat.id, mate.id).id);
  const asHelper = await toolResults(h, helperChat(h));
  assert.deepEqual(h.fetched, [ownPage, ownPage], 'each child read only its own granted host');
  assert.match(text(asTeammate[0]), /Page/);
  assert.match(text(asTeammate[1]), /needs_owner_approval/);
  assert.match(text(asHelper[0]), /Page/);
  assert.match(text(asHelper[1]), /"status":"blocked"/);
  const authority = stored(h, childOf(h, chat.id, mate.id).id);
  assert.ok(authority);
  assert.ok(authority.grants.includes(own.id), 'the teammate keeps its own grant');
  assert.equal(authority.grants.includes(callers.id), false, "the caller's grant does not travel");
  assert.equal(authority.computer, 'own');
  const helper = JSON.parse(helperRow(h)!.authorityJson ?? 'null');
  assert.ok(helper, "the helper's authority is stored");
  assert.deepEqual(
    helper.grants,
    [own.id],
    "the helper carries its asker's own grant, not the caller's",
  );
  assert.equal(helper.computer, null);
});

test("a helper is bounded by its asker: a teammate's helper cannot use what the teammate's caller was denied", async (t) => {
  const h = await household(t);
  const sender = lead(h),
    mate = chef(h);
  deny(h, sender.id, 'datetime');
  const chat = await h.runtime.createChat(sender.id);
  h.script.current = (call) => {
    if (isHelper(call)) {
      if (call.step === 0)
        return {
          tools: [
            ['datetime', {}],
            ['calculate', { expression: '2 + 2' }],
          ],
        };
      if (call.step === 2)
        return { tool: ['helper_report', { status: 'completed', summary: 'Four.' }] };
      return { text: 'Reported.' };
    }
    if (call.id === 'gpt-6-sol' && call.step === 0)
      return { tool: ['message_bot', { bot: 'Chef', message: 'Ask a helper.' }] };
    if (call.id === 'gpt-6-astra' && isRequest(call) && call.step === 0)
      return {
        tool: [
          'helper_run',
          {
            task: 'Tell the time and add two and two',
            mode: 'inline',
            model: { provider: 'openai', id: 'gpt-6-sol' },
          },
        ],
      };
    return undefined;
  };
  assert.equal((await h.send('owner', chat.id, 'go')).status, 'done');
  const teammate = stored(h, childOf(h, chat.id, mate.id).id);
  assert.equal(teammate.kind, 'teammate');
  assert.deepEqual(teammate.principals, [sender.id, mate.id]);
  assert.equal(Object.hasOwn(teammate.tools, 'datetime'), false);
  assert.equal(teammate.tools.calculate, 'allow');
  assert.equal(
    teammate.tools.web_read,
    'per_call',
    'a tool whose target is in its arguments is decided per call',
  );
  const delegated = h.runtime.store.db
    .prepare('SELECT labelsJson, rootRunId FROM delegated_runs WHERE childChatId=?')
    .get(childOf(h, chat.id, mate.id).id) as { labelsJson: string; rootRunId: string };
  assert.deepEqual(JSON.parse(delegated.labelsJson), teammate.labels);
  assert.equal(teammate.rootRunId, delegated.rootRunId);
  assert.ok(
    teammate.expiresAt <=
      h.runtime.store.db.prepare('SELECT deadline FROM runs WHERE id=?').get(delegated.rootRunId)!
        .deadline!,
  );
  const row = helperRow(h)!;
  const authority = JSON.parse(row.authorityJson!);
  assert.equal(authority.kind, 'helper');
  assert.deepEqual(
    authority.principals,
    [sender.id, mate.id],
    'the helper decides as its asker, lineage included',
  );
  assert.equal(Object.hasOwn(authority.tools, 'datetime'), false);
  assert.ok(
    Object.keys(authority.tools).every((name) =>
      Object.hasOwn(stored(h, childOf(h, chat.id, mate.id).id).tools, name),
    ),
    "inside its asker's ceiling",
  );
  assert.deepEqual(JSON.parse(row.toolsJson), Object.keys(authority.tools));
  const [time, sum] = await toolResults(h, helperChat(h));
  assert.equal(time!.isError, true);
  assert.match(text(time), WIDER, text(time));
  assert.equal(sum!.isError, false);
});

test('a child whose stored authority is missing or unreadable is refused every tool', async (t) => {
  const h = await household(t);
  const sender = lead(h),
    mate = chef(h);
  const chat = await h.runtime.createChat(sender.id);
  const db = h.runtime.store.db;
  h.script.current = (call) => {
    if (isHelper(call)) {
      if (call.step === 0) {
        db.prepare("UPDATE helper_runs SET authorityJson='{not json' WHERE status='running'").run();
        return { tool: ['calculate', { expression: '1 + 1' }] };
      }
      if (call.step === 1)
        return { tool: ['helper_report', { status: 'completed', summary: 'Done.' }] };
      return { text: 'Reported.' };
    }
    if (call.id === 'gpt-6-sol' && call.step === 0 && /teammate/.test(call.input))
      return { tool: ['message_bot', { bot: 'Chef', message: 'Add.' }] };
    if (call.id === 'gpt-6-sol' && call.step === 0 && /helper/.test(call.input))
      return {
        tool: [
          'helper_run',
          {
            task: 'Add one and one',
            mode: 'inline',
            model: { provider: 'openai', id: 'gpt-6-sol' },
          },
        ],
      };
    if (call.id === 'gpt-6-astra' && isRequest(call) && call.step === 0) {
      db.prepare('UPDATE delegated_runs SET authorityJson=NULL').run();
      return { tool: ['calculate', { expression: '1 + 1' }] };
    }
    return undefined;
  };
  assert.equal((await h.send('owner', chat.id, 'ask a teammate')).status, 'done');
  const [sum] = await toolResults(h, childOf(h, chat.id, mate.id).id);
  assert.equal(sum!.isError, true);
  assert.match(text(sum), /cannot read the authority/, text(sum));
  assert.equal((await h.send('owner', chat.id, 'ask a helper')).status, 'done');
  const results = await toolResults(h, helperChat(h));
  assert.equal(results[0]!.isError, true);
  assert.match(text(results[0]), /cannot read the authority/, text(results[0]));
  assert.equal(results[1]!.isError, true, 'even the report is refused, so nothing from it is used');
});
