import { resolve } from 'node:path';
import { sanitizedEnv } from './process.ts';
import { COMPUTER_PERSON_SHELL_CAPABILITY } from './person-shell.ts';
import { COMPUTER_PERSON_DESKTOP_CAPABILITY } from './person-desktop.ts';
import { COMPUTER_VIEW_CAPABILITY, COMPUTER_VIEW_WATCH_CAPABILITY } from './person-viewer.ts';
import { COMPUTER_CONTAIN_CAPABILITY } from './computer-contain.ts';
import { act, perform } from './computer-host/actions.ts';
import { findExecutable, ISOLATED_NETWORK } from './computer-host/config.ts';
import { contain, forgetBaseline, loadBaselines, saveBaselines } from './computer-host/contain.ts';
import {
  capacity,
  find,
  info,
  inspectContainers,
  owned,
  pauseMode,
  running,
  state,
} from './computer-host/containers.ts';
import { arm, disarm, loadDeadlines, saveDeadlines } from './computer-host/deadlines.ts';
import {
  browserDoor,
  egressImage,
  prepareEgress,
  refreshEgress,
  withDenials,
} from './computer-host/egress-route.ts';
import { placeFile, readFile } from './computer-host/files.ts';
import { readGuardUnits } from './computer-host/guard-units.ts';
import { enforceLimits, startFailure } from './computer-host/hardening.ts';
import {
  homeRoom,
  isRemote,
  largestFiles,
  measureArgs,
  mountOf,
  removeHome,
  volume,
} from './computer-host/home.ts';
import { pause } from './computer-host/pause.ts';
import { json, launchScope, podman, probe, run, spawnPodman } from './computer-host/podman.ts';
import { validate } from './computer-host/ready.ts';
import { handle } from './computer-host/rpc.ts';
import { images, listSnapshots, snapshot, snapshotImage } from './computer-host/snapshots.ts';
import {
  cannotStart,
  create,
  imageChanged,
  personDesktop,
  recreatable,
  recreate,
  resume,
  runArgs,
  zoneOf,
} from './computer-host/start.ts';
import { forgetViewer, viewAsset, viewOpen } from './computer-host/viewer.ts';
import type { ViewArgs, ViewDial, Viewer } from './computer-host/viewer.ts';
import type { ComputerAction } from './protocol/computer-actions.ts';
import type {
  ActArgs,
  ActResult,
  BaselineEntry,
  ComputerHostConfig,
  ComputerHostOptions,
  ComputerRequest,
  ComputerRoute,
  CreateArgs,
  DeadlineEntry,
  DeadlineStep,
  EgressArgs,
  GuardUnits,
  HostCapacity,
  HostFault,
  IdArgs,
  LabelledContainer,
  LabelRecord,
  LargestFile,
  ListSnapshotsArgs,
  PauseArgs,
  PauseMode,
  PerformArgs,
  PersonArgs,
  PlaceFileArgs,
  PodmanContainer,
  PodmanHost,
  ProviderInfo,
  ReadFileArgs,
  RecreatableContainer,
  RemoveHomeArgs,
  ResumeArgs,
  RunOptions,
  RunResult,
  SnapshotArgs,
  SnapshotImage,
  StartAttempt,
} from './computer-host/records.ts';

export type {
  ComputerArgs,
  ComputerHostConfig,
  ComputerHostEgressConfig,
  ComputerHostEgressSettings,
  ComputerHostOptions,
  ComputerHostSettings,
  ComputerIdentity,
  ComputerLabels,
  ComputerRequest,
  DeadlineEntry,
  DeadlineStep,
  GuardUnits,
  HostCapacity,
  LabelRecord,
  LargestFile,
  PodmanContainer,
  PodmanHost,
  PodmanImage,
  ProviderInfo,
  RunOptions,
  RunResult,
  SandboxReport,
  UnitState,
} from './computer-host/records.ts';
export {
  COMPUTER_HOST_CAPABILITY,
  DEFAULT_COMPUTER_IMAGE,
  FALLBACK_ISOLATED_NETWORK,
  ISOLATED_NETWORK,
  detectIsolatedNetwork,
  pastaNetworkWith,
  validateComputerHost,
} from './computer-host/config.ts';
export { ComputerHostError } from './computer-host/errors.ts';
export { readGuardUnits } from './computer-host/guard-units.ts';
export { sandboxOf } from './computer-host/ready.ts';
export { zoneOf } from './computer-host/start.ts';
export {
  COMPUTER_CONTAIN_CAPABILITY,
  COMPUTER_PERSON_DESKTOP_CAPABILITY,
  COMPUTER_PERSON_SHELL_CAPABILITY,
  COMPUTER_VIEW_CAPABILITY,
  COMPUTER_VIEW_WATCH_CAPABILITY,
};

