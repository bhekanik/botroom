import { randomUUID } from 'node:crypto';
import { SYSTEM_BOT, SYSTEM_CHAT } from './system-lane.ts';
import { connectorProblem } from './connector-registry.ts';
import {
  classifyConnectorRun,
  disabledApiProject,
} from '../../workers/protocol/connector-registry.ts';
import { resolveConnectorRoute } from './connectors.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { ConnectorExecution, ConnectorParams, ConnectorWorker } from './connector-types.ts';

export type CheckedService = (typeof CHECKS)[number]['service'];
type Check = {
  service: CheckedService;
  label: string;
  operation: string;
  params: ConnectorParams;
  acceptsMissing?: boolean;
};
export type CheckObservation = keyof typeof CHECK_OBSERVATIONS;
export type CheckProblem = { code?: string; message?: string; fix?: string; link?: string };
type CheckResult = CheckProblem | null | undefined;
export type ConnectorCheckRow = {
  account: string;
  workerId: string;
  computer: string;
  email: string;
  service: string;
  code: string;
  message: string;
  fix: string;
  link: string;
  checked: number;
  failingSince: number | null;
};
export type RecheckAnswer = Pick<
  ConnectorCheckRow,
  'workerId' | 'email' | 'service' | 'code' | 'checked'
>;
export type ConnectorCheckEvent = {
  account: string;
  workerId: string;
  computer: string;
  email: string;
  service: string;
  code: string;
};
export type ConnectorChecksOptions = {
  execution: ConnectorExecution;
  store: { db: DatabaseSync; log(chatId: string | null, kind: string, text: string): void };
  now?: () => number;
  waitMs?: number;
  appCovers?: (owner: string, service: string, email: string) => boolean;
  changed?: () => void;
  event?: (detail: ConnectorCheckEvent) => void;
};

export const NOT_CHECKED = 'not_checked';
const RETRY_AFTER_MS = 15 * 60_000;
const WAIT_MS = 40_000;
export const SHEETS_PROBE_ID = 'botroom-nightly-check-no-such-spreadsheet';
export const CHECKS = Object.freeze([
  {
    service: 'drive',
    label: 'Google Drive',
    operation: 'drive_search',
    params: { query: 'botroom', limit: 1 },
  },
  {
    service: 'calendar',
    label: 'Google Calendar',
    operation: 'calendar_read',
    params: { from: 'today', to: 'tomorrow', limit: 1 },
  },
  {
    service: 'sheets',
    label: 'Google Sheets',
    operation: 'sheet_read',
    params: { spreadsheet: SHEETS_PROBE_ID, range: 'A1' },
    acceptsMissing: true,
  },
] as const);

export const CHECK_OBSERVATIONS = Object.freeze({
  good: Object.freeze({ replaces: 'always' }),
  problem: Object.freeze({ replaces: 'always' }),
  offline: Object.freeze({ replaces: 'unless_failing' }),
  unasked: Object.freeze({ replaces: 'never' }),
});
function observeCheck(result: CheckResult): CheckObservation {
  if (result === undefined) return 'unasked';
  if (result === null) return 'good';
  return result.code === NOT_CHECKED
    ? 'offline'
    : result.code === undefined || result.code === 'ok'
      ? 'good'
      : 'problem';
}
export const isFailingCheck = (code: string | null | undefined) =>
  !!code && code !== 'ok' && code !== NOT_CHECKED;
function replacesStanding(observation: CheckObservation, beforeCode: string | undefined) {
  const rule: string | undefined = CHECK_OBSERVATIONS[observation]?.replaces;
  return rule === 'always' || (rule === 'unless_failing' && !isFailingCheck(beforeCode));
}

