import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ComputerHomeClears } from './home-clears.ts';
import * as leaseAcquire from './lease-acquire.ts';
import * as leaseActions from './lease-actions.ts';
import * as leaseControl from './lease-control.ts';
import * as leaseState from './lease-state.ts';
import {
  HARD_LIMIT,
  MINUTE,
  PERSON_CONTROL_IDLE_MS,
  homeOf,
  hostOf,
  mountedHomeOf,
} from './lease-state.ts';
import * as reconcile from './reconcile.ts';
import { stopJob } from './job-quiescence.ts';
import { RECOVERY_CASES, recoveryCase, recoveryPermits } from './recovery-cases.ts';
import {
  COMPUTER_PROFILES,
  ComputerError,
  actionAllowed,
  profileAllows,
  validateAction,
  validateProfile,
} from '../../workers/protocol/computer-actions.ts';
import type { ComputerProvider } from './provider.ts';
import type { ComputerProfile, ComputersState } from './records.ts';
import type { ComputerConfig, ComputerManagerOptions, LeaseOperation } from './manager-options.ts';

export type * from './manager-options.ts';

export type { ActionDecision, ActionEvent } from './action.machine.ts';
export type { CheckpointDecision, CheckpointEvent } from './checkpoint.machine.ts';
export type { FenceOutcome, JobStatus, LeaseDecision, LeaseEvent } from './lease.machine.ts';
export type { PhysicalDecision, PhysicalEvent, PhysicalState } from './physical.machine.ts';
export { PERSON_CONTROL_IDLE_MS, homeOf, mountedHomeOf };
export {
  COMPUTER_PROFILES,
  ComputerError,
  RECOVERY_CASES,
  actionAllowed,
  profileAllows,
  recoveryCase,
  recoveryPermits,
  validateAction,
  validateProfile,
};

export type * from './records.ts';
export type * from './provider.ts';

type Rest<F> = F extends (manager: ComputerManager, ...rest: infer R) => unknown ? R : never;

export class ComputerManager {
  declare db: DatabaseSync;
  declare provider: ComputerProvider;
  declare now: () => number;
  declare approveCheckpoint: NonNullable<ComputerManagerOptions['approveCheckpoint']>;
  declare authorize: NonNullable<ComputerManagerOptions['authorize']>;
  declare onUsage: NonNullable<ComputerManagerOptions['onUsage']>;
  declare onHomeDeletion: NonNullable<ComputerManagerOptions['onHomeDeletion']>;
  declare admit: NonNullable<ComputerManagerOptions['admit']>;
  declare usage: NonNullable<ComputerManagerOptions['usage']>;
  declare accountOf: NonNullable<ComputerManagerOptions['accountOf']>;
  declare egressFor: NonNullable<ComputerManagerOptions['egressFor']>;
  declare onSandboxRefused: NonNullable<ComputerManagerOptions['onSandboxRefused']>;
  declare onImageRecreated: NonNullable<ComputerManagerOptions['onImageRecreated']>;
  declare onActed: NonNullable<ComputerManagerOptions['onActed']>;
  declare onControl: NonNullable<ComputerManagerOptions['onControl']>;
  declare onActionOpen: NonNullable<ComputerManagerOptions['onActionOpen']>;
  declare onActionClose: NonNullable<ComputerManagerOptions['onActionClose']>;
  declare egressGrants: NonNullable<ComputerManagerOptions['egressGrants']>;
  declare privateRangeFor: NonNullable<ComputerManagerOptions['privateRangeFor']>;
  declare doorHostsFor: NonNullable<ComputerManagerOptions['doorHostsFor']>;
  declare awaiting: NonNullable<ComputerManagerOptions['awaiting']>;
  declare inUse: NonNullable<ComputerManagerOptions['inUse']>;
  declare onHomeReady: NonNullable<ComputerManagerOptions['onHomeReady']>;
  declare onLease: NonNullable<ComputerManagerOptions['onLease']>;
  declare secrets: Map<string, { jobId: string; command: string; browser: string }>;
  declare config: ComputerConfig;
  declare enabled: boolean;
  declare budgetMs: number;
  declare leaseMs: number;
  declare idleMs: number;
  declare concurrency: number;
  declare tail: Promise<unknown>;
  declare closed: boolean;
  declare reconciled: boolean;
  declare data: ComputersState;
  declare homeClears: ComputerHomeClears;
  declare timer?: NodeJS.Timeout;
  declare reconcileScheduled: boolean;
  declare egressRefreshBackoff: Map<
    string,
    { attempts: number; nextAt: number; providerId?: string | null }
  >;
  declare closing?: boolean;
  declare closePromise?: Promise<void>;