export function deadlineStep({
  at,
  now,
  closed = false,
}: {
  at: number;
  now: number;
  closed?: boolean;
}): DeadlineStep {
  if (closed) return { action: 'stop' };
  const left = at - now;
  return left > 0 ? { action: 'wait', ms: Math.min(left, 2 ** 31 - 1) } : { action: 'pause' };
}

export class ComputerHost implements PodmanHost {
  declare config: ComputerHostConfig;
  declare env: NodeJS.ProcessEnv;
  declare now: () => number;
  declare stateDir: string;
  declare platform: string;
  declare systemdRun: string | undefined;
  declare guardUnits: () => GuardUnits | Promise<GuardUnits>;
  declare isolatedNetwork: string;
  declare explicitIsolatedNetwork: boolean;
  declare log: { error(line: string): void } | undefined;
  declare launcher: Promise<string | null> | null;
  declare deadlinePath: string;
  declare timers: Map<string, NodeJS.Timeout>;
  declare tail: Promise<unknown>;
  declare closed: boolean;
  declare egressSwept: Set<string>;
  declare egressImageTag: string | null;
  declare deadlines: Record<string, DeadlineEntry>;
  declare cgroupVersion: unknown;
  declare remote: Promise<boolean> | null | undefined;
  declare viewers: Map<string, Viewer>;
  declare baselinePath: string;
  declare baselines: Record<string, BaselineEntry>;
  declare restartsSeen: Map<string, number>;

  constructor(
    config: ComputerHostConfig,
    {
      stateDir,
      env = sanitizedEnv(),
      now = Date.now,
      platform = process.platform,
      systemdRun,
      guardUnits,
      isolatedNetwork,
      log,
    }: ComputerHostOptions = {} as ComputerHostOptions,
  ) {
    this.config = config;
    this.env = env;
    this.now = now;
    this.stateDir = stateDir;
    this.platform = platform;
    this.systemdRun = systemdRun;
    this.guardUnits = guardUnits ?? (() => readGuardUnits(findExecutable('systemctl'), this.env));
    this.explicitIsolatedNetwork = isolatedNetwork !== undefined;
    this.isolatedNetwork = isolatedNetwork ?? ISOLATED_NETWORK;
    this.log = log;
    this.launcher = null;
    this.deadlinePath = resolve(stateDir, 'computer-deadlines.json');
    this.timers = new Map();
    this.tail = Promise.resolve();
    this.closed = false;
    this.egressSwept = new Set();
    this.egressImageTag = null;
    this.viewers = new Map();
    this.baselinePath = resolve(stateDir, 'computer-baselines.json');
    this.restartsSeen = new Map();
    this.baselines = this.loadBaselines();
    this.deadlines = this.loadDeadlines();
    for (const [id, entry] of Object.entries(this.deadlines)) this.schedule(id, entry);
  }

  logError(line: string): void {
    this.log?.error(line);
  }
  loadBaselines(): Record<string, BaselineEntry> {
    return loadBaselines(this);
  }
  saveBaselines(): void {
    return saveBaselines(this);
  }
  forgetBaseline(id: string): void {
    return forgetBaseline(this, id);
  }
  async contain(args: IdArgs, workspace: string, deadline: number) {
    return contain(this, args, workspace, deadline);
  }

