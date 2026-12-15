import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';
import { ComputerFileInputs } from './computer-file-input.ts';
import { JournalRetention } from './journal.ts';
import { handleMessage, MAX_JOBS } from './agent/receipt-messages.ts';
import { receiptDecision } from './agent/receipt-protocol.ts';
import { startNativeLease } from './agent/native-leases.ts';
import { ComputerHost } from './computer-host.ts';
import { assertGuard } from './computer-guard.ts';
import { requestApproval, sendApproval, approvalsFor } from './agent/approvals.ts';
import { computerCall, sendAwaited, sendComputerReply } from './agent/computer-rpc.ts';
import { loadConfig, validateConfig } from './agent/config.ts';
import { boundary } from './agent/boundary-check.ts';
import { COORDINATOR_SILENCE_MS, connect, start } from './agent/connection.ts';
import { botBin, loginPath, nativeEnvironment, shellEnvironment } from './agent/environments.ts';
import {
  cachedProbe,
  connectorBinary,
  connectorInventory,
  containment,
  installedBinary,
  installedInventory,
  inventory,
} from './agent/inventory.ts';
import { connector, finish, pageBundle, perform, shell } from './agent/jobs.ts';
import { event, receipt, replay, send, sendCompletion, sendRetired } from './agent/journal-log.ts';
import { TERMINAL } from './agent/messages.ts';
import { validName } from './agent/names.ts';
import { loginShell } from './agent/paths.ts';
import type { NativeApprovalRequest } from './native.ts';
import type { RetiredReceipt } from './journal.ts';
import type { WorkerConfig, WorkerConfigInput } from './agent/config.ts';
import type {
  AgentJob,
  ComputerReply,
  ConnectorJob,
  DispatchedJob,
  JobResult,
  PageJob,
  ReceivedMessage,
  ReportedBoundary,
  ShellJob,
  TerminalStatus,
  WorkerInventory,
  WorkerMessage,
} from './agent/messages.ts';
import type { ApprovalRow, CountRow, JobRow } from './agent/rows.ts';
import type {
  ActiveJob,
  CachedProbe,
  CoordinatorSocket,
  EnrollFetch,
  KeptGuardAnswer,
  PendingApproval,
  SocketConstructor,
  StoredCredentials,
  WorkerAgentOptions,
} from './agent/state.ts';

export { loadConfig, validateConfig } from './agent/config.ts';
export { FILE_LIMIT } from './agent/files.ts';
export { INSTALLED_CLIS } from './agent/inventory.ts';
export { resolveFilePath, resolveWorkspace } from './agent/paths.ts';
export type { WorkerConfig, WorkerConfigInput } from './agent/config.ts';
export type {
  CoordinatorMessage,
  DispatchedJob,
  JobResult,
  ReceivedMessage,
  ReportedContainment,
  WorkerInventory,
  WorkerMessage,
} from './agent/messages.ts';
export type { WorkerAgentOptions } from './agent/state.ts';

export { RECEIPT_PROTOCOL, receiptDecision } from './agent/receipt-protocol.ts';
export type { ReceiptAction } from './agent/receipt-protocol.ts';

export class WorkerAgent {
  declare shellBinary: NonNullable<WorkerAgentOptions['shellBinary']>;
  declare guard: NonNullable<WorkerAgentOptions['guard']>;
  declare log: NonNullable<WorkerAgentOptions['log']>;
  declare coordinatorSilenceMs: number;
  declare config: WorkerConfig;
  declare sendOverride: WorkerAgentOptions['send'];
  declare WebSocketImpl: SocketConstructor;
  declare fetchImpl: EnrollFetch;
  declare closed: boolean;
  declare active: ActiveJob | null;
  declare probes: Map<string, CachedProbe>;
  declare socket: CoordinatorSocket | null;
  declare retryMs: number;
  declare credentials: StoredCredentials | null;
  declare pendingApprovals: Map<string, PendingApproval>;
  declare fileInputs: ComputerFileInputs<CoordinatorSocket | null>;
  declare lockPath: string;
  declare db: DatabaseSync;
  declare retention: JournalRetention;
  declare computers: ComputerHost | null;
  declare guardAnswer: KeptGuardAnswer | undefined;
  declare boundaryAnswer: ReportedBoundary | undefined;
  declare boundaryPending: Promise<ReportedBoundary> | null | undefined;
  declare guardPending: Promise<KeptGuardAnswer> | null | undefined;
  declare heartbeat: NodeJS.Timeout | undefined;
  declare reconnectTimer: NodeJS.Timeout | undefined;

