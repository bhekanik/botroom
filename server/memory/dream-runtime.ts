import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import type { RunRow, Store } from '../store/index.ts';
import type { DreamChatMetadata, DreamFinish } from './dream.ts';

type RunOriginRow = { source: string; inputHash: string };
type DreamMetadataDeps = {
  store: Store;
  recaps: { refresh(chatId: string): unknown };
  dreamSourceEligible: (chatId: string) => boolean;
  conversationLife: {
    metadata(chatId: string): { revision: number; resolved: boolean };
    resolve(chatId: string, revision: number): boolean;
  };
  conversation: (chatId: string) => Promise<{
    entries(
      query: { order: 'descending' },
      limit: number,
      cursor: undefined,
      context: unknown,
    ): Promise<{ items: { id: unknown }[] }>;
  }>;
  inspectHarness: () => Promise<{
    tasks: { conversationId: string | undefined }[];
    submissions: { conversationId: string | undefined }[];
  }>;
  submissionStarts: { has(chatId: string): boolean };
  cloud: { status(chatId: string): { jobs: { state: string }[] } };
  readonly automation: { list(): { chatId: string; enabled: number }[] };
};

export function createDreamMetadata(deps: DreamMetadataDeps) {
  const {
    store,
    recaps,
    dreamSourceEligible,
    conversationLife,
    conversation,
    inspectHarness,
    submissionStarts,
    cloud,
  } = deps;
  async function finishDreamMetadata({
    job,
    window,
    intent,
    report,
    check,
    bounded,
  }: DreamFinish): Promise<void> {
    if (job.authority?.kind === 'flush') return;
    const persist = () =>
      store.db
        .prepare('UPDATE dream_jobs SET report=? WHERE id=?')
        .run(JSON.stringify(report), job.id);
    if (job.authority?.kind === 'nightly') for (const w of window) void recaps.refresh(w.chatId);
    report.metadataSkips ||= [];
    const skip = (chatId: string, reason: string) => {
      if (!report.metadataSkips!.some((s) => s.chatId === chatId && s.reason === reason))
        report.metadataSkips!.push({ chatId, reason });
      persist();
    };
    for (const w of window) {
      check();
      if (!dreamSourceEligible(w.chatId)) {
        skip(w.chatId, 'Source exclusion or lineage policy changed; no metadata effects.');
        continue;
      }
      if (
        !w.complete ||
        !w.entries.length ||
        !w.metadata ||
        report.skipped.some((s) => s.chatId === w.chatId && s.reason !== 'non-prose entry')
      ) {
        skip(w.chatId, 'Incomplete or skipped source window; no metadata effects.');
        continue;
      }
      if (report.resolved.some((r) => r.chatId === w.chatId)) continue;
      const unchanged = () =>
        conversationLife.metadata(w.chatId).revision ===
          (w.metadata as DreamChatMetadata).lifecycle.revision &&
        store.latestRun(w.chatId)?.id === ((w.metadata as DreamChatMetadata).runId ?? undefined);
      if (!unchanged()) {
        skip(w.chatId, 'Work or lifecycle changed after analysis.');
        continue;
      }
      const current = await bounded(() => conversation(w.chatId));
      const tail = await bounded(() => current.entries({ order: 'descending' }, 1, undefined, ctx));
      check();
      if (!unchanged() || tail.items[0]?.id !== w.upper) {
        skip(w.chatId, 'New source/work arrived after the fixed window.');
        continue;
      }
      const latest = store.latestRun(w.chatId);
      const origin =
        latest &&
        (store.db.prepare('SELECT * FROM run_origins WHERE runId=?').get(latest.id) as
          | RunOriginRow
          | undefined);
      const ownerDone = intent.acknowledgements.findLast((s) => s.chatId === w.chatId);
      let resolved = false;
      if (
        ownerDone &&
        origin?.source === 'owner' &&
        (latest as RunRow).status === 'completed' &&
        origin.inputHash === ownerDone.inputHash
      ) {
        const inspection = await bounded(() => inspectHarness());
        check();
        const related = store
          .chats()
          .filter((c) => c.id === w.chatId || c.rootId === store.chat(w.chatId).rootId)
          .map((c) => c.id);
        const busy = [...inspection.tasks, ...inspection.submissions].some((t) =>
          (related as (string | undefined)[]).includes(t.conversationId),
        );
        const pending = related.some((id) => {
          if (
            submissionStarts.has(id) ||
            store.run(id) ||
            store.db
              .prepare(
                "SELECT 1 FROM execution_jobs WHERE chatId=? AND status NOT IN ('completed','cancelled')",
              )
              .get(id) ||
            cloud.status(id).jobs.some((j) => !['completed', 'cancelled'].includes(j.state))
          )
            return true;
          if (store.latestRun(id)?.status && store.latestRun(id)!.status !== 'completed')
            return true;
          for (const table of [
            'conversation_requests',
            'intent_questions',
            'policy_cards',
            'setting_cards',
            'schedule_proposals',
            'skill_proposals',
          ])
            if (
              store.db.prepare(`SELECT 1 FROM ${table} WHERE chatId=? AND status='pending'`).get(id)
            )
              return true;
          for (const table of ['native_continuations', 'action_continuations'])
            if (
              store.db
                .prepare(
                  `SELECT 1 FROM ${table} WHERE chatId=? AND status NOT IN ('inline','delivered','cancelled')`,
                )
                .get(id)
            )
              return true;
          return deps.automation.list().some((s) => s.chatId === id && s.enabled);
        });
        const assistantQuestion = intent.questions.includes(w.chatId);
        if (busy || pending || assistantQuestion)
          skip(w.chatId, 'Pending, active, uncertain or unanswered work prevents resolution.');
        if (!busy && !pending && !assistantQuestion && unchanged()) {
          store.db.exec('BEGIN IMMEDIATE');
          try {
            resolved = conversationLife.resolve(w.chatId, w.metadata.lifecycle.revision);
            if (resolved) {
              report.resolved.push({
                chatId: w.chatId,
                reason:
                  'Captured window and exact owner completion acknowledgement; no pending work.',
              });
              persist();
            }
            store.db.exec('COMMIT');
          } catch (e) {
            store.db.exec('ROLLBACK');
            throw e;
          }
        }
      }
    }
  }
  return { finishDreamMetadata };
}