  loadDeadlines(): Record<string, DeadlineEntry> {
    return loadDeadlines(this);
  }
  saveDeadlines(): void {
    return saveDeadlines(this);
  }
  schedule(id: string, entry: DeadlineEntry): void {
    clearTimeout(this.timers.get(id));
    const fire = () => {
      const step = deadlineStep({ at: entry.at, now: this.now(), closed: this.closed });
      if (step.action === 'stop') return;
      if (step.action === 'wait') {
        this.timers.set(id, setTimeout(fire, step.ms).unref());
        return;
      }
      this.timers.delete(id);
      void this.serial(() =>
        this.pause({ id, workspace: entry.workspace }, this.now() + 30_000),
      ).catch(() => {});
    };
    this.timers.set(id, setTimeout(fire, 0).unref());
  }
  arm(id: string, workspace: string, ms: number | null): void {
    return arm(this, id, workspace, ms);
  }
  disarm(id: string): void {
    return disarm(this, id);
  }

  serial<Result>(fn: () => Result | Promise<Result>): Promise<Result> {
    const result = this.tail.then(fn);
    this.tail = result.catch(() => {});
    return result;
  }

  async run(args: string[], options: RunOptions = {}): Promise<RunResult> {
    return run(this, args, options);
  }
  spawnPodman(file: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
    return spawnPodman(this, file, args, options);
  }
  launchScope(options: RunOptions = {}): Promise<string | null> {
    return launchScope(this, options);
  }
  async podman(args: string[], options?: RunOptions): Promise<string> {
    return podman(this, args, options);
  }
  json(text: string): unknown {
    return json(this, text);
  }

  async probe(): Promise<boolean> {
    return probe(this);
  }
  async egressImage(deadline?: number): Promise<string> {
    return egressImage(this, deadline);
  }
  async pauseMode(): Promise<PauseMode> {
    return pauseMode(this);
  }

  async inspectContainers(ids: string[], deadline?: number): Promise<PodmanContainer[]> {
    return inspectContainers(this, ids, deadline);
  }
  async owned(id: unknown, workspace: string, deadline: number): Promise<LabelledContainer | null> {
    return owned(this, id, workspace, deadline);
  }
  async find(
    workspace: string,
    match: LabelRecord,
    deadline: number,
  ): Promise<LabelledContainer[]> {
    return find(this, workspace, match, deadline);
  }
  state(container: PodmanContainer, mode: PauseMode): string {
    return state(this, container, mode);
  }
  async info(container: PodmanContainer): Promise<ProviderInfo> {
    return info(this, container);
  }
  async running(deadline: number): Promise<number> {
    return running(this, deadline);
  }
  async capacity(deadline: number): Promise<HostCapacity> {
    return capacity(this, deadline);
  }
  volume(workspace: string | null, home: string): string {
    return volume(this, workspace, home);
  }
  async homeRoom(workspace: string, home: string, deadline: number): Promise<boolean> {
    return homeRoom(this, workspace, home, deadline);
  }
  measureArgs(volume: string, entrypoint: string, ...command: string[]): string[] {
    return measureArgs(this, volume, entrypoint, ...command);
  }
  isRemote(deadline: number): Promise<boolean> {
    return isRemote(this, deadline);
  }
  async mountOf(volume: string, deadline: number): Promise<string> {
    return mountOf(this, volume, deadline);
  }
  async largestFiles(workspace: string, home: unknown, deadline: number): Promise<LargestFile[]> {
    return largestFiles(this, workspace, home, deadline);
  }
  async cannotStart(error: HostFault, attempt: StartAttempt): Promise<unknown> {
    return cannotStart(this, error, attempt);
  }