  constructor(
    config: WorkerConfigInput,
    {
      send,
      WebSocketImpl = WebSocket,
      fetchImpl = fetch,
      shellBinary = () => loginShell(),
      guard = (host) => assertGuard(host),
      log = console,
      coordinatorSilenceMs = COORDINATOR_SILENCE_MS,
    }: WorkerAgentOptions = {},
  ) {
    this.shellBinary = shellBinary;
    this.guard = guard;
    this.log = log;
    this.coordinatorSilenceMs = coordinatorSilenceMs;
    this.config = validateConfig(config);
    this.sendOverride = send;
    this.WebSocketImpl = WebSocketImpl;
    this.fetchImpl = fetchImpl;
    this.closed = false;
    this.active = null;
    this.probes = new Map();
    this.socket = null;
    this.retryMs = 500;
    this.credentials = null;
    this.pendingApprovals = new Map();
    this.fileInputs = new ComputerFileInputs();
    mkdirSync(this.config.stateDir, { recursive: true, mode: 0o700 });
    if (lstatSync(this.config.stateDir).isSymbolicLink())
      throw new Error('stateDir cannot be a symlink');
    chmodSync(this.config.stateDir, 0o700);
    this.lockPath = resolve(this.config.stateDir, 'worker.lock');
    this.acquireLock();
    try {
      const databasePath = resolve(this.config.stateDir, 'worker.sqlite');
      if (existsSync(databasePath) && lstatSync(databasePath).isSymbolicLink())
        throw new Error('Journal cannot be a symlink');
      this.db = new DatabaseSync(databasePath);
      chmodSync(databasePath, 0o600);
      this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY, generation INTEGER NOT NULL, status TEXT NOT NULL,
          result TEXT, sequence INTEGER NOT NULL DEFAULT 0, acked INTEGER NOT NULL DEFAULT 0,
          events_truncated INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS events (
          job_id TEXT NOT NULL, sequence INTEGER NOT NULL, message TEXT NOT NULL,
          PRIMARY KEY(job_id,sequence)
        );
        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY, engine TEXT NOT NULL, cwd TEXT NOT NULL, model TEXT
        );
        CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, job_id TEXT NOT NULL, generation INTEGER NOT NULL,
          fingerprint TEXT NOT NULL, request TEXT NOT NULL, deadline INTEGER NOT NULL, decision TEXT);
        `);
      this.db.prepare("UPDATE jobs SET status='needs_review', result=? WHERE status='running'").run(
        JSON.stringify({
          error: 'Worker restarted with an unsettled process; external effects are unknown',
        }),
      );
      this.db.prepare("UPDATE approvals SET decision='invalidated' WHERE decision IS NULL").run();
      this.retention = new JournalRetention(this.db);
      this.compactJournal();
      this.computers = this.config.computerHost
        ? new ComputerHost(this.config.computerHost, {
            stateDir: this.config.stateDir,
            log: this.log,
          })
        : null;
    } catch (error) {
      this.db?.close();
      unlinkSync(this.lockPath);
      throw error;
    }
  }

  acquireLock() {
    const create = () => {
      const fd = openSync(this.lockPath, 'wx', 0o600);
      try {
        writeFileSync(fd, String(process.pid));
      } finally {
        closeSync(fd);
      }
    };
    try {
      create();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const recoveryPath = `${this.lockPath}.recover`;
      let recovery;
      try {
        recovery = openSync(recoveryPath, 'wx', 0o600);
      } catch {
        throw new Error('Worker state lock recovery requires manual review');
      }
      try {
        const pid = Number(readFileSync(this.lockPath, 'utf8'));
        if (!Number.isSafeInteger(pid) || pid <= 0)
          throw new Error('Worker state lock requires manual review');
        try {
          process.kill(pid, 0);
        } catch (probeError) {
          if ((probeError as NodeJS.ErrnoException).code !== 'ESRCH')
            throw new Error('Worker state is already locked');
          unlinkSync(this.lockPath);
          create();
          return;
        }
        throw new Error('Worker state is already locked');
      } finally {
        closeSync(recovery);
        unlinkSync(recoveryPath);
      }
    }
  }

  row(id: string) {
    return this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) as JobRow | undefined;
  }
  compactJournal() {
    return this.retention.compact(this.active?.id);
  }
  journalStatus() {
    return this.retention.status();
  }
  sendRetired(row: RetiredReceipt) {
    return sendRetired(this, row);
  }
  send(message: WorkerMessage) {
    return send(this, message);
  }
  receipt(row: JobRow) {
    return receipt(this, row);
  }
  replay() {
    return replay(this);
  }
  sendCompletion(row: JobRow) {
    return sendCompletion(this, row);
  }
  event(id: string, eventType: string, payload: unknown) {
    return event(this, id, eventType, payload);
  }
  async cachedProbe<Value>(
    key: string,
    probe: () => Value | Promise<Value>,
  ): Promise<Value | false> {
    return cachedProbe(this, key, probe);
  }
  async containment(): Promise<KeptGuardAnswer> {
    return containment(this);
  }
  async boundary(force = false): Promise<ReportedBoundary> {
    return boundary(this, force);
  }
  async recheckBoundary() {
    if (!this.config.generalExecution) return;
    await this.boundary(true);
    this.send({ type: 'heartbeat', version: 1, inventory: await this.inventory() });
  }
  async inventory(): Promise<WorkerInventory> {
    return inventory(this);
  }
  async connectorInventory() {
    return connectorInventory(this);
  }
  async installedInventory() {
    return installedInventory(this);
  }
  installedBinary(name: string) {
    return installedBinary(this, name);
  }
  connectorBinary(cli: string) {
    return connectorBinary(this, cli);
  }
  async connector(job: ConnectorJob, signal: AbortSignal): Promise<JobResult> {
    return connector(this, job, signal);
  }

  async handleMessage(message: ReceivedMessage, socket: CoordinatorSocket | null = null) {
    return handleMessage(this, message, socket);
  }

  async computerCall(message: ReceivedMessage, socket: CoordinatorSocket | null) {
    return computerCall(this, message, socket);
  }
  async sendComputerReply(reply: ComputerReply, socket: CoordinatorSocket | null) {
    return sendComputerReply(this, reply, socket);
  }
  sendAwaited(message: WorkerMessage, socket: CoordinatorSocket | null): Promise<boolean> {
    return sendAwaited(this, message, socket);
  }

  async execute(job: DispatchedJob | null | undefined, generation: number) {
    if (!job || !validName(job.id) || !Number.isSafeInteger(generation) || generation < 1) return;
    const retired = this.retention.retired(job.id),
      previous = this.row(job.id);
    const disposition = receiptDecision('execute', { row: previous, retired, generation });
    if (disposition === 'report-tombstone') {
      this.sendRetired(retired!);
      return;
    }
    if (disposition === 'report-owner') {
      this.receipt(previous as JobRow);
      if (TERMINAL.has((previous as JobRow).status)) this.sendCompletion(previous as JobRow);
      return;
    }
    this.compactJournal();
    if (this.active) {
      if ((this.db.prepare('SELECT count(*) AS n FROM jobs').get() as CountRow).n < MAX_JOBS) {
        this.db
          .prepare("INSERT INTO jobs(id,generation,status,result) VALUES (?,?,'failed',?)")
          .run(
            job.id,
            generation,
            JSON.stringify({ error: 'Worker execution slot is occupied; no process started' }),
          );
        this.sendCompletion(this.row(job.id)!);
      } else
        this.sendRetired(
          this.retention.recordNotStarted(job.id, generation, 'failed', {
            error: 'Worker journal capacity reached; no process started',
          }),
        );
      return;
    }
    if ((this.db.prepare('SELECT count(*) AS n FROM jobs').get() as CountRow).n >= MAX_JOBS) {
      this.sendRetired(
        this.retention.recordNotStarted(job.id, generation, 'failed', {
          error:
            'Worker journal capacity reached; no process started. Inspect unacknowledged or needs-review operations.',
        }),
      );
      return;
    }
    this.db
      .prepare("INSERT INTO jobs(id,generation,status) VALUES (?,?,'running')")
      .run(job.id, generation);
    const controller = new AbortController();
    const active: ActiveJob = { id: job.id, job, controller, promise: null };
    this.active = active;
    try {
      active.lease = startNativeLease(this, job, generation);
    } catch (error) {
      this.finish(job.id, 'failed', { error: (error as Error).message });
      this.active = null;
      return;
    }
    this.receipt(this.row(job.id) as JobRow);
    let deadlineExpired = false;
    let deadlineTimer: NodeJS.Timeout;
    const armDeadline = () => {
      clearTimeout(deadlineTimer);
      deadlineTimer = setTimeout(
        () => {
          deadlineExpired = true;
          controller.abort();
        },
        Math.max(0, Math.min(10 * 60_000, (active.lease?.expiresAt ?? job.deadline) - Date.now())),
      );
      deadlineTimer.unref();
    };
    armDeadline();
    const unsubscribeLease = active.lease?.subscribe(armDeadline);
    active.promise = Promise.resolve()
      .then(() => this.perform(job, controller.signal))
      .then((result) => {
        if (deadlineExpired) result = { ...result, reason: 'deadline' };
        const status = deadlineExpired
          ? 'failed'
          : controller.signal.aborted || result.reason === 'cancelled'
            ? 'cancelled'
            : result.failed || result.reason || result.exitCode !== 0
              ? 'failed'
              : 'completed';
        this.finish(job.id, status, result);
      })
      .catch((error) => {
        this.finish(
          job.id,
          !deadlineExpired && controller.signal.aborted ? 'cancelled' : 'failed',
          { error: String((error as Error).message).slice(0, 500) },
        );
      })
      .finally(() => {
        clearTimeout(deadlineTimer);
        unsubscribeLease?.();
        if (this.active === active) this.active = null;
      });
    return active.promise;
  }

  async perform(job: DispatchedJob, signal: AbortSignal): Promise<JobResult> {
    return perform(this, job, signal);
  }
  approvalsFor(job: DispatchedJob) {
    return approvalsFor(this, job);
  }
  async pageBundle(job: PageJob, signal: AbortSignal): Promise<JobResult> {
    return pageBundle(this, job, signal);
  }
  async shell(job: ShellJob, signal: AbortSignal): Promise<JobResult> {
    return shell(this, job, signal);
  }

  personHome() {
    return homedir();
  }

  async loginPath() {
    return loginPath(this);
  }
  async botBin() {
    return botBin(this);
  }
  async shellEnvironment(job: ShellJob) {
    return shellEnvironment(this, job);
  }
  async nativeEnvironment(job: AgentJob) {
    return nativeEnvironment(this, job);
  }
  sendApproval(row: ApprovalRow) {
    return sendApproval(this, row);
  }
  async requestApproval(job: AgentJob, request: NativeApprovalRequest, signal: AbortSignal) {
    return requestApproval(this, job, request, signal);
  }
  finish(id: string, status: TerminalStatus, result: JobResult) {
    return finish(this, id, status, result);
  }
  async start(options: { enroll?: string } = {}) {
    return start(this, options);
  }
  connect() {
    return connect(this);
  }

  async close() {
    if (this.closed) return;
    clearInterval(this.heartbeat);
    clearTimeout(this.reconnectTimer);
    this.active?.controller.abort();
    await this.active?.promise;
    this.computers?.close();
    this.fileInputs.close();
    this.closed = true;
    this.socket?.terminate();
    this.db.close();
    unlinkSync(this.lockPath);
  }
}

export async function main() {
  const args = process.argv.slice(2);
  let configPath;
  let enroll;
  while (args.length) {
    const key = args.shift();
    if (key === '--config' && !configPath) configPath = args.shift();
    else if (key === '--enroll' && !enroll) enroll = args.shift();
    else throw new Error('Usage: node workers/agent.mjs --config <json> [--enroll <code>]');
  }
  if (!configPath)
    throw new Error('Usage: node workers/agent.mjs --config <json> [--enroll <code>]');
  const agent = new WorkerAgent(loadConfig(configPath));
  const stop = () => {
    void agent.close().then(() => {
      process.exitCode = 0;
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await agent.start({ enroll });
  } catch (error) {
    await agent.close();
    throw error;
  }
}
