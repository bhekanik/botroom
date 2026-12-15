import { connectorProblem, parseConnectorOutput, providerFor } from './connector-registry.ts';
import {
  CONNECTOR_CLIS,
  classifyConnectorRun,
  connectorParams,
  disabledApi,
  disabledApiProject,
  isEmail,
} from '../../workers/protocol/connector-registry.ts';

import type {
  CallContext,
  ConnectorArgs,
  ConnectorChat,
  ConnectorExecution,
  ConnectorLibrary,
  ConnectorNotice,
  ConnectorParams,
  ConnectorPolicy,
  ConnectorPrivacy,
  ConnectorRunResult,
  ConnectorStore,
  ConnectorsOptions,
  ProblemRoute,
  ReadEvent,
  ReadOperation,
  RequestTrust,
  ResolvedCall,
  StoredCheck,
} from './connector-types.ts';
import type {
  ConnectorProblemCode,
  ConnectorProvider,
  DriveResult,
  CalendarResult,
  SheetRead,
} from './connector-registry.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { RunRow } from '../store/index.ts';

import {
  connectorRefusal,
  resolveConnectorRoute,
  clearsSignInFailure,
} from './connector-routing.ts';
import { formatConnectorResult } from './connector-result.ts';
const WAIT_MS = 40_000;
export class ConnectorReads {
  declare execution: ConnectorExecution;
  declare privacy: ConnectorPrivacy;
  declare policy: ConnectorPolicy | null;
  declare store: ConnectorStore | null;
  declare emailOf: (account: string) => string | null | undefined;
  declare waitMs: number;
  declare library: ConnectorLibrary | null;
  declare db: DatabaseSync | null;
  declare onBlocked?: (event: ReadEvent) => unknown;
  declare onReadSuccess?: (event: ReadEvent) => void;
  constructor({
    execution,
    privacy,
    policy = null,
    store = null,
    emailOf = () => null,
    waitMs = WAIT_MS,
    library = null,
  }: ConnectorsOptions) {
    Object.assign(this, {
      execution,
      privacy,
      policy,
      store,
      emailOf,
      waitMs,
      library,
      db: store?.db ?? null,
    });
    this.db?.exec(
      'CREATE TABLE IF NOT EXISTS connector_defaults (account TEXT NOT NULL, provider TEXT NOT NULL, email TEXT NOT NULL, PRIMARY KEY(account, provider))',
    );
    this.db
      ?.exec(`CREATE TABLE IF NOT EXISTS created_items (id TEXT PRIMARY KEY, rootRunId TEXT NOT NULL, botId TEXT NOT NULL, account TEXT NOT NULL, chatId TEXT NOT NULL,
      tool TEXT NOT NULL, itemRef TEXT, createdAt INTEGER NOT NULL, deletedAt INTEGER, googleAccount TEXT NOT NULL, labels TEXT NOT NULL, libraryId TEXT)`);
    this.db?.exec('CREATE INDEX IF NOT EXISTS created_items_root ON created_items(rootRunId)');
  }

  remembered(account: string, provider: ConnectorProvider | null) {
    return (
      (
        this.db
          ?.prepare('SELECT email FROM connector_defaults WHERE account=? AND provider=?')
          .get(account, provider) as { email: string } | undefined
      )?.email ?? null
    );
  }
  remember(account: string, provider: ConnectorProvider | null, email: string) {
    this.db
      ?.prepare(
        'INSERT INTO connector_defaults VALUES (?,?,?) ON CONFLICT(account, provider) DO UPDATE SET email=excluded.email',
      )
      .run(account, provider, email);
  }

  resolve(
    operation: string,
    args: ConnectorArgs,
    { chat, bot, account }: CallContext,
  ): { problem: ConnectorNotice } | (ResolvedCall & { problem?: undefined }) {
    const params = connectorParams(operation, args) as ConnectorParams;
    const refusal = connectorRefusal(this.privacy, { chat, botId: bot.id, account });
    if (refusal) return { problem: refusal };
    const email =
      args?.account === undefined
        ? null
        : typeof args.account === 'string' && isEmail(args.account.trim())
          ? args.account.trim().toLowerCase()
          : false;
    if (email === false) throw new Error('account must be a Google email address.');
    const principals = [...new Set([...(chat.lineage || []), bot.id])];
    const provider = providerFor(operation);
    const own = this.emailOf(account);
    const preferred = [
      this.remembered(account, provider),
      typeof own === 'string' ? own.toLowerCase() : null,
    ];
    const resolved = resolveConnectorRoute(this.execution.workers(), {
      operation,
      account,
      principals,
      email,
      preferred,
    });
    if (resolved.choose)
      return {
        problem: {
          status: 'choose_account',
          accounts: resolved.choose,
          message:
            'More than one Google account is signed in on your computers. Ask the person which one once, then call again with account; it is remembered for next time.',
        },
      };
    if (resolved.problem) return { problem: resolved.problem };
    const { cli, workerId, computer, account: googleAccount } = resolved.route;
    if (email) this.remember(account, provider, email);
    return {
      params,
      operation,
      principals,
      cli,
      workerId,
      computer,
      googleAccount,
      route: `Google (${googleAccount}) via ${CONNECTOR_CLIS[cli].label} on ${computer}`,
    };
  }

