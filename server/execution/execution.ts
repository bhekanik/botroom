import { EnrollmentProgress } from './enrollment-progress.ts';
import type { Vault } from '../vault/index.ts';
import { ComputerAccess } from '../computers/index.ts';
import { PageBundles } from '../pages/index.ts';
import type { Costs } from '../spend/index.ts';
import type { ComputerRpc, JobPolicy, TodoAuthority } from './collaborators.ts';
import type { Clock, Db, Job, JobSubmission } from './job-records.ts';
import type { WorkerSocket } from './worker-protocol.ts';
import * as approvals from './approvals.ts';
import * as artifacts from './artifacts.ts';
import * as dispatch from './dispatch.ts';
import * as jobEvents from './job-events.ts';
import * as jobs from './jobs.ts';
import * as workers from './workers.ts';
import { createSchema } from './schema.ts';
import type { NativeAuthority } from './native-leases.ts';
import { nativeAuthorityCurrent, originalDeadline } from './native-leases.ts';

export { APPROVAL_EDGES, approvalPhase } from './approval-states.ts';
export { jobWrites, validateJob } from './job-input.ts';
export { jobForModel, safeUsage } from './job-records.ts';
export { JOB_EDGES, JOB_STATES, jobEdgeAllowed } from './job-states.ts';
export { connectionEvent } from './worker-protocol.ts';
export { enrollmentAdmits, workerAdmits } from './worker-records.ts';

export type ExecutionOptions = { now?: Clock; maxJobMs?: number; freshnessMs?: number };
type Rest<Fn> = Fn extends (ex: Execution, ...rest: infer Args) => unknown ? Args : never;

export class Execution {
  declare db: Db;
  declare now: Clock;
  declare maxJobMs: number;
  declare freshnessMs: number;
  declare connections: Map<string, WorkerSocket>;
  declare dispatching: boolean;
  declare closed: boolean;
  declare computerRpc: ComputerRpc | null;
  declare waiters: Map<string, number>;
  declare pageBundles: PageBundles;
  declare secrets: Pick<Vault, 'redactor' | 'check' | 'resolve'> | null;
  declare access: ComputerAccess;
  declare enrollments: EnrollmentProgress;
  declare timer: NodeJS.Timeout;
  declare policy?: JobPolicy;
  declare costs?: Pick<Costs, 'record'>;
  declare costFault?: (error: unknown) => void;
  declare runOfJob?: (job: Pick<Job, 'chatId' | 'created'>) => string | null;
  declare bindWork?: (jobId: string) => void;
  declare workCurrent?: (jobId: string) => boolean;
  declare nativeAuthority?: (job: Job) => NativeAuthority | null;
  declare initiativeChat?: (chatId: string) => unknown;
  declare todoAuthority?: TodoAuthority;
  declare trustOfRoot?: (
    rootRunId: string | null | undefined,
  ) => Pick<JobSubmission, 'untrusted' | 'unattended' | 'labels' | 'workItem'>;
  declare accountOfRoot?: (rootRunId: string | null | undefined) => string;

