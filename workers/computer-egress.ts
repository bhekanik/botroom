import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join, resolve } from 'node:path';
import {
  fitDoorHosts,
  normalizeEgress,
  normalizeTokens,
  TOKEN_SECRET,
} from './protocol/computer-egress.ts';
import { DOOR, SCRIPTS, STATE } from './egress/container-paths.ts';
import { egressImage } from './egress/image.ts';
import {
  carryLogs,
  describeControlFailure,
  describeEgressError,
  parseCrossings,
  parseDenials,
} from './egress/logs.ts';
import { startEgressContainer } from './egress/containers.ts';
import type { EgressRole } from './egress/containers.ts';
import { hasLiveGuest, networkAddress, sweepWorkspaceEgress } from './egress/sweep.ts';
import type {
  BoundToken,
  EgressConfig,
  EgressContainer,
  EgressHost,
  EgressLogs,
  EgressRoute,
  EgressState,
  EgressToken,
} from './egress/records.ts';

export { CONTROL_SCRIPT } from './egress/control-script.ts';
export { FORWARDER_SCRIPT } from './egress/forwarder-script.ts';
export { DEFAULT_EGRESS_BASE, egressImage } from './egress/image.ts';
export { carryLogs } from './egress/logs.ts';
export { expectedProxyIp } from './egress/sweep.ts';
export { PROXY_SCRIPT } from './egress/proxy-script.ts';
export type {
  AddressBlock,
  BoundToken,
  EgressConfig,
  EgressContainer,
  EgressCrossing,
  EgressDenial,
  EgressFault,
  EgressHost,
  EgressImage,
  EgressLogs,
  EgressRoute,
  EgressRunOptions,
  EgressRunResult,
  EgressState,
  EgressToken,
  TokenKind,
} from './egress/records.ts';

type CodedError = { code?: string; detail?: string; message?: string; reason?: string };
type DrainedLogs = { denials?: unknown; crossings?: unknown };
type PodmanNetwork = {
  name?: unknown;
  Name?: unknown;
  labels?: { botroomEgressWorkspace?: unknown; botroomEgress?: unknown } | null;
  Labels?: { botroomEgressWorkspace?: unknown; botroomEgress?: unknown } | null;
};

const HOME = /^[0-9a-f]{32}$/;
const TOKEN = /^[A-Za-z0-9._-]{1,128}$/;
const CONTAINER_ID = /^[0-9a-f]{64}$/;
const failure = (code: string) =>
  Object.assign(new Error(code), { name: 'ComputerHostError', code, definitive: true });
const unavailable = (reason?: string) =>
  Object.assign(failure('egress_unavailable'), reason ? { reason } : {});
const EGRESS_REFUSALS = new Set(['invalid_egress', 'too_many_hosts', 'invalid_egress_tokens']);
const digest = (secret: string) => createHash('sha256').update(secret).digest('hex');

export { TUNNEL_TRANSITIONS } from './egress/tunnel-transitions.ts';
export type { TunnelTransition, TunnelState, TunnelEvent } from './egress/tunnel-transitions.ts';

export class ComputerEgress {
  declare host: EgressHost;
  declare workspace: string;
  declare home: string;
  declare key: string;
  declare network: string;
  declare proxyName: string;
  declare forwarderName: string;
  declare volume: string;

  constructor(host: EgressHost, workspace: string, home: string) {
    if (!TOKEN.test(workspace) || !HOME.test(home)) throw unavailable();
    this.host = host;
    this.workspace = workspace;
    this.home = home;
    this.key = `${workspace}-${home}`;
    this.network = `botroom-egress-${this.key}`;
    this.proxyName = `botroom-egress-proxy-${this.key}`;
    this.forwarderName = `botroom-egress-forwarder-${this.key}`;
    this.volume = `botroom-egress-state-${this.key}`;
  }

