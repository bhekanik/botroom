import { isIP } from 'node:net';
import { ComputerEgress, expectedProxyIp } from '../computer-egress.ts';
import { fail } from './errors.ts';
import { HOME } from './labels.ts';
import type { EgressDenial, EgressToken } from '../computer-egress.ts';
import type { ComputerHost } from '../computer-host.ts';
import type { ComputerRoute, EgressArgs, IdArgs, PodmanContainer } from './records.ts';

export async function egressImage(host: ComputerHost, deadline?: number): Promise<string> {
  host.egressImageTag ??= await ComputerEgress.image(host, { deadline, limitMs: 25_000 });
  return host.egressImageTag;
}

export async function prepareEgress(
  host: ComputerHost,
  args: EgressArgs,
  workspace: string,
  home: unknown,
  deadline: number,
  container: PodmanContainer | null = null,
  { recreate = false } = {},
): Promise<ComputerRoute | null> {
  if (!host.config.egress) return null;
  const key = args.egressHome ?? home ?? container?.Config?.Labels?.botroomEgressHome;
  if (typeof key !== 'string' || !HOME.test(key)) throw fail('egress_unavailable', true);
  if (!host.egressSwept.has(workspace)) {
    try {
      await ComputerEgress.sweep(host, workspace, deadline);
    } catch (error) {
      const detail =
        (error as { detail?: string; code?: string; message?: string })?.detail ??
        (error as { code?: string; message?: string })?.code ??
        (error as { message?: string })?.message ??
        String(error);
      host.logError(`egress sweep failed: ${detail}`);
      throw fail('egress_unavailable', true);
    }
    host.egressSwept.add(workspace);
  }
  const engine = new ComputerEgress(host, workspace, key);
  const canRecreate = !!(container && recreate && host.recreatable(container));
  const expectedIp = container ? expectedProxyIp(container) : null;
  if (container && !canRecreate) {
    const networks = Object.keys(container.NetworkSettings?.Networks ?? {});
    if (networks.length !== 1 || networks[0] !== engine.network || !expectedIp)
      throw Object.assign(fail('egress_unavailable', true), { reason: 'egress_route_mismatch' });
  }
  const tokens = args.tokens ?? [];
  const keepExisting =
    container?.State?.Status === 'running' || container?.State?.Status === 'paused';
  const route = await engine.ensure(args.egress ?? [], deadline, {
    tokens,
    grants: args.grants ?? {},
    keepExisting,
    ...(expectedIp && !canRecreate ? { forwarderIp: expectedIp } : {}),
  });
  if (container) {
    const networks = Object.keys(container.NetworkSettings?.Networks ?? {});
    const proxy = `HTTPS_PROXY=http://${route.forwarder}:3128`;
    if (
      networks.length !== 1 ||
      networks[0] !== route.network ||
      !container.Config?.Env?.includes(proxy)
    ) {
      if (canRecreate) return { ...route, home: key, workspace, recreate: true };
      throw Object.assign(fail('egress_unavailable', true), { reason: 'egress_route_mismatch' });
    }
  }
  return { ...route, home: key, workspace, tokens } as ComputerRoute;
}
export async function browserDoor(
  host: ComputerHost,
  egress: ComputerRoute | null,
  container: PodmanContainer | null,
  secret: unknown,
  deadline: number,
): Promise<void> {
  if (!egress) return;
  const address = container?.NetworkSettings?.Networks?.[egress.network]?.IPAddress;
  if (typeof address !== 'string' || !isIP(address)) throw fail('egress_unavailable');
  await new ComputerEgress(host, egress.workspace, egress.home).browserDoor(
    egress.forwarderId,
    address,
    secret ?? null,
    egress.tokens as EgressToken[],
    deadline,
  );
}
export async function withDenials<Output>(
  host: ComputerHost,
  egress: ComputerRoute | null,
  run: () => Promise<Output>,
): Promise<Output> {
  const engine = egress ? new ComputerEgress(host, egress.workspace, egress.home) : null;
  let output: Output;
  try {
    output = await run();
  } catch (error) {
    const { denials } = engine
      ? await engine.logs(egress!.proxyId, { crossings: false })
      : { denials: [] };
    if (denials.length && error && typeof error === 'object')
      (error as { denials?: EgressDenial[] }).denials = denials;
    throw error;
  }
  if (!engine || !output || typeof output !== 'object') return output;
  const { denials, crossings } = await engine.logs(egress!.proxyId);
  return {
    ...output,
    ...(denials.length ? { denials } : {}),
    ...(crossings.length ? { crossings } : {}),
  };
}

export async function refreshEgress(
  host: ComputerHost,
  args: EgressArgs & IdArgs,
  workspace: string,
  deadline: number,
) {
  const container = await host.owned(args.id, workspace, deadline);
  if (!container) throw fail('computer_not_found', true);
  const egress = await host.prepareEgress(
    args,
    workspace,
    container.Config?.Labels?.botroomHome ?? null,
    deadline,
    container,
  );
  return host.withDenials(egress, async () => {
    if (container.State?.Status === 'running')
      await host.browserDoor(egress, container, args.browserToken, deadline);
    return { refreshed: !!egress };
  });
}
