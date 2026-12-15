import { shortTime, type WorkspaceState } from '@/data';
import { TOOL_COPY, TRUST_COPY, blockedCrossing, shellReview, toolReview } from '@/trust';
import {
  connectorWrite,
  writeRecord,
  RECORD_COPY,
  recordNamesWhat,
  settledKind,
} from '@/decision-cards';
import { plainAction, policyRecordWords } from './cards/approval-words';

export type RecordWords = {
  verb: string;
  what: string;
  detail: string | null;
  time: string;
  kind: keyof typeof RECORD_COPY;
};

const short = (command: string) => (command.length > 80 ? `${command.slice(0, 79)}…` : command);

export function recordWords(
  state: WorkspaceState,
  card: { kind: string; id: string },
): RecordWords | null {
  const zone = state.settings.timezone;
  if (card.kind === 'approval') {
    const approval = state.approvals.find((a) => a.id === card.id);
    const kind =
      approval && approval.status !== 'pending' ? settledKind(approval.status, null) : null;
    if (!approval || !kind) return null;
    return {
      verb: RECORD_COPY[kind],
      what: recordNamesWhat(kind) ? plainAction(approval) : '',
      detail: null,
      time: shortTime(approval.created, zone),
      kind,
    };
  }
  if (card.kind !== 'policy') return null;
  const policy = state.policyCards.find((p) => p.id === card.id);
  if (!policy || policy.status === 'pending') return null;
  const time = shortTime(policy.created, zone);
  const blocked = blockedCrossing(policy);
  if (blocked)
    return { verb: RECORD_COPY.blocked, what: blocked, detail: null, time, kind: 'blocked' };
  const write = connectorWrite(policy);
  if (write) {
    const record = writeRecord(
      write,
      policy,
      state.jobs.find((job) => job.id === write.jobId),
    );
    return {
      verb: record.verb,
      what: record.what,
      detail: record.detail ?? null,
      time,
      kind:
        settledKind(policy.status, null, { granted: policy.payload.granted === true }) ?? 'allowed',
    };
  }
  const shell = shellReview(policy);
  const tool = toolReview(policy);
  const kind = settledKind(policy.status, null, {
    granted: !!(shell?.granted ?? tool?.granted),
    remembered: shell?.remembered === true,
  });
  if (!kind) return null;
  const offer = shell?.capabilityOffer ?? tool?.capabilityOffer ?? null;
  const what = !recordNamesWhat(kind)
    ? ''
    : offer
      ? TRUST_COPY.crossing(offer)
      : shell
        ? short(shell.command) + ` on ${shell.computer}`
        : tool
          ? TOOL_COPY.crossing(tool.tool, tool.destination, tool.words)
          : policyRecordWords(policy, state.bots);
  return { verb: RECORD_COPY[kind], what, detail: null, time, kind };
}