  static async image(
    host: EgressHost,
    { deadline, limitMs = 120_000 }: { deadline?: number; limitMs?: number } = {},
  ): Promise<string> {
    const { tag, hash, files } = egressImage((host.config.egress as EgressConfig).image);
    const exists = await host.run(['image', 'exists', tag], { deadline, limitMs: 10_000 });
    if (exists.timedOut) throw unavailable();
    if (exists.code === 0) return tag;
    const context = resolve(host.stateDir, 'computer-egress-image', hash.slice(0, 16));
    try {
      rmSync(context, { recursive: true, force: true });
      mkdirSync(context, { recursive: true, mode: 0o700 });
      for (const [name, text] of Object.entries(files))
        writeFileSync(join(context, name), text, { mode: 0o600 });
      await host.podman(
        [
          'build',
          '--quiet',
          '--pull=never',
          `--tag=${tag}`,
          `--label=botroomEgressImage=${hash}`,
          `--file=${join(context, 'Containerfile')}`,
          context,
        ],
        { deadline, limitMs },
      );
    } catch (error) {
      host.logError?.(`egress image build failed: ${describeEgressError(error)}`);
      throw unavailable();
    } finally {
      rmSync(context, { recursive: true, force: true });
    }
    return tag;
  }

  labels(role: EgressRole | 'network'): string[] {
    return [
      `--label=botroomEgress=${this.key}`,
      `--label=botroomEgressWorkspace=${this.workspace}`,
      `--label=botroomEgressHome=${this.home}`,
      `--label=botroomEgressRole=${role}`,
    ];
  }

  normalize(egress: unknown, tokens: unknown = [], grants: unknown = {}): EgressState {
    let hosts: string[], bound: BoundToken[];
    const max = (this.host.config.egress as EgressConfig).maxHosts;
    try {
      hosts = normalizeEgress(egress, max);
    } catch (error) {
      throw failure(
        (error as CodedError)?.code === 'too_many_hosts' ? 'too_many_hosts' : 'invalid_egress',
      );
    }
    try {
      bound = normalizeTokens(
        Array.isArray(tokens) ? fitDoorHosts(tokens, hosts, max) : tokens,
        hosts,
        grants,
      );
    } catch {
      throw failure('invalid_egress_tokens');
    }
    return {
      hosts: [
        ...new Set([...hosts, ...bound.flatMap((token) => token.hosts.map((item) => item.host))]),
      ].sort(),
      bound,
    };
  }

  async control(
    id: string,
    args: string[],
    input: string | undefined,
    deadline?: number,
  ): Promise<string> {
    if (!CONTAINER_ID.test(id)) throw unavailable();
    const result = await this.host.run(
      [
        'exec',
        ...(input === undefined ? [] : ['--interactive']),
        id,
        'node',
        `${SCRIPTS}/control.cjs`,
        ...args,
      ],
      { deadline, maxBytes: 4 * 1024 * 1024, ...(input === undefined ? {} : { input }) },
    );
    if (result.timedOut || result.code !== 0 || result.overflow) {
      this.host.logError?.(describeControlFailure(args[0], result));
      throw unavailable();
    }
    return result.stdout.toString('utf8');
  }

  async put(proxyId: string, { hosts, bound }: EgressState, deadline?: number): Promise<void> {
    await this.control(
      proxyId,
      ['put'],
      JSON.stringify({
        files: [
          ['tokens.json', JSON.stringify({ tokens: bound })],
          ['allowlist.json', JSON.stringify({ hosts })],
        ],
      }),
      deadline,
    );
  }

  async logs(proxyId: string, options?: { crossings?: boolean }): Promise<EgressLogs> {
    try {
      return await this.drain(proxyId, options);
    } catch {
      return { denials: [], crossings: [] };
    }
  }

  async drain(
    proxyId: string,
    { crossings = true }: { crossings?: boolean } = {},
  ): Promise<EgressLogs> {
    const value: DrainedLogs | null = JSON.parse(
      await this.control(
        proxyId,
        ['drain', 'denials', ...(crossings ? ['crossings'] : [])],
        undefined,
        this.host.now() + 10_000,
      ),
    );
    return {
      denials: parseDenials(String(value?.denials ?? '')),
      crossings: crossings ? parseCrossings(String(value?.crossings ?? '')) : [],
    };
  }

