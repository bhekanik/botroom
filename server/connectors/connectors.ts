import { createHash, randomUUID } from 'node:crypto';
import { SYSTEM_BOT, SYSTEM_CHAT } from './system-lane.ts';
import { connectorProblem, createResult, sheetWritePreview } from './connector-registry.ts';
import {
  CONNECTOR_CLIS,
  classifyConnectorRun,
  isConnectorWrite,
  writeOutcomeUnknown,
} from '../../workers/protocol/connector-registry.ts';
import { CREATE_KINDS, isConnectorCreate } from '../../workers/protocol/connector-creates.ts';

import type {
  CallContext,
  ConnectorArgs,
  ConnectorJob,
  CreateOperation,
  CreatedItemRow,
  ProblemRoute,
  WriteContinuations,
  WriteJob,
} from './connector-types.ts';
import type { WriteParams } from './connector-registry.ts';

import type { RunRow } from '../store/index.ts';

import { ConnectorReads } from './connector-reads.ts';
import { resolveConnectorRoute } from './connector-routing.ts';
export {
  connectorRefusal,
  resolveConnectorRoute,
  SIGN_IN_FAILURE_OUTCOMES,
  clearsSignInFailure,
  createPrivateConnectionCheck,
} from './connector-routing.ts';
export { formatConnectorResult } from './connector-result.ts';
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
export class Connectors extends ConnectorReads {
  async write(
    operation: string,
    args: ConnectorArgs,
    {
      chat,
      bot,
      account,
      taskId,
      run = null,
      continuations = null,
    }: CallContext & {
      taskId: unknown;
      run?: RunRow | null;
      continuations?: WriteContinuations | null;
    },
  ) {
    if (!isConnectorWrite(operation)) throw new Error('Unknown connector write.');
    const r = this.resolve(operation, args, { chat, bot, account });
    if (r.problem) return r.problem;
    const key = digest({ operation, params: r.params, account: r.googleAccount });
    const preview = sheetWritePreview(operation, r.params as WriteParams, { route: r.route });
    const rootRunId = run?.rootRunId ?? chat.id;
    const requestId = `connector-write-${taskId}-${key}`;
    const job = this.execution.submit(
      {
        kind: 'connector',
        workerId: r.workerId,
        cli: r.cli,
        operation,
        account: r.googleAccount,
        params: r.params,
        preview,
      },
      {
        botId: bot.id,
        chatId: chat.id,
        requestId,
        authorizingBotIds: r.principals,
        deadline: run?.deadline ?? Date.now() + 10 * 60_000,
        account,
        ...this.requestTrust(chat, run),
      },
    ) as WriteJob;
    if (isConnectorCreate(operation)) {
      this.db!.prepare(
        'INSERT OR IGNORE INTO created_items(id,rootRunId,botId,account,chatId,tool,itemRef,createdAt,googleAccount,labels) VALUES (?,?,?,?,?,?,NULL,?,?,?)',
      ).run(
        job.id,
        rootRunId,
        bot.id,
        account,
        chat.id,
        operation,
        Date.now(),
        r.googleAccount,
        JSON.stringify(this.requestTrust(chat, run)),
      );
    }
    if (run) continuations?.watch(job, run);
    const done = (await this.execution.wait(job.id, this.waitMs)) as WriteJob | null | undefined;
    if (!done) {
      return {
        operation,
        status: 'needs_review',
        written: 'unknown',
        jobId: job.id,
        summary: preview.summary,
        route: r.route,
        message:
          'Botroom lost track of this change, so it may or may not have been made. Ask the person to check in Google before trying again. Don’t retry it yourself.',
      };
    }
    continuations?.defer(done);
    if (done.status === 'waiting_approval') {
      return {
        status: 'needs_owner_approval',
        id: job.id,
        jobId: job.id,
        summary: preview.summary,
        route: r.route,
        notice:
          'An approval card showing this exact change is in the chat. Nothing is written until the person approves it. The result arrives here automatically; don’t call again or claim it’s done.',
      };
    }
    if (!['completed', 'failed', 'cancelled', 'needs_review'].includes(done.status)) {
      return {
        operation,
        status: 'pending',
        jobId: job.id,
        summary: preview.summary,
        route: r.route,
        notice:
          'The change is running. The result arrives here automatically; don’t call again or claim it’s done.',
      };
    }
    return this.outcome(done);
  }

