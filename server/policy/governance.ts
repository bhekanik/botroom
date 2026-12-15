import { required } from '../access/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Cloud } from '../computers/index.ts';
import type { Store } from '../store/index.ts';
import type { Policy } from './policy.ts';
import type { AccessGrant, CardPayload } from './policy-records.ts';
import type { ExecutionService } from './governance-execution.ts';
export {
  TODO_OPERATION_TRANSITIONS,
  TodoOperations,
  todoOperationRunnable,
} from './todo-operations.ts';
export type { TodoEvent, TodoOperation, TodoStatus } from './todo-operations.ts';

type AccessInput = {
  kind?: unknown;
  workerId?: unknown;
  workspaceId?: unknown;
  action?: unknown;
  minutes?: unknown;
};
export type AccessPreview =
  | { status: 'unsupported'; reason: string; kind?: undefined; access?: undefined }
  | {
      kind: 'access';
      access: AccessGrant;
      chatId: string;
      preview: string;
      before?: number;
      status?: undefined;
      reason?: undefined;
    };
export type AccessCardPayload = CardPayload & { access: AccessGrant; chatId: string };

export class AccessReviews {
  declare store: Store;
  declare db: DatabaseSync;
  declare execution: ExecutionService;
  declare policy: Policy;
  declare cloud: Cloud;
  declare ceiling: number;
  constructor(store: Store, execution: ExecutionService, policy: Policy, cloud: Cloud) {
    this.store = store;
    this.db = store.db;
    this.execution = execution;
    this.policy = policy;
    this.cloud = cloud;
    this.ceiling = cloud.manager.budgetMs / 60000;
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS cloud_budget_limit (id INTEGER PRIMARY KEY CHECK(id=1),minutes INTEGER NOT NULL)',
    );
    this.db.prepare('INSERT OR IGNORE INTO cloud_budget_limit VALUES (1,?)').run(this.ceiling);
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS cloud_monthly_limit (id INTEGER PRIMARY KEY CHECK(id=1), minutes INTEGER NOT NULL)',
    );
    this.db
      .prepare(
        'INSERT OR IGNORE INTO cloud_monthly_limit SELECT 1, minutes FROM cloud_budget_limit WHERE id=1',
      )
      .run();
    this.refreshBudget();
  }
  refreshBudget() {
    this.cloud.manager.budgetMs =
      Math.min(
        this.ceiling,
        (
          this.db.prepare('SELECT minutes FROM cloud_monthly_limit WHERE id=1').get() as {
            minutes: number;
          }
        ).minutes,
      ) * 60000;
  }
  status() {
    return {
      fileGrants: this.db.prepare('SELECT * FROM execution_file_grants').all() as {
        workerId: string;
        botId: string;
        workspaceId: string;
        action: string;
      }[],
      cloudBudget: {
        enabled: this.cloud.manager.enabled,
        limitMinutes: this.cloud.manager.budgetMs / 60000,
        configuredCeilingMinutes: this.ceiling,
        period: 'month_per_owner',
      },
    };
  }
  prepare(input: AccessInput | null | undefined, chatId: string): AccessPreview {
    const chat = this.store.chat(chatId);
    if (
      !input ||
      typeof input !== 'object' ||
      Object.keys(input).some(
        (key) => !['kind', 'workerId', 'workspaceId', 'action', 'minutes'].includes(key),
      )
    )
      throw new Error('Unsupported access fields.');
    if (chat.lineage.length)
      return {
        status: 'unsupported',
        reason:
          'A delegated bot cannot acquire new host access for its caller. Ask in the direct bot chat; every caller still needs its own grant.',
      };
    if (input.kind === 'worker_file') {
      if (input.minutes !== undefined)
        throw new Error('Budget fields do not belong to a file grant.');
      if (!['read', 'write', 'list'].includes(input.action as string))
        throw new Error(
          'Only a typed read/write/list grant can be reviewed. Native/shell authority cannot be granted by this workflow.',
        );
      const workerId = required(input.workerId, 'Worker ID', 160);
      const workspaceId = required(input.workspaceId, 'Configured workspace ID', 160);
      const worker = this.execution.workers().find((worker) => worker.id === workerId);
      if (
        !worker ||
        worker.revoked ||
        !worker.online ||
        !worker.inventory.capabilities?.includes(`workspace:${workspaceId}`) ||
        !worker.inventory.capabilities.includes(`file:${input.action}`)
      )
        return {
          status: 'unsupported',
          reason:
            'That connected worker does not currently advertise the configured workspace and typed file operation. A human must configure/pair the real worker first. A path string cannot create a root, login or capability.',
        };
      const effect = { action: `file_${input.action}`, workspaceId, path: '.' };
      const deny = this.policy
        .rules()
        .find(
          (row) =>
            row.rule.decision === 'deny' &&
            row.rule.action === effect.action &&
            (!row.rule.botId || row.rule.botId === chat.botId) &&
            row.rule.workspaceId === workspaceId,
        );
      if (deny)
        throw new Error(
          'An explicit file Deny must not be widened by an administrative grant. Review that restriction separately.',
        );
      return {
        kind: 'access',
        access: {
          kind: 'worker_file',
          workerId,
          workspaceId,
          action: input.action as string,
          botId: chat.botId,
        },
        chatId,
        preview: `Grant only typed ${input.action} in configured workspace ${workspaceId} on ${worker.name} to this bot. This can expose/replace regular files in that owner-configured workspace unless policy denies them; it is not a vault/secret-isolation boundary. No command/native/login grant; file policy and path guards still apply.`,
      };
    }
    if (input.kind === 'cloud_budget') {
      if (
        input.workerId !== undefined ||
        input.workspaceId !== undefined ||
        input.action !== undefined
      )
        throw new Error('Worker fields do not belong to a cloud budget.');
      if (!this.cloud.manager.enabled)
        return {
          status: 'unsupported',
          reason:
            'Cloud is disabled server-side. Existing provider credentials and an explicit configured budget are prerequisites; this review cannot enable or provision it.',
        };
      if (
        !Number.isSafeInteger(input.minutes) ||
        (input.minutes as number) < 1 ||
        (input.minutes as number) > this.ceiling
      )
        return {
          status: 'unsupported',
          reason: `Choose an integer limit from 1 to the existing configured ceiling of ${this.ceiling} minutes. Raising that ceiling requires separately authorized server configuration, not a bot grant.`,
        };
      if (
        this.cloud.manager
          .status()
          .computers.some(
            (computer) =>
              computer.lease || ['running', 'creating', 'resuming'].includes(computer.state),
          )
      )
        return {
          status: 'unsupported',
          reason:
            'Release and settle active cloud leases before changing the shared limit. Existing reservations, spend and root budgets are not reset.',
        };
      const permission = this.policy.decide({ action: 'cloud', resource: 'cloud_acquire' }, [
        chat.botId,
      ]);
      if (permission.decision !== 'allow')
        throw new Error(`Cloud policy blocks the budget change: ${permission.reason}`);
      return {
        kind: 'access',
        access: { kind: 'cloud_budget', minutes: input.minutes as number, botId: chat.botId },
        chatId,
        before: this.cloud.manager.budgetMs / 60000,
        preview: `Change each bot owner’s monthly computer limit to ${input.minutes} minutes within the configured ${this.ceiling}-minute ceiling. This cannot enable cloud, add credentials or allocate a computer.`,
      };
    }
    return {
      status: 'unsupported',
      reason:
        'Supported reviews: an already configured typed worker-file capability, or an enabled cloud limit within its existing ceiling. Host paths, accounts, native engines and provider provisioning require human setup.',
    };
  }
  apply(payload: AccessCardPayload, expectedRevision: number) {
    const grant = payload.access;
    const current = this.prepare(
      grant.kind === 'worker_file'
        ? {
            kind: grant.kind,
            workerId: grant.workerId,
            workspaceId: grant.workspaceId,
            action: grant.action,
          }
        : { kind: grant.kind, minutes: grant.minutes },
      payload.chatId,
    );
    if (current.status === 'unsupported' || current.access.botId !== grant.botId)
      throw new Error(current.reason || 'Access review scope changed.');
    let before: boolean | number;
    if (grant.kind === 'worker_file') {
      for (const job of this.execution
        .activeJobs()
        .filter(
          (job) =>
            !job.workerId &&
            (!job.input.workerId || job.input.workerId === grant.workerId) &&
            job.input.kind === 'file' &&
            job.input.workspaceId === grant.workspaceId &&
            job.input.action === grant.action &&
            (job.botId === grant.botId || JSON.parse(job.principals).includes(grant.botId)),
        )) {
        if (
          !this.execution
            .workers()
            .some(
              (worker) =>
                !worker.revoked &&
                (!job.input.workerId || job.input.workerId === worker.id) &&
                this.execution.workerAllows(worker, job),
            )
        )
          this.execution.cancel(job.id);
      }
      before = !!this.db
        .prepare(
          'SELECT 1 FROM execution_file_grants WHERE workerId=? AND botId=? AND workspaceId=? AND action=?',
        )
        .get(grant.workerId, grant.botId, grant.workspaceId, grant.action);
      this.db
        .prepare('INSERT OR IGNORE INTO execution_file_grants VALUES (?,?,?,?)')
        .run(grant.workerId, grant.botId, grant.workspaceId, grant.action);
    } else {
      before = this.cloud.manager.budgetMs / 60000;
      if (before !== payload.before)
        throw new Error('Cloud limit changed since this exact review.');
      this.db.prepare('UPDATE cloud_monthly_limit SET minutes=? WHERE id=1').run(grant.minutes);
      this.db.prepare('UPDATE cloud_budget_limit SET minutes=? WHERE id=1').run(grant.minutes);
    }
    this.policy.mutate('access_review_applied', { before, after: grant }, expectedRevision);
    return {
      applied: true,
      before,
      after: grant,
      notice:
        'Future actions still need current policy, physical capabilities, budget and deadline. No old proposal is activated.',
    };
  }
  revoke({
    workerId,
    botId,
    workspaceId,
    action,
    expectedRevision,
  }: {
    workerId: string;
    botId: string;
    workspaceId: string;
    action: string;
    expectedRevision: unknown;
  }) {
    this.store.bot(botId);
    const before = this.db
      .prepare(
        'SELECT * FROM execution_file_grants WHERE workerId=? AND botId=? AND workspaceId=? AND action=?',
      )
      .get(workerId, botId, workspaceId, action);
    if (!before) throw new Error('Scoped file grant not found. Legacy enrollment is separate.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.policy.mutate('file_grant_revoked', { before, after: null }, expectedRevision);
      this.db
        .prepare(
          'DELETE FROM execution_file_grants WHERE workerId=? AND botId=? AND workspaceId=? AND action=?',
        )
        .run(workerId, botId, workspaceId, action);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.policy.changed();
    return this.status();
  }
}
