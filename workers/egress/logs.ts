import { TOKEN_KINDS } from '../protocol/computer-egress.ts';
import { CROSSING_LINES } from './log-limits.ts';
import type {
  EgressCrossing,
  EgressDenial,
  EgressFault,
  EgressLogs,
  TokenKind,
} from './records.ts';

type DenialLine = { host?: unknown; reason?: unknown; at?: unknown };
type CrossingLine = {
  id?: unknown;
  event?: unknown;
  host?: unknown;
  jobId?: unknown;
  kind?: unknown;
  capabilityId?: unknown;
  range?: unknown;
  at?: unknown;
  bytesOut?: unknown;
  bytesIn?: unknown;
};

export function carryLogs<E extends EgressFault>(error: E, logs: EgressLogs | null | undefined): E {
  if (logs?.denials?.length) error.denials = logs.denials;
  if (logs?.crossings?.length) error.crossings = logs.crossings;
  return error;
}

export function describeEgressError(error: unknown): string {
  const err = error as { code?: string; detail?: string; message?: string } | null | undefined;
  return err?.detail || err?.code || err?.message || String(error);
}

export function describeControlFailure(
  command: string | undefined,
  result: { code: number | null; timedOut: boolean; overflow: boolean; stderr: string },
): string {
  const stderr = result.stderr.trim().replace(/\s+/g, ' ').slice(0, 240);
  return `egress control ${command ?? ''} failed (code=${result.code ?? 'null'}, timedOut=${result.timedOut}, overflow=${result.overflow})${stderr ? `: ${stderr}` : ''}`;
}

const lines = (text: string) => text.split('\n').filter(Boolean);

export function parseDenials(text: string): EgressDenial[] {
  const out: EgressDenial[] = [];
  for (const line of lines(text).slice(-50)) {
    let value: DenialLine | null;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    const host = typeof value?.host === 'string' ? value.host.slice(0, 253) : '';
    const reason =
      typeof value?.reason === 'string' && /^[a-z_]{1,40}$/.test(value.reason)
        ? value.reason
        : 'refused';
    const at = Number.isFinite(value?.at) ? (value!.at as number) : Date.now();
    if (host) out.push({ host, reason, at });
  }
  return out;
}

export function parseCrossings(text: string): EgressCrossing[] {
  const tunnels = new Map<string, EgressCrossing>();
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const count = (value: unknown) =>
    Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0;
  for (const line of lines(text).slice(0, CROSSING_LINES)) {
    let value: CrossingLine | null;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (
      !value ||
      typeof value.id !== 'string' ||
      !id.test(value.id) ||
      !['open', 'close'].includes(value.event as string) ||
      typeof value.host !== 'string' ||
      !value.host ||
      value.host.length > 253 ||
      typeof value.jobId !== 'string' ||
      !value.jobId ||
      value.jobId.length > 200 ||
      !TOKEN_KINDS.includes(value.kind as TokenKind) ||
      (value.capabilityId !== null &&
        (typeof value.capabilityId !== 'string' || value.capabilityId.length > 200)) ||
      (value.range !== null && (typeof value.range !== 'string' || value.range.length > 18))
    )
      continue;
    const at = Number.isFinite(value.at) ? (value.at as number) : Date.now();
    const entry = tunnels.get(value.id as string) ?? {
      id: value.id as string,
      jobId: value.jobId,
      kind: value.kind as TokenKind,
      capabilityId: value.capabilityId,
      host: value.host,
      range: value.range,
      openedAt: at,
      closed: false,
      bytesOut: null,
      bytesIn: null,
    };
    if (value.event === 'close')
      Object.assign(entry, {
        closed: true,
        bytesOut: count(value.bytesOut),
        bytesIn: count(value.bytesIn),
      });
    tunnels.set(value.id as string, entry);
  }
  return [...tunnels.values()];
}
