import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { once } from 'node:events';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/index.ts';
import type { TestContext } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { AssistantMessage, Context } from '@earendil-works/pi-ai';
import type { MutableModels } from '@earendil-works/pi-ai/models';
import type { NativeAdmission } from '../../server/conversation/index.ts';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
type Hold = (finish: () => void) => void;
type CrashIdentity = { chatId: string; requestId: string; operationId: string };
type RunRow = { id: string; chatId: string; rootRunId: string; requestId: string };

const choices = [{ provider: 'openai', id: 'gpt-4.1', name: 'Synthetic S3' }];
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
function modelsOf(observe: (input: Context, options?: unknown) => unknown, hold?: Hold) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, input, options) => {
    observe(input, options);
    const stream = createAssistantMessageEventStream();
    const message = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Recovered synthetic S3 output.' }],
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    } satisfies AssistantMessage;
    const finish = () => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    };
    if (hold) hold(finish);
    else queueMicrotask(finish);
    return stream;
  };
  return models;
}
const options = (models: MutableModels) =>
  ({
    models,
    modelChoices: choices,
  }) as unknown as Parameters<typeof createRuntime>[1];
const cleanups = new Map<string, (() => unknown)[]>();
async function ownedDirectory(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-rs-s3-'));
  const cleanup: (() => unknown)[] = [];
  cleanups.set(directory, cleanup);
  t.after(async () => {
    try {
      for (const close of cleanup.reverse()) await close();
    } finally {
      cleanups.delete(directory);
      await rm(directory, { recursive: true, force: true });
    }
  });
  return directory;
}
async function fixture(t: TestContext, hold?: Hold) {
  const directory = await ownedDirectory(t),
    calls: unknown[][] = [];
  const runtime = await createRuntime(
    directory,
    options(modelsOf((...args) => calls.push(args), hold)),
  );
  cleanups.get(directory)!.push(() => runtime.close());
  const bot = runtime.createBot({ name: 'S3' }),
    chat = await runtime.createChat(bot.id);
  return { runtime, directory, calls, bot, chat };
}
async function waitFor(predicate: () => unknown, description: string) {
  const deadline = Date.now() + 5000;
  while (!(await predicate())) {
    assert.ok(Date.now() < deadline, description);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function crashFixture(directory: string, boundary: string) {
  const source = `
    import { createModels } from ${JSON.stringify(import.meta.resolve('@earendil-works/pi-ai/models'))};
    import { openaiProvider } from ${JSON.stringify(import.meta.resolve('@earendil-works/pi-ai/providers/openai'))};
    import { appendFileSync } from 'node:fs';
    import { randomUUID, createHash } from 'node:crypto';
    import { createRuntime } from ${JSON.stringify(new URL('../../server/runtime/compose.ts', import.meta.url).href)};
    const directory=${JSON.stringify(directory)}, boundary=${JSON.stringify(boundary)};
    const models=createModels(); models.setProvider(openaiProvider());
    let identity;
    models.streamSimple=(model)=>{
      appendFileSync(directory+'/effects','external effect\\n'); process.stdout.write(JSON.stringify(identity)); process.exit(0);
    };
    const runtime=await createRuntime(directory,{models,modelChoices:${JSON.stringify(choices)}});
    const bot=runtime.createBot({name:'S3 crash'}),chat=await runtime.createChat(bot.id);
    identity={chatId:chat.id,requestId:boundary==='mapped-v1-native'?randomUUID():'s3-crash',operationId:randomUUID()};
    if(boundary==='local-commit'){
      const exec=runtime.store.db.exec.bind(runtime.store.db);
      runtime.store.db.exec=sql=>{const result=exec(sql); if(sql==='COMMIT'&&runtime.store.db.prepare('SELECT 1 FROM input_receipts WHERE chatId=?').get(chat.id)){process.stdout.write(JSON.stringify(identity));process.exit(0);} return result;};
    }
    const onAdmitted=boundary==='mapped-v1-native'?native=>{
      if(native.requester!=='owner')throw new Error('Unexpected fixture requester');
      runtime.chatOperationReferences.bind({account:'owner',operationId:identity.operationId,chatId:chat.id,payloadHash:createHash('sha256').update('Synthetic crash input').digest('hex'),nativeRequestId:identity.requestId,ownerKind:'run',ownerId:native.runId,createdAt:Date.now()});
    }:null;
    await runtime.submit(chat.id,'Synthetic crash input',identity.requestId,null,{source:'owner',words:'person',onAdmitted});
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '',
    stderr = '';
  child.stdout.on('data', (bytes) => {
    stdout += bytes;
  });
  child.stderr.on('data', (bytes) => {
    stderr += bytes;
  });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, stderr);
  assert.ok(stdout.trim(), `Crash boundary was not reached: ${stderr}`);
  return JSON.parse(stdout) as CrashIdentity;
}

test(
  'S3 concurrent identical raw input returns one native input; changed content conflicts',
  { timeout: 15000 },
  async (t) => {
    const f = await fixture(t),
      input = 'One synthetic input';
    const [a, b] = await Promise.all([
      f.runtime.submit(f.chat.id, input, 's3-same', null, { source: 'owner', words: 'person' }),
      f.runtime.submit(f.chat.id, input, 's3-same', null, { source: 'owner', words: 'person' }),
    ]);
    assert.equal(a.id, b.id);
    await a.wait(context);
    await assert.rejects(
      f.runtime.submit(f.chat.id, 'Changed input', 's3-same', null, {
        source: 'owner',
        words: 'person',
      }),
      /changed.*text/,
    );
    assert.equal(
      f.runtime.store.db.prepare('SELECT count(*) n FROM runs WHERE chatId=?').get(f.chat.id)!.n,
      1,
    );
    assert.equal(
      f.runtime.store.db
        .prepare('SELECT count(*) n FROM input_receipts WHERE chatId=?')
        .get(f.chat.id)!.n,
      1,
    );
    assert.equal(f.calls.length, 1);
  },
);

test(
  'S3 losing the HTTP observer after admission does not Stop accepted work',
  { timeout: 30000 },
  async (t) => {
    const providerEntered = deferred(),
      providerRelease = deferred(),
      admitted = deferred(),
      responseRelease = deferred();
    const f = await fixture(t, (finish) => {
      providerEntered.resolve();
      void providerRelease.promise.then(finish);
    });
    const submit = f.runtime.submit.bind(f.runtime);
    let original: Awaited<ReturnType<typeof submit>> | undefined;
    f.runtime.submit = async (...args) => {
      original = await submit(...args);
      admitted.resolve();
      await responseRelease.promise;
      return original;
    };
    const server = createHttpServer(f.runtime, { token: 's3-local-fixture' });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanups.get(f.directory)!.push(async () => {
      providerRelease.resolve();
      responseRelease.resolve();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });
    const controller = new AbortController();
    const request = fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/chats/${f.chat.id}/messages`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer s3-local-fixture', 'Content-Type': 'application/json' },
        body: JSON.stringify({ operationId: randomUUID(), text: 'Keep working after disconnect' }),
        signal: controller.signal,
      },
    );
    const lost = assert.rejects(request, { name: 'AbortError' });
    await admitted.promise;
    await providerEntered.promise;
    controller.abort();
    await lost;
    providerRelease.resolve();
    responseRelease.resolve();
    await original!.wait(context);
    assert.equal(f.calls.length, 1);
    assert.match(
      JSON.stringify(await f.runtime.monitor(f.chat.id)),
      /Recovered synthetic S3 output/,
    );
    assert.equal(f.runtime.store.latestRun(f.chat.id)!.status, 'completed');
  },
);

