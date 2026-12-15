import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { TestContext } from 'node:test';
import type {
  AssistantMessage,
  JsonObject,
  Message,
  ToolResultMessage,
} from '@earendil-works/pi-ai';
import type { fetch as undiciFetch } from 'undici';

import type { Runtime } from '../../server/runtime/compose.ts';

type Step = [string, JsonObject];

const HOST = 'docs.example.com',
  PAGE = `https://${HOST}/levy`,
  SECOND = `https://${HOST}/forms`;
const OUTSIDE = {
  integrity: 'untrusted',
  confidentiality: 'private',
  sources: [{ kind: 'web', id: 'x', name: 'other.example', url: 'https://other.example/' }],
};
const textOf = (result: { content: { type: string; text?: string }[] }) =>
  result.content.map((part) => part.text ?? '').join('');

async function household(
  t: TestContext,
  {
    askerReads = true,
    helperSteps = [['web_read', { url: PAGE }]],
    between = () => {},
  }: { askerReads?: boolean; helperSteps?: Step[]; between?: (i: number) => void } = {},
) {
  const seen: { asker: ToolResultMessage[]; helper: ToolResultMessage[] } = {
    asker: [],
    helper: [],
  };
  let runtime: Runtime, chatId: string;
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    const messages = context.messages ?? [];
    const last = messages.findLastIndex((x) => x.role === 'user');
    const raw = messages[last]?.content;
    const input =
      typeof raw === 'string'
        ? raw
        : (raw || [])
            .filter((c) => c.type === 'text')
            .map((c) => c.text)
            .join('\n');
    const after = messages
      .slice(last + 1)
      .filter((x: Message): x is ToolResultMessage => x.role === 'toolResult');
    let call: Step | null | undefined = null,
      text = 'Done.';
    if (/You are a helper doing a job/.test(input)) {
      if (after.length) seen.helper.push(after.at(-1)!);
      if (after.length < helperSteps.length) {
        between(after.length);
        call = helperSteps[after.length];
      } else if (after.length === helperSteps.length)
        call = ['helper_report', { status: 'completed', summary: 'Read it.' }];
      else text = 'Reported.';
    } else if (/\bgo\b/.test(input)) {
      if (after.length) seen.asker.push(after.at(-1)!);
      const plan = [
        ...(askerReads ? [['web_read', { url: PAGE }] satisfies Step] : []),
        [
          'helper_run',
          {
            task: 'Read the levy page and summarise it',
            mode: 'inline',
            model: { provider: 'openai', id: 'gpt-4.1' },
          },
        ] satisfies Step,
      ];
      if (after.length === 0)
        runtime.store.markLabels(runtime.store.run(chatId)!.rootRunId, OUTSIDE);
      call = plan[after.length] ?? null;
    }
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: call
        ? [{ type: 'toolCall', id: randomUUID(), name: call[0], arguments: call[1] }]
        : [{ type: 'text', text }],
      stopReason: call ? 'toolUse' : 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  const original = { log: console.log, warn: console.warn, error: console.error };
  for (const name of ['log', 'warn', 'error'] as const) console[name] = () => {};
  const dir = await mkdtemp(join(tmpdir(), 'helper-grants-'));
  runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
    webRead: {
      resolve: async () => [{ address: '93.184.215.14', family: 4 }],
      fetchImpl: (async () =>
        new Response('<html><body><p>The levy rebate needs form C1.</p></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })) as unknown as typeof undiciFetch,
    },
  });
  t.after(async () => {
    Object.assign(console, original);
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'PA' }, 'owner');
  const chat = await runtime.createChat(bot.id);
  chatId = chat.id;
  const grant = (account: string, botId: string, host = HOST) =>
    runtime.policy.grantCapability({
      account,
      botId,
      sink: 'net.read',
      scope: { hosts: [host], methods: ['GET'] },
      dataClass: 'private',
      expiresAt: Date.now() + 3_600_000,
      createdBy: account,
    });
  const go = async () =>
    (
      await runtime.submit(chat.id, 'go', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
  const db = runtime.store.db;
  const row = () =>
    db.prepare('SELECT * FROM helper_runs ORDER BY createdAt DESC, rowid DESC LIMIT 1').get() as {
      childChatId: string;
      authorityJson: string;
      resultJson: string;
      status: string;
      errorCode: string | null;
    };
  const helperCards = () =>
    db.prepare('SELECT * FROM policy_cards WHERE chatId=?').all(row().childChatId);
  const uses = (id: string) =>
    (
      db.prepare('SELECT COUNT(*) AS n FROM egress_audit WHERE capabilityId=?').get(id) as {
        n: number;
      }
    ).n;
  return { runtime, bot, chat, seen, grant, go, row, helperCards, uses };
}
const status = (result: { content: { type: string; text?: string }[] }) =>
  JSON.parse(textOf(result).match(/\{[\s\S]*\}/)![0]).status;

test("a helper reads through its asker's live grant after outside content, as its asker does (D-831)", async (t) => {
  const h = await household(t);
  const cap = h.grant('owner', h.bot.id);
  assert.equal((await h.go()).status, 'done');
  assert.equal(status(h.seen.asker[0]!), 'ok', 'the asker reads through its grant');
  assert.equal(status(h.seen.helper[0]!), 'ok', textOf(h.seen.helper[0]!));
  assert.equal(h.uses(cap.id), 2, 'both reads used the grant');
  assert.deepEqual(h.helperCards(), [], 'no card in the hidden helper chat');
  assert.deepEqual(JSON.parse(h.row().authorityJson).grants, [cap.id]);
  assert.equal(h.row().status, 'completed');
});

test('a grant revoked while the helper works stops at its next call', async (t) => {
  let cap: { id: string };
  const h = await household(t, {
    askerReads: false,
    helperSteps: [
      ['web_read', { url: PAGE }],
      ['web_read', { url: SECOND }],
    ],
    between: (i) => {
      if (i === 1) h.runtime.policy.revokeCapability({ id: cap.id, account: 'owner' });
    },
  });
  cap = h.grant('owner', h.bot.id);
  assert.equal((await h.go()).status, 'done');
  assert.equal(status(h.seen.helper[0]!), 'ok', textOf(h.seen.helper[0]!));
  assert.notEqual(status(h.seen.helper[1]!), 'ok', textOf(h.seen.helper[1]!));
  assert.equal(h.uses(cap.id), 1, 'the revoked grant was used once, before it was revoked');
  assert.deepEqual(h.helperCards(), []);
});

test('a grant of another bot or another account is never used by a helper', async (t) => {
  const h = await household(t, { askerReads: false });
  const other = h.runtime.createBot({ name: 'Chef' }, 'owner');
  const theirs = h.grant('owner', other.id),
    elsewhere = h.grant('account:b-account', '*');
  assert.equal((await h.go()).status, 'done');
  assert.notEqual(status(h.seen.helper[0]!), 'ok', textOf(h.seen.helper[0]!));
  assert.equal(h.uses(theirs.id) + h.uses(elsewhere.id), 0);
  assert.deepEqual(JSON.parse(h.row().authorityJson).grants, []);
  assert.deepEqual(h.helperCards(), []);
  assert.equal(h.row().status, 'blocked');
});

test('a helper call that would ask ends the helper blocked/needs_person, with no card in its chat (D-418)', async (t) => {
  const h = await household(t, {
    askerReads: false,
    helperSteps: [
      ['web_read', { url: PAGE }],
      ['calculate', { expression: '1 + 1' }],
    ],
  });
  assert.equal((await h.go()).status, 'done');
  const told = textOf(h.seen.helper[0]!);
  assert.equal(status(h.seen.helper[0]!), 'blocked', told);
  assert.doesNotMatch(told, /person sees/i, 'the helper is not told a person sees a card');
  assert.equal(h.seen.helper[1]!.isError, true, 'an ended helper is refused further tools');
  assert.deepEqual(h.helperCards(), [], 'no card in the hidden helper chat');
  const row = h.row();
  assert.equal(row.status, 'blocked');
  assert.equal(row.errorCode, 'needs_person');
  const envelope = JSON.parse(row.resultJson);
  assert.equal(envelope.status, 'blocked');
  assert.equal(envelope.reason, 'needs_person');
  assert.match(envelope.summary, new RegExp(HOST));
  const asked = textOf(h.seen.asker.at(-1)!);
  assert.match(asked, /"status":"blocked"/, 'the asker gets the blocked envelope');
  assert.match(asked, /needs_person/);
});
