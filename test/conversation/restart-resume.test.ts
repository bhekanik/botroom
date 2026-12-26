import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRuntime } from '../../server/runtime/compose.ts';
import { scriptedModels, MODEL_CHOICES } from '../fixtures/scripted-models.ts';
import { fake } from '../support/fake.ts';

import type { RuntimeOptions } from '../../server/runtime/compose.ts';

const open = (dir: string, models: ReturnType<typeof scriptedModels>['models']) =>
  createRuntime(dir, {
    people: fake<NonNullable<RuntimeOptions['people']>>(() => [{ key: 'owner', name: 'Owner' }]),
    models,
    modelChoices: MODEL_CHOICES,
  });
const until = async (fn: () => unknown, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out');
};

if (process.argv[2] === 'child') {
  const [dir, how, stopped] = process.argv.slice(3);
  const held = scriptedModels(() => ({ hold: true }));
  const runtime = await open(dir!, held.models);
  const chat = await runtime.createChat(runtime.createBot({ name: 'A' }).id);
  if (stopped === 'stopped') {
    await runtime.submit(chat.id, 'first task', 'req-first', null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    });
    await until(() => held.calls.some((call) => call === 'first task'));
    await runtime.stop(chat.id);
    await until(() => runtime.store.latestRun(chat.id)!.status !== 'running');
  }
  await runtime.submit(chat.id, 'long task', 'req-long', null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await until(() => held.calls.some((call) => call === 'long task'));
  console.log(JSON.stringify({ chatId: chat.id }));
  if (how === 'graceful') {
    await runtime.close();
    process.exit(0);
  }
  setInterval(() => {}, 1000);
} else {
  for (const [how, stopped] of [
    ['crash', ''],
    ['graceful', 'stopped'],
  ] as const) {
    test(
      `a turn resumed after a ${how} restart${stopped ? ' in a chat that was stopped before' : ''} carries on in a new slice (F1)`,
      { timeout: 30000 },
      async (t) => {
        const dir = await mkdtemp(join(process.env.BOTROOM_TEST_TMPDIR || tmpdir(), 'q2-resume-'));
        t.after(() => rm(dir, { recursive: true, force: true }));
        const child = spawn(
          process.execPath,
          [fileURLToPath(import.meta.url), 'child', dir, how, stopped],
          { stdio: ['ignore', 'pipe', 'inherit'] },
        );
        let out = '';
        child.stdout.on('data', (d) => {
          out += d;
        });
        await until(() => out.includes('chatId'), 20000);
        const { chatId } = JSON.parse(out.split('\n').find((line) => line.includes('chatId'))!);
        if (how === 'crash') child.kill('SIGKILL');
        if (child.exitCode === null && child.signalCode === null)
          await new Promise((resolve) => child.once('exit', resolve));
        const resumed = scriptedModels((input) => ({ text: `resumed reply to ${input}` }));
        const aboutYou: (string | undefined)[] = [];
        const modelCall = resumed.models.streamSimple;
        resumed.models.streamSimple = (model, context, options) => {
          aboutYou.push(
            (context.messages[0] as { sections?: { about_you?: string } } | undefined)?.sections
              ?.about_you,
          );
          return modelCall(model, context, options);
        };
        const runtime = await open(dir, resumed.models);
        t.after(() => runtime.close());
        await until(() =>
          runtime.store.db
            .prepare("SELECT 1 FROM runs WHERE requestId LIKE 'slice-%' AND status='completed'")
            .get(),
        );
        assert.equal(runtime.store.latestRun(chatId)!.status, 'completed');
        assert.ok(!resumed.calls.includes('long task'), 'the cut model call was not sent again');
        assert.match(
          resumed.calls.find((call) => call.startsWith('Botroom slice 2')) ?? '',
          /A restart or a lost connection cut the last slice off/,
        );
        const [first, slice] = runtime.store.db
          .prepare(
            "SELECT * FROM runs WHERE chatId=? AND requestId!='req-first' ORDER BY created,rowid",
          )
          .all(chatId) as { id: string; rootRunId: string }[];
        assert.equal(slice!.rootRunId, first!.id, 'the new slice runs under the same root');
        assert.ok(
          aboutYou.some((block) => block?.includes('About Owner')),
          'the resumed request names the person',
        );
        const snapshot = await runtime.snapshot(chatId);
        assert.equal(snapshot.chats.find((c) => c.id === chatId)!.lastRunStatus, 'completed');
        assert.notEqual(snapshot.bots[0]!.activity!.state, 'thinking');
        await runtime.submit(chatId, 'next', 'req-next', null, {
          source: 'owner',
          words: 'person',
          account: 'owner',
        });
        await until(() => runtime.store.latestRun(chatId)!.status !== 'running');
        assert.deepEqual(
          (
            runtime.store.db
              .prepare('SELECT requestId,status FROM runs WHERE chatId=? ORDER BY created,rowid')
              .all(chatId) as { requestId: string; status: string }[]
          ).map((r) => ({
            requestId: r.requestId.replace(/^slice-.*/, 'slice'),
            status: r.status,
          })),
          [
            ...(stopped ? [{ requestId: 'req-first', status: 'cancelled' }] : []),
            { requestId: 'req-long', status: 'completed' },
            { requestId: 'slice', status: 'completed' },
            { requestId: 'req-next', status: 'completed' },
          ],
        );
      },
    );
  }
}