  outcome(job: WriteJob) {
    const { preview, cli, account: googleAccount } = job.input;
    const r = {
      cli,
      operation: job.input.operation,
      computer: this.execution.access?.name?.(job.input.workerId) ?? 'your computer',
      googleAccount,
      route: preview.route,
    };
    const base = {
      operation: job.input.operation,
      summary: preview.summary,
      route: preview.route,
      jobId: job.id,
    };
    if (isConnectorCreate(job.input.operation) && createResult(job.result?.output))
      return this.createdOutcome(job, base, r);
    if (
      job.status === 'needs_review' ||
      (job.status !== 'completed' && writeOutcomeUnknown(job.result))
    ) {
      return {
        ...base,
        status: 'needs_review',
        written: 'unknown',
        message: `Botroom sent this change to Google but didn’t hear how it ended, so it may or may not have been made. Ask the person to open the sheet and check before trying again. Don’t retry it yourself.`,
      };
    }
    if (!job.workerId) {
      const review = this.policy?.jobReview(job.id);
      if (review === 'denied')
        return {
          ...base,
          status: 'denied',
          written: false,
          message: 'The person denied this change. Nothing was written.',
        };
      return {
        ...base,
        status: 'not_written',
        written: false,
        message: `Nothing was written: ${review === 'expired' || /deadline/i.test(job.reason as string) ? 'the approval wasn’t given in time.' : job.reason || 'the change was cancelled before it ran.'}`,
      };
    }
    if (job.status === 'cancelled')
      return {
        ...base,
        status: 'not_written',
        written: false,
        message: 'The change was cancelled before it ran. Nothing was written.',
      };
    return this.createdOutcome(job, base, r);
  }

  listInLibrary(job: ConnectorJob, link: string | null) {
    if (
      !this.library ||
      !link ||
      (
        this.db!.prepare('SELECT libraryId FROM created_items WHERE id=?').get(job.id) as
          | { libraryId: string | null }
          | undefined
      )?.libraryId
    )
      return;
    const { params, operation } = job.input;
    try {
      const added = this.library.addLink({
        account: job.requester,
        botId: job.botId,
        chatId: job.chatId,
        entryId: '',
        url: link,
        name: params.title,
        source: CREATE_KINDS[operation as CreateOperation].source,
        explicit: true,
      });
      if (added.id)
        this.db!.prepare('UPDATE created_items SET libraryId=? WHERE id=?').run(added.id, job.id);
    } catch {}
  }

  requestSizes(account: string, libraryIds: string[]) {
    const sizes = new Map<string, number>();
    if (!this.db || !libraryIds.length) return sizes;
    const rows = this.db
      .prepare(`SELECT c.libraryId AS id, (SELECT COUNT(*) FROM created_items o WHERE o.rootRunId=c.rootRunId AND o.account=c.account AND o.itemRef IS NOT NULL AND o.deletedAt IS NULL) AS n
      FROM created_items c WHERE c.account=? AND c.deletedAt IS NULL AND c.libraryId IN (SELECT value FROM json_each(?))`)
      .all(account, JSON.stringify(libraryIds)) as { id: string; n: number }[];
    for (const row of rows) sizes.set(row.id, row.n);
    return sizes;
  }

  completedBy(rootRunId: string, account: string, botId: string) {
    const rows = this.db!.prepare(
      "SELECT id FROM created_items WHERE rootRunId=? AND account=? AND botId=? AND tool='sheet_create' AND deletedAt IS NULL",
    ).all(rootRunId, account, botId) as { id: string }[];
    return rows.flatMap((row) => {
      const job = this.execution.job(row.id);
      if (
        !job ||
        job.status !== 'completed' ||
        job.requester !== account ||
        job.botId !== botId ||
        job.result?.exitCode !== 0 ||
        job.result.truncated ||
        classifyConnectorRun(job.result)
      )
        return [];
      const created = createResult(job.result?.output);
      return created?.link && !created.failedStep && !created.exposed && !created.deleted
        ? [{ url: created.link, id: row.id }]
        : [];
    });
  }

