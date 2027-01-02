import { ComputerError } from './manager.ts';
import type { EgressBoundary, ViewAsset, ViewMode } from './manager.ts';
import { VIEW_ASSET_BYTES, VIEW_ASSETS } from './person-view.ts';
import * as lifecycle from './host-lifecycle.ts';
import * as actions from './host-actions.ts';
import * as channel from './host-channel.ts';
import { definitive, invalid } from './host-channel.ts';
import type { HostMessage, HostReply, HostSocket, PendingCall } from './host-channel.ts';
import * as egressRecords from './host-egress-records.ts';
import type { EgressCrossing, EgressDenial, EgressScope } from './host-egress-records.ts';
import * as placement from './host-placement.ts';
import { BROWSE_LABELS_CAPABILITY } from '../../workers/protocol/computer-browse.ts';
import { COMPUTER_HOME_MOVE_CAPABILITY } from '../../workers/protocol/computer-files.ts';
import { COMPUTER_HOST_CAPABILITY } from './host-placement.ts';

export { COMPUTER_HOST_CAPABILITY } from './host-placement.ts';
export type { EgressCrossing, EgressDenial } from './host-egress-records.ts';

type HostWorker = {
  id: string;
  name: string;
  revoked?: unknown;
  online?: unknown;
  capabilities: string[];
  inventory: { capabilities?: string[] };
};
type OnlineHost = HostWorker & { inventory: { capabilities: string[] } };
type ComputerRpc = {
  reply(workerId: string, socket: HostSocket, message: HostMessage): void;
  closed(workerId: string, socket: HostSocket): void;
};
type HostExecution = {
  workers(): HostWorker[];
  connections: Map<string, HostSocket>;
  computerRpc?: ComputerRpc | null;
};
export type WorkerHostOptions = {
  execution?: HostExecution;
  allowedWorkers?: string[];
  browseOrigins?: string[];
  now?: () => number;
  timezone?: () => unknown;
};

export const COMPUTER_PERSON_SHELL_CAPABILITY = 'computer:person-shell-4';
export const COMPUTER_PERSON_DESKTOP_CAPABILITY = 'computer:person-desktop';
export const COMPUTER_VIEW_CAPABILITY = 'computer:view';
export const COMPUTER_VIEW_WATCH_CAPABILITY = 'computer:view-watch';
export const COMPUTER_CONTAIN_CAPABILITY = 'computer:contain';
const VIEW_TICKET = /^[A-Za-z0-9_-]{43}$/;
const CONTENT_TYPE = /^[a-z]+\/[a-z0-9.+-]+(?:; ?charset=[a-z0-9-]+)?$/i;

export class WorkerHostProvider {
  declare execution: HostExecution;
  declare order: string[];
  declare allowed: Set<string>;
  declare now: () => number;
  declare timezone: () => unknown;
  declare browseOrigins: string[];
  declare pending: Map<string, PendingCall>;
  declare workspace: string | null;
  declare rpc: ComputerRpc;
  declare onEgressCrossings?: (scope: EgressScope, crossings: EgressCrossing[]) => void;
  declare onEgressDenied?: (scope: EgressScope, denials: EgressDenial[]) => void;

  constructor({
    execution,
    allowedWorkers = [],
    browseOrigins = [],
    now = Date.now,
    timezone = () => null,
  }: WorkerHostOptions = {}) {
    if (!execution) throw new ComputerError('execution_required');
    if (execution.computerRpc) throw new ComputerError('computer_rpc_already_bound');
    this.execution = execution;
    this.order = [...new Set(allowedWorkers)];
    this.allowed = new Set(this.order);
    this.now = now;
    this.timezone = timezone;
    if (
      !Array.isArray(browseOrigins) ||
      browseOrigins.some((origin) => typeof origin !== 'string' || !origin.trim())
    )
      throw new ComputerError('invalid_browse_origins');
    this.browseOrigins = browseOrigins.map((origin) => origin.trim());
    this.pending = new Map();
    this.workspace = null;
    this.rpc = {
      reply: (workerId, socket, message) => this.reply(workerId, socket, message),
      closed: (workerId, socket) => this.closed(workerId, socket),
    };
    execution.computerRpc = this.rpc;
  }
  billing = { source: 'worker_computer', microsPerSecond: 0 };
  persistentComputers = true;
  concurrency = 8;
  configured() {
    return true;
  }
  bindWorkspace(workspaceId: string): void {
    this.workspace = workspaceId;
  }

