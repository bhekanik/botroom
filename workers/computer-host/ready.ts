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
  let lastCode: number | null = null;
  let lastSnippet = '';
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
    lastCode = typeof result.code === 'number' ? result.code : null;
    const combined =
      `${Buffer.isBuffer(result.stderr) ? result.stderr.toString('utf8') : ''}\n${Buffer.isBuffer(result.stdout) ? result.stdout.toString('utf8') : ''}`
        .replace(/[^\x20-\x7e]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200);
    if (combined) lastSnippet = combined;
    if (deadline - host.now() < 1500) {
      const reason = lastSnippet
        ? `desktop_processes_missing (exit ${lastCode ?? 'unknown'}: ${lastSnippet})`
        : `desktop_processes_missing (exit ${lastCode ?? 'unknown'})`;
      throw Object.assign(fail('desktop_processes_missing'), { reason });
    }
    await new Promise((done) => setTimeout(done, 500));
  }
}