  constructor({
    db,
    provider,
    config = {},
    now = Date.now,
    tickMs = 5000,
    approveCheckpoint = async () => false,
    authorize = () => {},
    onUsage = () => {},
    onHomeDeletion = () => {},
    admit = () => null,
    usage = () => null,
    accountOf = () => 'owner',
    egressFor = () => [],
    egressGrants = () => ({}),
    doorHostsFor = () => [],
    privateRangeFor = () => null,
    awaiting = () => false,
    inUse = () => true,
    onSandboxRefused = () => {},
    onImageRecreated = () => {},
    onHomeReady = () => {},
    onLease = () => {},
    onHomeCleared = () => {},
    onActed = () => {},
    onControl = () => {},
    onActionOpen = () => null,
    onActionClose = () => {},
  }: ComputerManagerOptions) {
    if (!db || !provider) throw new ComputerError('db_and_provider_required');
    for (const key of ['leaseMs', 'idleMs', 'maxRetainedCopies', 'concurrency'] as const) {
      if (config[key] != null && (!Number.isFinite(config[key]) || config[key] <= 0))
        throw new ComputerError(`invalid_${key}`);
    }
    this.db = db;
    this.provider = provider;
    this.now = now;
    this.approveCheckpoint = approveCheckpoint;
    this.authorize = authorize;
    this.onUsage = onUsage;
    this.onHomeDeletion = onHomeDeletion;
    this.admit = admit;
    this.usage = usage;
    this.accountOf = accountOf;
    this.egressFor = egressFor;
    this.onSandboxRefused = onSandboxRefused;
    this.onImageRecreated = onImageRecreated;
    this.onActed = onActed;
    this.onControl = onControl;
    this.onActionOpen = onActionOpen;
    this.onActionClose = onActionClose;
    this.egressGrants = egressGrants;
    this.privateRangeFor = privateRangeFor;
    this.doorHostsFor = doorHostsFor;
    this.awaiting = awaiting;
    this.inUse = inUse;
    this.onHomeReady = onHomeReady;
    this.onLease = onLease;
    this.secrets = new Map();
    this.config = { ...config };
    const configured =
      typeof provider.configured === 'function'
        ? provider.configured() === true
        : typeof config.apiKey === 'string' && !!config.apiKey.trim();
    this.enabled =
      config.enabled === true &&
      configured &&
      Number.isFinite(config.budgetMinutes) &&
      (config.budgetMinutes as number) > 0;
    this.budgetMs = this.enabled ? (config.budgetMinutes as number) * MINUTE : 0;
    this.leaseMs = Math.min(HARD_LIMIT, Math.max(MINUTE, config.leaseMs ?? 20 * MINUTE));
    this.idleMs = Math.min(MINUTE, Math.max(1000, config.idleMs ?? MINUTE));
    this.concurrency = Math.floor(config.concurrency ?? provider.concurrency ?? 2);
    this.tail = Promise.resolve();
    this.closed = false;
    this.reconciled = false;
    this.reconcileScheduled = false;
    this.egressRefreshBackoff = new Map();
    db.exec(`CREATE TABLE IF NOT EXISTS botroom_computers_state (
      id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, data TEXT NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS botroom_computers_forget (
      computerId TEXT PRIMARY KEY, requestedAt INTEGER NOT NULL, outcome TEXT, doneAt INTEGER
    )`);
    const saved = db
      .prepare('SELECT version, data FROM botroom_computers_state WHERE id = 1')
      .get() as { version: number; data: string } | undefined;
    if (saved && saved.version !== 1) throw new ComputerError('unsupported_computer_schema');
    this.data = (
      saved
        ? JSON.parse(saved.data)
        : {
            workspaceId: randomUUID(),
            spentMs: 0,
            computers: [],
            checkpoints: [],
            jobs: {},
            roots: {},
          }
    ) as ComputersState;
    this.data.homeDeletes ??= [];
    this.homeClears = new ComputerHomeClears(this, {
      homesFor: (botId) => [
        ...new Set(
          COMPUTER_PROFILES.map((profile) =>
            homeOf(this.data.workspaceId, botId, profile as ComputerProfile),
          ),
        ),
      ],
      hostOf,
      onCleared: onHomeCleared,
    });
    this.save();
    provider.bindWorkspace?.(this.data.workspaceId);
    if (tickMs > 0) {
      this.timer = setInterval(() => {
        if (this.reconcileScheduled || this.closed || this.closing) return;
        this.reconcileScheduled = true;
        this.reconcile({ periodic: true })
          .catch(() => {})
          .finally(() => {
            this.reconcileScheduled = false;
          });
      }, tickMs);
      this.timer.unref();
    }
  }