  knownUnhealthy(
    operation: ReadOperation,
    workerId: string,
    email: string,
    account: string,
  ): boolean {
    if (
      !this.db ||
      !this.db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='connector_checks'")
        .get()
    )
      return false;
    const service = { drive_search: 'drive', calendar_read: 'calendar', sheet_read: 'sheets' }[
      operation
    ];
    const check = this.db
      .prepare(
        'SELECT code FROM connector_checks WHERE account=? AND workerId=? AND email=? AND service=?',
      )
      .get(account, workerId, email, service);
    return typeof check?.code === 'string' && check.code !== 'ok' && check.code !== 'not_checked';
  }

  servesNow(
    operation: ReadOperation,
    args: ConnectorArgs,
    { chat, bot, account }: CallContext,
  ): boolean {
    if (connectorRefusal(this.privacy, { chat, botId: bot.id, account })) return true;
    const named = args?.account;
    if (named !== undefined && !(typeof named === 'string' && isEmail(named.trim()))) return false;
    const own = this.emailOf(account),
      provider = providerFor(operation);
    const resolved = resolveConnectorRoute(this.execution.workers(), {
      operation,
      account,
      principals: [...new Set([...(chat.lineage || []), bot.id])],
      email: typeof named === 'string' ? named.trim().toLowerCase() : null,
      preferred: [
        this.remembered(account, provider),
        typeof own === 'string' ? own.toLowerCase() : null,
      ],
    });
    if (resolved.problem) return false;
    if (
      resolved.route &&
      this.knownUnhealthy(operation, resolved.route.workerId, resolved.route.account, account)
    )
      return false;
    return true;
  }

  problemFor(code: ConnectorProblemCode, r: ProblemRoute, result?: ConnectorRunResult | null) {
    return {
      ...connectorProblem(code, {
        cli: r.cli,
        computer: r.computer,
        account: r.googleAccount,
        project: disabledApiProject(result),
        api: disabledApi(result),
        operation: r.operation,
      }),
      route: r.route,
    };
  }

  signInBlock(
    operation: string,
    r: ResolvedCall,
    { chat, account, trust }: { chat: ConnectorChat; account: string; trust: RequestTrust },
  ) {
    if (!trust.unattended || !trust.workItem || !this.db) return null;
    const jobs = this.db
      .prepare(`SELECT result,updated FROM execution_jobs
      WHERE chatId=? AND requester=? AND workItem=? AND json_extract(input,'$.kind')='connector'
        AND json_extract(input,'$.operation')=? AND json_extract(input,'$.account')=? AND result IS NOT NULL
      ORDER BY updated DESC`)
      .all(chat.id, account, trust.workItem, operation, r.googleAccount) as {
      result: string;
      updated: number;
    }[];
    const failure = jobs.find(
      (job) => classifyConnectorRun(JSON.parse(job.result)) === 'sign_in_expired',
    );
    if (!failure) return null;
    if (
      this.db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='connector_checks'")
        .get()
    ) {
      const service = (
        { drive_search: 'drive', calendar_read: 'calendar', sheet_read: 'sheets' } as Record<
          string,
          string
        >
      )[operation];
      const check = this.db
        .prepare(
          'SELECT code,checked FROM connector_checks WHERE account=? AND workerId=? AND email=? AND service=?',
        )
        .get(account, r.workerId, r.googleAccount, service!) as StoredCheck | undefined;
      if (clearsSignInFailure(check, failure.updated)) return null;
    }
    return this.problemFor('sign_in_expired', r);
  }

  recoveryRoute(
    target: { operation: string; email: string; workerId: string },
    chat: ConnectorChat & { botId: string },
    account: string,
  ) {
    if (connectorRefusal(this.privacy, { chat, botId: chat.botId, account })) return false;
    const resolved = resolveConnectorRoute(this.execution.workers(), {
      operation: target.operation,
      account,
      principals: [...new Set([...(chat.lineage || []), chat.botId])],
      email: target.email,
    });
    return resolved.route?.workerId === target.workerId;
  }

