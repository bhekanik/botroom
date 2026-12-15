import { TOKEN_KINDS } from '../../workers/protocol/computer-egress.ts';
import { ComputerError } from './manager.ts';
import type { ComputerFault } from './manager.ts';
import type { HostResult } from './host-channel.ts';
import type { WorkerHostProvider } from './worker-host.ts';

type EgressScope = { workerId: string; botId: string | null; jobId: string | null };
export type EgressCrossing = {
  id: string;
  jobId: string;
  kind: string;
  host: string;
  capabilityId: string | null;
  range: string | null;
  openedAt: number;
  closed: boolean;
  bytesOut: number | null;
  bytesIn: number | null;
};
export type EgressDenial = { host: string; reason: string; at: number };
type EgressCallOptions = {
  botId?: string | null;
  jobId?: string | null;
  input?: Buffer | null;
  assertCurrent?: () => void;
};

const TUNNEL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function egressCall(
  provider: WorkerHostProvider,
  workerId: string,
  op: string,
  args: Record<string, unknown>,
  deadline: number | undefined,
  { botId = null, jobId = null, input = null, assertCurrent }: EgressCallOptions = {},
): Promise<HostResult> {
  let raw;
  try {
    raw = await provider.call(workerId, op, args, deadline, { input, assertCurrent });
  } catch (error) {
    provider.recordDenials({ workerId, botId, jobId }, (error as ComputerFault)?.denials);
    provider.recordCrossings({ workerId, botId, jobId }, (error as ComputerFault)?.crossings);
    throw error;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw as HostResult;
  const { denials, crossings, ...result } = raw as Record<string, unknown>;
  provider.recordDenials({ workerId, botId, jobId }, denials);
  provider.recordCrossings({ workerId, botId, jobId }, crossings);
  return result;
}

export function recordCrossings(
  provider: WorkerHostProvider,
  scope: EgressScope,
  list: unknown,
): void {
  if (!Array.isArray(list) || !list.length) return;
  const count = (value: unknown) =>
    Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null;
  const crossings = list.slice(0, 4000).flatMap((entry): EgressCrossing[] => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof entry.id !== 'string' ||
      !TUNNEL_ID.test(entry.id) ||
      typeof entry.host !== 'string' ||
      !entry.host ||
      typeof entry.jobId !== 'string' ||
      !entry.jobId ||
      entry.jobId.length > 200 ||
      !TOKEN_KINDS.includes(entry.kind)
    )
      return [];
    return [
      {
        id: entry.id,
        jobId: entry.jobId,
        kind: entry.kind,
        host: entry.host.slice(0, 253),
        capabilityId:
          typeof entry.capabilityId === 'string' ? entry.capabilityId.slice(0, 200) : null,
        range: typeof entry.range === 'string' ? entry.range.slice(0, 18) : null,
        openedAt: Number.isFinite(entry.openedAt) ? entry.openedAt : provider.now(),
        closed: entry.closed === true,
        bytesOut: entry.closed === true ? count(entry.bytesOut) : null,
        bytesIn: entry.closed === true ? count(entry.bytesIn) : null,
      },
    ];
  });
  if (!crossings.length || !provider.onEgressCrossings) return;
  try {
    provider.onEgressCrossings(scope, crossings);
  } catch {
    throw new ComputerError('egress_audit_failed');
  }
}

export function recordDenials(
  provider: WorkerHostProvider,
  scope: EgressScope,
  list: unknown,
): void {
  if (!Array.isArray(list) || !list.length) return;
  const denials = list.slice(0, 50).flatMap((entry): EgressDenial[] => {
    if (!entry || typeof entry !== 'object') return [];
    const host = typeof entry.host === 'string' ? entry.host.slice(0, 253) : '';
    const reason =
      typeof entry.reason === 'string' && /^[a-z_]{1,40}$/.test(entry.reason)
        ? entry.reason
        : 'refused';
    const at = Number.isFinite(entry.at) ? entry.at : provider.now();
    return host ? [{ host, reason, at }] : [];
  });
  if (denials.length)
    try {
      provider.onEgressDenied?.(scope, denials);
    } catch {}
}

export type { EgressScope };
