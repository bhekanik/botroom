import test from 'node:test';
import assert from 'node:assert/strict';
import { unverifiedLinks, markUncheckedLinks } from '../../server/conversation/result-links.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { PiPart } from '../../server/conversation/index.ts';

const input = (runId: string, text: string) => ({
  id: `in-${runId}`,
  kind: 'botroom.input',
  data: { runId },
  model: [{ role: 'user', content: text, timestamp: 1 }],
});
const said = (id: number, text: string, ...parts: PiPart[]) => ({
  id,
  model: [{ role: 'assistant', content: [{ type: 'text', text }, ...parts], timestamp: 2 }],
});
const call = (id: string, args: Record<string, unknown>) => ({
  type: 'toolCall',
  id,
  name: 'web_read',
  arguments: args,
});
const result = (entryId: number, toolCallId: string, text: string, isError = false) => ({
  id: entryId,
  model: [
    {
      role: 'toolResult',
      toolCallId,
      toolName: 'web_read',
      content: [{ type: 'text', text }],
      isError,
      timestamp: 3,
    },
  ],
});

test('a link in a reply is kept only when the request read it, made it or was given it (D-723)', () => {
  const entries = [
    input('r1', 'Compare https://flats.example/a and the second one'),
    said(2, 'On it.', call('c1', { url: 'https://flats.example/b' })),
    result(3, 'c1', 'Flat B: R12,400. Agent: https://agents.example/jo'),
    said(4, 'Reading the third.', call('c2', { url: 'https://flats.example/c' })),
    result(5, 'c2', 'fetch failed', true),
    said(
      6,
      [
        'Flat A https://flats.example/a/ wins.',
        'B: [listing](https://flats.example/b) via [agent](https://agents.example/jo#contact).',
        'C: https://flats.example/c is down.',
        'Sheet: https://docs.google.com/spreadsheets/d/SHEET123/edit',
        'Also see [the council](https://council.example/rates) and ![map](https://maps.example/x.png).',
        'Plain http://flats.example/b works too.',
      ].join('\n'),
    ),
  ];
  assert.deepEqual(
    unverifiedLinks(entries, ['r1'], { given: [], made: ['SHEET123'] }).map(({ entryId, url }) => [
      entryId,
      url,
    ]),
    [
      [6, 'https://flats.example/c'],
      [6, 'https://council.example/rates'],
      [6, 'https://maps.example/x.png'],
    ],
  );
  assert.deepEqual(
    unverifiedLinks(entries, ['r1'], { given: ['https://council.example/rates'], made: [] }).map(
      ({ url }) => url,
    ),
    [
      'https://flats.example/c',
      'https://docs.google.com/spreadsheets/d/SHEET123/edit',
      'https://maps.example/x.png',
    ],
    'a given address counts, a made item only through its reference',
  );
  assert.deepEqual(
    unverifiedLinks(entries, ['other'], { given: [], made: [] }),
    [],
    'only the request’s own runs are checked',
  );
});

test('an unchecked address stays readable, but is not rendered as a link or image', () => {
  const text =
    'C: https://flats.example/c is down. See [the council](https://council.example/rates). ![map](https://maps.example/x.png) Keep https://flats.example/b.';
  const links = [
    { url: 'https://flats.example/c', readFailed: true },
    { url: 'https://council.example/rates' },
    { url: 'https://maps.example/x.png' },
  ];
  assert.equal(
    markUncheckedLinks(text, links),
    'C: `https://flats.example/c` (could not open) is down. See the council (`https://council.example/rates`, not checked). map (`https://maps.example/x.png`, not checked) Keep https://flats.example/b.',
  );
  assert.equal(markUncheckedLinks(text, []), text);
});

test('an earlier link from the person counts; repeating a bot link or an internal input does not verify it', () => {
  const entries = [
    input('person', 'Here is the archive https://archive.example/index'),
    said(2, 'Another archive is https://guessed.example/archive'),
    input('internal', 'Consider https://internal.example/archive'),
    input('current', 'Remind me where the archives are.'),
    said(
      3,
      'https://archive.example/index https://guessed.example/archive https://internal.example/archive',
    ),
  ];
  assert.deepEqual(
    unverifiedLinks(entries, ['current'], { priorPersonInput: (id) => id === 'person' }).map(
      (link) => link.url,
    ),
    ['https://guessed.example/archive', 'https://internal.example/archive'],
  );
});

test('an attempted read needs a result and a successful retry clears a failure marker', () => {
  const url = 'https://archive.example/index';
  const attempt = [input('r1', 'Find the archive'), said(1, '', call('read', { url }))];
  assert.deepEqual(unverifiedLinks([...attempt, said(2, url)], ['r1']), [{ entryId: 2, url }]);
  assert.deepEqual(
    unverifiedLinks([...attempt, result(2, 'read', 'Read failed', true), said(3, url)], ['r1']),
    [{ entryId: 3, url, readFailed: true }],
  );
  assert.deepEqual(
    unverifiedLinks(
      [
        ...attempt,
        result(2, 'read', 'Read failed', true),
        said(3, '', call('retry', { url })),
        result(4, 'retry', 'Here is the archive'),
        said(5, url),
      ],
      ['r1'],
    ),
    [],
  );
  assert.deepEqual(
    unverifiedLinks(
      [
        input('r2', 'Check visitor info'),
        said(
          1,
          '',
          call('read', {
            url: 'https://www.sanbi.org/gardens/lowveld/visitor-information/information/',
          }),
        ),
        result(
          2,
          'read',
          '{"status":"ok","url":"https://www.sanbi.org/gardens/lowveld/visitor-information/information/"}',
        ),
        said(
          3,
          '[Visitor information](https://sanbi.org/gardens/lowveld/visitor-information/information)',
        ),
      ],
      ['r2'],
    ),
    [],
  );
});

