import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants } from 'node:fs';
import { ComputerEgress } from '../computer-egress.ts';
import { detectIsolatedNetwork, findExecutable } from './config.ts';
import { fail } from './errors.ts';
import { guardCurrent } from './guard-units.ts';
import type { Readable } from 'node:stream';
import type { ComputerHost } from '../computer-host.ts';
import type { PodmanInfo, RunOptions, RunResult } from './records.ts';

const LAUNCHES = new Set(['run', 'start', 'restart']);

export async function run(
  host: ComputerHost,
  args: string[],
  options: RunOptions = {},
): Promise<RunResult> {
  if (!LAUNCHES.has(args[0] as string)) return host.spawnPodman(host.config.podman, args, options);
  const systemdRun = await host.launchScope(options);
  if (!systemdRun) return host.spawnPodman(host.config.podman, args, options);
  if (
    !guardCurrent(
      await Promise.resolve()
        .then(() => host.guardUnits())
        .catch(() => null),
    )
  )
    throw fail('guard_stale', true);
  return host.spawnPodman(
    systemdRun,
    [
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      '--slice=user.slice',
      `--unit=botroom-podman-${randomUUID()}`,
      '--',
      host.config.podman,
      ...args,
    ],
    options,
  );
}
export function spawnPodman(
  host: ComputerHost,
  file: string,
  args: string[],
  {
    deadline,
    maxBytes = 4 * 1024 * 1024,
    combine = false,
    limitMs = 25_000,
    input,
    env,
  }: RunOptions = {},
): Promise<RunResult> {
  const timeoutMs = Math.min(limitMs, (deadline ?? host.now() + limitMs) - host.now());
  if (timeoutMs <= 0) return Promise.reject(fail('deadline_exceeded'));
  return new Promise<RunResult>((done, reject) => {
    const child = spawn(file, args, {
      env: env ? { ...host.env, ...env } : host.env,
      shell: false,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    if (input !== undefined) {
      child.stdin!.on('error', () => {});
      child.stdin!.end(input);
    }
    const output: Buffer[] = [];
    let bytes = 0;
    let overflow = false;
    let stderr = '';
    let timedOut = false;
    const take: (chunk: Buffer) => void = (chunk) => {
      const part = chunk.subarray(0, Math.max(0, maxBytes - bytes));
      if (part.length < chunk.length) overflow = true;
      if (part.length) {
        output.push(part);
        bytes += part.length;
      }
    };
    (child.stdout as Readable).on('data', take);
    (child.stderr as Readable).on(
      'data',
      combine
        ? take
        : (chunk) => {
            if (stderr.length < 4096)
              stderr += chunk.toString('utf8').slice(0, 4096 - stderr.length);
          },
    );
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(
        fail(
          (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'podman_missing' : 'podman_failed',
        ),
      );
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ code, stdout: Buffer.concat(output), stderr, overflow, timedOut });
    });
  });
}
export function launchScope(host: ComputerHost, options: RunOptions = {}): Promise<string | null> {
  host.launcher ??= (async () => {
    if (host.platform !== 'linux') return null;
    const info = host.json(
      await host.podman(['info', '--format', 'json'], {
        deadline: options.deadline,
        limitMs: 10_000,
      }),
    ) as PodmanInfo;
    if (info?.host?.cgroupManager !== 'systemd') return null;
    try {
      const path = host.systemdRun ?? findExecutable('systemd-run');
      accessSync(path, constants.X_OK);
      return path;
    } catch {
      throw fail('scope_unavailable', true);
    }
  })();
  return host.launcher.catch((error) => {
    host.launcher = null;
    throw error;
  });
}
function podmanSummary(args: string[]): string {
  const tokens: string[] = [];
  for (const arg of args) {
    if (arg.startsWith('-')) break;
    tokens.push(arg);
    if (tokens.length === 2) break;
  }
  return tokens.join(' ') || 'command';
}
export async function podman(
  host: ComputerHost,
  args: string[],
  options?: RunOptions,
): Promise<string> {
  const result = await host.run(args, options);
  const summary = podmanSummary(args);
  if (result.timedOut) throw fail('podman_timeout', false, `podman ${summary} timed out`);
  if (result.code !== 0) {
    const stderr = result.stderr.trim().replace(/\s+/g, ' ').slice(0, 240);
    throw fail(
      'podman_failed',
      false,
      `podman ${summary} exit ${result.code ?? 'null'}${stderr ? `: ${stderr}` : ''}`,
    );
  }
  return result.stdout.toString('utf8');
}
export function json(host: ComputerHost, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw fail('podman_invalid_output');
  }
}

export async function probe(host: ComputerHost): Promise<boolean> {
  const info = host.json(
    await host.podman(['info', '--format', 'json'], { limitMs: 10_000 }),
  ) as PodmanInfo;
  if (info?.host?.security?.rootless !== true) return false;
  host.cgroupVersion = info.host.cgroupVersion;
  if (
    !host.explicitIsolatedNetwork &&
    host.platform === 'linux' &&
    info.host.serviceIsRemote !== true
  )
    host.isolatedNetwork = detectIsolatedNetwork();
  try {
    await host.launchScope();
  } catch {
    return false;
  }
  const exists = await host.run(['image', 'exists', host.config.image], { limitMs: 10_000 });
  if (exists.code !== 0) return false;
  if (host.config.egress) {
    try {
      host.egressImageTag = await ComputerEgress.image(host);
    } catch {
      return false;
    }
  }
  return true;
}
