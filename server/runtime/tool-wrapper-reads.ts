import { commandReachesNetwork } from '../computers/index.ts';
import { CONNECTION_READS } from '../connectors/index.ts';
import { RESULT_READ, readBackOf } from '../trust/index.ts';
import type { CallArgs, CallResult, ToolWrapperDeps } from './tool-wrapper-contracts.ts';

type Extra = { UNTRUSTED_READS: Set<string> };

const COMPUTER_RESULTS = new Set([
  'public_research',
  'computer_run',
  'worker_command',
  'native_agent',
  'job_status',
]);

export function createOutsideReads(before: ToolWrapperDeps, extra: Extra) {
  const { execution } = before;
  const { UNTRUSTED_READS } = extra;
  const NO_OUTSIDE_CONTENT_STATUSES = new Set([
    'setup_needed',
    'no_key',
    'no_credential',
    'not_connected',
    'account_not_found',
    'choose_account',
    'needs_reconnect',
    'permission_missing',
    'usage_cap',
    'invalid_input',
    'refused',
    'over_cap',
    'provider_error',
    'not_available',
    'not_allowed',
    'not_found',
    'blocked',
    'needs_owner_approval',
    'waiting_approval',
    'waiting_worker',
    'waiting_dependency',
    'queued',
    'pending',
    'denied',
    'cancelled',
    'expired',
    'stopped',
    'no_report',
    'failed',
  ]);
  const resultStatus = (result: unknown): string | null => {
    if (typeof result === 'string') {
      const line = result.split('\n', 1)[0]?.trim();
      if (!line?.startsWith('{') || !line.endsWith('}')) return null;
      try {
        const parsed = JSON.parse(line) as { status?: unknown };
        return typeof parsed?.status === 'string' ? parsed.status : null;
      } catch {
        return null;
      }
    }
    return result &&
      typeof result === 'object' &&
      typeof (result as { status?: unknown }).status === 'string'
      ? (result as { status: string }).status
      : null;
  };
  function readsOutside(name: string, args: CallArgs, result: CallResult): boolean {
    if (name === RESULT_READ) {
      const origin = typeof result === 'string' ? readBackOf(result)?.tool : undefined;
      return !!origin && (UNTRUSTED_READS.has(origin) || COMPUTER_RESULTS.has(origin));
    }
    const status = resultStatus(result);
    if (Object.hasOwn(CONNECTION_READS, name) && status !== 'ok') return false;
    if (name === 'public_research' || UNTRUSTED_READS.has(name))
      return !status || !NO_OUTSIDE_CONTENT_STATUSES.has(status);
    if (name === 'computer_run') {
      const job = result?.id ? execution.job(result.id) : null;
      return job
        ? execution.broughtOutsideContent(job)
        : (!status || !NO_OUTSIDE_CONTENT_STATUSES.has(status)) &&
            commandReachesNetwork(args.command, args.cwd ?? null);
    }
    if (name === 'worker_command' || name === 'native_agent')
      return execution.broughtOutsideContent(execution.job(result?.id));
    if (name === 'job_status') return execution.broughtOutsideContent(execution.job(args.jobId));
    return false;
  }
  return { readsOutside };
}