test(
  'S3 crash after local admission and before Pi leaves interrupted input without dispatch',
  { timeout: 15000 },
  async (t) => {
    const directory = await ownedDirectory(t),
      identity = await crashFixture(directory, 'local-commit'),
      calls: Context[] = [];
    const runtime = await createRuntime(directory, options(modelsOf((input) => calls.push(input))));
    cleanups.get(directory)!.push(() => runtime.close());
    assert.equal(runtime.store.latestRun(identity.chatId)!.status, 'interrupted');
    assert.equal(calls.length, 0);
    assert.equal(
      runtime.store.db
        .prepare('SELECT count(*) n FROM input_receipts WHERE chatId=?')
        .get(identity.chatId)!.n,
      1,
    );
    t.diagnostic(
      'Local run/receipt exists, Pi has no accepted input: interrupted, not permission to submit again.',
    );
  },
);

async function restartedRequest(t: TestContext, boundary: string) {
  const directory = await ownedDirectory(t),
    identity = await crashFixture(directory, boundary),
    calls: string[] = [];
  const runtime = await createRuntime(
    directory,
    options(
      modelsOf((input) => {
        calls.push(JSON.stringify(input.messages.at(-1)!.content));
        appendFileSync(join(directory, 'effects'), 'external effect\n');
      }),
    ),
  );
  cleanups.get(directory)!.push(() => runtime.close());
  await waitFor(
    () =>
      runtime.store.db
        .prepare(
          "SELECT 1 FROM runs WHERE chatId=? AND requestId LIKE 'slice-%' AND status='completed'",
        )
        .get(identity.chatId),
    'the request continues in a completed slice',
  );
  const [cut, slice, ...rest] = runtime.store.db
    .prepare('SELECT * FROM runs WHERE chatId=? ORDER BY created,rowid')
    .all(identity.chatId) as [RunRow, RunRow, ...RunRow[]];
  assert.equal(rest.length, 0);
  assert.equal(slice.rootRunId, cut.id, 'the new slice runs under the same root');
  assert.equal(
    runtime.requestDispatches.hasUncertainty(cut.id),
    true,
    'the cut call is recorded as uncertain',
  );
  assert.equal(calls.length, 1, 'only the new slice called the model');
  assert.match(calls[0]!, /Botroom slice 2/);
  assert.equal(
    (await readFile(join(directory, 'effects'), 'utf8')).trim().split('\n').length,
    2,
    'the original effect and the new slice; no replay',
  );
  return { runtime, identity, cut };
}