  async browserDoor(
    forwarderId: string,
    address: string,
    secret: unknown,
    tokens: readonly Pick<EgressToken, 'kind' | 'hash'>[],
    deadline?: number,
  ): Promise<void> {
    if (!isIP(address)) throw unavailable();
    const live = tokens.filter((entry) => entry.kind === 'browser').map((entry) => entry.hash);
    if (
      secret != null &&
      (typeof secret !== 'string' || !TOKEN_SECRET.test(secret) || !live.includes(digest(secret)))
    )
      throw failure('invalid_egress_tokens');
    await this.control(forwarderId, ['door'], JSON.stringify({ address, secret, live }), deadline);
  }

  async containers(role: EgressRole, deadline?: number): Promise<EgressContainer[]> {
    const ids = (
      await this.host.podman(
        [
          'ps',
          '--all',
          '--quiet',
          '--no-trunc',
          '--filter',
          `label=botroomEgressWorkspace=${this.workspace}`,
          '--filter',
          `label=botroomEgress=${this.key}`,
          '--filter',
          `label=botroomEgressRole=${role}`,
        ],
        { deadline },
      )
    )
      .split('\n')
      .map((id) => id.trim())
      .filter(Boolean);
    if (ids.some((id) => !CONTAINER_ID.test(id)) || ids.length > 1) throw unavailable();
    if (!ids.length) return [];
    const found = await this.host.inspectContainers(ids, deadline);
    if (!found.length) return [];
    if (
      found.length !== 1 ||
      found[0]!.Config?.Labels?.botroomEgressWorkspace !== this.workspace ||
      found[0]!.Config?.Labels?.botroomEgress !== this.key ||
      found[0]!.Config?.Labels?.botroomEgressRole !== role
    )
      throw unavailable();
    return found;
  }