  async prepareEgress(
    args: EgressArgs,
    workspace: string,
    home: unknown,
    deadline: number,
    container: PodmanContainer | null = null,
    options: { recreate?: boolean } = {},
  ): Promise<ComputerRoute | null> {
    return prepareEgress(this, args, workspace, home, deadline, container, options);
  }
  async imageChanged(container: PodmanContainer, deadline: number): Promise<boolean> {
    return imageChanged(this, container, deadline);
  }
  recreatable(container: PodmanContainer): container is RecreatableContainer {
    return recreatable(this, container);
  }
  async recreate(
    container: RecreatableContainer,
    workspace: string,
    egress: ComputerRoute | null,
    timeoutMs: number | null,
    deadline: number,
    zone = zoneOf(container.Config?.Labels?.botroomTimezone),
    home = container.Config.Labels.botroomHome,
  ): Promise<ProviderInfo> {
    return recreate(this, container, workspace, egress, timeoutMs, deadline, zone, home);
  }
  async browserDoor(
    egress: ComputerRoute | null,
    container: PodmanContainer | null,
    secret: unknown,
    deadline: number,
  ): Promise<void> {
    return browserDoor(this, egress, container, secret, deadline);
  }
  async withDenials<Output>(
    egress: ComputerRoute | null,
    run: () => Promise<Output>,
  ): Promise<Output> {
    return withDenials(this, egress, run);
  }

  runArgs(
    labels: LabelRecord,
    image: string,
    home: string | null = null,
    workspace: string | null = null,
    egress: ComputerRoute | null = null,
    zone: string | null = null,
  ): string[] {
    return runArgs(this, labels, image, home, workspace, egress, zone);
  }

  async startFailure(id: string, deadline: number) {
    return startFailure(this, id, deadline);
  }
  async enforceLimits(id: string, workspace: string, deadline: number): Promise<void> {
    return enforceLimits(this, id, workspace, deadline);
  }

  async personDesktop(args: PersonArgs, image: unknown, deadline: number): Promise<void> {
    return personDesktop(this, args, image, deadline);
  }

  async create(args: CreateArgs, workspace: string, deadline: number) {
    return create(this, args, workspace, deadline);
  }

  async resume(args: ResumeArgs, workspace: string, deadline: number) {
    return resume(this, args, workspace, deadline);
  }

  async refreshEgress(args: EgressArgs & IdArgs, workspace: string, deadline: number) {
    return refreshEgress(this, args, workspace, deadline);
  }

  async pause(args: PauseArgs, deadline: number) {
    return pause(this, args, deadline);
  }

  async validate(args: IdArgs, workspace: string, deadline: number) {
    return validate(this, args, workspace, deadline);
  }

  async act(args: ActArgs, workspace: string, deadline: number) {
    return act(this, args, workspace, deadline);
  }

  async readFile(args: ReadFileArgs, workspace: string, deadline: number) {
    return readFile(this, args, workspace, deadline);
  }

  async placeFile(args: PlaceFileArgs, workspace: string, deadline: number) {
    return placeFile(this, args, workspace, deadline);
  }

  async perform(
    action: ComputerAction,
    args: PerformArgs,
    deadline: number,
    egress: ComputerRoute | null,
    door: string[] = [],
  ): Promise<ActResult> {
    return perform(this, action, args, deadline, egress, door);
  }

  async images(filter: string, deadline: number): Promise<SnapshotImage[]> {
    return images(this, filter, deadline);
  }
  async snapshotImage(id: string, workspace: string, deadline: number): Promise<string> {
    return snapshotImage(this, id, workspace, deadline);
  }
  async snapshot(args: SnapshotArgs, workspace: string, deadline: number) {
    return snapshot(this, args, workspace, deadline);
  }
  async listSnapshots(args: ListSnapshotsArgs, workspace: string, deadline: number) {
    return listSnapshots(this, args, workspace, deadline);
  }

  async removeHome(args: RemoveHomeArgs, workspace: string, deadline: number) {
    return removeHome(this, args, workspace, deadline);
  }

  async viewAsset(args: ViewArgs, workspace: string, deadline: number) {
    return viewAsset(this, args, workspace, deadline);
  }
  async viewOpen(args: ViewArgs, workspace: string, deadline: number, dial: ViewDial | undefined) {
    return viewOpen(this, args, workspace, deadline, dial);
  }
  forgetViewer(id: string): void {
    return forgetViewer(this, id);
  }

  handle(message: ComputerRequest, options: { dialView?: ViewDial } = {}): Promise<unknown> {
    return handle(this, message, options);
  }

  close(): void {
    this.closed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}