test(
  "S3 a person's request cut at the provider call is not sent again after a restart; it continues in a new slice (D-743)",
  { timeout: 15000 },
  async (t) => {
    const { runtime, cut } = await restartedRequest(t, 'external-effect');
    assert.equal(cut.requestId, 's3-crash');
    t.diagnostic(
      `Cut run ${runtime.store.latestRun(cut.chatId)!.status}; one new slice call, no replay.`,
    );
  },
);

function bindNative(
  runtime: Runtime,
  chatId: string,
  operationId: string,
  nativeRequestId: string,
  text: string,
) {
  return (native: NativeAdmission) => {
    assert.equal(native.chatId, chatId);
    assert.equal(
      native.requestId,
      native.kind === 'dream' ? `owner:${nativeRequestId}` : nativeRequestId,
    );
    if (native.kind === 'run') {
      assert.equal(native.requester, 'owner');
      assert.equal(native.runId, native.rootRunId);
    }
    runtime.chatOperationReferences.bind({
      account: 'owner',
      operationId,
      chatId,
      payloadHash: createHash('sha256').update(text).digest('hex'),
      nativeRequestId,
      ownerKind: native.kind,
      ownerId: native.kind === 'run' ? native.runId : native.jobId,
      createdAt: Date.now(),
    });
  };
}

test(
  'native callback failure/thenable rolls back run, input receipt and v1 binding before provider dispatch',
  { timeout: 15000 },
  async (t) => {
    const f = await fixture(t),
      operationId = randomUUID(),
      requestId = randomUUID();
    const bind = bindNative(f.runtime, f.chat.id, operationId, requestId, 'Atomic input');
    for (const invalid of [
      () => {
        throw new Error('Synthetic binding failure');
      },
      () => Promise.resolve(),
      () => 1,
      () => ({ then() {} }),
    ]) {
      await assert.rejects(
        f.runtime.submit(f.chat.id, 'Atomic input', requestId, null, {
          source: 'owner',
          words: 'person',
          onAdmitted: (native) => {
            bind(native);
            return invalid();
          },
        }),
        /binding failure|synchronous/,
      );
      assert.equal(f.runtime.chatOperationReferences.find('owner', operationId), null);
      assert.equal(f.runtime.chatOperationReferences.hasIdentity('owner', operationId), false);
      for (const table of ['runs', 'input_receipts'])
        assert.equal(
          f.runtime.store.db
            .prepare(`SELECT count(*) n FROM ${table} WHERE chatId=?`)
            .get(f.chat.id)!.n,
          0,
        );
      assert.equal(f.calls.length, 0);
    }
  },
);

