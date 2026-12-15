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
import { fake } from '../support/fake.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { TestContext } from 'node:test';
import { FollowThroughs } from '../../server/work/index.ts';
import { questionContinuationContent } from '../../server/runtime/wire/question-resumptions.ts';

const question = 'Which day works for the visit?';
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
async function until<T>(
  read: () => T | false | null | undefined | Promise<T | false | null | undefined>,
): Promise<T> {
  for (let i = 0; i < 1000; i++) {
    const value = await read();
    if (value) return value;
    await pause();
  }
  throw new Error('The request state did not settle.');
}
function scripted(
  options: {
    finishOriginal?: boolean;
    answerHold?: Promise<void>;
    onAnswer?: () => void;
    twoQuestions?: boolean;
    correction?: 'pending' | 'withdrawn';
    answerOutcome?: boolean;
    onSide?: () => void;
    sequentialAnswers?: boolean;
    secondAnswerHold?: Promise<void>;
    sideHold?: Promise<void>;
    resumeWait?: boolean;
    onResumeInput?: (input: string) => void;
    questionHold?: Promise<void>;
    onQuestion?: () => void;
    fastAnswerQuote?: string;
    openWork?: boolean;
    onNudge?: () => void;
  } = {},
) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    const start = context.messages.findLastIndex((message) => message.role === 'user');
    const input = JSON.stringify(context.messages[start]?.content);
    if (input.includes('Tell me about something unrelated')) options.onSide?.();
    const results = context.messages
      .slice(start + 1)
      .filter((message) => message.role === 'toolResult');
    if (input.includes('interrupted work item') && !results.length) options.onNudge?.();
    let call: [string, JsonObject] | null = null,
      reply = 'I can check that separately.';
    if (input.includes('Botroom question continuation')) {
      const content = context.messages[start]!.content;
      options.onResumeInput?.(
        Array.isArray(content)
          ? content
              .filter((part) => part.type === 'text')
              .map((part) => part.text)
              .join('')
          : content,
      );
      if (!results.length) call = ['calculate', { expression: '19 + 23' }];
      else if (results.length === 1) {
        const outcome: JsonObject = {
          outcome: options.resumeWait ? 'wait' : 'done',
          reason: options.resumeWait
            ? 'The independent measurement is still required.'
            : 'The day and total are checked.',
          evidence: 'Tuesday, checked total 42.',
        };
        if (options.resumeWait) outcome.waitingOn = 'The independent measurement.';
        call = ['run_outcome', outcome];
      } else reply = 'Tuesday: the checked total is 42.';
    } else if (input.includes('Ask for a day')) {
      if (options.openWork && !results.length)
        call = [
          'work_open',
          {
            title: 'Visit day and total',
            doneWhen: 'Return the checked visit day and total',
            authority: 'read',
          },
        ];
      else if (results.length === (options.openWork ? 1 : 0))
        call = [
          'ask_user',
          {
            questions: [{ question, options: [] }],
            kind: 'missing_fact',
            tried: ['Only you know your plans'],
          },
        ];
      else if (options.twoQuestions && results.length === 1)
        call = [
          'ask_user',
          {
            questions: [{ question: 'Which morning works?', options: [] }],
            kind: 'missing_fact',
            tried: ['Only you know which morning works'],
          },
        ];
      else reply = options.finishOriginal ? 'Please give me the visit day in Requests.' : question;
    } else if (input.includes('Correct day to ')) {
      if (!results.length) call = ['user_requests', {}];
      else if (results.length === 1) {
        const source = results[0]!.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('');
        const ledger = JSON.parse(source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1));
        const request = ledger.requests.find((row: { title: string }) => row.title === question);
        const status = input.includes('withdrawn') ? 'withdrawn' : 'pending';
        call = [
          'resolve_user_request',
          {
            id: request.id,
            expectedRevision: request.revision,
            status,
            ...(status === 'pending'
              ? { answerQuote: 'Correct day' }
              : { reason: 'The day is no longer needed.' }),
          },
        ];
      }
    } else if (input.includes('Tuesday')) {
      if (!results.length) call = ['user_requests', {}];
      else if (results.length === 1) {
        const result = results[0]!.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('');
        const ledger = JSON.parse(result.slice(result.indexOf('{'), result.lastIndexOf('}') + 1));
        const request = ledger.requests.find(
          (row: { kind: string; status: string; title?: string }) =>
            row.kind === 'conversation' &&
            (!options.twoQuestions || options.sequentialAnswers || row.title === question) &&
            (!options.sequentialAnswers ||
              !input.includes('first answer') ||
              row.title === question) &&
            (row.status === 'pending' ||
              (options.finishOriginal && !options.sequentialAnswers && row.status === 'answered')),
        );
        if (options.questionHold && !request) reply = 'No recorded question is visible.';
        else
          call = [
            'resolve_user_request',
            {
              id: request.id,
              expectedRevision: request.revision,
              status: 'answered',
              answerQuote:
                options.fastAnswerQuote ??
                (options.sequentialAnswers && input.includes('second answer')
                  ? '09:00'
                  : 'Tuesday'),
            },
          ];
      } else if (options.correction && results.length === 2) {
        const source = results[0]!.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('');
        const ledger = JSON.parse(source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1));
        const request = ledger.requests.find(
          (row: { kind: string }) => row.kind === 'conversation',
        );
        call = [
          'resolve_user_request',
          {
            id: request.id,
            expectedRevision: 2,
            status: options.correction,
            ...(options.correction === 'pending'
              ? { answerQuote: 'Tuesday' }
              : { reason: 'The original question is no longer needed.' }),
          },
        ];
      } else if (
        options.twoQuestions &&
        !options.sequentialAnswers &&
        !input.includes('corrected') &&
        results.length === 2
      ) {
        const source = results[0]!.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('');
        const ledger = JSON.parse(source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1));
        const morning = ledger.requests.find(
          (row: { kind: string; title: string }) =>
            row.kind === 'conversation' && row.title === 'Which morning works?',
        );
        call = [
          'resolve_user_request',
          {
            id: morning.id,
            expectedRevision: 1,
            status: 'answered',
            answerQuote: input.includes('09:00') ? '09:00' : 'Tuesday',
          },
        ];
      } else if (options.answerOutcome && results.length === 2)
        call = [
          'run_outcome',
          { outcome: 'done', reason: 'The side reply is complete.', evidence: 'Tuesday works.' },
        ];
      else if (options.questionHold && results.length === 2)
        call = ['calculate', { expression: '19 + 23' }];
      else reply = options.questionHold ? 'Tuesday: the checked total is 42.' : 'Tuesday works.';
    }
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
      content: call
        ? [{ type: 'toolCall', id: randomUUID(), name: call[0], arguments: call[1] }]
        : [{ type: 'text', text: reply }],
      stopReason: call ? 'toolUse' : 'stop',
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
    const emit = () => {
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    };
    const answerHold =
      options.answerHold ??
      (input.includes('second answer') ? options.secondAnswerHold : undefined);
    if (input.includes('Ask for a day') && !call && options.questionHold) {
      stream.push({ type: 'start', partial: message });
      options.onQuestion?.();
      void options.questionHold.then(emit);
    } else if (
      input.includes('Tuesday') &&
      !input.includes('Botroom question continuation') &&
      results.length >= 2 &&
      answerHold
    ) {
      options.onAnswer?.();
      void answerHold.then(emit);
    } else if (input.includes('Tell me about something unrelated') && options.sideHold) {
      void options.sideHold.then(emit);
    } else queueMicrotask(emit);
    return stream;
  };
  return models;
}