test(
  'a settled request marks an unchecked link in the journal and transcript without removing it',
  { timeout: 20000 },
  async (t) => {
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { createModels } = await import('@earendil-works/pi-ai/models');
    const { openaiProvider } = await import('@earendil-works/pi-ai/providers/openai');
    const { createAssistantMessageEventStream } =
      await import('@earendil-works/pi-ai/utils/event-stream');
    const { BACKGROUND_CONTEXT } = await import('@earendil-works/chord/context');
    const { createRuntime } = await import('../../server/runtime/compose.ts');
    const { annotateLinks } = await import('../../server/conversation/result-links.ts');
    const REPLY =
      'Flat: https://given.example/a. Office: https://memory.example/office. Guide: https://notes.example/guide. Contact: https://other.example/contact. Record: https://private.example/record.';
    const models = createModels();
    models.setProvider(openaiProvider());
    models.streamSimple = (model, context) => {
      const repair = context.messages.some(
        (message) =>
          message.role === 'user' &&
          JSON.stringify(message.content).includes('last turn stopped without run_outcome'),
      );
      const outcome = context.messages.some(
        (message) =>
          message.role === 'toolResult' && message.toolName === 'run_outcome' && !message.isError,
      );
      const tool = repair && !outcome;
      const message: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: tool
          ? [
              {
                type: 'toolCall',
                id: 'checked-choice',
                name: 'run_outcome',
                arguments: {
                  outcome: 'done',
                  reason: 'The comparison is complete.',
                  evidence: 'The given flat is the better choice.',
                  pick: 'The given flat',
                },
              },
            ]
          : [{ type: 'text', text: repair ? '' : REPLY }],
        stopReason: tool ? 'toolUse' : 'stop',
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
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      });
      return stream;
    };
    const dir = await mkdtemp(join(tmpdir(), 'botroom-result-links-'));
    const runtime = await createRuntime(dir, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
      keySecret: 'a-test-secret-that-is-long-enough',
    });
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot({ name: 'LinkBot' });
    const chat = await runtime.desks.ensure(bot.id, 'owner');
    runtime.aboutYou.add('owner', { text: 'My office directory is https://memory.example/office' });
    runtime.knowledge.save(
      bot.id,
      { note: { title: 'Local guide', body: 'https://notes.example/guide' } },
      [],
    );
    runtime.knowledge.save(
      bot.id,
      {
        note: {
          title: 'Restricted record',
          body: 'https://private.example/record',
          sensitivity: 'sensitive',
        },
      },
      [],
    );
    const other = runtime.createBot({ name: 'Other bot' }, 'account:other');
    runtime.knowledge.save(
      other.id,
      { note: { title: 'Private contact', body: 'https://other.example/contact' } },
      [],
    );
    const submission = await runtime.submit(
      chat.id,
      'Which is better, https://given.example/a or the other one?',
      'links-1',
      null,
      { source: 'owner', words: 'person', account: 'owner' },
    );
    await submission.wait(BACKGROUND_CONTEXT);
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    for (
      let i = 0;
      i < 100 &&
      !runtime.store.db
        .prepare("SELECT 1 FROM journal_entries WHERE chatId=? AND authorKind='bot'")
        .get(chat.id);
      i++
    )
      await pause(30);
    const removals = runtime.resultLinks.removals(chat.id);
    assert.deepEqual(
      [...removals.values()]
        .flat()
        .map((link) => link.url)
        .sort(),
      ['https://other.example/contact', 'https://private.example/record'],
    );
    const entries = (await runtime.transcript(chat.id)).entries;
    const recovery = entries.find((entry) => entry.data?.coordinator && entry.data?.after);
    assert.equal(recovery?.data?.keepPreviousReply, true);
    assert.deepEqual(recovery.model, []);
    const shown = annotateLinks(entries, removals)
      .flatMap((entry) => entry.model ?? [])
      .filter((m) => m.role === 'assistant')
      .map((m) => (m.content as PiPart[]).map((p) => p.text).join(''))
      .filter(Boolean);
    const expected =
      'Flat: https://given.example/a. Office: https://memory.example/office. Guide: https://notes.example/guide. Contact: `https://other.example/contact` (not checked). Record: `https://private.example/record` (not checked).';
    assert.deepEqual(shown, [expected]);
    const rows = runtime.store.db
      .prepare("SELECT payloadJson,runId FROM journal_entries WHERE chatId=? AND authorKind='bot'")
      .all(chat.id);
    assert.equal(rows.length, 1, 'silent checked recovery preserves one original journal reply');
    const root = runtime.store.db
      .prepare('SELECT id FROM runs WHERE chatId=? AND requestId=?')
      .get(chat.id, 'links-1')!.id;
    assert.equal(
      rows[0]!.runId,
      root,
      'the reply keeps its original run provenance, not the coordinator input',
    );
    assert.equal(
      runtime.workItems.outcomeFor(runtime.store.latestRun(chat.id)!.id)?.outcome,
      'done',
    );
    const journal = JSON.parse(String(rows[0]!.payloadJson));
    assert.equal(journal.text, expected);
  },
);