test(
  'coalesced native callers use the persisted canonical binding, not callback function identity',
  { timeout: 15000 },
  async (t) => {
    const f = await fixture(t),
      operationId = randomUUID(),
      requestId = randomUUID(),
      text = 'Coalesced atomic input';
    let first = 0,
      second = 0;
    const bind = bindNative(f.runtime, f.chat.id, operationId, requestId, text);
    const [a, b] = await Promise.all([
      f.runtime.submit(f.chat.id, text, requestId, null, {
        source: 'owner',
        words: 'person',
        onAdmitted: (native) => {
          first++;
          bind(native);
        },
      }),
      f.runtime.submit(f.chat.id, text, requestId, null, {
        source: 'owner',
        words: 'person',
        onAdmitted: () => {
          second++;
        },
      }),
    ]);
    assert.equal(a.id, b.id);
    await a.wait(context);
    assert.equal(first, 1);
    assert.equal(second, 0, 'a coalesced caller must not assume notification');
    const prior = f.runtime.chatOperationReferences.find('owner', operationId)!,
      run = f.runtime.store.latestRun(f.chat.id)!;
    assert.equal(prior.ownerId, run.id);
    assert.equal(f.calls.length, 1);
    const forged = bindNative(f.runtime, f.chat.id, operationId, requestId, 'Changed fingerprint');
    await assert.rejects(
      f.runtime.submit(f.chat.id, text, requestId, null, {
        source: 'owner',
        words: 'person',
        onAdmitted: forged,
      }),
      /different input/,
    );
    assert.deepEqual(f.runtime.chatOperationReferences.find('owner', operationId), prior);
    assert.equal(f.runtime.store.latestRun(f.chat.id)!.rootRunId, run.rootRunId);
    assert.equal(f.runtime.store.latestRun(f.chat.id)!.deadline, run.deadline);
    assert.equal(f.calls.length, 1);
  },
);

test(
  'actual mapped native admission is guarded before Harness recovery; no second provider dispatch',
  { timeout: 15000 },
  async (t) => {
    const { runtime, identity, cut } = await restartedRequest(t, 'mapped-v1-native');
    const reference = runtime.chatOperationReferences.find('owner', identity.operationId)!;
    assert.equal(reference.nativeRequestId, identity.requestId);
    assert.equal(reference.ownerId, cut.id);
  },
);

test(
  'mapped transport loss cannot escape uncertainty by advancing the native retry attempt',
  { timeout: 20000 },
  async (t) => {
    const directory = await ownedDirectory(t),
      models = modelsOf(() => {}),
      success = models.streamSimple.bind(models);
    let calls = 0;
    models.streamSimple = (model, ...args) => {
      calls++;
      if (calls !== 1) return success(model, ...args);
      const message = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [],
        stopReason: 'error',
        errorMessage: 'Connection lost after request dispatch',
        timestamp: Date.now(),
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      } satisfies AssistantMessage;
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => {
        stream.push({ type: 'error', reason: 'error', error: message });
        stream.end(message);
      });
      return stream;
    };
    const runtime = await createRuntime(directory, options(models));
    cleanups.get(directory)!.push(() => runtime.close());
    const bot = runtime.createBot({ name: 'S3 retry fixture' }),
      chat = await runtime.createChat(bot.id),
      operationId = randomUUID(),
      requestId = randomUUID();
    const input = await runtime.submit(
      chat.id,
      'Synthetic ambiguous transport result.',
      requestId,
      null,
      {
        source: 'owner',
        words: 'person',
        onAdmitted: bindNative(
          runtime,
          chat.id,
          operationId,
          requestId,
          'Synthetic ambiguous transport result.',
        ),
      },
    );
    await input.wait(context);
    const claims = runtime.store.db
      .prepare('SELECT requestKey,uncertainAt FROM operation_request_dispatches')
      .all() as { requestKey: string; uncertainAt: number | null }[];
    t.diagnostic(
      `Dispatches ${calls}; persisted attempts ${claims.map((row) => JSON.parse(row.requestKey)[5]).join(',')}; uncertainty ${runtime.requestDispatches.hasUncertainty(runtime.store.latestRun(chat.id)!.id)}.`,
    );
    assert.equal(
      calls,
      1,
      'an ambiguous response is not permission to dispatch the same logical request again',
    );
    assert.equal(
      runtime.requestDispatches.hasUncertainty(runtime.store.latestRun(chat.id)!.id),
      true,
    );
  },
);

