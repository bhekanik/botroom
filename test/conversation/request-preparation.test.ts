import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RequestAcknowledgements,
  createAcknowledgement,
} from '../../server/conversation/turn/request-acknowledgements.ts';
import { createUnderstanding } from '../../server/conversation/turn/request-understanding.ts';
import {
  createAcknowledgementGenerator,
  createUnderstandingGenerator,
} from '../../server/models/request-preparation-model.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type {
  AcknowledgementInput,
  UnderstandingRequest,
} from '../../server/conversation/index.ts';
import type { ModelSet, PiModel } from '../../server/models/index.ts';
import type { DeepPartial } from '../support/fake.ts';

type Scope = { account: string; chatId: string; botId: string };

const acknowledge = (modelsFor: (scope: Scope) => ModelSet) =>
  createAcknowledgement(createAcknowledgementGenerator(modelsFor));
const understand = (modelsFor: (scope: Scope) => ModelSet) =>
  createUnderstanding(createUnderstandingGenerator(modelsFor));
const defer = <T = unknown>() =>
  (
    Promise as PromiseConstructor & {
      withResolvers<V>(): {
        promise: Promise<V>;
        resolve: (value?: V | PromiseLike<V>) => void;
        reject: (reason?: unknown) => void;
      };
    }
  ).withResolvers<T>();
const current = () => {};
const brief = () => ({
  understanding: 'Read the logs and explain the failed sign-in.',
  requests: ['Find the sign-in failure with evidence.'],
  classification: 'standard',
  answerLength: 'standard',
  constraints: ['Do not deploy.'],
  assumptions: [],
  uncertainties: ['Which deployment is affected?'],
  successCriteria: ['Explain the cause.'],
  steps: ['Read the logs', 'Trace the failing request', 'Explain the cause'],
  contextUsed: ['recent:1'],
  assessment: { complexity: 'high', intelligence: 'high', executionPriority: 'speed' },
});
const reply = (value: JsonObject): DeepPartial<AssistantMessage> => ({
  stopReason: 'toolUse',
  content: [{ type: 'toolCall', id: 'brief', name: 'understand_request', arguments: value }],
});
const input = () =>
  fake<AcknowledgementInput & UnderstandingRequest>({
    account: 'account:requester',
    chatId: 'private',
    botId: 'bot',
    content: 'Read the deployment logs.',
    model: { provider: 'openai', id: 'fixture' },
    context: {
      request: 'Read the deployment logs.',
      sources: [{ id: 'recent:1', text: 'An earlier failed sign-in.' }],
    },
    signal: new AbortController().signal,
    assertCurrent: current,
  });

test('a stopped or stale request cannot dispatch an acknowledgement', async () => {
  let calls = 0;
  const generate = acknowledge(() =>
    fake<ModelSet>({
      streamSimple: () => {
        calls++;
        return {
          result: async () => ({
            stopReason: 'stop',
            content: [{ type: 'text', text: '{"summary":"to read logs"}' }],
          }),
        };
      },
    }),
  );
  await assert.rejects(generate({ ...input(), signal: AbortSignal.abort() }), /stopped/);
  await assert.rejects(
    generate({
      ...input(),
      assertCurrent: () => {
        throw new Error('Scope changed.');
      },
    }),
    /Scope changed/,
  );
  assert.equal(calls, 0);
});

test('a prepared understanding is refused after its source scope changes during inference', async () => {
  const entered = defer(),
    released = defer();
  let valid = true,
    calls = 0;
  const generate = understand(() =>
    fake<ModelSet>({
      streamSimple: () => {
        calls++;
        entered.resolve();
        return {
          result: async () => {
            await released.promise;
            return reply(brief());
          },
        };
      },
    }),
  );
  const pending = generate({
    ...input(),
    assertCurrent: () => {
      if (!valid) throw new Error('Scope changed.');
    },
  });
  const refused = assert.rejects(pending, /Scope changed/);
  await entered.promise;
  valid = false;
  released.resolve();
  await refused;
  assert.equal(calls, 1);
});

test('a published receipt is withheld if ownership or audience changes before the next read', async (t) => {
  const published = defer();
  let valid = true;
  const receipts = new RequestAcknowledgements({
    changed: () => published.resolve(),
    generate: async () => 'I understand the request. I’m thinking it through.',
  });
  t.after(() => receipts.close());
  receipts.prepare({
    ...input(),
    runId: 'run',
    assertCurrent: () => {
      if (!valid) throw new Error('Scope changed.');
    },
  });
  receipts.start('run', fake<PiModel>({}));
  await published.promise;
  assert.ok(receipts.view('run'));
  valid = false;
  assert.equal(receipts.view('run'), null);
});