test('a real direct conversation records its prose question without a card, keeps it through an unrelated reply and restart, then records the named answer', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-conversation-requests-'));
  const options = () => ({
    models: scripted(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  let runtime = await createRuntime(directory, options());
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Questions' });
  const chat = await runtime.desks.ensure(bot.id, 'owner');
  const say = async (words: string) => {
    const submission = await runtime.submit(chat.id, words, randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    });
    await submission.wait(ctx);
  };
  await say('Ask for a day');
  let request = await until(() =>
    runtime.userRequests.list(chat.id, 'owner').requests.find((row) => row.kind === 'conversation'),
  );
  assert.equal(request.title, question);
  assert.equal(request.status, 'pending');
  assert.ok(request.sourceEntryId);
  assert.deepEqual(
    request.questionMetadata,
    { kind: 'missing_fact', tried: ['Only you know your plans'] },
    'no search is a prerequisite for a legitimate question',
  );
  runtime.userRequests.markUnneeded(chat.id, 'owner', request.id);
  assert.equal(runtime.interactions.list(chat.id).length, 0, 'no question card');
  assert.equal((await runtime.snapshot(chat.id)).userRequests!.requests[0]!.id, request.id);
  await say('Tell me about something unrelated');
  await until(() => runtime.store.latestRun(chat.id)!.status === 'completed');
  assert.equal(runtime.userRequests.list(chat.id, 'owner').requests[0]!.status, 'pending');
  await runtime.close();
  runtime = await createRuntime(directory, options());
  assert.equal(runtime.userRequests.list(chat.id, 'owner').requests[0]!.id, request.id);
  assert.equal(runtime.userRequests.list(chat.id, 'owner').requests[0]!.unneeded, true);
  const feedback = runtime.store.db
    .prepare('SELECT * FROM question_feedback WHERE requestId=?')
    .get(request.id)!;
  assert.deepEqual(
    [feedback.account, feedback.chatId, feedback.sourceEntryId],
    ['owner', chat.id, request.sourceEntryId],
  );
  assert.doesNotMatch(
    JSON.stringify(feedback),
    new RegExp(question),
    'feedback keeps private references, not a copied scenario',
  );
  await say('Tuesday works for me');
  try {
    request = await until(() => {
      const row = runtime.userRequests.list(chat.id, 'owner').requests[0];
      return row?.status === 'answered' && row;
    });
  } catch (error) {
    console.error(
      JSON.stringify(
        (await runtime.transcript(chat.id)).entries
          .flatMap((entry) => entry.model ?? [])
          .filter((message) => message.role === 'toolResult' || message.role === 'assistant')
          .slice(-7),
        null,
        2,
      ),
    );
    console.error(
      JSON.stringify(
        {
          run: runtime.store.latestRun(chat.id),
          cards: runtime.policy.cards(chat.id),
          activity: runtime.store.activity().slice(-5),
        },
        null,
        2,
      ),
    );
    throw error;
  }
  assert.equal(request.revision, 2);
  assert.equal(request.answerable, false);
  assert.doesNotMatch(JSON.stringify(runtime.userRequests.list(chat.id, 'owner')), /Tuesday/);
});

for (const quote of ['6', '7'])
  test(`an active owner answer uses current 6, not initial 7: quote ${quote}`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'botroom-question-fast-'));
    let release!: () => void;
    let started = false;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runtime = await createRuntime(directory, {
      models: scripted({
        questionHold: hold,
        fastAnswerQuote: quote,
        onQuestion: () => {
          started = true;
        },
      }),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    });
    t.after(async () => {
      release();
      await runtime.close();
      await rm(directory, { recursive: true, force: true });
    });
    const bot = runtime.createBot({ name: 'Fast questions' });
    const chat = await runtime.desks.ensure(bot.id, 'owner');
    const origin = { source: 'owner', words: 'person', account: 'owner' } as const;
    const original = await runtime.submit(
      chat.id,
      'Ask for a day, then calculate 19 + 23. Initial value 7.',
      randomUUID(),
      null,
      origin,
    );
    await until(() => started);
    const answer = await runtime.submit(chat.id, 'Tuesday 6', randomUUID(), null, origin);
    assert.equal(answer.steered, true);
    release();
    await original.wait(ctx);
    await answer.wait(ctx);
    const requests = runtime.userRequests.list(chat.id, 'owner').requests;
    assert.equal(
      requests.find((row) => row.kind === 'conversation')?.status,
      quote === '6' ? 'answered' : 'pending',
    );
    const messages = (await runtime.transcript(chat.id)).entries.flatMap(
      (entry) => entry.model ?? [],
    );
    assert.ok(
      messages.some((message) => message.role === 'toolResult' && message.toolName === 'calculate'),
    );
    assert.match(JSON.stringify(messages), /Tuesday: the checked total is 42/);
  });

