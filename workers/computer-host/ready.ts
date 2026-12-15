import { recordBaseline } from './contain.ts';
import { fail } from './errors.ts';
import type { ComputerHost } from '../computer-host.ts';
import type { IdArgs, PodmanContainer, SandboxReport } from './records.ts';

export function sandboxOf(
  stdout: unknown,
  container: PodmanContainer | null = null,
): SandboxReport {
  const lines = Buffer.isBuffer(stdout) ? stdout.toString('utf8').split('\n') : [];
  const state = /^sandbox: (on|refused)$/.exec(lines[0]?.trim() ?? '')?.[1];
  if (!state) return {};
  const boot = Date.parse(container?.State?.StartedAt as string);
  const message =
    state === 'refused'
      ? lines
          .slice(1)
          .join(' ')
          .replace(/[^\x20-\x7e]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 600)
      : '';
  return {
    sandbox: state,
    ...(message ? { sandboxMessage: message } : {}),
    ...(Number.isFinite(boot) && boot > 0 ? { boot } : {}),
  };
}

export async function validate(
  host: ComputerHost,
  args: IdArgs,
  workspace: string,
  deadline: number,
) {
  const container = await host.owned(args.id, workspace, deadline);
  if (container?.State?.Status !== 'running') throw fail('desktop_not_running', true);
  for (;;) {
    const result = await host.run(['exec', args.id as string, 'botroom-ready'], {
      deadline,
      limitMs: 5000,
      maxBytes: 4096,
    });
    if (result.code === 0) {
      await recordBaseline(host, args.id as string, container, deadline);
      return { ready: true, ...sandboxOf(result.stdout, container) };
    }
    if (deadline - host.now() < 1500) throw fail('desktop_processes_missing');
    await new Promise((done) => setTimeout(done, 500));
  }
}