test(
  'mapped successful tool rounds retain separate native generation tasks and both authorized requests',
  { timeout: 20000 },
  async (t) => {
    const directory = await ownedDirectory(t),
      models = modelsOf(() => {}),
      success = models.streamSimple.bind(models);
    let calls = 0;
    models.streamSimple = (model, ...args) => {
      calls++;
      if (calls !== 1) return success(model, ...args);
      const message = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [
          {
            type: 'toolCall',
            id: 's3-calculation',
            name: 'calculate',
            arguments: { expression: '1+1' },
          },
        ],
        stopReason: 'toolUse',
        timestamp: Date.now(),
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      } satisfies AssistantMessage;
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => {
        stream.push({ type: 'start', partial: message });
        stream.push({ type: 'done', reason: 'toolUse', message });
        stream.end(message);
      });
      return stream;
    };
    const runtime = await createRuntime(directory, options(models));
    cleanups.get(directory)!.push(() => runtime.close());
    const bot = runtime.createBot({ name: 'S3 tool rounds' }),
      chat = await runtime.createChat(bot.id),
      operationId = randomUUID(),
      requestId = randomUUID();
    const input = await runtime.submit(chat.id, 'A safe synthetic calculation.', requestId, null, {
      source: 'owner',
      words: 'person',
      onAdmitted: bindNative(
        runtime,
        chat.id,
        operationId,
        requestId,
        'A safe synthetic calculation.',
      ),
    });
    await input.wait(context);
    const claims = runtime.store.db
      .prepare('SELECT requestKey FROM operation_request_dispatches')
      .all() as { requestKey: string }[];
    assert.equal(calls, 2);
    assert.equal(claims.length, 2);
    assert.notEqual(JSON.parse(claims[0]!.requestKey)[2], JSON.parse(claims[1]!.requestKey)[2]);
    assert.equal(runtime.store.latestRun(chat.id)!.status, 'completed');
  },
);

test(
  'mapped context overflow compacts and continues once instead of replaying the same task',
  { timeout: 60000 },
  async (t) => {
    const directory = await ownedDirectory(t),
      sentinel = 'MAPPED_OVERFLOW_INPUT';
    let overflowed = false,
      summaries = 0,
      dispatches = 0;
    const models = createModels();
    models.setProvider(openaiProvider());
    models.streamSimple = (model, input) => {
      dispatches++;
      const first = input.messages[0],
        summarising =
          typeof first?.content === 'string' &&
          first.content.includes('context summarization assistant');
      if (summarising) summaries++;
      const usage = {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      };
      const stream = createAssistantMessageEventStream();
      if (summarising) {
        const message = {
          role: 'assistant',
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [
            {
              type: 'text',
              text: '## Goal\nEarlier long work.\n## Key Decisions\nNone.\n## Next Steps\nAnswer the request.',
            },
          ],
          stopReason: 'stop',
          timestamp: Date.now(),
          usage,
        } satisfies AssistantMessage;
        queueMicrotask(() => {
          stream.push({ type: 'start', partial: message });
          stream.push({ type: 'done', reason: 'stop', message });
          stream.end(message);
        });
        return stream;
      }
      if (!overflowed && JSON.stringify(input.messages).includes(sentinel)) {
        overflowed = true;
        const message = {
          role: 'assistant',
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [],
          stopReason: 'error',
          errorMessage: 'prompt exceeds the context window of this model',
          timestamp: Date.now(),
          usage,
        } satisfies AssistantMessage;
        queueMicrotask(() => {
          stream.push({ type: 'error', reason: 'error', error: message });
          stream.end(message);
        });
        return stream;
      }
      const message = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [{ type: 'text', text: 'Answer after the native compaction.' }],
        stopReason: 'stop',
        timestamp: Date.now(),
        usage,
      } satisfies AssistantMessage;
      queueMicrotask(() => {
        stream.push({ type: 'start', partial: message });
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      });
      return stream;
    };
    const runtime = await createRuntime(directory, options(models));
    cleanups.get(directory)!.push(() => runtime.close());
    const bot = runtime.createBot({ name: 'S3 compaction fixture' }),
      chat = await runtime.createChat(bot.id);
    for (let index = 0; index < 5; index++) {
      await (
        await runtime.submit(
          chat.id,
          `Earlier long work ${index + 1}. ${'detail '.repeat(4000)}`,
          `compaction-seed-${index + 1}`,
          null,
          { source: 'owner', words: 'person' },
        )
      ).wait(context);
    }
    const operationId = randomUUID(),
      requestId = randomUUID();
    const input = await runtime.submit(chat.id, sentinel, requestId, null, {
      source: 'owner',
      words: 'person',
      onAdmitted: bindNative(runtime, chat.id, operationId, requestId, sentinel),
    });
    await input.wait(context);
    const run = runtime.store.latestRun(chat.id)!,
      claims = runtime.store.db
        .prepare(
          'SELECT requestKey,uncertainAt FROM operation_request_dispatches WHERE runId=? ORDER BY createdAt,rowid',
        )
        .all(run.id) as { requestKey: string; uncertainAt: number | null }[];
    t.diagnostic(
      `Dispatches ${dispatches}; summaries ${summaries}; claims ${claims.length}; run ${run.status}.`,
    );
    assert.equal(summaries, 1, 'the native overflow ran exactly one compaction summary');
    assert.equal(
      claims.length,
      2,
      'the overflowed request and the post-compaction prompt are distinct dispatches',
    );
    assert.equal(
      JSON.parse(claims[0]!.requestKey)[4],
      null,
      'the first request follows no compaction',
    );
    assert.notEqual(
      JSON.parse(claims[1]!.requestKey)[4],
      null,
      'the continued request names its native compaction',
    );
    assert.equal(run.status, 'completed');
    assert.equal(runtime.requestDispatches.hasUncertainty(run.id), false);
    assert.equal(runtime.chatOperationReferences.find('owner', operationId)!.ownerId, run.id);
  },
);

