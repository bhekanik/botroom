import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { UserRefusal } from '../../access/index.ts';
import { jobWrites } from '../../execution/index.ts';
import { createWorkControls } from '../../work/index.ts';
import type { DescendantWorkHolds, Mandates, WorkItems } from '../../work/index.ts';
import type { RunRow } from '../../store/index.ts';
import type { ConversationInput } from './conversation-options.ts';
import type { Late } from './late.ts';
import type { PiEntry } from '../../conversation/index.ts';

type Extra = {
  workItems: WorkItems;
  descendantHolds: DescendantWorkHolds;
  mandates: Mandates;
  stopEpochs: { get(chatId: string): number | undefined };
  trackedRuns: Map<string, Promise<void>>;
  conversation(id: string): Promise<{ abort(context: typeof ctx): Promise<unknown> }>;
  monitor(id: string): Promise<{ entries: PiEntry[] }>;
};
export function wireWorkControls(before: ConversationInput, late: Late, extra: Extra) {
  const { store, policy, privacy, budgets, execution, cloud } = before;
  const { workItems: work, mandates } = extra;
  const db = store.db;
  const control = createWorkControls({
    work,
    changed: () => late.live?.touch(),
    hold: (id) => {
      late.continuations.workHolds.hold(id);
      extra.descendantHolds.hold(id);
    },
    release: (id) => {
      late.continuations.workHolds.release(id);
      extra.descendantHolds.release(id);
    },
    ownership: (id) => {
      const origin = work.executions.origin(id);
      if (!origin)
        throw new UserRefusal(
          'The original execution is unavailable. Pause cannot confirm that this item is quiet.',
        );
      const sources = origin.sourceRunId
        ? db.prepare('SELECT id,status FROM runs WHERE id=?').all(origin.sourceRunId)
        : db.prepare('SELECT id,status FROM runs WHERE rootRunId=?').all(origin.rootRunId);
      if (!sources.length)
        throw new UserRefusal(
          'The original execution is unavailable. Pause cannot confirm that this item is quiet.',
        );
      for (const source of sources) {
        const runId = String(source.id);
        if (
          (source.status === 'running' || extra.trackedRuns.has(runId)) &&
          work.executions.forRun(runId)?.workItemId !== id
        )
          throw new UserRefusal(
            'The original request is still active, but its execution is not bound to this item. Pause cannot stop it or confirm quiet.',
          );
      }
    },
    settled: async (id) => {
      for (const held of late.continuations.workHolds.rows(id)) {
        const row = late.continuations.workHolds.record(held.kind, held.id);
        if (!row) continue;
        const receipt = before.attachments.acceptedInput(row.chatId, held.reference);
        if (!receipt || receipt.kind !== 'botroom.input') continue;
        const entries = (await extra.monitor(row.chatId)).entries;
        if (entries.some((entry) => before.attachments.matchesInput(receipt, entry)))
          late.continuations.workHolds.accepted(held.reference, receipt.runId, receipt.token);
      }
    },
    authority: (item, action) => {
      const origin = work.executions.origin(item.id);
      if (!origin)
        throw new UserRefusal('The original execution is unavailable. No work state changed.');
      const scope = origin.scope;
      const stopEpoch = origin.stopEpoch;
      const mandate = mandates.get(item.id);
      const root = mandate?.rootRunId ?? origin?.rootRunId;
      const caps = root
        ? (db
            .prepare(
              "SELECT id,expiresAt,revokedAt FROM capabilities WHERE json_extract(scope,'$.workItem')=? ORDER BY id",
            )
            .all(root) as { id: string; expiresAt: number | null; revokedAt: number | null }[])
        : [];
      if (action === 'resume') {
        if (
          !origin ||
          origin.account !== item.account ||
          origin.botId !== item.botId ||
          !work.scope(origin.chatId, item.account) ||
          before.contextScope(origin.chatId) !== origin.scope ||
          (extra.stopEpochs.get(origin.chatId) ?? 0) !== origin.stopEpoch
        )
          throw new UserRefusal(
            'The original request stopped or its private audience changed. Resume did not start work.',
          );
        const requester = db
          .prepare('SELECT account FROM run_requesters WHERE rootRunId=?')
          .get(origin.rootRunId) as { account: string } | undefined;
        const original = db.prepare('SELECT status FROM runs WHERE id=?').get(origin.rootRunId) as
          | { status: string }
          | undefined;
        if (
          !original ||
          ['cancelled', 'stopped'].includes(original.status) ||
          requester?.account !== item.account ||
          !privacy.canSendIn(item.account, origin.chatId)
        )
          throw new UserRefusal('The original request no longer authorizes this work.');
        if (
          mandate &&
          (mandate.endedAt !== null || mandate.endsAt <= Date.now() || mandates.overLimit(mandate))
        )
          throw new UserRefusal(
            'The goal stopped, expired or reached its spend limit. Resume does not renew it.',
          );
        if (budgets.overallReached(item.account))
          throw new UserRefusal('The spending limit was reached. Resume does not reset it.');
        if (
          caps.some(
            (cap) =>
              cap.revokedAt !== null || (cap.expiresAt !== null && cap.expiresAt <= Date.now()),
          )
        )
          throw new UserRefusal(
            'An original permission was revoked or expired. Resume does not restore it.',
          );
        const chat = store.chat(origin.chatId);
        if (
          policy.decide({ action: 'memory', resource: 'work' }, [...chat.lineage, chat.botId])
            .decision === 'deny'
        )
          throw new UserRefusal('Current policy does not allow this work.');
      }
      const terms = mandate && {
        rootRunId: mandate.rootRunId,
        approvedAt: mandate.approvedAt,
        endsAt: mandate.endsAt,
        spendLimitMicros: mandate.spendLimitMicros,
      };
      return {
        scope,
        stopEpoch,
        fingerprint: JSON.stringify({ origin, terms, capabilities: caps.map((cap) => cap.id) }),
      };
    },
    abort: async (runId) => {
      const run = db.prepare('SELECT * FROM runs WHERE id=?').get(runId) as RunRow | undefined;
      if (!run) return true;
      const pending = extra.trackedRuns.get(runId);
      if (run.status === 'running') {
        if (store.run(run.chatId)?.id !== runId) return false;
        store.finishRun(runId, 'interrupted');
        await (await extra.conversation(run.chatId)).abort(ctx);
      }
      if (pending) await pending;
      return (
        (
          db.prepare('SELECT status FROM runs WHERE id=?').get(runId) as
            | { status: string }
            | undefined
        )?.status !== 'running'
      );
    },
    cancel: async (resource) => {
      if (resource.confirmed) return true;
      if (resource.kind === 'job') {
        const job = execution.job(resource.id);
        if (!job) return true;
        if (!['completed', 'failed', 'cancelled', 'needs_review'].includes(job.status))
          execution.cancel(job.id);
        const stopped = await execution.wait(job.id, 1500);
        const uncertain =
          stopped?.status === 'needs_review' ||
          (stopped &&
            ['cancelled', 'failed'].includes(stopped.status) &&
            stopped.dispatchedAt !== null &&
            jobWrites(stopped.input));
        if (uncertain)
          throw new UserRefusal(
            'A dispatched operation may have changed something. Inspect its retained result before resuming. Work stays fenced.',
          );
        const quiet =
          !!stopped && !uncertain && ['completed', 'failed', 'cancelled'].includes(stopped.status);
        if (quiet) work.executions.confirmResource(resource);
        return quiet;
      }
      const quiet = await cloud.manager.stopJob(resource.id);
      if (cloud.manager.data.jobs[resource.id]?.status === 'needs_review')
        throw new UserRefusal(
          'A computer action has an unknown outcome. Inspect its retained activity before resuming. Work stays fenced.',
        );
      if (quiet) work.executions.confirmResource(resource);
      return quiet;
    },
    pending: (id) => {
      const source = 'SELECT runId FROM work_item_execution_runs WHERE workItemId=?';
      return (
        late.continuations.workHolds.pending(id) ||
        extra.descendantHolds.pending(id) ||
        !!db
          .prepare(
            `SELECT 1 FROM helper_runs h WHERE h.parentRunId IN (${source}) AND h.mode<>'work_held' AND (h.status='running' OR h.mode='background' AND NOT EXISTS (SELECT 1 FROM delivery_receipts d WHERE d.source='helper' AND d.sourceId='helper-result-'||h.id))`,
          )
          .get(id) ||
        !!db
          .prepare(
            `SELECT 1 FROM delegated_runs d WHERE d.parentRunId IN (${source}) AND d.mode='background' AND d.status<>'cancelled' AND NOT EXISTS (SELECT 1 FROM delivery_receipts r WHERE r.source='delegate' AND r.sourceId=d.requestId)`,
          )
          .get(id) ||
        !!db
          .prepare(
            "SELECT 1 FROM native_continuations n JOIN work_item_execution_references r ON r.reference='native-result-'||n.jobId WHERE r.workItemId=? AND n.status IN ('observing','pending','submitting','needs_review')",
          )
          .get(id) ||
        !!db
          .prepare(
            "SELECT 1 FROM action_continuations a JOIN work_item_execution_references r ON r.reference='action-result-'||a.kind||'-'||a.referenceId WHERE r.workItemId=? AND a.status IN ('pending','submitting')",
          )
          .get(id) ||
        !!db
          .prepare(
            `SELECT 1 FROM run_follow_through WHERE sourceRunId IN (${source}) AND status='pending'`,
          )
          .get(id)
      );
    },
    continue: async (item, source, requestId) => {
      const submission = await late.submit(
        source.chatId,
        `Resume the unfinished work item ${item.id} from this conversation's retained transcript and tool receipts. Do not repeat any finished effect. Inspect an uncertain effect instead of retrying it. Keep the original permissions, budget and goal end date. End with run_outcome for this item.`,
        requestId,
        { rootRunId: source.rootRunId },
        {
          source: 'internal',
          account: item.account,
          workExecution: work.executions.capture(item.id, item.revision),
        },
      );
      await submission.wait(ctx);
      const run = db
        .prepare('SELECT id FROM runs WHERE chatId=? AND requestId=?')
        .get(source.chatId, requestId) as { id: string } | undefined;
      if (!run)
        throw new UserRefusal(
          'The resumed turn has no confirmed input record. Its work remains queued.',
        );
      const entries = (await extra.monitor(source.chatId)).entries;
      const start = entries.findLastIndex(
        (entry) => entry.kind === 'botroom.input' && entry.data?.runId === run?.id,
      );
      const next = entries.findIndex(
        (entry, index) => index > start && entry.kind === 'botroom.input',
      );
      const last = entries
        .slice(start + 1, next < 0 ? undefined : next)
        .flatMap((entry) => entry.model ?? [])
        .findLast((message) => message.role === 'assistant');
      const text =
        typeof last?.content === 'string'
          ? last.content
          : (last?.content ?? [])
              .filter((part) => part.type === 'text')
              .map((part) => part.text ?? '')
              .join('\n');
      return {
        deskChatId: item.chatId,
        taskChatId: source.chatId,
        runId: run?.id,
        outcome: run ? work.outcomeFor(run.id) : null,
        text,
        inConversation: source.chatId === item.chatId,
      };
    },
  });
  return control;
}