  async read(
    operation: ReadOperation,
    args: ConnectorArgs,
    {
      chat,
      bot,
      account,
      taskId,
      watch = true,
    }: CallContext & { taskId: unknown; watch?: boolean },
  ) {
    const run = this.store?.run?.(chat.id);
    const trust = this.requestTrust(chat);
    const report = (problem: ConnectorNotice) =>
      trust.unattended &&
      (['not_signed_in', 'sign_in_expired'] as (string | undefined)[]).includes(problem.code)
        ? {
            ...problem,
            status: 'blocked',
            notice:
              'The connector is signed out. Do not call it again in this request or raise another card. Finish independent work, then end with run_outcome blocked and name this sign-in.',
          }
        : problem;
    const r = this.resolve(operation, args, { chat, bot, account });
    if (r.problem) return report(r.problem);
    const blocked = this.signInBlock(operation, r, { chat, account, trust });
    if (blocked) return report(blocked);
    const done = await this.runRead(operation, r.params, r, {
      chat,
      bot,
      account,
      requestId: `connector-${taskId}`,
    });
    if (done.problem) {
      const recovery =
        done.problem.code === 'sign_in_expired' &&
        this.onBlocked?.({ operation, route: r, chat, account, run, problem: done.problem, watch });
      const notice = recovery
        ? 'This request waits for a successful connector check, then continues automatically. Do not ask the person to submit the task again.'
        : (done.problem.notice ?? '');
      return report({
        ...done.problem,
        notice:
          `${notice} The read did not complete. Report the failure and its fix, never an empty answer.`.trim(),
      });
    }
    let results;
    try {
      results = parseConnectorOutput(operation, done.output, r.params.limit);
    } catch {
      return this.problemFor('failed', r);
    }
    this.onReadSuccess?.({ operation, route: r, chat, account, run });
    if (operation === 'sheet_read')
      return formatConnectorResult(
        {
          status: 'ok',
          operation,
          route: r.route,
          computer: r.computer,
          cli: r.cli,
          account: r.googleAccount,
          range: (results as SheetRead).range,
          truncated: (results as SheetRead).truncated,
        },
        (results as SheetRead).rows,
      );
    return formatConnectorResult(
      {
        status: 'ok',
        operation,
        route: r.route,
        computer: r.computer,
        cli: r.cli,
        account: r.googleAccount,
      },
      results as (DriveResult | CalendarResult)[],
    );
  }

  requestTrust(chat: ConnectorChat, run: RunRow | null = null): RequestTrust {
    return this.execution.trustOfRoot?.((run ?? this.store?.run(chat.id))?.rootRunId) ?? {};
  }
  async runRead(
    operation: string,
    params: ConnectorParams,
    r: Omit<ResolvedCall, 'params' | 'operation'> & { operation?: string },
    { chat, bot, account, requestId }: CallContext & { requestId: string },
  ): Promise<
    | { output: string | undefined; problem?: undefined }
    | { problem: ConnectorNotice; output?: undefined }
  > {
    const job = this.execution.submit(
      {
        kind: 'connector',
        workerId: r.workerId,
        cli: r.cli,
        operation,
        account: r.googleAccount,
        params,
      },
      {
        botId: bot.id,
        chatId: chat.id,
        requestId,
        authorizingBotIds: r.principals,
        deadline: Date.now() + this.waitMs + 5000,
        account,
        ...this.requestTrust(chat),
      },
    );
    const done = await this.execution.wait(job.id, this.waitMs);
    if (done?.status === 'waiting_approval')
      return {
        problem: {
          status: 'needs_owner_approval',
          jobId: job.id,
          route: r.route,
          notice: 'A permission rule asks before this read. Nothing was read yet.',
        },
      };
    if (!done || !['completed', 'failed', 'cancelled', 'needs_review'].includes(done.status)) {
      return {
        problem: {
          status: 'pending',
          jobId: job.id,
          route: r.route,
          notice: `${r.computer} hasn't answered yet. Check job_status with this jobId instead of asking again.`,
        },
      };
    }
    const code =
      classifyConnectorRun(done.result) ?? (done.status !== 'completed' ? 'failed' : null);
    this.execution.access?.record({
      event: 'connector',
      workerId: r.workerId,
      workerName: r.computer,
      botId: bot.id,
      chatId: chat.id,
      jobId: job.id,
      command: `${r.cli} ${operation.replace('_', ' ')} as ${r.googleAccount}`,
      decision: code ? `connector_${code}` : 'connector_read',
      reason: 'Read-only connector call',
      exitCode: done.result?.exitCode ?? null,
    });
    if (code) return { problem: this.problemFor(code, r, done.result) };
    return { output: done.result!.output };
  }
}