  candidates() {
    const rank = (worker: HostWorker) => {
      const index = this.order.indexOf(worker.id);
      return index < 0 ? this.order.length : index;
    };
    return this.execution
      .workers()
      .filter(
        (worker) =>
          !worker.revoked &&
          worker.capabilities.includes(COMPUTER_HOST_CAPABILITY) &&
          (!this.allowed.size || this.allowed.has(worker.id)),
      )
      .sort((a, b) => rank(a) - rank(b));
  }
  hosts(): OnlineHost[] {
    return this.candidates().filter(
      (worker) =>
        worker.online && worker.inventory.capabilities?.includes(COMPUTER_HOST_CAPABILITY),
    ) as OnlineHost[];
  }
  place(...args: Rest<typeof placement.place>) {
    return placement.place(this, ...args);
  }
  first(): string {
    const host = this.hosts()[0];
    if (!host) throw definitive('computer_host_unavailable');
    return host.id;
  }
  runsPersonShell(id: string | null): boolean {
    const { workerId } = this.parse(id);
    return this.hosts().some(
      (host) =>
        host.id === workerId &&
        host.inventory.capabilities.includes(COMPUTER_PERSON_SHELL_CAPABILITY),
    );
  }
  startsPersonDesktop(workerId: string): boolean {
    return this.hosts().some(
      (host) =>
        host.id === workerId &&
        host.inventory.capabilities.includes(COMPUTER_PERSON_DESKTOP_CAPABILITY),
    );
  }
  movesHome(workerId: string): boolean {
    return this.hosts().some(
      (host) =>
        host.id === workerId && host.inventory.capabilities.includes(COMPUTER_HOME_MOVE_CAPABILITY),
    );
  }
  labelsOmitTypedValues(workerId: string): boolean {
    return this.hosts().some(
      (host) =>
        host.id === workerId && host.inventory.capabilities.includes(BROWSE_LABELS_CAPABILITY),
    );
  }
  personFlag(workerId: string, person: unknown): { person?: true } {
    if (person !== true) return {};
    if (!this.startsPersonDesktop(workerId)) throw definitive('person_desktop_update_required');
    return { person: true };
  }
  containsTakeover(id: string | null): boolean {
    let workerId: string;
    try {
      ({ workerId } = this.parse(id));
    } catch {
      return false;
    }
    return this.hosts().some(
      (host) =>
        host.id === workerId && host.inventory.capabilities.includes(COMPUTER_CONTAIN_CAPABILITY),
    );
  }
  async contain(id: string | null, { deadline }: { deadline?: number } = {}): Promise<void> {
    const { workerId, local } = this.parse(id);
    if (!this.containsTakeover(id)) throw definitive('contain_update_required');
    const result = (await this.call(workerId, 'contain', { id: local }, deadline)) as
      | { contained?: unknown }
      | null
      | undefined;
    if (result?.contained !== true) throw invalid();
  }
  viewHost(id: string | null, mode: ViewMode): string | null {
    let workerId: string;
    try {
      ({ workerId } = this.parse(id));
    } catch {
      return null;
    }
    const needs =
      mode === 'watch'
        ? [COMPUTER_VIEW_CAPABILITY, COMPUTER_VIEW_WATCH_CAPABILITY]
        : [COMPUTER_VIEW_CAPABILITY];
    return this.hosts().some(
      (host) =>
        host.id === workerId && needs.every((need) => host.inventory.capabilities.includes(need)),
    )
      ? workerId
      : null;
  }
  async viewAsset(id: string | null, mode: ViewMode, path: string): Promise<ViewAsset> {
    const { workerId, local } = this.parse(id);
    if (!VIEW_ASSETS.has(path)) throw definitive('view_path_refused');
    if (!this.viewHost(id, mode)) throw definitive('view_update_required');
    const result = (await this.call(workerId, 'viewAsset', {
      id: local,
      person: true,
      mode,
      path,
    })) as { status?: unknown; contentType?: unknown; body?: unknown } | null | undefined;
    const status = result?.status,
      contentType = result?.contentType,
      encoded = result?.body;
    if (
      !Number.isSafeInteger(status) ||
      typeof contentType !== 'string' ||
      typeof encoded !== 'string'
    )
      throw invalid();
    const code = status as number;
    if (
      code < 200 ||
      code > 599 ||
      contentType.length > 120 ||
      !CONTENT_TYPE.test(contentType) ||
      encoded.length > Math.ceil(VIEW_ASSET_BYTES / 3) * 4
    )
      throw invalid();
    const body = Buffer.from(encoded, 'base64');
    if (body.toString('base64') !== encoded) throw invalid();
    return { status: code, contentType, body };
  }
  async viewOpen(id: string | null, mode: ViewMode, ticket: string): Promise<void> {
    const { workerId, local } = this.parse(id);
    if (typeof ticket !== 'string' || !VIEW_TICKET.test(ticket))
      throw definitive('invalid_view_ticket');
    if (!this.viewHost(id, mode)) throw definitive('view_update_required');
    const result = (await this.call(workerId, 'viewOpen', {
      id: local,
      person: true,
      mode,
      ticket,
    })) as { opened?: unknown } | null | undefined;
    if (result?.opened !== true) throw invalid();
  }
  supportsPersistent(id: string | null): boolean {
    const { workerId } = this.parse(id);
    return this.hosts().some(
      (host) => host.id === workerId && host.inventory.capabilities.includes('computer:persistent'),
    );
  }
  lifetime(workerId: string, timeoutMs: number | null): number | null {
    if (timeoutMs !== null) return Math.floor(timeoutMs);
    if (!this.supportsPersistent(`${workerId}/${'0'.repeat(64)}`))
      throw definitive('computer_host_update_required');
    return null;
  }
  egressBoundary(id: string | null): EgressBoundary | null {
    let workerId: string;
    try {
      ({ workerId } = this.parse(id));
    } catch {
      return null;
    }
    if (
      !this.hosts().some(
        (host) => host.id === workerId && host.inventory.capabilities.includes('egress:proxy'),
      )
    )
      return null;
    return {
      ...(this.hosts().some(
        (host) => host.id === workerId && host.inventory.capabilities.includes('egress:public-web'),
      )
        ? { publicWeb: true }
        : {}),
      publicBrowsing: this.hosts().some(
        (host) =>
          host.id === workerId && host.inventory.capabilities.includes('egress:public-browser'),
      ),
      grantsOnly: !this.browseOrigins.length,
      browserDoor: this.hosts().some(
        (host) =>
          host.id === workerId && host.inventory.capabilities.includes('egress:browser-door'),
      ),
    };
  }
  parse(id: unknown): { workerId: string; local: string } {
    const match = typeof id === 'string' && /^([A-Za-z0-9_.:-]{1,160})\/([0-9a-f]{64})$/.exec(id);
    if (!match) throw definitive('invalid_provider_id');
    return { workerId: match[1]!, local: match[2]! };
  }

