import { isHomeHost } from '../tools/index.ts';
import { normalizeLabel } from '../trust/index.ts';
import type { ToolCallRequest } from './policy-records.ts';
import type { Crossing } from './tool-sinks.ts';

function isHomeWebRead(name: string, crossing: Crossing | null | undefined): boolean {
  if (name !== 'web_read' || typeof crossing?.url !== 'string') return false;
  try {
    return isHomeHost(new URL(crossing.url).hostname);
  } catch {
    return false;
  }
}

export function applyHomeOrPublicExemption<
  T extends {
    step?: number;
    decision: string;
    reason?: string;
    capabilityId?: string | null;
  },
>(
  result: T,
  name: string,
  crossing: Crossing | null | undefined,
  trust: ToolCallRequest['trust'],
  isPublicLookup: boolean,
): T {
  const homeRead = isHomeWebRead(name, crossing);
  if (
    (isPublicLookup || homeRead) &&
    (trust?.initiative !== true || trust?.heartbeat === true) &&
    normalizeLabel(trust?.labels).confidentiality !== 'secret' &&
    (result.step === 8 || result.step === 9)
  ) {
    return {
      ...result,
      decision: 'allow',
      reason: homeRead
        ? 'Home network read allowed on private home deployment.'
        : 'Read-only web lookup allowed on private home deployment.',
      capabilityId: null,
    };
  }
  return result;
}