  async networks(deadline?: number): Promise<PodmanNetwork[]> {
    const text = await this.host.podman(['network', 'ls', '--format', 'json'], {
      deadline,
      maxBytes: 1024 * 1024,
    });
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw unavailable();
    }
    if (!Array.isArray(value)) throw unavailable();
    return value.filter(
      (item: PodmanNetwork | null) =>
        (item?.labels ?? item?.Labels)?.botroomEgressWorkspace === this.workspace &&
        (item?.labels ?? item?.Labels)?.botroomEgress === this.key,
    );
  }

  async start(
    role: EgressRole,
    name: string,
    args: string[],
    deadline?: number,
  ): Promise<EgressContainer> {
    return startEgressContainer(
      {
        host: this.host,
        workspace: this.workspace,
        key: this.key,
        role,
        name,
        labels: this.labels(role),
        args,
        list: (targetRole, limit) => this.containers(targetRole, limit),
      },
      deadline,
    );
  }

  async ensure(
    egress: unknown,
    deadline?: number,
    {
      tokens = [],
      grants = {},
      keepExisting = false,
      forwarderIp = null,
    }: {
      tokens?: unknown;
      grants?: unknown;
      keepExisting?: boolean;
      forwarderIp?: string | null;
    } = {},
  ): Promise<EgressRoute> {
    if (forwarderIp !== null && isIP(forwarderIp) !== 4) throw unavailable();
    const state = this.normalize(egress, tokens, grants);
    try {
      const networks = await this.networks(deadline);
      if (!networks.length) {
        await this.host.podman(
          [
            'network',
            'create',
            '--internal',
            '--disable-dns',
            ...this.labels('network'),
            this.network,
          ],
          { deadline },
        );
      } else if (networks.length !== 1 || (networks[0]!.name ?? networks[0]!.Name) !== this.network)
        throw unavailable();

      let existingForwarder: EgressContainer | undefined;
      if (forwarderIp) {
        [existingForwarder] = await this.containers('forwarder', deadline);
        if (
          existingForwarder?.State?.Status === 'running' &&
          networkAddress(existingForwarder, this.network) !== forwarderIp
        )
          throw unavailable('egress_route_mismatch');
      }

      const image = await this.host.egressImage(deadline);
      const external = (this.host.config.egress as EgressConfig).externalNetwork;
      const proxy = await this.start(
        'proxy',
        this.proxyName,
        [
          `--network=${external}`,
          `--volume=${this.volume}:${STATE}:rw,nosuid,nodev,noexec`,
          image,
          `${SCRIPTS}/proxy.cjs`,
        ],
        deadline,
      );
      await this.put(proxy.Id, state, deadline);
      const proxyTarget = `${networkAddress(proxy, external)}:3128`;
      if (!forwarderIp) [existingForwarder] = await this.containers('forwarder', deadline);
      let targetForwarderIp = forwarderIp;
      if (existingForwarder?.State?.Status === 'running') {
        const env = existingForwarder.Config?.Env;
        if (!Array.isArray(env) || env.includes(`PROXY_TARGET=${proxyTarget}`)) {
          return {
            network: this.network,
            forwarder: networkAddress(existingForwarder, this.network),
            proxyId: proxy.Id,
            forwarderId: existingForwarder.Id,
          };
        }
        targetForwarderIp = targetForwarderIp ?? networkAddress(existingForwarder, this.network);
        await this.host.podman(['rm', '--force', '--time=5', existingForwarder.Id], { deadline });
      } else if (
        existingForwarder &&
        ['exited', 'stopped'].includes(String(existingForwarder.State?.Status ?? '')) &&
        (targetForwarderIp !== null ||
          (Array.isArray(existingForwarder.Config?.Env) &&
            !existingForwarder.Config.Env.includes(`PROXY_TARGET=${proxyTarget}`)))
      ) {
        await this.host.podman(['rm', '--force', '--time=5', existingForwarder.Id], { deadline });
      }

      const internalNetwork = targetForwarderIp
        ? `${this.network}:ip=${targetForwarderIp}`
        : this.network;
      const forwarder = await this.start(
        'forwarder',
        this.forwarderName,
        [
          `--network=${external}`,
          `--network=${internalNetwork}`,
          `--tmpfs=${DOOR}:rw,nosuid,nodev,noexec,size=1m,mode=0700`,
          `--env=PROXY_TARGET=${proxyTarget}`,
          image,
          `${SCRIPTS}/forwarder.cjs`,
        ],
        deadline,
      );
      return {
        network: this.network,
        forwarder: networkAddress(forwarder, this.network),
        proxyId: proxy.Id,
        forwarderId: forwarder.Id,
      };
    } catch (error) {
      if (EGRESS_REFUSALS.has((error as CodedError)?.code as string)) throw error;
      const reason =
        typeof (error as CodedError)?.reason === 'string'
          ? (error as CodedError).reason
          : undefined;
      if (reason === 'egress_route_mismatch') throw error;
      this.host.logError?.(`egress ensure failed: ${describeEgressError(error)}`);
      this.host.egressImageTag = null;
      if (keepExisting || (await hasLiveGuest(this.host, this.workspace, this.network, deadline)))
        throw unavailable(reason);
      throw carryLogs(unavailable(reason), await this.discard(deadline));
    }
  }

  async discard(deadline?: number): Promise<EgressLogs> {
    let logs: EgressLogs | null = null;
    try {
      const [proxy] = await this.containers('proxy', deadline);
      if (proxy?.State?.Status === 'running') logs = await this.drain(proxy.Id);
    } catch {
      logs = null;
    }
    await this.remove(deadline, { volume: logs !== null }).catch(() => {});
    return logs ?? { denials: [], crossings: [] };
  }

  async remove(
    deadline?: number,
    { volume: removeVolume = true }: { volume?: boolean } = {},
  ): Promise<void> {
    const ids: string[] = [];
    for (const role of ['proxy', 'forwarder'] as const)
      ids.push(...(await this.containers(role, deadline)).map((container) => container.Id));
    if (ids.length) await this.host.podman(['rm', '--force', '--time=5', ...ids], { deadline });
    for (const network of await this.networks(deadline)) {
      if ((network.name ?? network.Name) === this.network)
        await this.host.podman(['network', 'rm', this.network], { deadline });
    }
    if (!removeVolume) return;
    const volume = await this.host.run(['volume', 'exists', this.volume], {
      deadline,
      limitMs: 10_000,
    });
    if (volume.timedOut) throw unavailable();
    if (![0, 1].includes(volume.code as number)) throw unavailable();
    if (volume.code === 0) await this.host.podman(['volume', 'rm', this.volume], { deadline });
  }

  static async sweep(host: EgressHost, workspace: string, deadline?: number): Promise<void> {
    return sweepWorkspaceEgress(host, workspace, deadline);
  }
}
