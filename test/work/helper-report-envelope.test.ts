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
import { household } from '../support/message-actions-fixture.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject, Tool, ToolCall } from '@earendil-works/pi-ai';

type Report = JsonObject;
type Seen = { parent: string[]; offered: Tool[] | null; attempts: unknown[] };
type Schema = {
  type?: unknown;
  properties?: Record<string, Schema>;
  items?: Schema;
  [keyword: string]: unknown;
};
type ParametersSchema = Schema & { properties: Record<string, Schema> };
type Asked = Awaited<ReturnType<typeof asked>>;

const CITED = { text: 'The deadline is 12 December.', citation: 'https://gov.example/levy' };
const VALID = {
  status: 'completed',
  summary: 'The levy rebate closes on 12 December.',
  findings: [CITED],
  limitations: ['Only the first 40 pages were read.'],
  artifacts: [],
  proposals: [
    {
      kind: 'knowledge',
      change: 'The rebate closes on 12 December.',
      source: 'https://gov.example/levy',
    },
  ],
  nextAction: 'Ask the council for form C1.',
};

function scripted(reports: Report[]) {
  const models = createModels();
  models.setProvider(openaiProvider());
  const seen: Seen = { parent: [], offered: null, attempts: [] };
  models.streamSimple = (model, context) => {
    const messages = context.messages ?? [];
    const text = JSON.stringify(messages);
    const helper = /You are a helper doing a job/.test(text);
    seen.offered ??= [
      ...(context.tools ?? []),
      ...messages.flatMap((message) => (message as { toolsAdded?: Tool[] }).toolsAdded ?? []),
    ];
    const results = (name: string) =>
      messages.filter((message) => message.role === 'toolResult' && message.toolName === name);
    let call: [string, ToolCall['arguments']] | null = null;
    if (helper) {
      const next = reports[results('helper_report').length];
      if (next !== undefined) call = ['helper_report', next];
    } else if (!results('helper_run').length)
      call = [
        'helper_run',
        {
          task: 'Read the levy guidance',
          mode: 'inline',
          model: { provider: 'openai', id: 'gpt-4.1' },
        },
      ];
    else seen.parent.push(JSON.stringify(results('helper_run').at(-1)!.content));
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: call
        ? [{ type: 'toolCall', id: randomUUID(), name: call[0], arguments: call[1] }]
        : [{ type: 'text', text: 'Done.' }],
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
  return { models, seen };
}

async function asked(t: TestContext, ...reports: Report[]) {
  const dir = await mkdtemp(join(tmpdir(), 'helper-envelope-'));
  const { models, seen } = scripted(reports);
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'PA', instructions: 'Personal assistant.' }, 'owner');
  const chat = await runtime.createChat(bot.id, 'Desk');
  runtime.store.setThread(chat.id, bot.id, 'desk', 'account:owner');
  const settled = await (
    await runtime.submit(chat.id, 'read the guidance for me', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  assert.equal(settled.status, 'done');
  const raw = seen.parent.at(-1) ?? '';
  const fence = JSON.parse(raw)[0].text;
  const body = fence.slice(fence.indexOf('>\n') + 2, fence.indexOf('\n</tool_result>'));
  const db = runtime.store.db;
  const child = (
    db.prepare("SELECT chatId FROM threads WHERE kind='helper'").get() as { chatId: string }
  ).chatId;
  const attempts = (await runtime.monitor(child)).entries
    .flatMap((entry) => entry.model ?? [])
    .filter((message) => message.role === 'toolResult' && message.toolName === 'helper_report');
  return {
    runtime,
    bot,
    chat,
    db,
    child,
    fence,
    attempts,
    offered: seen.offered,
    received: JSON.parse(body),
    run: () =>
      db.prepare('SELECT * FROM helper_runs WHERE childChatId=?').get(child) as
        | {
            id: string;
            status: string;
            resultJson: string;
            rootRunId: string;
            artifactIdsJson: string;
            errorCode: string | null;
          }
        | undefined,
    fold: () =>
      db.prepare('SELECT * FROM helper_reports WHERE chatId=?').get(child) as { summary: string },
  };
}

const reportFile = (h: Asked) =>
  h.db.prepare("SELECT * FROM artifacts WHERE jobId LIKE 'helper-report:%'").get() as
    | { id: string; data: Uint8Array }
    | undefined;

test(
  'the asking bot receives one typed report, fenced as untrusted data',
  { timeout: 60000 },
  async (t) => {
    const h = await asked(t, VALID);
    assert.match(h.fence, /^<tool_result [^>]*trust="untrusted">/);
    const { notice: _notice, helperRunId, model, trail: _trail, ...envelope } = h.received;
    assert.deepEqual(envelope, VALID);
    assert.equal(helperRunId, h.run()!.id, 'the report names its helper row');
    assert.equal(model, 'Scripted', 'the report names the model the helper ran on');
    assert.equal(h.run()!.status, 'completed');
    assert.deepEqual(JSON.parse(h.run()!.resultJson), VALID);
    assert.equal(h.run()!.rootRunId, h.runtime.store.latestRun(h.chat.id)!.rootRunId);
    const entry = h.db
      .prepare("SELECT payloadJson FROM journal_entries WHERE chatId=? AND kind='helper_result'")
      .get(h.chat.id) as { payloadJson: string };
    assert.deepEqual(JSON.parse(entry.payloadJson).findings, [CITED]);
  },
);

test(
  'a report too large for the envelope keeps what fits and stores the whole report as an artifact',
  { timeout: 60000 },
  async (t) => {
    const canary = 'ZQLATEFINDING';
    const findings = Array.from({ length: 30 }, (_, i) => ({
      text: `${i === 29 ? canary : 'Finding'} ${i} ${'x'.repeat(900)}`,
      citation: `https://gov.example/${i}`,
    }));
    const big = { ...VALID, summary: 's'.repeat(5000), findings };
    const h = await asked(t, big);
    const { notice, ...envelope } = h.received;
    assert.equal(envelope.status, 'completed');
    assert.equal(envelope.reason, 'truncated');
    assert.ok(
      JSON.stringify(envelope).length <= 8000,
      'the envelope as a whole is at most 8,000 characters',
    );
    assert.ok(envelope.summary.length > 0 && envelope.summary.length <= 4000);
    assert.ok(envelope.findings.length < findings.length);
    assert.ok(
      envelope.findings.every((finding: { text: string }) =>
        findings.some((whole) => whole.text === finding.text),
      ),
      'a finding is kept whole or left out',
    );
    assert.equal(JSON.stringify(envelope).includes(canary), false);

    const file = reportFile(h)!;
    assert.deepEqual(
      envelope.artifacts.map((artifact: { artifactId: string }) => artifact.artifactId),
      [file.id],
    );
    assert.deepEqual(
      JSON.parse(Buffer.from(file.data).toString('utf8')),
      big,
      'the artifact holds the full report',
    );
    assert.match(notice, new RegExp(file.id));
    assert.deepEqual(JSON.parse(h.run()!.artifactIdsJson), [file.id]);
    assert.equal(h.run()!.errorCode, 'truncated');
    assert.deepEqual(
      h.runtime.execution.botArtifacts(h.bot.id),
      [],
      'nobody saved it, so it is not in the Library',
    );
  },
);

test(
  'a report that names an artifact it never made fails as a schema error and none of it is used',
  { timeout: 60000 },
  async (t) => {
    const report = {
      ...VALID,
      summary: 'ZQCANARY looks fine',
      artifacts: [{ artifactId: 'someone-elses', name: 'a.pdf', description: 'A file' }],
    };
    const h = await asked(t, report);
    assert.equal(h.received.status, 'failed');
    assert.equal(h.received.reason, 'schema');
    assert.equal(h.fence.includes('ZQCANARY'), false, 'no partial use');
    assert.equal(h.run()!.status, 'failed');
    assert.equal(h.run()!.errorCode, 'schema');
    assert.deepEqual(
      JSON.parse(h.fold().summary),
      report,
      'the raw output is kept as the fold record',
    );
    assert.equal(reportFile(h), undefined);
  },
);

test(
  'a helper refused for a wrong type can correct its report, and its first accepted report stands',
  { timeout: 60000 },
  async (t) => {
    const h = await asked(t, { ...VALID, summary: 42 }, VALID, {
      ...VALID,
      summary: 'A later report.',
    });
    assert.deepEqual(
      h.attempts.map((attempt) => attempt.isError === true),
      [true, false, false],
    );
    assert.deepEqual(JSON.parse(h.run()!.resultJson), VALID, 'the first accepted report stands');
    assert.equal(h.fold().summary, VALID.summary, 'in every record of it');
    const {
      notice: _notice,
      helperRunId: _helperRunId,
      model: _model,
      trail: _trail,
      ...envelope
    } = h.received;
    assert.deepEqual(envelope, VALID);
  },
);

test(
  'every property of the helper_report schema names a JSON type, on an ordinary turn',
  { timeout: 60000 },
  async (t) => {
    const h = await asked(t, VALID);
    const offered = h.offered!.find((tool) => tool.name === 'helper_report');
    assert.ok(offered, 'an ordinary bot turn is offered helper_report');
    const walk = (schema: Schema, path: string) => {
      assert.equal(typeof schema.type, 'string', `${path} has one JSON type`);
      for (const keyword of [
        'anyOf',
        'oneOf',
        'allOf',
        'enum',
        'const',
        'maxLength',
        'minLength',
        'maxItems',
        'minItems',
      ])
        assert.equal(schema[keyword], undefined, `${path} has no ${keyword}`);
      for (const [name, property] of Object.entries(schema.properties ?? {}))
        walk(property, `${path}.${name}`);
      if (schema.type === 'array') {
        assert.ok(schema.items, `${path} says what it holds`);
        walk(schema.items, `${path}[]`);
      }
    };
    walk(offered.parameters as ParametersSchema, 'helper_report');
    assert.deepEqual(Object.keys((offered.parameters as ParametersSchema).properties).sort(), [
      'artifacts',
      'findings',
      'limitations',
      'nextAction',
      'proposals',
      'status',
      'summary',
    ]);
  },
);

const oversized = { ...VALID, summary: 'ZQCANARY'.repeat(1000) };

test('clearing the conversation removes the stored report', { timeout: 60000 }, async (t) => {
  const h = await asked(t, oversized);
  assert.ok(reportFile(h));
  const { clearRows } = await import('../../server/conversation/conversation-clear.ts');
  clearRows(h.db, { rootId: h.chat.id });
  assert.equal(reportFile(h), undefined);
  assert.equal(h.run(), undefined);
});

test('deleting the bot removes the stored report', { timeout: 60000 }, async (t) => {
  const h = await asked(t, oversized);
  assert.ok(reportFile(h));
  await h.runtime.deleteBot({ botId: h.bot.id, confirmName: 'PA', account: 'owner' });
  assert.equal(reportFile(h), undefined);
  assert.equal(h.run(), undefined);
});

test(
  'the stored report opens for someone in the conversation and for nobody else',
  { timeout: 60000 },
  async (t) => {
    const h = await household(t);
    const bot = h.runtime.createBot(
      { name: 'Reader', provider: 'openai', model: 'gpt-6-luna' },
      'owner',
    );
    const desk = await h.runtime.createChat(bot.id, 'Notes', null, 'owner');
    const child = await h.runtime.createChat(bot.id, 'Helper: read', null, 'owner');
    h.runtime.store.setThread(child.id, bot.id, 'helper', 'account:owner');
    h.runtime.helpers.open({
      childChatId: child.id,
      deskChatId: desk.id,
      parentRunId: 'run-1',
      rootRunId: 'run-1',
      goal: 'Read',
      requester: 'owner',
    });
    const report = { ...VALID, summary: '"'.repeat(5000) };
    h.runtime.helpers.report(child.id, { runId: 'run-2', account: 'owner' }, report);
    assert.ok(
      JSON.stringify(h.runtime.helpers.forChat(child.id)).length <= 8000,
      'a summary that doubles when escaped still fits the envelope',
    );
    const [file] = h.runtime.helpers.forChat(child.id)!.artifacts;
    const open = (account: string) =>
      fetch(`${h.url}/api/v1/resources/artifact%3A${file!.artifactId}/content`, {
        headers: { 'x-test-account': account },
      });
    const mine = await open('bk');
    assert.equal(mine.status, 200);
    assert.deepEqual(JSON.parse(await mine.text()), report);
    assert.equal((await open('b-account')).status, 404);
  },
);