  save() {
    this.db
      .prepare(`INSERT INTO botroom_computers_state (id, version, data) VALUES (1, 1, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data`)
      .run(JSON.stringify(this.data));
  }
  stopJob(jobId: string): Promise<boolean> {
    return stopJob(this, jobId);
  }
  serial<T>(fn: () => T | Promise<T>): Promise<T> {
    if (this.closed || this.closing) return Promise.reject(new ComputerError('manager_closed'));
    const result = this.tail.then(fn);
    this.tail = result.catch(() => {});
    return result;
  }
  async call<T>(fn: () => T | Promise<T>, deadline = this.now() + 30_000): Promise<T> {
    const ms = Math.min(30_000, deadline - this.now());
    if (ms <= 0) throw new ComputerError('deadline_exceeded');
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(fn),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new ComputerError('provider_timeout')), ms);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  authorizedCall<T>(
    jobId: string,
    operation: LeaseOperation,
    fn: () => T | Promise<T>,
    deadline?: number,
  ): Promise<T> {
    return this.call(() => {
      this.authorize(jobId, operation);
      return fn();
    }, deadline);
  }
  account(...args: Rest<typeof leaseState.account>) {
    return leaseState.account(this, ...args);
  }
  bill(...args: Rest<typeof leaseState.bill>) {
    return leaseState.bill(this, ...args);
  }
  running(...args: Rest<typeof leaseState.running>) {
    return leaseState.running(this, ...args);
  }
  used(...args: Rest<typeof leaseState.used>) {
    return leaseState.used(this, ...args);
  }
  reservation(...args: Rest<typeof leaseState.reservation>) {
    return leaseState.reservation(this, ...args);
  }
  labels(...args: Rest<typeof leaseState.labels>) {
    return leaseState.labels(this, ...args);
  }
  owned(...args: Rest<typeof leaseState.owned>) {
    return leaseState.owned(this, ...args);
  }
  baseline(...args: Rest<typeof leaseState.baseline>) {
    return leaseState.baseline(this, ...args);
  }
  step(...args: Rest<typeof leaseState.step>) {
    return leaseState.step(this, ...args);
  }
  must(...args: Rest<typeof leaseState.must>) {
    return leaseState.must(this, ...args);
  }
  settleAction(...args: Rest<typeof leaseState.settleAction>) {
    return leaseState.settleAction(this, ...args);
  }
  openAction(...args: Rest<typeof leaseState.openAction>) {
    return leaseState.openAction(this, ...args);
  }
  refuseOverUnknown(...args: Rest<typeof leaseState.refuseOverUnknown>) {
    return leaseState.refuseOverUnknown(this, ...args);
  }
  settleCheckpoint(...args: Rest<typeof leaseState.settleCheckpoint>) {
    return leaseState.settleCheckpoint(this, ...args);
  }
  onUnavailable: (jobId: string) => void = () => {};
  stepJob(...args: Rest<typeof leaseState.stepJob>) {
    return leaseState.stepJob(this, ...args);
  }
  applyJob(...args: Rest<typeof leaseState.applyJob>) {
    return leaseState.applyJob(this, ...args);
  }
  wait(...args: Rest<typeof leaseState.wait>) {
    return leaseState.wait(this, ...args);
  }
  lease(...args: Rest<typeof leaseState.lease>) {
    return leaseState.lease(this, ...args);
  }
  checkLease(...args: Rest<typeof leaseState.checkLease>) {
    return leaseState.checkLease(this, ...args);
  }
  fence(...args: Rest<typeof leaseState.fence>) {
    return leaseState.fence(this, ...args);
  }
  mint(...args: Rest<typeof leaseState.mint>) {
    return leaseState.mint(this, ...args);
  }
  egressOptions(...args: Rest<typeof leaseState.egressOptions>) {
    return leaseState.egressOptions(this, ...args);
  }
  doorOf(...args: Rest<typeof leaseState.doorOf>) {
    return leaseState.doorOf(this, ...args);
  }
  expired(...args: Rest<typeof leaseState.expired>) {
    return leaseState.expired(this, ...args);
  }
  idle(...args: Rest<typeof leaseState.idle>) {
    return leaseState.idle(this, ...args);
  }
  timeout(...args: Rest<typeof leaseState.timeout>) {
    return leaseState.timeout(this, ...args);
  }

  refreshPersistent(...args: Rest<typeof leaseAcquire.refreshPersistent>) {
    return leaseAcquire.refreshPersistent(this, ...args);
  }

  reclaimIdle(...args: Rest<typeof leaseAcquire.reclaimIdle>) {
    return leaseAcquire.reclaimIdle(this, ...args);
  }
  needed(...args: Rest<typeof leaseAcquire.needed>) {
    return leaseAcquire.needed(this, ...args);
  }

  pause(...args: Rest<typeof leaseAcquire.pause>) {
    return leaseAcquire.pause(this, ...args);
  }

  checkpoint(...args: Rest<typeof leaseAcquire.checkpoint>) {
    return leaseAcquire.checkpoint(this, ...args);
  }

  renew(...args: Rest<typeof leaseAcquire.renew>) {
    return leaseAcquire.renew(this, ...args);
  }

  acquire(...args: Rest<typeof leaseAcquire.acquire>) {
    return leaseAcquire.acquire(this, ...args);
  }

  recordSandbox(...args: Rest<typeof leaseAcquire.recordSandbox>) {
    return leaseAcquire.recordSandbox(this, ...args);
  }

  canAct(...args: Rest<typeof leaseActions.canAct>) {
    return leaseActions.canAct(this, ...args);
  }

  readFile(...args: Rest<typeof leaseActions.readFile>) {
    return leaseActions.readFile(this, ...args);
  }
  placeFile(...args: Rest<typeof leaseActions.placeFile>) {
    return leaseActions.placeFile(this, ...args);
  }

  transferFile(...args: Rest<typeof leaseActions.transferFile>) {
    return leaseActions.transferFile(this, ...args);
  }

  act(...args: Rest<typeof leaseActions.act>) {
    return leaseActions.act(this, ...args);
  }

  takeover(...args: Rest<typeof leaseControl.takeover>) {
    return leaseControl.takeover(this, ...args);
  }
  handback(...args: Rest<typeof leaseControl.handback>) {
    return leaseControl.handback(this, ...args);
  }
  controlOf(...args: Rest<typeof leaseControl.controlOf>) {
    return leaseControl.controlOf(this, ...args);
  }
  expireControl(...args: Rest<typeof leaseControl.expireControl>) {
    return leaseControl.expireControl(this, ...args);
  }
  returnControl(...args: Rest<typeof leaseControl.returnControl>) {
    return leaseControl.returnControl(this, ...args);
  }
  endControl(...args: Rest<typeof leaseControl.endControl>) {
    return leaseControl.endControl(this, ...args);
  }

  refreshEgress(...args: Rest<typeof reconcile.refreshEgress>) {
    return reconcile.refreshEgress(this, ...args);
  }

  release(...args: Rest<typeof reconcile.release>) {
    return reconcile.release(this, ...args);
  }

  cancel(...args: Rest<typeof reconcile.cancel>) {
    return reconcile.cancel(this, ...args);
  }

  stopBot(...args: Rest<typeof reconcile.stopBot>) {
    return reconcile.stopBot(this, ...args);
  }
  clearHomes(...args: Rest<typeof reconcile.clearHomes>) {
    return reconcile.clearHomes(this, ...args);
  }
  forgetBot(...args: Rest<typeof reconcile.forgetBot>) {
    return reconcile.forgetBot(this, ...args);
  }
  drainHomeDeletes(...args: Rest<typeof reconcile.drainHomeDeletes>) {
    return reconcile.drainHomeDeletes(this, ...args);
  }
  report(...args: Rest<typeof reconcile.report>) {
    return reconcile.report(this, ...args);
  }

  forgetStranded(...args: Rest<typeof reconcile.forgetStranded>) {
    return reconcile.forgetStranded(this, ...args);
  }

  reconcile(...args: Rest<typeof reconcile.reconcile>) {
    return reconcile.reconcile(this, ...args);
  }
  reconcileInternal(...args: Rest<typeof reconcile.reconcileInternal>) {
    return reconcile.reconcileInternal(this, ...args);
  }

  status(...args: Rest<typeof reconcile.status>) {
    return reconcile.status(this, ...args);
  }

  close(...args: Rest<typeof reconcile.close>) {
    return reconcile.close(this, ...args);
  }
}

export type ManagerStatus = ReturnType<typeof reconcile.status>;