export class ConnectorChecks {
  declare execution: ConnectorExecution;
  declare store: ConnectorChecksOptions['store'];
  declare db: DatabaseSync;
  declare now: () => number;
  declare appCovers: NonNullable<ConnectorChecksOptions['appCovers']>;
  declare waitMs: number;
  declare changed: () => void;
  declare event: (detail: ConnectorCheckEvent) => void;
  nextRetryAt = 0;
  declare rechecks: Map<string, Promise<RecheckAnswer | undefined>>;
  constructor({
    execution,
    store,
    now = Date.now,
    waitMs = WAIT_MS,
    appCovers = () => false,
    changed = () => {},
    event = () => {},
  }: ConnectorChecksOptions) {
    Object.assign(this, { execution, store, db: store.db, now, waitMs, appCovers, changed, event });
    this.rechecks = new Map();
    if (
      this.db.prepare("SELECT 1 FROM pragma_table_info('connector_checks')").get() &&
      !this.db
        .prepare("SELECT 1 FROM pragma_table_info('connector_checks') WHERE name='workerId'")
        .get()
    )
      this.db.exec('DROP TABLE connector_checks');
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS connector_checks (account TEXT NOT NULL, workerId TEXT NOT NULL, computer TEXT NOT NULL, email TEXT NOT NULL, service TEXT NOT NULL, code TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '', fix TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', checked INTEGER NOT NULL, failingSince INTEGER, PRIMARY KEY(account, workerId, email, service))`);
    if (
      !this.db
        .prepare("SELECT 1 FROM pragma_table_info('connector_checks') WHERE name='dismissedCode'")
        .get()
    )
      this.db.exec('ALTER TABLE connector_checks ADD COLUMN dismissedCode TEXT');
  }

  problems(account: string) {
    const labels = new Map<string, string>(
      CHECKS.map((check): [string, string] => [check.service, check.label]),
    );
    return (
      this.db
        .prepare(
          "SELECT workerId,computer,email,service,code,message,fix,link,checked,failingSince FROM connector_checks WHERE account=? AND code!='ok' AND (dismissedCode IS NULL OR dismissedCode!=code) ORDER BY computer,email,service",
        )
        .all(account) as Omit<ConnectorCheckRow, 'account'>[]
    )
      .filter((row) => !this.appCovers(account, row.service, row.email))
      .map((row) => ({ ...row, label: labels.get(row.service) ?? row.service }));
  }

  dismiss(account: string, { workerId, email }: { workerId: string; email: string }) {
    const { changes } = this.db
      .prepare(
        "UPDATE connector_checks SET dismissedCode=code WHERE account=? AND workerId=? AND email=? AND code!='ok'",
      )
      .run(account, workerId, email);
    if (!changes) throw Object.assign(new Error('Connector check not found.'), { status: 404 });
    this.changed();
    return { workerId, email, dismissed: Number(changes) };
  }

  async recheck(
    account: string,
    { workerId, email, service }: { workerId: string; email: string; service: string },
  ) {
    const row = this.db
      .prepare(
        'SELECT code FROM connector_checks WHERE account=? AND workerId=? AND email=? AND service=?',
      )
      .get(account, workerId, email, service);
    const worker = this.execution
      .workers()
      .find((worker) => worker.id === workerId && worker.account === account && !worker.revoked);
    const check = CHECKS.find((check) => check.service === service);
    if (!row || !worker || !check)
      throw Object.assign(new Error('Connector check not found.'), { status: 404 });
    const key = JSON.stringify([account, workerId, email, service]);
    if (this.rechecks.has(key)) return this.rechecks.get(key);
    const pending = (async () => {
      try {
        const problem = await this.check(account, worker, email, check);
        this.record(
          account,
          worker,
          email,
          service,
          problem === undefined
            ? {
                code: NOT_CHECKED,
                message: 'The computer did not complete this check.',
                fix: '',
                link: '',
              }
            : problem,
        );
        this.changed();
        return this.db
          .prepare(
            'SELECT workerId,email,service,code,checked FROM connector_checks WHERE account=? AND workerId=? AND email=? AND service=?',
          )
          .get(account, workerId, email, service) as RecheckAnswer | undefined;
      } finally {
        this.execution.forgetSystemJobs();
        this.rechecks.delete(key);
      }
    })();
    this.rechecks.set(key, pending);
    return pending;
  }

  record(
    account: string,
    worker: Pick<ConnectorWorker, 'id' | 'name'>,
    email: string,
    service: string,
    result: CheckResult,
  ) {
    const code = result?.code ?? 'ok';
    const key = [account, worker.id, email, service];
    const before = this.db
      .prepare(
        'SELECT code,failingSince FROM connector_checks WHERE account=? AND workerId=? AND email=? AND service=?',
      )
      .get(...key) as Pick<ConnectorCheckRow, 'code' | 'failingSince'> | undefined;
    if (!replacesStanding(observeCheck(result), before?.code)) return;
    const now = this.now();
    this.db
      .prepare(`INSERT INTO connector_checks(account,workerId,computer,email,service,code,message,fix,link,checked,failingSince) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(account,workerId,email,service) DO UPDATE SET computer=excluded.computer,code=excluded.code,message=excluded.message,fix=excluded.fix,link=excluded.link,checked=excluded.checked,failingSince=excluded.failingSince,dismissedCode=CASE WHEN connector_checks.dismissedCode=excluded.code THEN connector_checks.dismissedCode ELSE NULL END`)
      .run(
        account,
        worker.id,
        worker.name,
        email,
        service,
        code,
        result?.message ?? '',
        result?.fix ?? '',
        result?.link ?? '',
        now,
        isFailingCheck(code) ? (isFailingCheck(before?.code) ? before!.failingSince : now) : null,
      );
    if (isFailingCheck(code) !== isFailingCheck(before?.code))
      this.event({
        account,
        workerId: worker.id,
        computer: worker.name,
        email,
        service,
        code: isFailingCheck(code) ? code : 'ok',
      });
  }

  async check(
    account: string,
    worker: ConnectorWorker,
    email: string,
    check: Check,
  ): Promise<CheckResult> {
    const resolved = resolveConnectorRoute([worker], {
      operation: check.operation,
      account,
      principals: [],
      email,
      preferred: [],
    });
    if (resolved.choose || resolved.problem?.code === 'not_installed') return undefined;
    if (resolved.problem?.code === 'offline')
      return {
        code: NOT_CHECKED,
        message: `Not checked: ${resolved.problem.computer} was offline.`,
        fix: '',
        link: '',
      };
    if (resolved.problem) return resolved.problem;
    const { cli, workerId, computer } = resolved.route;
    const deadline = this.now() + this.waitMs + 5000;
    const job = this.execution.submit(
      {
        kind: 'connector',
        workerId,
        cli,
        operation: check.operation,
        account: email,
        params: check.params,
      },
      {
        botId: SYSTEM_BOT,
        chatId: SYSTEM_CHAT,
        requestId: `check-${randomUUID()}`,
        deadline,
        account,
      },
    );
    const done = await this.execution.wait(job.id, this.waitMs);
    if (!done || !['completed', 'failed', 'cancelled', 'needs_review'].includes(done.status)) {
      this.execution.cancel(job.id);
      return undefined;
    }
    if (done.status === 'cancelled') return undefined;
    const code =
      classifyConnectorRun(done.result) ?? (done.status !== 'completed' ? 'failed' : null);
    if (!code) return null;
    const interrupted =
      done.status === 'needs_review' ||
      done.result?.reason ||
      done.result?.truncated ||
      done.result?.signal;
    if (
      check.acceptsMissing &&
      code === 'failed' &&
      !interrupted &&
      /(?:Error|HTTP)\s*404\b|"code"\s*:\s*404\b/.test(
        `${done.result?.output ?? ''}\n${done.result?.error ?? ''}`,
      )
    )
      return null;
    return connectorProblem(code, {
      cli,
      computer,
      account: email,
      project: disabledApiProject(done.result),
      operation: check.operation,
    });
  }

  async retryFailures() {
    const now = this.now();
    if (now < this.nextRetryAt) return;
    this.nextRetryAt = now + RETRY_AFTER_MS;
    const rows = this.db
      .prepare(
        "SELECT account,workerId,email,service FROM connector_checks WHERE code NOT IN ('ok','not_checked') AND checked<=? ORDER BY checked",
      )
      .all(now - RETRY_AFTER_MS) as Pick<
      ConnectorCheckRow,
      'account' | 'workerId' | 'email' | 'service'
    >[];
    for (const row of rows) {
      if (this.appCovers(row.account, row.service, row.email)) continue;
      const worker = this.execution
        .workers()
        .find((w) => w.id === row.workerId && w.account === row.account && !w.revoked && w.online);
      if (!worker) continue;
      try {
        await this.recheck(row.account, row);
      } catch (error) {
        this.store.log(
          null,
          'error',
          `Connector retry ${row.service}: ${String((error as Error).message).slice(0, 300)}`,
        );
      }
    }
  }

  async run() {
    this.execution.forgetSystemJobs();
    const workers = this.execution.workers().filter((worker) => !worker.revoked);
    const accounts = [...new Set(workers.map((worker) => worker.account))];
    for (const account of accounts) {
      const pairs = workers
        .filter((worker) => worker.account === account)
        .flatMap((worker) =>
          [
            ...new Set(
              Object.values(worker.inventory?.connectors ?? {}).flatMap(
                (entry) => entry.accounts ?? [],
              ),
            ),
          ].map((email) => ({ worker, email })),
        );
      const kept = new Set(pairs.map(({ worker, email }) => `${worker.id}\n${email}`));
      for (const row of this.db
        .prepare('SELECT DISTINCT workerId,email FROM connector_checks WHERE account=?')
        .all(account) as Pick<ConnectorCheckRow, 'workerId' | 'email'>[]) {
        if (!kept.has(`${row.workerId}\n${row.email}`))
          this.db
            .prepare('DELETE FROM connector_checks WHERE account=? AND workerId=? AND email=?')
            .run(account, row.workerId, row.email);
      }
      for (const { worker, email } of pairs)
        for (const check of CHECKS) {
          if (this.appCovers(account, check.service, email)) {
            this.db
              .prepare(
                'DELETE FROM connector_checks WHERE account=? AND workerId=? AND email=? AND service=?',
              )
              .run(account, worker.id, email, check.service);
            continue;
          }
          try {
            const problem = await this.check(account, worker, email, check);
            if (problem !== undefined) this.record(account, worker, email, check.service, problem);
          } catch (error) {
            this.store.log(
              null,
              'error',
              `Connector check ${check.service}: ${String((error as { message?: unknown }).message).slice(0, 300)}`,
            );
          } finally {
            this.execution.forgetSystemJobs();
          }
        }
    }
    this.changed();
  }
}
