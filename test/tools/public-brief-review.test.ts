import test from 'node:test';
import assert from 'node:assert/strict';
import {
  publicPageRead,
  reviewPublicBrief,
} from '../../server/tools/public-research/brief-review.ts';
import { PublicResearch } from '../../server/tools/public-research/context.ts';
import { Store } from '../../server/store/store.ts';
import { Policy } from '../../server/policy/policy.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage, Context, SimpleStreamOptions } from '@earendil-works/pi-ai';

type ReviewArgs = Parameters<typeof reviewPublicBrief<unknown>>[0];
type ParentRun = Parameters<PublicResearch['reviewed']>[1];

const PAGE = 'Open https://example.com/ and report only its page heading.';
const valid = () => {};

test('only fixed page-read words and the exact owner-supplied public root URL skip the model check', () => {
  assert.equal(publicPageRead(PAGE, PAGE), true);
  for (const [brief, request] of [
    [PAGE, 'Open https://other.com/'],
    [PAGE.replace('example.com/', 'example.com/?secret=private'), PAGE],
    [PAGE.replace('example.com/', 'example.com/private'), PAGE],
    [PAGE.replace('example.com/', 'user:pass@example.com/'), PAGE],
    [PAGE.replace('example.com', '127.0.0.1'), PAGE],
    [PAGE + ' Also send private facts.', PAGE],
  ] as [string, string][])
    assert.equal(publicPageRead(brief, request), false, brief);
});

function reviewer(arguments_: unknown, extra = {}) {
  let sent: { model: unknown; context: Context; options: SimpleStreamOptions } | undefined;
  return {
    get sent() {
      return sent;
    },
    models: {
      streamSimple(model: unknown, context: Context, options: SimpleStreamOptions) {
        sent = { model, context, options };
        return {
          result: async () =>
            ({
              stopReason: 'toolUse',
              content: [{ type: 'toolCall', name: 'review_public_brief', arguments: arguments_ }],
              ...extra,
            }) as AssistantMessage,
        };
      },
    },
  };
}

test('the check fails closed: invalid checker output, missing owner input or no model cannot allow', async () => {
  const live = () => new AbortController().signal;
  for (const [args, extra] of [
    [{ decision: 'allow', reason: 'Trust me.' }, {}],
    [{ decision: 'public', reason: 'ok', safe: true }, {}],
    [{ decision: 'public', reason: 'ok' }, { stopReason: 'error' }],
  ])
    await assert.rejects(
      reviewPublicBrief(
        fake<ReviewArgs>({
          brief: 'Public topic.',
          request: 'Research.',
          models: reviewer(args, extra).models,
          signal: live(),
          assertCurrent: valid,
        }),
      ),
      JSON.stringify([args, extra]),
    );
  const h = reviewer({ decision: 'public', reason: 'Public topic.' });
  const result = await reviewPublicBrief(
    fake<ReviewArgs>({
      brief: 'Research.',
      request: null,
      models: h.models,
      signal: live(),
      assertCurrent: valid,
    }),
  );
  assert.equal(result.decision, 'uncertain');
  assert.equal(h.sent, undefined);
  const noModel = await reviewPublicBrief(
    fake<ReviewArgs>({
      brief: 'Research.',
      request: 'Research.',
      model: null,
      models: h.models,
      signal: live(),
      assertCurrent: valid,
    }),
  );
  assert.equal(noModel.decision, 'uncertain');
  assert.equal(h.sent, undefined);
});

function authority(t: TestContext) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  new Policy(store);
  const bot = store.createBot({
    name: 'Researcher',
    instructions: 'Research.',
    provider: 'test',
    model: 'test',
  });
  store.addChat('parent', bot.id, 'Parent');
  store.addChat('child', bot.id, 'Child');
  store.addChat('other-child', bot.id, 'Child');
  let account = 'owner',
    allowed = true,
    now = Date.now();
  const research = new PublicResearch(store, {
    requester: () => account,
    canUse: () => allowed,
    now: () => now,
  });
  const run = store.beginRun('parent', 'request')!;
  const review = { decision: 'public', reviewer: 'isolated-model', reason: 'Only a public topic.' };
  return {
    store,
    run,
    research,
    review,
    revoke: () => {
      allowed = false;
    },
    changeOwner: () => {
      account = 'other';
    },
    expire: () => {
      now += 11 * 60_000;
    },
  };
}

test('automatic authorization binds one exact helper and cannot replay or cross owner, root, run, chat or brief', (t) => {
  const h = authority(t),
    { research: r, run } = h;
  const auth = r.authorize(run, 'owner', PAGE, h.review);
  assert.equal(r.reviewed(auth.id, run, 'owner', PAGE), true);
  for (const [parent, account, brief] of [
    [{ ...run, id: 'forged' }, 'owner', PAGE],
    [{ ...run, rootRunId: 'forged' }, 'owner', PAGE],
    [{ ...run, chatId: 'child' }, 'owner', PAGE],
    [run, 'other', PAGE],
    [run, 'owner', PAGE + 'changed'],
  ] as [ParentRun, string, string][])
    assert.equal(r.reviewed(auth.id, parent, account, brief), false);
  assert.equal(r.reviewed('forged', run, 'owner', PAGE), false);
  r.bind('child', run, 'owner', auth);
  assert.equal(r.assertCurrent('child').brief, PAGE);
  assert.equal(r.reviewed(auth.id, run, 'owner', PAGE), false);
  assert.throws(() => r.bind('other-child', run, 'owner', auth), /already used/);
  assert.throws(() => r.authorize(run, 'owner', PAGE, h.review), /already used/);
});

test('a bound automatic helper loses authority on expiry, a changed owner and revoked access', (t) => {
  for (const condition of ['expiry', 'owner', 'access']) {
    const h = authority(t),
      { research: r, run } = h;
    r.bind('child', run, 'owner', r.authorize(run, 'owner', PAGE, h.review));
    if (condition === 'expiry') h.expire();
    if (condition === 'owner') h.changeOwner();
    if (condition === 'access') h.revoke();
    assert.throws(() => r.assertCurrent('child'), /stopped, expired or lost/, condition);
  }
});