test(
  'Dream callback rollback launches no job; failed join leaves existing work running and completed replay stable',
  { timeout: 20000 },
  async (t) => {
    const f = await fixture(t);
    await (
      await f.runtime.submit(
        f.chat.id,
        'Synthetic private project context',
        's3-dream-context',
        null,
        { source: 'owner', words: 'person' },
      )
    ).wait(context);
    const entered = deferred(),
      release = deferred();
    let generated = 0;
    f.runtime.dream.generate = async () => {
      generated++;
      entered.resolve();
      await release.promise;
      return '{"notes":[],"reason":"No new durable fact."}';
    };
    cleanups.get(f.directory)!.push(() => release.resolve());
    const failedOperation = randomUUID(),
      failedRequest = randomUUID(),
      failBind = bindNative(f.runtime, f.chat.id, failedOperation, failedRequest, 'dream now');
    await assert.rejects(
      f.runtime.submit(f.chat.id, 'dream now', failedRequest, null, {
        source: 'owner',
        words: 'person',
        onAdmitted: (native) => {
          failBind(native);
          throw new Error('Synthetic Dream binding failure');
        },
      }),
      /Dream binding failure/,
    );
    assert.equal(f.runtime.dream.list(f.bot.id).length, 0);
    assert.equal(generated, 0);
    assert.equal(f.runtime.chatOperationReferences.find('owner', failedOperation), null);
    const operationId = randomUUID(),
      requestId = randomUUID(),
      bind = bindNative(f.runtime, f.chat.id, operationId, requestId, 'dream now');
    const original = await f.runtime.submit(f.chat.id, 'dream now', requestId, null, {
      source: 'owner',
      words: 'person',
      onAdmitted: bind,
    });
    await entered.promise;
    const joinOperation = randomUUID(),
      joinRequest = randomUUID(),
      join = bindNative(f.runtime, f.chat.id, joinOperation, joinRequest, 'Please dream.');
    await assert.rejects(
      f.runtime.submit(f.chat.id, 'Please dream.', joinRequest, null, {
        source: 'owner',
        words: 'person',
        onAdmitted: (native) => {
          join(native);
          throw new Error('Synthetic joined binding failure');
        },
      }),
      /joined binding failure/,
    );
    assert.equal(f.runtime.dream.job(original.id)!.status, 'running');
    assert.equal(f.runtime.dream.list(f.bot.id).length, 1);
    assert.equal(f.runtime.chatOperationReferences.find('owner', joinOperation), null);
    assert.equal(
      f.runtime.store.db
        .prepare('SELECT 1 FROM dream_requests WHERE botId=? AND requestId=?')
        .get(f.bot.id, `owner:${joinRequest}`),
      undefined,
    );
    release.resolve();
    await original.wait();
    const replay = await f.runtime.submit(f.chat.id, 'dream now', requestId, null, {
      source: 'owner',
      words: 'person',
      onAdmitted: bind,
    });
    assert.equal(replay.id, original.id);
    assert.equal(replay.dream, true);
    assert.equal(generated, 1);
    assert.equal(
      f.runtime.chatOperationReferences.find('owner', operationId)!.ownerId,
      original.id,
    );
  },
);