async function resumedQuestion(
  t: TestContext,
  extra: NonNullable<Parameters<typeof createRuntime>[1]> = {},
  script: Parameters<typeof scripted>[0] = {},
) {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-question-resume-'));
  const options = () => ({
    models: scripted({ finishOriginal: true, ...script }),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    ...extra,
  });
  let runtime = await createRuntime(directory, options());
  const closed = new WeakSet<typeof runtime>();
  const close = async () => {
    if (!closed.has(runtime)) {
      closed.add(runtime);
      await runtime.close();
    }
  };
  t.after(async () => {
    await close();
    await rm(directory, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Questions' });
  const chat = await runtime.desks.ensure(bot.id, 'owner');
  const say = async (words: string) => {
    const submission = await runtime.submit(chat.id, words, randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    });
    await submission.wait(ctx);
  };
  await say(
    script.resumeWait
      ? 'Ask for a day and morning, calculate 19 + 23, then wait for the independent measurement before the final result.'
      : 'Ask for a day, then calculate 19 + 23 and return the visit day and total.',
  );
  const root = runtime.store.latestRun(chat.id)!.rootRunId;
  await until(() =>
    runtime.userRequests.list(chat.id, 'owner').requests.some((row) => row.status === 'pending'),
  );
  return {
    get runtime() {
      return runtime;
    },
    bot,
    chat,
    root,
    say,
    close,
    restart: async () => {
      await close();
      runtime = await createRuntime(directory, options());
    },
    done: async (expectedSlices = 2) => {
      await until(() =>
        runtime.store
          .slicesOf(root)
          .some(
            (run) =>
              run.status === 'completed' &&
              runtime.workItems.outcomeFor(run.id)?.outcome === 'done',
          ),
      );
      const entries = (await runtime.transcript(chat.id)).entries;
      assert.ok(
        entries.some((entry) =>
          (entry.model ?? []).some(
            (message) =>
              message.role === 'assistant' &&
              Array.isArray(message.content) &&
              message.content.some(
                (part) => part.type === 'text' && part.text === 'Tuesday: the checked total is 42.',
              ),
          ),
        ),
      );
      assert.equal(
        entries
          .flatMap((entry) => entry.model ?? [])
          .filter(
            (message) =>
              message.role === 'toolResult' && message.toolName === 'calculate' && !message.isError,
          ).length,
        1,
      );
      assert.equal(runtime.store.slicesOf(root).length, expectedSlices);
    },
  };
}

test('an answered but owed Question resumes open Work once before any nudge, and a delivered Question does not block later Work', async (t) => {
  let release!: () => void;
  let answered = false;
  let nudgeTurns = 0;
  const answerHold = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  const f = await resumedQuestion(
    t,
    {},
    {
      openWork: true,
      answerHold,
      onAnswer: () => {
        answered = true;
      },
      onNudge: () => {
        nudgeTurns++;
      },
    },
  );
  const [item] = f.runtime.workItems.forChat(f.chat.id, 'owner');
  assert.ok(item);
  assert.equal(item.status, 'open');
  assert.equal(item.lastRunId, f.root);
  assert.equal(f.runtime.workItems.executions.origin(item.id)?.rootRunId, f.root);
  const answer = await f.runtime.submit(f.chat.id, 'Tuesday works', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await until(() => answered);
  const answerRun = f.runtime.store.latestRun(f.chat.id)!;
  assert.notEqual(answerRun.id, f.root);
  const owed = f.runtime.conversationRequests.resumptions.pending();
  assert.equal(owed.length, 1);
  assert.equal(owed[0]!.rootRunId, f.root);
  assert.equal(owed[0]!.answerRunId, answerRun.id);
  assert.equal(owed[0]!.deliveryId, null);
  assert.equal(f.runtime.workItems.forChat(f.chat.id, 'owner')[0]!.status, 'open');
  assert.equal(
    f.runtime.store.slicesOf(f.root).length,
    1,
    'the held answer cannot resume the original request yet',
  );
  release();
  await answer.wait(ctx);
  await f.done();
  await until(() => !f.runtime.store.run(f.chat.id));
  const db = f.runtime.store.db;
  assert.equal(nudgeTurns, 0, 'the owed Question must not compete with an actual nudge model turn');
  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM work_item_nudges WHERE workItemId=?').get(item.id)!.n,
    0,
    'the owed Question takes precedence over a nudge under the answer root',
  );
  assert.equal(
    f.runtime.store.slicesOf(f.root).filter((run) => run.requestId.startsWith('slice-question-'))
      .length,
    1,
  );
  assert.equal(
    f.runtime.store.slicesOf(answerRun.id).length,
    1,
    'the answer root starts no competing continuation',
  );
  assert.equal(f.runtime.conversationRequests.resumptions.pending().length, 0);
  assert.equal(db.prepare('SELECT status FROM work_items WHERE id=?').get(item.id)!.status, 'open');
  await f.say('Tell me about something unrelated');
  await until(
    () =>
      Number(
        db.prepare('SELECT COUNT(*) AS n FROM work_item_nudges WHERE workItemId=?').get(item.id)!.n,
      ) === 1 &&
      nudgeTurns === 1 &&
      !f.runtime.store.run(f.chat.id),
  );
  assert.equal(
    nudgeTurns,
    1,
    'once the Question delivery settles, later unfinished Work remains eligible',
  );
  assert.equal(
    f.runtime.store.slicesOf(f.root).filter((run) => run.requestId.startsWith('slice-question-'))
      .length,
    1,
    'the delivered Question does not run again',
  );
});

test('one ordinary answer resumes the original result only after the exact answer run settles and duplicate answers do not repeat it', async (t) => {
  let release!: () => void;
  let answering = false;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  const h = await resumedQuestion(
    t,
    {},
    {
      answerHold: hold,
      onAnswer: () => {
        answering = true;
      },
    },
  );
  const answer = h.say('Tuesday works for me');
  await until(() => answering);
  assert.equal(
    h.runtime.store.slicesOf(h.root).length,
    1,
    'resolution alone cannot start another turn',
  );
  release();
  await answer;
  await h.done();
  await h.say('Tuesday works for me');
  await h.restart();
  await new Promise((resolve) => setTimeout(resolve, 350));
  await h.done();
});

test('a settled ordinary answer survives a coordinator restart before continuation admission without a repeated effect', async (t) => {
  let closing: Promise<void> | null = null;
  let first = true;
  const h = await resumedQuestion(t, {
    beforeAdmission: async ({ requestId }) => {
      if (first && requestId.startsWith('slice-question-')) {
        first = false;
        closing = h.close();
        throw new Error('Coordinator closing.');
      }
    },
  });
  await h.say('Tuesday works for me');
  await until(() => closing !== null);
  await closing;
  await h.restart();
  await h.done();
});

test('a busy side question cannot supersede the original answered task', async (t) => {
  let sideRoot = '';
  const h = await resumedQuestion(
    t,
    {},
    {
      onSide: () => {
        sideRoot = h.runtime.store.latestRun(h.chat.id)!.rootRunId;
        h.runtime.store.markLabels(sideRoot, {
          integrity: 'untrusted',
          confidentiality: 'private',
        });
      },
    },
  );
  await h.say('Tuesday works for me');
  await h.say('Tell me about something unrelated');
  await h.done();
  assert.notEqual(sideRoot, h.root);
  assert.equal(h.runtime.store.readLabels(h.root)?.integrity, 'untrusted');
});

test('an admitted but unsubmitted question turn restarts under its same receipt and deadline without another effect', async (t) => {
  let entered = false;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  const h = await resumedQuestion(t, {
    beforeAdmission: async ({ requestId }) => {
      if (!entered && requestId.startsWith('slice-question-')) {
        entered = true;
        await held;
        throw new Error('Coordinator closing.');
      }
    },
  });
  await h.say('Tuesday works for me');
  await until(() => entered);
  const owner = h.runtime.conversationRequests.resumptions;
  const answers = owner.pending();
  const delivery = owner.delivery(answers, h.root);
  const attempt = h.runtime.store.beginRun(h.chat.id, delivery.requestId, { rootRunId: h.root });
  const admissions = new FollowThroughs(h.runtime.store.db);
  const original = admissions.snapshot(h.root)!;
  admissions.observe({ ...original, sourceRunId: attempt.id });
  h.runtime.attachments.admit(attempt, questionContinuationContent(answers), [], {
    provider: 'openai',
    model: 'gpt-4.1',
  });
  const closing = h.close();
  release();
  await closing;
  await h.restart();
  await until(() => h.runtime.workItems.outcomeFor(attempt.id)?.outcome === 'done');
  await h.done();
  assert.equal(h.runtime.store.latestRun(h.chat.id)!.id, attempt.id);
  assert.equal(h.runtime.store.latestRun(h.chat.id)!.deadline, attempt.deadline);
});

test('Pi completion before application settlement cannot replay the original question effect after restart', async (t) => {
  const h = await resumedQuestion(t);
  await h.say('Tuesday works for me');
  await h.done();
  const run = h.runtime.store.latestRun(h.chat.id)!;
  h.runtime.store.db.prepare("UPDATE runs SET status='running' WHERE id=?").run(run.id);
  h.runtime.store.db
    .prepare("UPDATE conversation_question_deliveries SET status='pending' WHERE rootRunId=?")
    .run(h.root);
  await h.restart();
  await h.done();
});

for (const correction of ['none', 'withdrawn', 'pending', 'delivered', 'accepted'] as const)
  test(`two coalesced answers preserve the sibling after ${correction} correction`, async (t) => {
    const inputs: string[] = [];
    const h = await resumedQuestion(
      t,
      {},
      {
        twoQuestions: true,
        resumeWait: correction === 'accepted',
        onResumeInput: (input) => inputs.push(input),
      },
    );
    let resume = async () => {};
    if (correction === 'withdrawn' || correction === 'pending') {
      const seed = h.runtime.store.beginRun(h.chat.id, 'seed-coalesced-item');
      h.runtime.requesters.recordRun(seed.id, 'owner');
      const item = h.runtime.workItems.open(
        h.chat.id,
        'owner',
        {
          title: 'Coalesced visit',
          doneWhen: 'Return the checked visit total.',
          authority: 'read',
        },
        {
          chatId: h.chat.id,
          account: 'owner',
          runId: seed.id,
          taskId: 'coalesced-item',
          stopEpoch: 0,
        },
      ).item;
      h.runtime.store.finishRun(seed.id, 'completed');
      h.runtime.workItems.executions.bind(h.root, h.runtime.workItems.executions.capture(item.id));
      h.runtime.workItems.executions.rememberOrigin(item.id, h.root, true);
      const paused = await h.runtime.workControls.pause('owner', item.id, {
        operationId: 'pause-coalesced',
        expectedRevision: item.revision,
      });
      resume = async () => {
        await h.runtime.workControls.resume('owner', item.id, {
          operationId: 'resume-coalesced',
          expectedRevision: paused.item.revision,
        });
      };
    }
    await h.say('Tuesday works for me, at 09:00');
    const rows = h.runtime.userRequests.list(h.chat.id, 'owner').requests;
    const a = rows.find((row) => row.title === question)!;
    const b = rows.find((row) => row.title === 'Which morning works?')!;
    if (correction === 'accepted') {
      await until(() =>
        h.runtime.store
          .slicesOf(h.root)
          .some(
            (run) =>
              run.status === 'completed' &&
              h.runtime.workItems.outcomeFor(run.id)?.outcome === 'wait',
          ),
      );
      h.runtime.store.db
        .prepare("UPDATE conversation_question_deliveries SET status='pending' WHERE rootRunId=?")
        .run(h.root);
      await h.say('Correct day to withdrawn');
      await h.runtime.conversationRequests.advance();
      await h.restart();
      await h.runtime.conversationRequests.advance();
      assert.equal(
        h.runtime.store.slicesOf(h.root).length,
        2,
        'accepted Pi input must not repeat effects after correction',
      );
      assert.equal(h.runtime.conversationRequests.resumptions.pending().length, 0);
      const messages = (await h.runtime.transcript(h.chat.id)).entries.flatMap(
        (entry) => entry.model ?? [],
      );
      assert.equal(
        messages.filter(
          (message) => message.role === 'toolResult' && message.toolName === 'calculate',
        ).length,
        1,
      );
      return;
    }
    if (correction === 'withdrawn' || correction === 'pending') {
      await until(() => h.runtime.store.latestRun(h.chat.id)?.status === 'completed');
      await h.runtime.conversationRequests.advance();
      const owner = h.runtime.conversationRequests.resumptions;
      const before = await until(() => {
        const answers = owner.pending();
        return (
          answers.length === 2 && answers.every((answer) => answer.deliveryId !== null) && answers
        );
      });
      assert.equal(before.length, 2);
      assert.equal(before[0]!.deliveryId, before[1]!.deliveryId);
      const oldDelivery = before[0]!.deliveryId!;
      await h.say(`Correct day to ${correction}`);
      assert.ok(
        owner.pending().some((answer) => `conversation-${answer.requestId}` === b.id),
        'the still-valid sibling remains owed',
      );
      assert.equal(owner.getDelivery(oldDelivery).status, 'cancelled');
      await resume();
      if (correction === 'pending') {
        await h.runtime.conversationRequests.advance();
        assert.equal(inputs.length, 0, 'the reopened question still blocks the original task');
        await h.restart();
        assert.ok(
          h.runtime.conversationRequests.resumptions
            .pending()
            .some((answer) => `conversation-${answer.requestId}` === b.id),
        );
        await h.say('Tuesday is the corrected day.');
      }
    }
    await h.done();
    const input = [...new Set(inputs)];
    assert.equal(input.length, 1);
    assert.ok(input[0]!.includes(b.id.replace('conversation-', '')));
    assert.ok(input[0]!.includes('09:00'));
    assert.equal(input[0]!.includes(a.id.replace('conversation-', '')), correction !== 'withdrawn');
    if (correction === 'delivered') {
      await h.say('Correct day to withdrawn');
      assert.equal(h.runtime.conversationRequests.resumptions.pending().length, 0);
      await h.restart();
      await h.runtime.conversationRequests.advance();
      await h.done();
      assert.equal(new Set(inputs).size, 1, 'a delivered sibling does not replay');
    }
    assert.equal(
      h.runtime.store.db
        .prepare(
          "SELECT COUNT(*) AS n FROM conversation_question_deliveries WHERE status='delivered'",
        )
        .get()!.n,
      1,
    );
  });

test('sequential answers attach to the existing unsent delivery even when the resumed task must wait', async (t) => {
  let release!: () => void;
  let answering = false;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  const inputs: string[] = [];
  const h = await resumedQuestion(
    t,
    {},
    {
      twoQuestions: true,
      sequentialAnswers: true,
      resumeWait: true,
      secondAnswerHold: held,
      onAnswer: () => {
        answering = true;
      },
      onResumeInput: (input) => inputs.push(input),
    },
  );
  await h.say('Tuesday is the first answer.');
  const firstDelivery = await until(() =>
    h.runtime.store.db
      .prepare("SELECT id,afterRunId FROM conversation_question_deliveries WHERE status='pending'")
      .get(),
  );
  const firstDeliveryId = String(firstDelivery.id);
  const second = h.say('Tuesday, the second answer is 09:00.');
  await until(() => answering);
  assert.equal(
    h.runtime.store.db
      .prepare("SELECT deliveryId FROM conversation_question_answers WHERE answerQuote='09:00'")
      .get()!.deliveryId,
    null,
  );
  release();
  await second;
  await until(() =>
    h.runtime.store
      .slicesOf(h.root)
      .some(
        (run) =>
          run.status === 'completed' && h.runtime.workItems.outcomeFor(run.id)?.outcome === 'wait',
      ),
  );
  await h.runtime.conversationRequests.advance();
  assert.equal(
    h.runtime.store.slicesOf(h.root).length,
    2,
    'a legitimate wait cannot hide a second continuation',
  );
  const delivery = h.runtime.store.db
    .prepare('SELECT id,afterRunId FROM conversation_question_deliveries WHERE id=?')
    .get(firstDeliveryId)!;
  assert.deepEqual(delivery, firstDelivery);
  assert.equal(new Set(inputs).size, 1);
  const input = inputs[0]!;
  assert.match(input, /"answer":"Tuesday"/);
  assert.match(input, /"answer":"09:00"/);
  await h.restart();
  await h.runtime.conversationRequests.advance();
  assert.equal(h.runtime.store.slicesOf(h.root).length, 2);
  assert.equal(
    h.runtime.store.db
      .prepare('SELECT COUNT(*) AS n FROM conversation_question_answers WHERE deliveryId=?')
      .get(firstDeliveryId)!.n,
    2,
  );
  assert.equal(
    (await h.runtime.transcript(h.chat.id)).entries
      .flatMap((entry) => entry.model ?? [])
      .filter(
        (message) =>
          message.role === 'toolResult' && message.toolName === 'calculate' && !message.isError,
      ).length,
    1,
  );
});

test('a side turn starting after the busy precheck retains the owed question delivery through restart', async (t) => {
  let release!: () => void;
  let sideEntered = false;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  const h = await resumedQuestion(
    t,
    {},
    {
      sideHold: held,
      onSide: () => {
        sideEntered = true;
      },
    },
  );
  const scope = h.runtime.store.db
    .prepare('SELECT scope,stopEpoch FROM run_follow_through WHERE sourceRunId=?')
    .get(h.root)!;
  const attempts = h.runtime.modelFallback.attempts.bind(h.runtime.modelFallback);
  let side: Promise<void> | undefined;
  let raced = false;
  h.runtime.modelFallback.attempts = (runId) => {
    const result = attempts(runId);
    if (!raced && runId === h.root) {
      raced = true;
      side = h.say('Tell me about something unrelated');
    }
    return result;
  };
  await h.say('Tuesday works for me');
  await until(() => sideEntered);
  await h.runtime.conversationRequests.advance();
  assert.equal(
    h.runtime.store.db.prepare('SELECT status FROM conversation_question_deliveries').get()!.status,
    'pending',
  );
  await h.runtime.conversationRequests.close();
  release();
  await side;
  await h.restart();
  await h.done();
  assert.deepEqual(
    h.runtime.store.db
      .prepare('SELECT scope,stopEpoch FROM run_follow_through WHERE sourceRunId=?')
      .get(h.root),
    scope,
  );
  assert.equal(
    h.runtime.store.db
      .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE id LIKE 'question-resume-failed-%'")
      .get()!.n,
    0,
  );
});

test('a transient local model-receipt lookup holds the original obligation without retrying a provider', async (t) => {
  const h = await resumedQuestion(t);
  const attempts = h.runtime.modelFallback.attempts.bind(h.runtime.modelFallback);
  let ready = false;
  let failed = false;
  h.runtime.modelFallback.attempts = (runId) => {
    if (runId === h.root && !ready) {
      failed = true;
      throw new Error('Synthetic receipt lookup unavailable.');
    }
    return attempts(runId);
  };
  await h.say('Tuesday works for me');
  await until(() => failed);
  await h.runtime.conversationRequests.advance();
  assert.equal(
    h.runtime.store.db.prepare('SELECT status FROM conversation_question_deliveries').get()!.status,
    'pending',
  );
  assert.equal(h.runtime.store.slicesOf(h.root).length, 1);
  ready = true;
  await h.runtime.conversationRequests.advance();
  await h.done();
});

test('an answer-root done outcome cannot discharge the separate original task', async (t) => {
  const h = await resumedQuestion(t, {}, { answerOutcome: true });
  await h.say('Tuesday works for me');
  await h.done();
});

for (const admitted of [false, true])
  test(`withdrawal during an unsent admission fences stale answers, admitted=${admitted}`, async (t) => {
    let changed = false;
    const inputs: string[] = [];
    let withdrawn = '';
    let admittedDeadline: number | undefined;
    const h = await resumedQuestion(
      t,
      {
        beforeAdmission: async ({ requestId }) => {
          if (changed || !requestId.startsWith('slice-question-')) return;
          changed = true;
          if (admitted) {
            const answers = h.runtime.conversationRequests.resumptions.pending();
            const attempt = h.runtime.store.beginRun(h.chat.id, requestId, { rootRunId: h.root });
            admittedDeadline = attempt.deadline;
            const admissions = new FollowThroughs(h.runtime.store.db);
            admissions.observe({ ...admissions.snapshot(h.root)!, sourceRunId: attempt.id });
            h.runtime.attachments.admit(attempt, questionContinuationContent(answers), [], {
              provider: 'openai',
              model: 'gpt-4.1',
            });
            h.runtime.store.finishRun(attempt.id, 'interrupted');
          }
          const request = h.runtime.userRequests
            .list(h.chat.id, 'owner')
            .requests.find((row) => row.title === question)!;
          withdrawn = request.id.replace('conversation-', '');
          const correction = h.runtime.store.beginRun(h.chat.id, 'withdraw-before-question-submit');
          h.runtime.requesters.recordRun(correction.id, 'owner');
          h.runtime.conversationRequests.resolve(
            {
              id: request.id,
              status: 'withdrawn',
              expectedRevision: Number(request.revision),
              reason: 'The question is no longer needed.',
            },
            h.chat.id,
            'withdraw-during-admission',
            correction,
            'owner',
            null,
          );
          h.runtime.store.finishRun(correction.id, 'completed');
        },
      },
      { twoQuestions: true, onResumeInput: (input) => inputs.push(input) },
    );
    await h.say('Tuesday works for me, at 09:00');
    await until(() =>
      h.runtime.store.db
        .prepare("SELECT 1 FROM conversation_question_deliveries WHERE status='cancelled'")
        .get(),
    );
    assert.equal(h.runtime.store.slicesOf(h.root).length, admitted ? 2 : 1);
    assert.equal(h.runtime.conversationRequests.resumptions.pending().length, 1);
    await h.done(admitted ? 3 : 2);
    if (admitted) assert.equal(h.runtime.store.slicesOf(h.root).at(-1)!.deadline, admittedDeadline);
    assert.ok(inputs.every((input) => !input.includes(withdrawn)));
    assert.ok(inputs.every((input) => input.includes('09:00')));
    assert.equal(
      h.runtime.store.db
        .prepare(
          "SELECT COUNT(*) AS n FROM journal_entries WHERE id LIKE 'question-resume-failed-%'",
        )
        .get()!.n,
      0,
      'correcting a cancelled batch must not report failure while its sibling resumes',
    );
  });

for (const correction of ['pending', 'withdrawn'] as const)
  test(`a question corrected to ${correction} cannot resume from its superseded answer`, async (t) => {
    const h = await resumedQuestion(t, {}, { correction });
    await h.say('Tuesday works for me');
    await until(() => h.runtime.store.latestRun(h.chat.id)?.status === 'completed');
    await h.runtime.conversationRequests.advance();
    assert.equal(h.runtime.store.slicesOf(h.root).length, 1);
    assert.equal(h.runtime.userRequests.list(h.chat.id, 'owner').requests[0]!.status, correction);
  });

test('Pause holds an answered obligation for its exact item and owner Resume starts the original result once', async (t) => {
  const h = await resumedQuestion(t);
  const seed = h.runtime.store.beginRun(h.chat.id, 'seed-item')!;
  h.runtime.requesters.recordRun(seed.id, 'owner');
  const item = h.runtime.workItems.open(
    h.chat.id,
    'owner',
    { title: 'Visit calculation', doneWhen: 'Return the visit day and checked total.' },
    { chatId: h.chat.id, account: 'owner', runId: seed.id, taskId: 'question-item', stopEpoch: 0 },
  ).item;
  h.runtime.store.finishRun(seed.id, 'completed');
  h.runtime.workItems.executions.bind(h.root, h.runtime.workItems.executions.capture(item.id));
  h.runtime.workItems.executions.rememberOrigin(item.id, h.root, true);
  const paused = await h.runtime.workControls.pause('owner', item.id, {
    operationId: 'pause-question',
    expectedRevision: item.revision,
  });
  assert.equal(paused.item.status, 'paused');
  await h.say('Tuesday works for me');
  await until(() => h.runtime.store.latestRun(h.chat.id)?.status === 'completed');
  await h.runtime.conversationRequests.advance();
  assert.equal(h.runtime.store.slicesOf(h.root).length, 1);
  await until(
    () =>
      h.runtime.store.db
        .prepare(
          "SELECT COUNT(*) AS n FROM conversation_question_deliveries WHERE status='pending'",
        )
        .get()!.n === 1,
  );
  await h.runtime.workControls.resume('owner', item.id, {
    operationId: 'resume-question',
    expectedRevision: paused.item.revision,
  });
  await h.done();
});

test('completion recorded by the exact linked item owner prevents needless question continuation', async (t) => {
  const h = await resumedQuestion(t);
  const seed = h.runtime.store.beginRun(h.chat.id, 'seed-completed-item')!;
  h.runtime.requesters.recordRun(seed.id, 'owner');
  const meta = {
    chatId: h.chat.id,
    account: 'owner',
    runId: seed.id,
    taskId: 'completed-question-item',
    stopEpoch: 0,
  };
  const item = h.runtime.workItems.open(
    h.chat.id,
    'owner',
    { title: 'Visit calculation', doneWhen: 'Return the visit day and checked total.' },
    meta,
  ).item;
  h.runtime.workItems.executions.bind(h.root, h.runtime.workItems.executions.capture(item.id));
  h.runtime.workItems.close(
    h.chat.id,
    'owner',
    {
      id: item.id,
      expectedRevision: item.revision,
      status: 'done',
      evidence: 'The owner checked the completed task independently.',
    },
    { ...meta, taskId: 'close-question-item' },
  );
  h.runtime.store.finishRun(seed.id, 'completed');
  await h.say('Tuesday works for me');
  await until(() =>
    h.runtime.store.db
      .prepare("SELECT 1 FROM conversation_question_deliveries WHERE status='completed'")
      .get(),
  );
  assert.equal(h.runtime.store.slicesOf(h.root).length, 1);
});

for (const change of ['stop', 'share-revoke'] as const)
  test(`an answered question cannot renew the original authority after ${change}`, async (t) => {
    let release!: () => void;
    let answering = false;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    t.after(() => release());
    const h = await resumedQuestion(
      t,
      {},
      {
        answerHold: hold,
        onAnswer: () => {
          answering = true;
        },
      },
    );
    const answer = h.say('Tuesday works for me');
    await until(() => answering);
    if (change === 'stop') {
      release();
      await h.runtime.stop(h.chat.id);
    } else {
      for (const shared of [true, false])
        h.runtime.privacy.share({
          subject: 'bot',
          id: h.bot.id,
          person: 'account:partner',
          shared,
          actor: 'owner',
          actionId: randomUUID(),
        });
      release();
    }
    await answer;
    await until(() =>
      h.runtime.store.db
        .prepare("SELECT 1 FROM conversation_question_deliveries WHERE status='cancelled'")
        .get(),
    );
    assert.equal(h.runtime.store.slicesOf(h.root).length, 1);
  });
