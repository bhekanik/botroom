import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Preferences } from '../../server/identity/preferences.ts';
import { Vault } from '../../server/vault/vault.ts';
import { CredentialRequests } from '../../server/vault/credential-requests.ts';
import { Interactions } from '../../server/conversation/interactions.ts';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { CredentialRequestView } from '../../server/vault/index.ts';

const TWO_WEEKS = 14 * 24 * 60 * 60_000;
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-request-wait-'));
  const path = join(dir, 'app.sqlite');
  const open = () => {
    const store = new Store(path),
      policy = new Policy(store),
      preferences = new Preferences(store);
    const vault = new Vault(store.db, 'synthetic-request-lifetime-key');
    vault.owns = () => true;
    return {
      store,
      credentials: new CredentialRequests(store, vault, { policy }),
      interactions: new Interactions(store, preferences, policy),
    };
  };
  let current = open();
  const bot = current.store.createBot({
    name: 'Synthetic',
    instructions: 'Synthetic',
    provider: 'fixture',
    model: 'fixture',
  });
  current.store.addChat('chat', bot.id, 'Synthetic');
  t.after(() => {
    current.store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    get current() {
      return current;
    },
    restart() {
      current.store.close();
      current = open();
      return current;
    },
  };
}

test('a needed credential request survives two weeks, run expiry and a store restart', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = fixture(t),
    initial = f.current;
  const run = initial.store.beginRun('chat', 'original')!;
  const card = initial.credentials.request(
    {
      name: 'museum_login',
      label: 'Museum login',
      purpose: 'Sign in for the requested task',
      use: { hosts: ['example.org'] },
    },
    'chat',
    'ask-login',
    run,
    'owner',
  ) as CredentialRequestView;
  initial.store.db.prepare("UPDATE runs SET status='expired' WHERE id=?").run(run.id);
  t.mock.timers.setTime(Date.now() + TWO_WEEKS);
  const next = f.restart();
  const waiting = next.credentials.list('chat', 'owner')[0]!;
  assert.equal(waiting.id, card.id);
  assert.equal(waiting.status, 'pending');
  assert.equal(waiting.deadline, null);
  assert.equal(
    next.credentials.answer(
      {
        id: card.id,
        chatId: 'chat',
        fingerprint: card.fingerprint,
        actionId: 'late-answer',
        action: 'save',
        values: { value: 'synthetic-value' },
      },
      'owner',
    ).status,
    'saved',
  );
  assert.equal(next.credentials.release(card.id, 'chat').name, 'museum_login');
});

test('a needed question survives two weeks and restart while Stop still cancels it', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = fixture(t),
    initial = f.current;
  const run = initial.store.beginRun('chat', 'original')!;
  const card = initial.interactions.request(
    { questions: [{ question: 'Which day?', options: [] }] },
    'chat',
    'ask-day',
    run,
  );
  initial.store.db.prepare("UPDATE runs SET status='expired' WHERE id=?").run(run.id);
  t.mock.timers.setTime(Date.now() + TWO_WEEKS);
  const next = f.restart();
  const waiting = next.interactions.question(card.id)!;
  assert.equal(waiting.status, 'pending');
  assert.equal(waiting.deadline, null);
  const answered = next.interactions.updateQuestion({
    id: card.id,
    chatId: 'chat',
    fingerprint: card.fingerprint,
    expectedRevision: waiting.revision,
    action: 'answer',
    answer: 'Tuesday',
  });
  assert.equal(answered!.status, 'answered');
  assert.deepEqual(next.interactions.release(card.id, 'chat').answers, ['Tuesday']);
  next.interactions.cancelChat('chat');
  assert.equal(next.interactions.question(card.id)!.status, 'cancelled');
  assert.throws(() => next.interactions.release(card.id, 'chat'), /no longer eligible/);
});

for (const scope of ['direct', 'delegated'])
  test(`a ${scope} credential answer after two weeks and restart resumes the original task once`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const dir = mkdtempSync(join(tmpdir(), 'botroom-request-resume-'));
    const models = createModels();
    models.setProvider(openaiProvider());
    let resumed = 0;
    models.streamSimple = (model, context) => {
      const start = context.messages.findLastIndex((message) => message.role === 'user');
      const input = JSON.stringify(context.messages[start]?.content);
      const results = context.messages
        .slice(start + 1)
        .filter((message) => message.role === 'toolResult');
      const ask = input.includes('synthetic-login-task') && !results.length;
      const delegate = input.includes('synthetic-delegation-task') && !results.length;
      if (input.includes('Credential saved')) resumed++;
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: delegate
          ? [
              {
                type: 'toolCall',
                id: 'delegate-login',
                name: 'message_bot',
                arguments: { bot: 'Helper', message: 'synthetic-login-task' },
              },
            ]
          : ask
            ? [
                {
                  type: 'toolCall',
                  id: 'request-login',
                  name: 'request_credential',
                  arguments: {
                    name: 'museum_login',
                    label: 'Museum login',
                    purpose: 'Sign in for this task',
                    use: { hosts: ['example.org'] },
                  },
                },
              ]
            : [{ type: 'text', text: 'The original task resumed.' }],
        stopReason: ask || delegate ? 'toolUse' : 'stop',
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
    const open = () =>
      createRuntime(dir, {
        models,
        modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Synthetic' }],
        keySecret: 'synthetic-request-resume-key',
        dreamGenerate: async () => '{"notes":[]}',
      });
    let runtime = await open();
    t.after(async () => {
      await runtime.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot({ name: 'Synthetic' }),
      chat = await runtime.createChat(bot.id);
    if (scope === 'delegated') runtime.createBot({ name: 'Helper' });
    await (
      await runtime.submit(
        chat.id,
        scope === 'delegated' ? 'synthetic-delegation-task' : 'synthetic-login-task',
        'original',
        null,
        { source: 'owner', words: 'person' },
      )
    ).wait(BACKGROUND_CONTEXT);
    const card = runtime.credentialRequests.view(
      runtime.store.db.prepare('SELECT * FROM credential_requests').get() as Parameters<
        typeof runtime.credentialRequests.view
      >[0],
    );
    const root = runtime.credentialRequests.row(card.id)!.rootRunId;
    if (scope === 'delegated')
      runtime.store.db
        .prepare("UPDATE action_continuations SET status='expired' WHERE referenceId=?")
        .run(card.id);
    await runtime.close();
    t.mock.timers.setTime(Date.now() + TWO_WEEKS);
    runtime = await open();
    assert.equal(runtime.credentialRequests.list(card.chatId, 'owner')[0]!.status, 'pending');
    runtime.credentialRequests.answer(
      {
        id: card.id,
        chatId: card.chatId,
        fingerprint: card.fingerprint,
        actionId: 'answer',
        action: 'save',
        values: { value: 'synthetic-value' },
      },
      'owner',
    );
    for (let n = 0; n < 200 && !resumed; n++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(resumed, 1);
    const continuation = runtime.store.db
      .prepare("SELECT * FROM action_continuations WHERE kind='credential' AND referenceId=?")
      .get(card.id) as { rootRunId: string };
    assert.equal(continuation.rootRunId, root);
    for (let n = 0; n < 100 && runtime.store.run(card.chatId); n++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(resumed, 1);
  });
