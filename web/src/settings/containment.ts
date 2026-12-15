import type { WorkerDetail } from '@/data';

const NOT_CONTAINED: Record<string, string> = {
  guard_open:
    'A test container reached your network when this computer started, so bot computers do not start here.',
  guard_unprovable:
    'This computer could not test its network guard, so bot computers do not start here.',
  guard_probe_failed: 'The network guard test did not run, so bot computers do not start here.',
  guard_stale:
    'This computer’s network guard has not reloaded since its bot account restarted, so bot computers do not start here.',
};
const OLD_HOST = 'Not contained. This computer’s worker is too old to test its network guard.';
export const CONTAINED = 'Internet only. Nothing on your network.';
const PROXY_ON = 'Bot computers here can open any public website over HTTPS without asking.';
const PROXY_OFF =
  'Bot computers here reach the internet directly. Turn on computerHost.egress in this computer’s config to list each connection in Safety.';

export function boundaryLines(worker: WorkerDetail): string[] | null {
  if (worker.revoked || !worker.capabilities.includes('computer:host')) return null;
  const offered = worker.inventory.capabilities;
  const hosting = offered.includes('computer:host');
  const answer = worker.inventory.containment;
  if (!answer)
    return hosting ? [OLD_HOST, offered.includes('egress:proxy') ? PROXY_ON : PROXY_OFF] : null;
  if (!answer.contained)
    return [
      `Not contained. ${NOT_CONTAINED[answer.reason ?? ''] ?? NOT_CONTAINED.guard_probe_failed}`,
    ];
  if (answer.form === 'no_network') return ['No network at all.'];
  return [CONTAINED, ...(hosting ? [offered.includes('egress:proxy') ? PROXY_ON : PROXY_OFF] : [])];
}