  call<Op extends string>(
    workerId: string,
    op: Op,
    args: Record<string, unknown>,
    deadline?: number,
    options?: { input?: Buffer | null; assertCurrent?: () => void },
  ): Promise<HostReply<Op>> {
    return channel.call(this, workerId, op, args, deadline, options);
  }
  settle(...args: Rest<typeof channel.settle>) {
    return channel.settle(this, ...args);
  }
  reply(...args: Rest<typeof channel.reply>) {
    return channel.reply(this, ...args);
  }
  closed(...args: Rest<typeof channel.closed>) {
    return channel.closed(this, ...args);
  }

  egressCall(...args: Rest<typeof egressRecords.egressCall>) {
    return egressRecords.egressCall(this, ...args);
  }
  recordCrossings(...args: Rest<typeof egressRecords.recordCrossings>) {
    return egressRecords.recordCrossings(this, ...args);
  }
  recordDenials(...args: Rest<typeof egressRecords.recordDenials>) {
    return egressRecords.recordDenials(this, ...args);
  }

  info(...args: Rest<typeof lifecycle.info>) {
    return lifecycle.info(this, ...args);
  }
  create(...args: Rest<typeof lifecycle.create>) {
    return lifecycle.create(this, ...args);
  }
  zone() {
    return lifecycle.zone(this);
  }
  removeHome(...args: Rest<typeof lifecycle.removeHome>) {
    return lifecycle.removeHome(this, ...args);
  }
  resume(...args: Rest<typeof lifecycle.resume>) {
    return lifecycle.resume(this, ...args);
  }
  refreshEgress(...args: Rest<typeof lifecycle.refreshEgress>) {
    return lifecycle.refreshEgress(this, ...args);
  }
  setTimeout(...args: Rest<typeof lifecycle.setTimeout>) {
    return lifecycle.setTimeout(this, ...args);
  }
  validate(...args: Rest<typeof lifecycle.validate>) {
    return lifecycle.validate(this, ...args);
  }
  pause(...args: Rest<typeof lifecycle.pause>) {
    return lifecycle.pause(this, ...args);
  }
  inspect(...args: Rest<typeof lifecycle.inspect>) {
    return lifecycle.inspect(this, ...args);
  }
  list(...args: Rest<typeof lifecycle.list>) {
    return lifecycle.list(this, ...args);
  }
  snapshot(...args: Rest<typeof lifecycle.snapshot>) {
    return lifecycle.snapshot(this, ...args);
  }
  listSnapshots(...args: Rest<typeof lifecycle.listSnapshots>) {
    return lifecycle.listSnapshots(this, ...args);
  }
  readFile(...args: Rest<typeof actions.readFile>) {
    return actions.readFile(this, ...args);
  }
  placeFile(...args: Rest<typeof actions.placeFile>) {
    return actions.placeFile(this, ...args);
  }
  act(...args: Rest<typeof actions.act>) {
    return actions.act(this, ...args);
  }
  close() {
    for (const id of [...this.pending.keys()])
      this.settle(id, new ComputerError('provider_closed'));
    if (this.execution.computerRpc === this.rpc) this.execution.computerRpc = null;
  }
}

type Rest<F> = F extends (first: WorkerHostProvider, ...rest: infer R) => unknown ? R : never;
