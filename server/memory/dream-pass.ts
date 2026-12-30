import { journalIdOf } from '../conversation/index.ts';
import { safeExcerpt } from '../models/index.ts';
import { maxConfidentiality, sensitive, standingTaintConfidentiality } from '../trust/index.ts';
import type { Confidentiality } from '../trust/index.ts';
import { hash, parse } from './dream-encoding.ts';
import { DreamConflict, DreamFailure } from './dream-failures.ts';
import { intentOf, planEffects } from './dream-plan.ts';
import { markNotesRead, planPromotions, promotableNotes } from './dream-promotion.ts';
import { RECORD_CHARS, RECORD_ROWS, readRecord, withRecord } from './dream-record-sources.ts';
import type {
  DreamCursor,
  DreamEffect,
  DreamIntent,
  DreamNoteEffect,
  DreamJob,
  DreamPhase,
  DreamReport,
  DreamSourceText,
  DreamWindowChat,
} from './dream-records.ts';
import type { Dream } from './dream.ts';

export async function run(
  dream: Dream,
  id: string,
  controller: AbortController,
  recover = false,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined,
    phase: DreamPhase = recover ? 'publication' : 'boundary';
  const job = dream.job(id) as DreamJob,
    report = job.report;
  const setPhase = (value: DreamPhase) => {
    phase = value;
  };
  try {
    timer = setTimeout(
      () => {
        dream.moveJob(id, { type: 'expire' });
        controller.abort();
      },
      Math.max(0, job.deadline - dream.now()),
    );
    timer.unref();
    if (recover) {
      await dream.commitPlan(
        job,
        job.window as DreamWindowChat[],
        job.proposal as DreamEffect[],
        report,
        controller,
        setPhase,
        true,
      );
      return;
    }
    dream.db
      .prepare(
        'INSERT INTO dream_staging(jobId,generation) VALUES (?,?) ON CONFLICT(jobId) DO UPDATE SET generation=excluded.generation',
      )
      .run(id, dream.knowledge.generation());
    const window: DreamWindowChat[] = [],
      sources: DreamSourceText[] = [];
    let budget = 24000,
      remaining = 128,
      recordRows = RECORD_ROWS,
      recordChars = RECORD_CHARS;
    const allChats = dream.store
      .chats()
      .filter(
        (c) =>
          c.botId === job.botId &&
          dream.sameAudience(job.chatId, c.id) &&
          (!job.authority.only || c.id === job.chatId) &&
          dream.eligible(c.id),
      )
      .sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
    const lastChat = (
      dream.db.prepare('SELECT lastChat FROM dream_progress WHERE botId=?').get(job.botId) as
        | { lastChat: string }
        | undefined
    )?.lastChat;
    const position = allChats.findIndex((c) => c.id === lastChat) + 1;
    const selected = [...allChats.slice(position), ...allChats.slice(0, position)].slice(0, 20);
    report.scope = {
      botId: job.botId,
      totalChats: allChats.length,
      visitedChats: [],
      notVisited: allChats.length,
    };
    const upperBounds = await dream.bounded(job, controller, () =>
      dream.boundaries
        ? dream.boundaries(selected.map((c) => c.id))
        : Promise.all(
            selected.map(async (c) => ({
              chatId: c.id,
              upper: (await dream.entries(c.id, { order: 'descending' }, 1)).items[0]?.id,
            })),
          ),
    );
    phase = 'source';
    for (const chat of selected) {
      dream.check(job);
      if (!remaining) break;
      report.scope.visitedChats.push(chat.id);
      report.scope.notVisited--;
      if (!dream.eligible(chat.id)) {
        report.skipped.push({ chatId: chat.id, reason: 'excluded conversation' });
        continue;
      }
      const metadata = dream.metadata(chat.id);
      const cursor = parse(
        (
          dream.db.prepare('SELECT cursor FROM dream_cursors WHERE chatId=?').get(chat.id) as
            | { cursor: string }
            | undefined
        )?.cursor ?? null,
      ) as DreamCursor | null;
      const upper = upperBounds.find((b) => b.chatId === chat.id)?.upper;
      if (upper === undefined) continue;
      const { _recordSeq: recordSeq = 0, _callAt: callAt = 0, ...pageCursor } = cursor ?? {};
      const record = readRecord(
        dream,
        job.botId,
        chat.id,
        recordSeq,
        { rows: Math.min(recordRows, remaining), chars: Math.min(recordChars, budget) },
        report,
        callAt,
      );
      recordRows -= record.rows;
      recordChars -= record.chars;
      remaining -= record.rows;
      budget -= record.chars;
      sources.push(...record.sources);
      const page = await dream.bounded(job, controller, () =>
        dream.entries(
          chat.id,
          {
            order: 'ascending',
            maxEntryId: upper,
            ...(cursor?._dreamLast === undefined ? {} : { minEntryId: cursor._dreamLast }),
          },
          Math.min(remaining, 64),
          cursor?._dreamLast === undefined && Object.keys(pageCursor).length
            ? pageCursor
            : undefined,
        ),
      );
      remaining -= page.items.length;
      const last = page.items.at(-1)?.id;
      const previous = cursor?._dreamLast;
      const items =
        previous === undefined ? page.items : page.items.filter((e) => e.id !== previous);
      for (const entry of items) {
        const source = {
          chatId: chat.id,
          entryId: journalIdOf(dream.store, chat.id, entry) ?? entry.id,
          timestamp: (entry.model || []).map((m) => m.timestamp).find(Number.isFinite) ?? null,
        };
        const body = (entry.model || [])
          .filter((m) => ['user', 'assistant'].includes(m.role))
          .map((m) =>
            typeof m.content === 'string'
              ? m.content
              : (m.content || [])
                  .filter((c) => c.type === 'text')
                  .map((c) => c.text)
                  .join('\n'),
          )
          .join('\n');
        const said = (dream.personWords(entry) ? entry.model || [] : [])
          .filter((m) => m.role === 'user')
          .map((m) =>
            typeof m.content === 'string'
              ? m.content
              : (m.content || [])
                  .filter((c) => c.type === 'text')
                  .map((c) => c.text)
                  .join('\n'),
          )
          .join('\n');
        const key = { ...source, hash: hash(entry) };
        if (record.sources.some((s) => s.entryId === source.entryId)) continue;
        if (!body) {
          report.skipped.push({ ...key, reason: 'non-prose entry' });
          continue;
        }
        if (
          body.length > budget ||
          body.length > 4000 ||
          sensitive(body) ||
          safeExcerpt(body) === null ||
          dream.suppressed(job.botId, source, body)
        ) {
          report.skipped.push({ ...key, reason: 'sensitive, suppressed or input bound' });
          continue;
        }
        budget -= body.length;
        sources.push({ ...source, body, said });
        report.covered.push(key);
      }
      window.push({
        chatId: chat.id,
        upper,
        metadata,
        previousCursor: cursor,
        complete: !page.next && last === upper,
        entries: items.map((e) => ({ id: e.id, hash: hash(e) })),
        next: withRecord(
          page.next ||
            (last === undefined
              ? Object.keys(pageCursor).length
                ? pageCursor
                : null
              : { _dreamLast: last }),
          record.upper,
          record.upperCallAt,
        ),
      });
    }
    dream.check(job);
    dream.db
      .prepare('UPDATE dream_jobs SET window=?,report=? WHERE id=?')
      .run(JSON.stringify(window), JSON.stringify(report), id);
    for (let i = sources.length - 1; i >= 0; i--)
      if (
        !dream.eligible(sources[i]!.chatId) ||
        dream.suppressed(job.botId, sources[i]!, sources[i]!.body)
      ) {
        const [source] = sources.splice(i, 1) as [DreamSourceText];
        report.skipped.push({
          chatId: source.chatId,
          entryId: source.entryId,
          reason: 'eligibility changed before inference',
        });
        report.covered = report.covered.filter(
          (s) => s.chatId !== source.chatId || s.entryId !== source.entryId,
        );
      }
    const notes = dream.knowledge
      .search(job.botId, '', {
        limit: 30,
        ...(typeof dream.knowledge.permits === 'function' ? { scope: { chatId: job.chatId } } : {}),
      })
      .filter((n) => n.scope === 'private')
      .map((n) => ({ id: n.id, revision: n.revision, title: n.title, body: n.body.slice(0, 400) }));
    const account = dream.accountOf(job.botId);
    const profile =
      dream.profile && dream.profile.aboutYou.applies(job.chatId, account).used
        ? dream.profile
        : null;
    const known: { id: string; text: string }[] | null = profile ? [] : null;
    let knownChars = 0;
    for (const line of profile ? profile.aboutYou.active(account) : []) {
      if (knownChars + line.text.length > 6000) break;
      known!.push({ id: line.id, text: line.text });
      knownChars += line.text.length;
    }
    const promotable = profile ? promotableNotes(dream, job.botId, account) : [];
    const coveredIds = report.covered.map((s) => String(s.entryId));
    const placeholders = coveredIds.map(() => '?').join(',');
    const coveredWorkRows = coveredIds.length
      ? (dream.db
          .prepare(
            `SELECT t.confidentiality FROM journal_entries j JOIN standing_tainted t ON t.kind='work' AND t.id=j.workItemId WHERE j.id IN (${placeholders}) OR j.piEntryId IN (${placeholders})`,
          )
          .all(...coveredIds, ...coveredIds) as { confidentiality?: Confidentiality }[])
      : [];
    const inputTaint = maxConfidentiality([
      ...coveredWorkRows.map((row) => row.confidentiality),
      ...notes.map((n) => standingTaintConfidentiality(dream.db, 'note', n.id)),
      ...promotable.map((n) => standingTaintConfidentiality(dream.db, 'note', n.id)),
    ]);
    report.inputTainted = inputTaint !== null;
    report.inputTaintConfidentiality = inputTaint;
    const generated = () => {
      dream.inflight++;
      return Promise.resolve()
        .then(() => {
          dream.check(job);
          report.skillGuidance = dream.guidance(job);
          dream.db
            .prepare('UPDATE dream_jobs SET report=? WHERE id=?')
            .run(JSON.stringify(report), id);
          return dream.generate({
            input: {
              sources: sources.map(({ said, ...visible }) => visible),
              notes,
              ...(known ? { aboutYou: known.map((line) => line.text) } : {}),
              ...(promotable.length
                ? { promotable: promotable.map(({ title, body }) => ({ title, body })) }
                : {}),
              ...(report.skillGuidance ? { optionalUntrustedGuidance: report.skillGuidance } : {}),
            },
            signal: controller.signal,
            onSelect: (selectedModel) => {
              report.selectedModel = selectedModel;
              dream.db
                .prepare('UPDATE dream_jobs SET report=? WHERE id=?')
                .run(JSON.stringify(report), id);
            },
            cost: { botId: job.botId, chatId: job.chatId },
          });
        })
        .finally(() => {
          dream.inflight--;
        });
    };
    phase = 'inference';
    const raw =
      sources.length || promotable.length
        ? await dream.bounded(job, controller, generated)
        : '{"notes":[],"reason":"No new eligible prose in the bounded window."}';
    dream.check(job);
    phase = 'validation';
    const proposal = dream.validate(raw, sources, job.botId, job.chatId);
    const effects = planEffects(dream, id, job.botId, proposal, sources, profile !== null);
    if (profile) {
      const promoted = planPromotions(id, proposal, promotable, known ?? []);
      effects.push(...promoted.effects);
      report.noteReads = promoted.reads;
      if (promoted.dropped.length) report.promotions = promoted.dropped;
    }
    report.reason = proposal.reason;
    const intent = intentOf(sources);
    phase = 'plan';
    dream.db.exec('BEGIN IMMEDIATE');
    try {
      dream.db
        .prepare('UPDATE dream_jobs SET proposal=?,report=? WHERE id=?')
        .run(JSON.stringify(effects), JSON.stringify(report), id);
      dream.db.prepare('INSERT INTO dream_metadata VALUES (?,?)').run(id, JSON.stringify(intent));
      dream.db.exec('COMMIT');
    } catch (e) {
      dream.db.exec('ROLLBACK');
      throw e;
    }
    await dream.commitPlan(job, window, effects, report, controller, setPhase);
  } catch (error) {
    const terminal =
      job.deadline <= dream.now()
        ? 'expired'
        : error instanceof DreamConflict ||
            /suppressed|excluded|revision|no longer active|scope|conflict|blocked|authority|stale/i.test(
              (error as Error).message,
            )
          ? 'conflicted'
          : 'partial';
    const persisted = dream.job(id) as DreamJob,
      categories: Partial<Record<DreamPhase, string>> = {
        boundary: 'source_error',
        source: 'source_error',
        inference: 'provider_error',
        validation: 'invalid_proposal',
        plan: 'checkpoint_error',
        publication: 'publication_error',
        coverage: 'checkpoint_error',
        metadata: 'metadata_error',
      };
    report.failure =
      persisted.status === 'stopped'
        ? { phase, category: 'cancelled' }
        : terminal === 'expired' || persisted.status === 'expired'
          ? { phase, category: 'deadline' }
          : error instanceof DreamConflict
            ? {
                phase,
                category: error.category,
                ...(error.checks.length ? { checks: error.checks } : {}),
              }
            : error instanceof DreamFailure
              ? {
                  phase: error.phase,
                  category: error.category,
                  ...(error.phase === 'validation'
                    ? { message: String(error.message).slice(0, 300) }
                    : {}),
                }
              : {
                  phase,
                  category: categories[phase] || 'internal_error',
                  ...(phase === 'validation'
                    ? { message: String((error as Error).message).slice(0, 300) }
                    : {}),
                };
    const notice =
      report.failure?.category === 'verifier'
        ? (error as DreamConflict).checks.includes('loss_bound')
          ? 'Dreaming wanted to remove too much. Nothing was kept.'
          : `The staged copy failed its check (${(error as DreamConflict).checks.join(', ')}). Nothing was kept.`
        : report.failure?.category === 'live_write'
          ? 'Memory changed while dreaming ran, so nothing was kept. The next pass reads the same window.'
          : report.failure?.category === 'model_unavailable'
            ? "Dreaming's model isn't available, choose another in Settings → Models. Nothing was changed."
            : report.captureCommitted
              ? 'Learning checkpoint committed; metadata pass did not finish. Its intent remains durable.'
              : persisted.proposal === null
                ? 'No validated proposal was saved; no learning effects or coverage checkpoint were committed. Inspect the failure category before a new request.'
                : 'Pass did not finish. Committed notes remain; original validated effects are retained for bounded recovery.';
    dream.moveJob(id, { type: 'fail', outcome: terminal }, { ...report, notice });
  } finally {
    clearTimeout(timer);
  }
}
export async function commitPlan(
  dream: Dream,
  job: DreamJob,
  window: DreamWindowChat[],
  effects: DreamEffect[],
  report: DreamReport,
  controller: AbortController,
  setPhase: (phase: DreamPhase) => void = () => {},
  recover = false,
): Promise<void> {
  setPhase('publication');
  dream.check(job);
  report.notes = [];
  const forPerson = (effect: DreamEffect) =>
    effect.kind === 'constraint' || effect.kind === 'profile' || effect.kind === 'promotion';
  const notes = effects.filter((effect) => !forPerson(effect)) as DreamNoteEffect[];
  if (notes.length) dream.publishStaged(job, notes, report, setPhase, recover);
  for (const effect of effects.filter(forPerson)) {
    dream.check(job);
    dream.apply(job, effect, report);
  }
  dream.check(job);
  setPhase('coverage');
  dream.fault('before-cursor');
  dream.db.exec('BEGIN IMMEDIATE');
  try {
    for (const w of window)
      if (w.next) {
        const current = parse(
          (
            dream.db.prepare('SELECT cursor FROM dream_cursors WHERE chatId=?').get(w.chatId) as
              | { cursor: string }
              | undefined
          )?.cursor ?? null,
        );
        if (
          JSON.stringify(current) !== JSON.stringify(w.previousCursor ?? null) &&
          JSON.stringify(current) !== JSON.stringify(w.next)
        )
          throw new Error('Dream coverage conflict.');
        dream.db
          .prepare(
            'INSERT INTO dream_cursors VALUES (?,?) ON CONFLICT(chatId) DO UPDATE SET cursor=excluded.cursor',
          )
          .run(w.chatId, JSON.stringify(w.next));
      }
    markNotesRead(dream, job.botId, report);
    const lastVisited = job.authority.only ? null : report.scope?.visitedChats.at(-1);
    if (lastVisited)
      dream.db
        .prepare(
          'INSERT INTO dream_progress VALUES (?,?) ON CONFLICT(botId) DO UPDATE SET lastChat=excluded.lastChat',
        )
        .run(job.botId, lastVisited);
    report.captureCommitted = true;
    dream.db
      .prepare('UPDATE dream_jobs SET report=? WHERE id=?')
      .run(JSON.stringify(report), job.id);
    dream.db.exec('COMMIT');
  } catch (e) {
    dream.db.exec('ROLLBACK');
    throw e;
  }
  dream.fault('after-cursor');
  setPhase('metadata');
  const intent = parse(
    (
      dream.db.prepare('SELECT intent FROM dream_metadata WHERE jobId=?').get(job.id) as
        | { intent: string }
        | undefined
    )?.intent ?? null,
  ) as DreamIntent | null;
  if (intent)
    await dream.bounded(job, controller, () =>
      dream.finish({
        job,
        window,
        intent,
        report,
        check: () => dream.check(job),
        bounded: (operation) => dream.bounded(job, controller, operation),
      }),
    );
  else report.notice = 'Legacy plan has no retained metadata intent; metadata was not replayed.';
  dream.fault('after-metadata');
  if (report.failure) {
    report.previousFailure = report.failure;
    delete report.failure;
  }
  dream.check(job);
  dream.moveJob(job.id, { type: 'finish', effects: effects.length > 0 }, report);
}
