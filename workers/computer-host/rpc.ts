import { timeout } from './deadlines.ts';
import { fail } from './errors.ts';
import { TOKEN } from './labels.ts';
import type { ComputerHost } from '../computer-host.ts';
import type { ComputerRequest } from './records.ts';
import type { ViewDial } from './viewer.ts';

const OPS = new Set([
  'create',
  'resume',
  'inspect',
  'list',
  'pause',
  'setTimeout',
  'validate',
  'act',
  'readFile',
  'placeFile',
  'snapshot',
  'listSnapshots',
  'capacity',
  'removeHome',
  'egress',
  'viewAsset',
  'viewOpen',
  'contain',
]);

export function handle(
  host: ComputerHost,
  message: ComputerRequest,
  { dialView }: { dialView?: ViewDial } = {},
): Promise<unknown> {
  if (host.closed) return Promise.reject(fail('computer_host_closed', true));
  const { op, args, timeoutMs } = message ?? {};
  if (!OPS.has(op as string) || !args || typeof args !== 'object' || Array.isArray(args))
    return Promise.reject(fail('invalid_computer_request', true));
  if (!Number.isFinite(timeoutMs) || (timeoutMs as number) <= 0)
    return Promise.reject(fail('deadline_exceeded', true));
  if (typeof args.workspace !== 'string' || !TOKEN.test(args.workspace))
    return Promise.reject(fail('invalid_workspace', true));
  const deadline = host.now() + Math.min(30_000, timeoutMs as number);
  const workspace = args.workspace;
  if (op === 'viewOpen') return host.viewOpen(args, workspace, deadline, dialView);
  return host.serial(async () => {
    if (host.now() >= deadline) throw fail('deadline_exceeded', true);
    switch (op) {
      case 'create':
        return host.create(args, workspace, deadline);
      case 'resume':
        return host.resume(args, workspace, deadline);
      case 'pause':
        return host.pause(args, deadline);
      case 'validate':
        return host.validate(args, workspace, deadline);
      case 'act':
        return host.act(args, workspace, deadline);
      case 'readFile':
        return host.readFile(args, workspace, deadline);
      case 'placeFile':
        return host.placeFile(args, workspace, deadline);
      case 'snapshot':
        return host.snapshot(args, workspace, deadline);
      case 'listSnapshots':
        return host.listSnapshots(args, workspace, deadline);
      case 'removeHome':
        return host.removeHome(args, workspace, deadline);
      case 'egress':
        return host.refreshEgress(args, workspace, deadline);
      case 'capacity':
        return host.capacity(deadline);
      case 'viewAsset':
        return host.viewAsset(args, workspace, deadline);
      case 'contain':
        return host.contain(args, workspace, deadline);
      case 'inspect': {
        const container = await host.owned(args.id, workspace, deadline);
        return container ? host.info(container) : null;
      }
      case 'setTimeout': {
        const ms = timeout(args.timeoutMs);
        if (!(await host.owned(args.id, workspace, deadline)))
          throw fail('computer_not_found', true);
        host.arm(args.id as string, workspace, ms);
        return {};
      }
      case 'list': {
        if (
          !args.labels ||
          Object.keys(args.labels).join() !== 'botroomWorkspace' ||
          args.labels.botroomWorkspace !== workspace
        )
          throw fail('invalid_labels', true);
        return Promise.all(
          (await host.find(workspace, {}, deadline)).map((container) => host.info(container)),
        );
      }
    }
  });
}
