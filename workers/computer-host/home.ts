import { isAbsolute } from 'node:path';
import { ComputerEgress } from '../computer-egress.ts';
import { fail } from './errors.ts';
import { CONTAINER_ID, HOME } from './labels.ts';
import type { ComputerHost } from '../computer-host.ts';
import type { LabelledContainer, LargestFile, PodmanInfo, RemoveHomeArgs } from './records.ts';

const LARGEST_FILES = `
const fs = require('node:fs'), path = require('node:path');
const [root, budget] = process.argv.slice(1);
const end = Date.now() + Number(budget);
const top = [], pending = [''];
let seen = 0;
while (pending.length && seen < 200000 && Date.now() < end) {
  const dir = pending.pop();
  let entries;
  try { entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { continue; }
  for (const entry of entries) {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) { pending.push(relative); continue; }
    if (!entry.isFile()) continue;
    seen++;
    let bytes;
    try { bytes = fs.lstatSync(path.join(root, relative)).size; } catch { continue; }
    if (top.length < 10 || bytes > top.at(-1).bytes) {
      top.push({ path: relative.slice(0, 400), bytes });
      top.sort((a, b) => b.bytes - a.bytes);
      top.length = Math.min(top.length, 10);
    }
  }
}
process.stdout.write(JSON.stringify(top));
`;
const LARGEST_FILES_SH = 'find "$1" -xdev -type f -printf "%s %P\\0" | sort -z -rn | head -z -n 10';
const MEASURE_PATH = '/botroom-measure';

export function volume(host: ComputerHost, workspace: string | null, home: string): string {
  return `botroom-home-${workspace}-${home}`;
}
export async function homeRoom(
  host: ComputerHost,
  workspace: string,
  home: string,
  deadline: number,
): Promise<boolean> {
  const volume = host.volume(workspace, home);
  const exists = await host.run(['volume', 'exists', volume], { deadline, limitMs: 10_000 });
  if (exists.timedOut) throw fail('podman_timeout');
  if (exists.code === 1) return true;
  if (exists.code !== 0) throw fail('home_size_unknown', true);
  const used = (await host.isRemote(deadline))
    ? await host.run(host.measureArgs(volume, 'du', '-sk', '--', MEASURE_PATH), {
        deadline,
        limitMs: 25_000,
        maxBytes: 4096,
      })
    : await host.run(['unshare', 'du', '-sk', '--', await host.mountOf(volume, deadline)], {
        deadline,
        limitMs: 20_000,
        maxBytes: 4096,
      });
  if (used.timedOut || used.code !== 0) throw fail('home_size_unknown', true);
  const kb = Number(used.stdout.toString('utf8').trim().split(/\s+/)[0]);
  if (!Number.isSafeInteger(kb)) throw fail('podman_invalid_output');
  if (kb > host.config.homeSizeMb * 1024)
    throw Object.assign(fail('computer_home_full', true), {
      largest: await host.largestFiles(workspace, home, deadline),
    });
  return false;
}
export function measureArgs(
  host: ComputerHost,
  volume: string,
  entrypoint: string,
  ...command: string[]
): string[] {
  return [
    'run',
    '--rm',
    '--pull=never',
    '--network=none',
    '--read-only',
    '--user=0:0',
    '--cap-drop=ALL',
    '--cap-add=DAC_OVERRIDE',
    '--security-opt=no-new-privileges',
    '--memory=128m',
    '--pids-limit=16',
    '--timeout=20',
    '--label=botroomHomeMeasure=1',
    `--volume=${volume}:${MEASURE_PATH}:ro,nocopy`,
    `--entrypoint=${entrypoint}`,
    host.config.image,
    ...command,
  ];
}
export function isRemote(host: ComputerHost, deadline: number): Promise<boolean> {
  host.remote ??= host
    .podman(['info', '--format', 'json'], { deadline, limitMs: 10_000 })
    .then((text) => (host.json(text) as PodmanInfo)?.host?.serviceIsRemote === true);
  return host.remote.catch((error) => {
    host.remote = null;
    throw error;
  });
}
export async function mountOf(
  host: ComputerHost,
  volume: string,
  deadline: number,
): Promise<string> {
  const mount = (
    await host.podman(['volume', 'inspect', '--format', '{{.Mountpoint}}', volume], { deadline })
  ).trim();
  if (!isAbsolute(mount) || /[\0\n]/.test(mount)) throw fail('podman_invalid_output');
  return mount;
}
export async function largestFiles(
  host: ComputerHost,
  workspace: string,
  home: unknown,
  deadline: number,
): Promise<LargestFile[]> {
  if (typeof home !== 'string' || !HOME.test(home)) return [];
  try {
    const volume = host.volume(workspace, home);
    if (await host.isRemote(deadline)) {
      const result = await host.run(
        host.measureArgs(volume, 'sh', '-c', LARGEST_FILES_SH, 'sh', MEASURE_PATH),
        { deadline, limitMs: 25_000, maxBytes: 16_384 },
      );
      if (result.timedOut || result.code !== 0 || result.overflow) return [];
      return result.stdout
        .toString('utf8')
        .split('\0')
        .filter(Boolean)
        .map((line) => {
          const at = line.indexOf(' ');
          return { path: line.slice(at + 1).slice(0, 400), bytes: Number(line.slice(0, at)) };
        })
        .filter((item) => Number.isSafeInteger(item.bytes) && item.path)
        .slice(0, 10);
    }
    const mount = await host.mountOf(volume, deadline);
    const result = await host.run(
      ['unshare', process.execPath, '-e', LARGEST_FILES, mount, '10000'],
      { deadline, limitMs: 20_000, maxBytes: 16_384 },
    );
    if (result.timedOut || result.code !== 0 || result.overflow) return [];
    const list = JSON.parse(result.stdout.toString('utf8')) as LargestFile[];
    return Array.isArray(list) ? list.slice(0, 10) : [];
  } catch {
    return [];
  }
}

export async function removeHome(
  host: ComputerHost,
  args: RemoveHomeArgs,
  workspace: string,
  deadline: number,
) {
  if (typeof args.home !== 'string' || !HOME.test(args.home)) throw fail('invalid_home', true);
  const named = args.ids ?? [];
  if (
    !Array.isArray(named) ||
    named.length > 100 ||
    named.some((id) => typeof id !== 'string' || !CONTAINER_ID.test(id))
  )
    throw fail('invalid_computer_id', true);
  const labelled = await host.find(workspace, { botroomHome: args.home }, deadline);
  const copies: LabelledContainer[] = [];
  for (const id of named as string[])
    if (!labelled.some((container) => container.Id === id)) {
      const container = await host.owned(id, workspace, deadline);
      if (container) copies.push(container);
    }
  const containers = [...labelled, ...copies];
  for (const container of containers) {
    host.disarm(container.Id);
    host.forgetBaseline(container.Id);
  }
  if (containers.length)
    await host.podman(
      ['rm', '--force', '--time=5', ...containers.map((container) => container.Id)],
      { deadline },
    );
  const volume = host.volume(workspace, args.home);
  const exists = await host.run(['volume', 'exists', volume], { deadline, limitMs: 10_000 });
  if (exists.timedOut) throw fail('podman_timeout');
  if (![0, 1].includes(exists.code as number)) throw fail('home_removal_unconfirmed');
  if (exists.code === 0) await host.podman(['volume', 'rm', volume], { deadline });
  await new ComputerEgress(host, workspace, args.home).remove(deadline);
  return { removed: containers.length };
}
