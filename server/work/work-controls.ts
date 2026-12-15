import { UserRefusal } from '../access/index.ts';
import type { WorkItems, WorkItem, WorkItemRow } from './work-items.ts';
import type { WorkResource } from './item-executions.ts';
import type { WakeResult } from './wake.ts';

export type WorkControlInput = { operationId: string; expectedRevision: number };
export type WorkControlAuthority = { scope: string; stopEpoch: number; fingerprint: string };
export type WorkControlsDeps = {
  work: WorkItems;
  authority(item: WorkItemRow, action: 'pause' | 'resume'): WorkControlAuthority;
  abort(runId: string): Promise<boolean>;
  cancel(resource: WorkResource): Promise<boolean>;
  pending(itemId: string): boolean;
  hold(itemId: string): void;
  release(itemId: string): void;
  settled?(itemId: string): Promise<void>;
  ownership?(itemId: string): void;
  continue(
    item: WorkItemRow,
    source: { chatId: string; rootRunId: string },
    requestId: string,
  ): Promise<WakeResult>;
  changed(): void;
};

export function createWorkControls(deps: WorkControlsDeps) {
  const { work } = deps;
  const db = work.db;
  db.exec(`CREATE TABLE IF NOT EXISTS work_item_control_authority(workItemId TEXT PRIMARY KEY,record TEXT NOT NULL,botId TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS work_item_resume_queue(workItemId TEXT PRIMARY KEY,sourceRunId TEXT NOT NULL,requestId TEXT NOT NULL,botId TEXT NOT NULL);`);
  const passes = new Map<string, Promise<void>>();
  function itemFor(account: string, id: string): WorkItemRow {
    const row = db.prepare('SELECT * FROM work_items WHERE id=? AND account=?').get(id, account) as
      | WorkItemRow
      | undefined;
    if (!row?.chatId || !work.scope(row.chatId, account))
      throw new UserRefusal(
        'Only this work item’s owner in its private conversation can change it.',
      );
    return row;
  }
  function view(row: WorkItemRow): { item: WorkItem } {
    const held = db
      .prepare('SELECT reason FROM work_item_suspensions WHERE workItemId=?')
      .get(row.id) as { reason: string | null } | undefined;
    return {
      item: {
        ...work.present(row),
        pauseProblem:
          held?.reason === 'stopped'
            ? 'This goal was stopped. Ask for new work instead.'
            : (held?.reason ?? null),
      },
    };
  }
  function problem(id: string, text: string | null) {
    db.prepare(
      "UPDATE work_item_suspensions SET reason=? WHERE workItemId=? AND COALESCE(reason,'')<>'stopped'",
    ).run(text, id);
    deps.changed();
  }
  async function settle(id: string): Promise<void> {
    const row = db.prepare('SELECT * FROM work_items WHERE id=?').get(id) as
      | WorkItemRow
      | undefined;
    if (row?.status !== 'pausing') return;
    try {
      const results = await Promise.all([
        ...work.executions.resources(id).map((resource) => deps.cancel(resource)),
        ...work.executions.runs(id).map((binding) => deps.abort(binding.runId)),
      ]);
      deps.ownership?.(id);
      const quiet = results.every(Boolean);
      if (quiet && !work.executions.inFlight(id)) await deps.settled?.(id);
      if (!quiet || work.executions.inFlight(id) || deps.pending(id)) {
        problem(
          id,
          'Pause is still waiting for execution and retained results to stop safely. Botroom will check again.',
        );
        return;
      }
      work.quiescent(id, row.revision);
      problem(id, null);
    } catch (error) {
      problem(
        id,
        error instanceof UserRefusal
          ? error.message.slice(0, 300)
          : 'The stop was not confirmed. Work stays fenced while Botroom checks again.',
      );
    }
  }
  function reconcile(id: string): Promise<void> {
    const existing = passes.get(id);
    if (existing) return existing;
    const pass = Promise.resolve()
      .then(() => settle(id))
      .finally(() => {
        if (passes.get(id) === pass) passes.delete(id);
      });
    passes.set(id, pass);
    return pass;
  }
  async function bounded(id: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        reconcile(id),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 2000);
          timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  async function pause(
    account: string,
    id: string,
    input: WorkControlInput,
  ): Promise<{ item: WorkItem }> {
    const row = itemFor(account, id);
    work.once(
      `work-pause:${account}:${input.operationId}`,
      JSON.stringify([id, input.expectedRevision]),
      () => {
        if (row.revision !== input.expectedRevision)
          throw new UserRefusal('This work item changed. Reload it before trying again.');
        if (row.status === 'paused' || row.status === 'pausing') return { item: work.present(row) };
        const authority = deps.authority(row, 'pause');
        db.prepare(
          'INSERT OR REPLACE INTO work_item_control_authority(workItemId,record,botId) VALUES (?,?,?)',
        ).run(id, JSON.stringify(authority), row.botId);
        const result = work.suspend(
          row.chatId!,
          account,
          { id, expectedRevision: row.revision, action: 'pause' },
          { ...authority, assertResume() {} },
          `${input.operationId}:transition`,
        );
        deps.hold(id);
        return result;
      },
    );
    deps.changed();
    await bounded(id);
    return view(itemFor(account, id));
  }
  async function resume(
    account: string,
    id: string,
    input: WorkControlInput,
  ): Promise<{ item: WorkItem }> {
    const row = itemFor(account, id);
    const stopped = db
      .prepare('SELECT reason FROM work_item_suspensions WHERE workItemId=?')
      .get(id) as { reason: string | null } | undefined;
    if (stopped?.reason === 'stopped')
      throw new UserRefusal('This goal was stopped. Resume cannot restore its original authority.');
    try {
      work.once(
        `work-resume:${account}:${input.operationId}`,
        JSON.stringify([id, input.expectedRevision]),
        () => {
          if (row.status !== 'paused')
            throw new UserRefusal('Pause must confirm that the work stopped before it can resume.');
          const authority = resumeAuthority(row);
          if (deps.pending(id))
            throw new UserRefusal(
              'Retained task results still need safe recovery before this work can resume.',
            );
          const source = db
            .prepare(`SELECT r.id FROM work_item_execution_runs b JOIN runs r ON r.id=b.runId JOIN chats c ON c.id=r.chatId
        WHERE b.workItemId=? AND c.parentId IS NULL AND NOT EXISTS (SELECT 1 FROM helper_runs h WHERE h.childChatId=c.id)
        ORDER BY r.created DESC,r.rowid DESC LIMIT 1`)
            .get(id) as { id: string } | undefined;
          work.suspend(
            row.chatId!,
            account,
            { id, expectedRevision: input.expectedRevision, action: 'resume' },
            {
              ...authority,
              wakeAt: source
                ? Math.max(work.now() + 1, (row.nextActionAt ?? 0) + 1)
                : (row.nextActionAt ?? undefined),
              assertResume: () => {
                deps.authority(row, 'resume');
              },
            },
            `${input.operationId}:transition`,
          );
          deps.release(id);
          if (source)
            db.prepare(
              'INSERT OR REPLACE INTO work_item_resume_queue(workItemId,sourceRunId,requestId,botId) VALUES (?,?,?,?)',
            ).run(id, source.id, `work-resume-${id}-${work.executions.generation(id)}`, row.botId);
          return { item: work.present(work.row(id, { botId: row.botId, account })) };
        },
      );
    } catch (error) {
      problem(
        id,
        error instanceof UserRefusal
          ? error.message.slice(0, 300)
          : 'The original authority could not be verified. No work resumed.',
      );
      throw error instanceof UserRefusal
        ? error
        : new UserRefusal('The original authority could not be verified. No work resumed.');
    }
    deps.changed();
    return view(itemFor(account, id));
  }
  function resumeAuthority(row: WorkItemRow): WorkControlAuthority {
    const saved = db
      .prepare('SELECT record FROM work_item_control_authority WHERE workItemId=?')
      .get(row.id) as { record: string } | undefined;
    const authority = deps.authority(row, 'resume');
    if (!saved || saved.record !== JSON.stringify(authority))
      throw new UserRefusal('The original authority changed. Resume did not start any work.');
    return authority;
  }
  async function runDue(item: WorkItem): Promise<WakeResult | null> {
    const queued = db
      .prepare('SELECT sourceRunId,requestId FROM work_item_resume_queue WHERE workItemId=?')
      .get(item.id) as { sourceRunId: string; requestId: string } | undefined;
    if (!queued) return null;
    const source = db
      .prepare('SELECT chatId,rootRunId FROM runs WHERE id=?')
      .get(queued.sourceRunId) as { chatId: string; rootRunId: string } | undefined;
    if (!source)
      throw new UserRefusal('The original task history is unavailable. No step was repeated.');
    const row = itemFor(item.account, item.id);
    try {
      resumeAuthority(row);
    } catch (error) {
      problem(
        item.id,
        error instanceof UserRefusal
          ? error.message.slice(0, 300)
          : 'The original authority could not be verified. No work resumed.',
      );
      throw error;
    }
    const result = await deps.continue(row, source, queued.requestId);
    db.prepare('DELETE FROM work_item_resume_queue WHERE workItemId=? AND requestId=?').run(
      item.id,
      queued.requestId,
    );
    return result;
  }
  async function recover() {
    for (const row of db.prepare("SELECT id FROM work_items WHERE status='pausing'").all() as {
      id: string;
    }[])
      await bounded(row.id);
  }
  function canControl(account: string, id: string): boolean {
    try {
      const item = itemFor(account, id);
      const suspension = db
        .prepare('SELECT reason FROM work_item_suspensions WHERE workItemId=?')
        .get(id) as { reason: string | null } | undefined;
      if (['done', 'cancelled'].includes(item.status) || suspension?.reason === 'stopped')
        return false;
      deps.ownership?.(id);
      return true;
    } catch {
      return false;
    }
  }
  return { pause, resume, runDue, recover, canControl };
}
