import { fail } from './errors.ts';
import type { ComputerHost } from '../computer-host.ts';
import type { PauseArgs } from './records.ts';

export async function pause(host: ComputerHost, args: PauseArgs, deadline: number) {
  const workspace = args.workspace as string;
  const container = await host.owned(args.id, workspace, deadline);
  if (!container) throw fail('computer_not_found', true);
  host.disarm(args.id as string);
  const status = container.State?.Status;
  const mode = await host.pauseMode();
  if (host.state(container, mode) === 'paused') return {};
  if (status !== 'running') throw fail('computer_not_pausable', true);
  await host.podman(
    mode === 'pause' ? ['pause', args.id as string] : ['stop', '--time=5', args.id as string],
    { deadline },
  );
  host.forgetViewer(args.id as string);
  return {};
}