  constructor(
    db: Db,
    { now = Date.now, maxJobMs = 10 * 60_000, freshnessMs = 30_000 }: ExecutionOptions = {},
  ) {
    this.db = db;
    this.now = now;
    this.maxJobMs = maxJobMs;
    this.freshnessMs = freshnessMs;
    this.connections = new Map();
    this.dispatching = false;
    this.closed = false;
    this.computerRpc = null;
    this.waiters = new Map();
    this.pageBundles = new PageBundles({ now });
    this.secrets = null;
    createSchema(this, db);
    this.access = new ComputerAccess(db, { now: this.now });
    this.enrollments = new EnrollmentProgress();
    this.timer = setInterval(() => this.tick(), 1000);
    this.timer.unref();
  }
  createEnrollment(...args: Rest<typeof workers.createEnrollment>) {
    return workers.createEnrollment(this, ...args);
  }
  enroll(...args: Rest<typeof workers.enroll>) {
    return workers.enroll(this, ...args);
  }
  enrollmentStep(...args: Rest<typeof workers.enrollmentStep>) {
    return workers.enrollmentStep(this, ...args);
  }
  checkBoundary(...args: Rest<typeof workers.checkBoundary>) {
    return workers.checkBoundary(this, ...args);
  }
  authenticate(...args: Rest<typeof workers.authenticate>) {
    return workers.authenticate(this, ...args);
  }
  attach(...args: Rest<typeof workers.attach>) {
    return workers.attach(this, ...args);
  }
  receive(...args: Rest<typeof workers.receive>) {
    return workers.receive(this, ...args);
  }
  workers(...args: Rest<typeof workers.workers>) {
    return workers.workers(this, ...args);
  }
  revoke(...args: Rest<typeof workers.revoke>) {
    return workers.revoke(this, ...args);
  }
  setAccess(...args: Rest<typeof workers.setAccess>) {
    return workers.setAccess(this, ...args);
  }
  send(...args: Rest<typeof workers.send>) {
    return workers.send(this, ...args);
  }
  recordAgentCost(...args: Rest<typeof jobs.recordAgentCost>) {
    return jobs.recordAgentCost(this, ...args);
  }
  redactedResult(...args: Rest<typeof jobs.redactedResult>) {
    return jobs.redactedResult(this, ...args);
  }
  safeResult(...args: Rest<typeof jobs.safeResult>) {
    return jobs.safeResult(this, ...args);
  }
  resetSession(...args: Rest<typeof jobs.resetSession>) {
    return jobs.resetSession(this, ...args);
  }
  submit(...args: Rest<typeof jobs.submit>) {
    return jobs.submit(this, ...args);
  }
  authorize(...args: Rest<typeof jobs.authorize>): ReturnType<typeof jobs.authorize> {
    const [job] = args;
    if (!nativeAuthorityCurrent(this, job))
      return { decision: 'deny', reason: 'Original native authority expired or changed.' };
    return jobs.authorize(this, { ...job, deadline: originalDeadline(this, job) });
  }
  forgetSystemJobs() {
    return jobs.forgetSystemJobs(this);
  }
  move(...args: Rest<typeof jobs.move>) {
    return jobs.move(this, ...args);
  }
  job(...args: Rest<typeof jobs.job>) {
    return jobs.job(this, ...args);
  }
  jobs(...args: Rest<typeof jobs.jobs>) {
    return jobs.jobs(this, ...args);
  }
  activeJobs(...args: Rest<typeof jobs.activeJobs>) {
    return jobs.activeJobs(this, ...args);
  }
  todoAllowed(...args: Rest<typeof jobs.todoAllowed>) {
    return jobs.todoAllowed(this, ...args);
  }
  usesSecrets(...args: Rest<typeof jobs.usesSecrets>) {
    return jobs.usesSecrets(this, ...args);
  }
  cancel(...args: Rest<typeof jobs.cancel>) {
    return jobs.cancel(this, ...args);
  }
  cancelChat(...args: Rest<typeof jobs.cancelChat>) {
    return jobs.cancelChat(this, ...args);
  }
  wait(...args: Rest<typeof jobs.wait>) {
    return jobs.wait(this, ...args);
  }
  broughtOutsideContent(...args: Rest<typeof jobEvents.broughtOutsideContent>) {
    return jobEvents.broughtOutsideContent(this, ...args);
  }
  nativeUsedWeb(...args: Rest<typeof jobEvents.nativeUsedWeb>) {
    return jobEvents.nativeUsedWeb(this, ...args);
  }
  events(...args: Rest<typeof jobEvents.events>) {
    return jobEvents.events(this, ...args);
  }
  event(...args: Rest<typeof jobEvents.event>) {
    return jobEvents.event(this, ...args);
  }
  artifacts(...args: Rest<typeof artifacts.artifacts>) {
    return artifacts.artifacts(this, ...args);
  }
  botArtifacts(...args: Rest<typeof artifacts.botArtifacts>) {
    return artifacts.botArtifacts(this, ...args);
  }
  putReportFile(...args: Rest<typeof artifacts.putReportFile>) {
    return artifacts.putReportFile(this, ...args);
  }
  removeReportFile(...args: Rest<typeof artifacts.removeReportFile>) {
    return artifacts.removeReportFile(this, ...args);
  }
  artifact(...args: Rest<typeof artifacts.artifact>) {
    return artifacts.artifact(this, ...args);
  }
  artifactVisibleTo(...args: Rest<typeof artifacts.artifactVisibleTo>) {
    return artifacts.artifactVisibleTo(this, ...args);
  }
  approval(...args: Rest<typeof approvals.approval>) {
    return approvals.approval(this, ...args);
  }
  sameWorkspace(...args: Rest<typeof approvals.sameWorkspace>) {
    return approvals.sameWorkspace(this, ...args);
  }
  nativeContext(...args: Rest<typeof approvals.nativeContext>) {
    return approvals.nativeContext(this, ...args);
  }
  moveApproval(...args: Rest<typeof approvals.moveApproval>) {
    return approvals.moveApproval(this, ...args);
  }
  holdNativeApproval(...args: Rest<typeof approvals.holdNativeApproval>) {
    return approvals.holdNativeApproval(this, ...args);
  }
  reviewNativeApproval(...args: Rest<typeof approvals.reviewNativeApproval>) {
    return approvals.reviewNativeApproval(this, ...args);
  }
  recheckApproval(...args: Rest<typeof approvals.recheckApproval>) {
    return approvals.recheckApproval(this, ...args);
  }
  auditShell(...args: Rest<typeof approvals.auditShell>) {
    return approvals.auditShell(this, ...args);
  }
  approvals(...args: Rest<typeof approvals.approvals>) {
    return approvals.approvals(this, ...args);
  }
  approvalAllowed(...args: Rest<typeof approvals.approvalAllowed>) {
    return approvals.approvalAllowed(this, ...args);
  }
  invalidateApprovals(...args: Rest<typeof approvals.invalidateApprovals>) {
    return approvals.invalidateApprovals(this, ...args);
  }
  decideApproval(...args: Rest<typeof approvals.decideApproval>) {
    return approvals.decideApproval(this, ...args);
  }
  impossibleRequirements(...args: Rest<typeof dispatch.impossibleRequirements>) {
    return dispatch.impossibleRequirements(this, ...args);
  }
  homeJob(...args: Rest<typeof dispatch.homeJob>) {
    return dispatch.homeJob(this, ...args);
  }
  granted(...args: Rest<typeof dispatch.granted>) {
    return dispatch.granted(this, ...args);
  }
  canReadTodos(requester: string, chatId: string, botId: string, lineage: string[]) {
    return this.workers().some(
      (worker) =>
        worker.online &&
        !worker.revoked &&
        dispatch.workerAllows(this, worker, {
          requester,
          chatId,
          botId,
          mode: 'command',
          principals: JSON.stringify([...lineage, botId]),
          input: {
            kind: 'command',
            command: 'ms-todo',
            args: [],
            workspaceId: 'personal',
            requiresAuth: true,
          },
          requirements: ['workspace:personal', 'tool:ms-todo', 'auth:ms-todo'],
        }),
    );
  }
  workerAllows(worker: Parameters<typeof dispatch.workerAllows>[1], job: Job) {
    return dispatch.workerAllows(this, worker, job);
  }
  dispatch(...args: Rest<typeof dispatch.dispatch>) {
    return dispatch.dispatch(this, ...args);
  }
  tick() {
    return dispatch.tick(this);
  }
  close() {
    this.closed = true;
    clearInterval(this.timer);
    for (const socket of this.connections.values()) socket.close(1001, 'Coordinator closing');
    this.connections.clear();
  }
}
