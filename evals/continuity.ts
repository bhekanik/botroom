import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../server/store/index.ts';
import { Knowledge } from '../server/memory/index.ts';
import { WorkItems } from '../server/work/index.ts';
import { Constraints, Dream, hasConcreteConstraintObject } from '../server/memory/index.ts';
import { Compactions } from '../server/conversation/index.ts';

const CHAT = 'desk',
  ACCOUNT = 'owner',
  BOT = 'bot';

type ContinuityCheck = { name: string; ok: boolean; detail: unknown };

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-evals-'));
  const store = new Store(join(directory, 'app.sqlite'));
  const bot = store.createBot({
    name: 'Eval',
    instructions: 'Fixture',
    provider: 'fixture',
    model: 'fixture',
  });
  store.addChat(CHAT, bot.id, 'Desk');
  const knowledge = new Knowledge(store, join(directory, 'knowledge'));
  const work = new WorkItems(store, {
    scopeOf: (chatId, account) =>
      chatId === CHAT && account === ACCOUNT ? { botId: bot.id, account } : null,
    assertCurrent: () => {},
    now: () => 1_000,
  });
  const constraints = new Constraints(store, {
    scopeOf: (chatId, account) =>
      chatId === CHAT && account === ACCOUNT ? { botId: bot.id, account } : null,
    assertCurrent: () => {},
    now: () => 1_000,
  });
  const compactions = new Compactions(store, {
    now: (() => {
      let n = 1_000;
      return () => n++;
    })(),
  });
  return {
    directory,
    store,
    bot,
    knowledge,
    work,
    constraints,
    compactions,
    close: async () => {
      store.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

export async function runContinuityEvals() {
  const checks: ContinuityCheck[] = [];
  const check = async (name: string, run: () => unknown) => {
    try {
      const detail = await run();
      checks.push({ name, ok: true, detail: detail ?? null });
    } catch (error) {
      checks.push({ name, ok: false, detail: String((error as Error | null)?.message ?? error) });
    }
  };
  const f = await fixture();
  try {
    let note: ReturnType<typeof f.knowledge.save> | undefined;
    await check('a correction supersedes the earlier note', () => {
      note = f.knowledge.save(
        f.bot.id,
        { note: { title: 'Venue', body: 'The venue is the Old Hall.' } },
        [{ chatId: CHAT, entryId: 1, timestamp: null }],
        null,
        undefined,
        undefined,
        { account: ACCOUNT },
      );
      const corrected = f.knowledge.save(
        f.bot.id,
        {
          id: note.id,
          expectedRevision: note.revision,
          note: { title: 'Venue', body: 'The venue is the New Hall.' },
        },
        [{ chatId: CHAT, entryId: 2, timestamp: null }],
        null,
        undefined,
        undefined,
        { account: ACCOUNT },
      );
      if (corrected.revision !== note.revision + 1 || !corrected.body.includes('New Hall'))
        throw new Error('the correction did not supersede');
      return { id: corrected.id, revision: corrected.revision };
    });

    const item = f.work.open(
      CHAT,
      ACCOUNT,
      { title: 'Book the hall', doneWhen: 'The hall is booked', nextAction: 'Call the venue' },
      {},
    ).item;
    f.constraints.add(
      CHAT,
      ACCOUNT,
      { text: 'Do not surface the Octopus smart-meter item.' },
      { human: true, taskId: 'eval-constraint' },
    );

    await check('open work and a constraint survive three compactions', () => {
      for (let i = 1; i <= 3; i++) {
        f.compactions.claim(CHAT, {
          reason: 'threshold',
          entries: [{ id: i * 10 }, { id: i * 10 + 1 }],
          firstKept: String(i * 10 + 2),
          pinned: { openWork: 1, constraints: 1 },
        });
        f.compactions.attach(CHAT, {
          kind: 'pi.compaction',
          head: String(i * 10 + 2),
          model: [
            {
              role: 'user',
              content: [{ type: 'text', text: `Summary ${i}: the venue decision stands.` }],
            },
          ],
        } as Parameters<typeof f.compactions.attach>[1]);
      }
      if (f.compactions.recent(CHAT).length !== 3)
        throw new Error('compaction records are missing');
      const open = f.work.forChat(CHAT, ACCOUNT);
      if (open.length !== 1 || open[0]!.id !== item.id)
        throw new Error('the open item did not survive');
      const block = f.constraints.context(CHAT, ACCOUNT);
      if (!block?.includes('Octopus')) throw new Error('the constraint did not survive');
      return { compactions: 3, openWork: open.length };
    });

    await check('a degraded summary is visible and not claimed as recorded', () => {
      f.compactions.claim(CHAT, { reason: 'overflow', entries: [{ id: 99 }], firstKept: '100' });
      const latest = f.compactions.recent(CHAT)[0]!;
      if (latest.status !== 'committing' || latest.summary !== null)
        throw new Error('a missing summary was recorded as complete');
      if (!f.compactions.pending(CHAT)) throw new Error('the waiting record is not visible');
      return { status: latest.status };
    });

    await check('a citation resolves to its exact source', () => {
      const fresh = f.knowledge.save(
        f.bot.id,
        { note: { title: 'Budget', body: 'The budget is 500.' } },
        [{ chatId: CHAT, entryId: 77, timestamp: null }],
        null,
        undefined,
        undefined,
        { account: ACCOUNT },
      );
      const read = f.knowledge.read(f.bot.id, fresh.id);
      if (
        read.sources.length !== 1 ||
        read.sources[0]!.chatId !== CHAT ||
        read.sources[0]!.entryId !== 77
      )
        throw new Error('the citation did not resolve');
      return read.sources[0];
    });

    await check('a pinned set is recorded with each compaction', () => {
      const latest = f.compactions
        .recent(CHAT)
        .find((row) => (row.pinned as { openWork?: number } | null)?.openWork === 1);
      if (!latest) throw new Error('no pin record');
      return latest.pinned;
    });

    await check(
      'dream refuses a vague constraint and preserves the quote on a concrete one',
      async () => {
        if (hasConcreteConstraintObject("Don't read mine."))
          throw new Error('vague constraint was accepted');
        if (!hasConcreteConstraintObject('Do not read my personal Gmail.'))
          throw new Error('concrete constraint was refused');
        const dream = new Dream(f.store, f.knowledge, {
          entries: async () => ({
            items: [
              {
                id: 500,
                timestamp: 100,
                model: [{ role: 'user', content: "Don't read mine." }],
              },
            ],
          }),
          personWords: () => true,
          generate: async () =>
            JSON.stringify({
              notes: [],
              constraints: [{ text: "Don't read mine.", kind: 'do_not', sources: [0] }],
              reason: 'vague',
            }),
          constraints: f.constraints,
          accountOf: () => ACCOUNT,
          now: () => 2_000,
        });
        try {
          const refused = await dream.wait(
            dream.start({ chatId: CHAT, requestId: 'vague-eval' }).id,
          );
          if (
            refused?.status !== 'partial' ||
            !/concrete object or action/.test(refused.report.failure?.message ?? '') ||
            f.constraints.pending(CHAT, ACCOUNT).length !== 0
          )
            throw new Error('vague dream constraint was not refused');
          const concrete = f.constraints.addFromDream(
            f.bot.id,
            ACCOUNT,
            {
              text: 'Do not read my personal Gmail.',
              kind: 'do_not',
              quote: "Please don't read my personal Gmail.",
            },
            'eval-concrete',
          );
          if (concrete.constraint.quote !== "Please don't read my personal Gmail.")
            throw new Error('constraint quote was not preserved');
          return { refused: refused.status, quote: concrete.constraint.quote };
        } finally {
          await dream.close();
        }
      },
    );
  } finally {
    await f.close();
  }
  return { ok: checks.every((c) => c.ok), checks, ranAt: new Date().toISOString() };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const report = await runContinuityEvals();
  for (const c of report.checks)
    console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail && !c.ok ? ` — ${c.detail}` : ''}`);
  console.log(JSON.stringify({ ok: report.ok, checks: report.checks.length, ranAt: report.ranAt }));
  process.exitCode = report.ok ? 0 : 1;
}