  async deleteRequest({ account, libraryId }: { account: string; libraryId: string }) {
    const anchor = this.db!.prepare(
      'SELECT rootRunId FROM created_items WHERE libraryId=? AND account=?',
    ).get(libraryId, account) as { rootRunId: string } | undefined;
    if (!anchor) return { deleted: 0, failed: 0 };
    const items = this.db!.prepare(
      'SELECT id, tool, googleAccount, itemRef, libraryId FROM created_items WHERE rootRunId=? AND account=? AND itemRef IS NOT NULL AND deletedAt IS NULL',
    ).all(anchor.rootRunId, account) as CreatedItemRow[];
    let deleted = 0,
      failed = 0;
    for (const item of items) {
      const done = await this.trash(account, item).catch(() => null);
      if (!done) {
        failed += 1;
        continue;
      }
      this.db!.prepare('UPDATE created_items SET deletedAt=? WHERE id=?').run(Date.now(), item.id);
      if (item.libraryId) this.library?.remove({ account, id: item.libraryId });
      deleted += 1;
    }
    return { deleted, failed };
  }
  async trash(account: string, item: CreatedItemRow) {
    const operation = CREATE_KINDS[item.tool]?.remove;
    if (!operation) return false;
    const resolved = resolveConnectorRoute(this.execution.workers(), {
      operation,
      account,
      principals: [],
      email: item.googleAccount,
      preferred: [],
    });
    if (!resolved.route) return false;
    const { cli, workerId, computer } = resolved.route;
    const route = `Google (${item.googleAccount}) via ${CONNECTOR_CLIS[cli].label} on ${computer}`;
    const noun = CREATE_KINDS[item.tool].noun;
    const job = this.execution.submit(
      {
        kind: 'connector',
        workerId,
        cli,
        operation,
        account: item.googleAccount,
        params: { fileId: item.itemRef },
        preview: { summary: `Delete a ${noun}`, done: `Deleted the ${noun}`, route },
      },
      {
        botId: SYSTEM_BOT,
        chatId: SYSTEM_CHAT,
        requestId: `delete-${randomUUID()}`,
        deadline: Date.now() + this.waitMs + 5000,
        account,
      },
    );
    try {
      const done = await this.execution.wait(job.id, this.waitMs);
      return done?.status === 'completed' && !classifyConnectorRun(done.result);
    } finally {
      this.execution.forgetSystemJobs();
    }
  }

  createdOutcome(
    job: WriteJob,
    base: { operation: string; summary: string; route: string; jobId: string },
    r: ProblemRoute,
  ) {
    const kind = CREATE_KINDS[job.input.operation as CreateOperation];
    const created = createResult(job.result?.output);
    if (created) {
      const link = created.link;
      this.db!.prepare('UPDATE created_items SET itemRef=? WHERE id=?').run(created.itemId, job.id);
      if (!created.exposed) this.listInLibrary(job, link);
      if (created.exposed && created.deleted) {
        const why =
          created.exposed === 'shared'
            ? 'Google’s default sharing made it visible to someone besides the person'
            : 'Botroom could not confirm that only the person could see it';
        return {
          ...base,
          status: 'removed',
          written: false,
          message: `The ${kind.noun} was made and then deleted again: ${why}. Nothing is left in the person’s account. Tell the person and ask before trying again.`,
        };
      }
      const where = link ? ` at ${link}` : '';
      if (created.exposed)
        return {
          ...base,
          status: 'needs_review',
          written: 'unknown',
          ...(link ? { link } : {}),
          message: `The ${kind.noun}${where} may be visible to someone besides the person, and Botroom could not delete it. Tell the person now${link ? ' and give them the link to remove it' : ''}.`,
        };
      if (!created.failedStep)
        return {
          ...base,
          status: 'ok',
          written: true,
          message: `${job.input.preview.done}.${link ? ` It is at ${link}` : ''}`,
          itemId: created.itemId,
          ...(link ? { link } : {}),
        };
      const setup =
        created.why && created.why !== 'failed'
          ? connectorProblem(created.why, {
              cli: r.cli,
              computer: r.computer,
              account: r.googleAccount,
              project: created.project,
              api: created.api,
            })
          : null;
      return {
        ...base,
        status: 'partly_done',
        written: true,
        itemId: created.itemId,
        ...(link ? { link } : {}),
        failedStep: created.failedStep,
        ...(setup ? { fix: setup.fix, setupLink: setup.link } : {}),
        message: `The ${kind.noun} was made${where}, but the step “${created.failedStep}” failed, so it may be missing ${kind.unfinished}. ${setup ? `${setup.message} ${setup.fix} The link is ${setup.link}. ` : ''}Tell the person${link ? ', give them the link,' : ''} and don’t make another one.`,
      };
    }
    if (job.result?.reason === 'unreadable')
      return {
        ...base,
        status: 'needs_review',
        written: 'unknown',
        message: `Google made the ${kind.noun} but Botroom couldn’t read its id, so it may exist in the person’s account. Ask them to look before trying again. Don’t retry it yourself.`,
      };
    const code = classifyConnectorRun(job.result);
    return {
      ...base,
      ...this.problemFor(code ?? 'failed', r, job.result),
      written: false,
      notice: 'Nothing was created.',
    };
  }
}
