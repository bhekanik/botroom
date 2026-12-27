import { createHash } from 'node:crypto';
import {
  COMPUTER_FILE_BYTES,
  COMPUTER_FILES_CAPABILITY,
  computerFileName,
  computerFilePath,
} from '../../workers/protocol/computer-files.ts';
import { validateAction } from '../../workers/protocol/computer-actions.ts';
import type { ComputerAction, ComputerFault, ProviderCallOptions } from './manager.ts';
import { browseDestination, frameOf, FRAME_STEPS } from '../../workers/protocol/computer-browse.ts';
import {
  egressWithBrowseOrigins,
  fitDoorHosts,
  normalizeDoorHosts,
  normalizeEgress,
} from '../../workers/protocol/computer-egress.ts';
import { shellOutcome } from './shell-outcome.ts';
import { largestOf } from './home-full.ts';
import type { StillFrame } from './stills.ts';
import { definitive, invalid } from './host-channel.ts';
import { egressRefusal, proxyArgs } from './host-proxy.ts';
import type { WorkerHostProvider } from './worker-host.ts';

const SCREENSHOT_LIMIT = 8 * 1024 * 1024;
const SHELL_OUTPUT_LIMIT = 65_536;

function cleanBrowseControls(raw: unknown, limit: number): unknown[] {
  if (!Array.isArray(raw)) return [];
  const out: unknown[] = [];
  for (const control of raw.slice(0, limit)) {
    if (typeof control === 'string') {
      const trimmed = control.trim();
      if (trimmed && trimmed.length <= 200) out.push(trimmed);
      continue;
    }
    if (!control || typeof control !== 'object') continue;
    const entry = control as Record<string, unknown>;
    const tag = typeof entry.tag === 'string' ? entry.tag.trim().slice(0, 20) : '';
    const text = typeof entry.text === 'string' ? entry.text.trim().slice(0, 240) : '';
    const name =
      typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, 60) : null;
    if (!tag || (!text && !name)) continue;
    const role =
      typeof entry.role === 'string' && entry.role.trim() ? entry.role.trim().slice(0, 30) : null;
    out.push({ tag, role, text, name });
  }
  return out;
}

function browseSnapshotFields(op: string, result: Record<string, unknown>) {
  if (op === 'read') {
    const controls = cleanBrowseControls(result.controls, 80);
    return {
      text: typeof result.text === 'string' ? result.text.slice(0, 10_000) : '',
      truncated: result.truncated === true,
      ...(typeof result.nextOffset === 'number' && Number.isInteger(result.nextOffset)
        ? { nextOffset: result.nextOffset }
        : {}),
      ...(Array.isArray(result.links)
        ? {
            links: result.links
              .filter((link) => typeof link === 'string' && link.length <= 200)
              .slice(0, 120),
          }
        : {}),
      ...(controls.length ? { controls } : {}),
    };
  }
  if (op === 'open' || op === 'click' || op === 'fill' || op === 'back') {
    const controls = cleanBrowseControls(result.controls, 60);
    const failed =
      op === 'fill' && Array.isArray(result.failed)
        ? result.failed
            .filter((item) => typeof item === 'string' && item.trim())
            .slice(0, 15)
            .map((item) => String(item).slice(0, 200))
        : [];
    return {
      ...(typeof result.text === 'string' && result.text.length > 0
        ? { text: result.text.slice(0, 4500) }
        : {}),
      ...(controls.length ? { controls } : {}),
      ...(op === 'fill' &&
      typeof result.filled === 'number' &&
      Number.isInteger(result.filled) &&
      result.filled >= 0
        ? { filled: result.filled }
        : {}),
      ...(failed.length ? { failed } : {}),
    };
  }
  return {};
}

export async function readFile(
  host: WorkerHostProvider,
  id: string | null,
  path: unknown,
  { deadline }: ProviderCallOptions = {},
): Promise<{ name: string; bytes: Buffer; hash: string }> {
  const { workerId, local } = host.parse(id);
  let relative: string;
  try {
    relative = computerFilePath(path);
  } catch {
    throw definitive('invalid_computer_file_path');
  }
  if (
    !host
      .hosts()
      .some(
        (host) =>
          host.id === workerId && host.inventory.capabilities.includes(COMPUTER_FILES_CAPABILITY),
      )
  ) {
    throw definitive('computer_host_file_update_required');
  }
  const result = await host.call(workerId, 'readFile', { id: local, path: relative }, deadline);
  if (
    !Number.isSafeInteger(result?.bytes) ||
    result.bytes < 0 ||
    result.bytes > COMPUTER_FILE_BYTES ||
    typeof result.data !== 'string' ||
    result.data.length !== Math.ceil(result.bytes / 3) * 4 ||
    result.name !== computerFileName(relative)
  )
    throw invalid();
  const bytes = Buffer.from(result.data, 'base64');
  if (
    bytes.length !== result.bytes ||
    bytes.toString('base64') !== result.data ||
    createHash('sha256').update(bytes).digest('hex') !== result.hash
  )
    throw invalid();
  return { name: result.name, bytes, hash: result.hash };
}

export async function placeFile(
  host: WorkerHostProvider,
  id: string | null,
  file: { name: string; bytes: Buffer; hash: string },
  {
    deadline,
    assertCurrent,
    egress = [],
    botId = null,
    jobId = null,
    ...proxy
  }: ProviderCallOptions = {},
): Promise<{ path: string; hash: string; bytes: number }> {
  const { workerId, local } = host.parse(id);
  if (
    !host
      .hosts()
      .some(
        (host) =>
          host.id === workerId && host.inventory.capabilities.includes(COMPUTER_FILES_CAPABILITY),
      )
  )
    throw definitive('computer_host_file_update_required');
  if (!host.egressBoundary(id)) throw definitive('attachment_proxy_required');
  if (
    !Buffer.isBuffer(file.bytes) ||
    file.bytes.length > COMPUTER_FILE_BYTES ||
    file.name !== computerFileName(file.name) ||
    Buffer.byteLength(file.name) > 240 ||
    createHash('sha256').update(file.bytes).digest('hex') !== file.hash
  )
    throw definitive('invalid_computer_file_input');
  const hosts = normalizeEgress(egress);
  const result = (await host.egressCall(
    workerId,
    'placeFile',
    {
      id: local,
      name: file.name,
      bytes: file.bytes.length,
      hash: file.hash,
      egress: hosts,
      ...proxyArgs(hosts, proxy),
    },
    deadline,
    { botId, jobId, input: file.bytes, assertCurrent },
  )) as { path: string; hash: string; bytes: number } | null | undefined;
  if (
    result?.path !== `~/inbox/${file.name}` ||
    result.hash !== file.hash ||
    result.bytes !== file.bytes.length
  )
    throw invalid();
  return { path: result.path, hash: result.hash, bytes: result.bytes };
}

export async function act(
  host: WorkerHostProvider,
  id: string | null,
  action: unknown,
  {
    deadline,
    egress,
    botId = null,
    jobId = null,
    given = [],
    person = false,
    ...proxy
  }: ProviderCallOptions = {},
) {
  const validated: ComputerAction = validateAction(action);
  let combined: string[], door: string[];
  try {
    combined =
      egress === undefined
        ? [...host.browseOrigins]
        : egressWithBrowseOrigins(egress, host.browseOrigins);
    door =
      egress === undefined
        ? []
        : fitDoorHosts([{ given: normalizeDoorHosts(given) }], combined)[0].given;
  } catch (error) {
    throw egressRefusal(error);
  }
  const tokens = egress === undefined ? {} : proxyArgs(combined, proxy, validated.type === 'shell');
  const strict = egress !== undefined;
  const publicBrowsing =
    (proxy.publicBrowsing === true && host.egressBoundary(id)?.publicBrowsing === true) ||
    (proxy.publicWeb === true && host.egressBoundary(id)?.publicWeb === true);
  const browseOptions = {
    exact: strict,
    defaultDeny: !publicBrowsing && strict && combined.length > 0,
  };
  const reach = publicBrowsing ? [] : [...combined, ...door];
  if (validated.type === 'browse' && validated.op === 'open') {
    try {
      browseDestination(validated.url, reach, browseOptions);
    } catch (error) {
      return {
        ok: false,
        op: 'open',
        error: (error as ComputerFault)?.code ?? 'browse_origin_denied',
      };
    }
  }
  const { workerId, local } = host.parse(id);
  const result = (await host.egressCall(
    workerId,
    'act',
    {
      id: local,
      action: validated,
      ...(person === true ? { person: true } : {}),
      ...(egress === undefined
        ? {}
        : { egress: combined, ...(door.length ? { given: door } : {}), ...tokens }),
    },
    deadline,
    { botId, jobId },
  )) as Record<string, unknown>;
  const restarted = restartsOf(result?.browserRestarts);
  const outcome = outcomeOf(validated, result, reach, browseOptions);
  return restarted ? { ...outcome, restarted } : outcome;
}

function restartsOf(value: unknown): number[] | null {
  const ago = (value as { agoMs?: unknown } | null)?.agoMs;
  if (!Array.isArray(ago)) return null;
  const times = ago
    .filter((ms) => Number.isFinite(ms) && ms >= 0 && ms <= 86_400_000)
    .slice(-5) as number[];
  return times.length ? times : null;
}

function outcomeOf(
  validated: ComputerAction,
  result: Record<string, unknown>,
  reach: string[],
  browseOptions: { exact: boolean; defaultDeny: boolean },
) {
  switch (validated.type) {
    case 'screenshot':
      if (
        result?.mimeType !== 'image/png' ||
        typeof result.data !== 'string' ||
        Buffer.from(result.data, 'base64').length > SCREENSHOT_LIMIT
      )
        throw invalid();
      return { mimeType: 'image/png', data: result.data };
    case 'shell':
      if (
        !Number.isInteger(result?.exitCode) ||
        typeof result.output !== 'string' ||
        Buffer.byteLength(result.output) > SHELL_OUTPUT_LIMIT * 3
      )
        throw invalid();
      return shellOutcome({
        exitCode: result.exitCode as number,
        output: result.output,
        truncatedAtBytes: SHELL_OUTPUT_LIMIT,
        ...(Array.isArray(result.largest) ? { largest: largestOf(result.largest) } : {}),
      });
    case 'browse': {
      if (!result || typeof result.ok !== 'boolean') throw invalid();
      if (!result.ok) {
        const error = typeof result.error === 'string' ? result.error.slice(0, 400) : undefined;
        const reason =
          error === 'browse_timeout'
            ? 'The step ran out of time and the browser session was reset. Open the page again before the next step; nothing typed or filled on it remains.'
            : undefined;
        return {
          ok: false,
          op: validated.op,
          ...(error ? { error } : {}),
          ...(reason ? { reason } : {}),
        };
      }
      const url = typeof result.url === 'string' ? result.url.slice(0, 2048) : null;
      if (url) {
        try {
          browseDestination(url, reach, browseOptions);
        } catch {
          return { ok: false, op: validated.op, error: 'browse_origin_denied', url };
        }
      }
      const frame = FRAME_STEPS.includes(validated.op)
        ? frameOf(
            (result.frame as StillFrame | null | undefined)?.mimeType === 'image/jpeg'
              ? (result.frame as StillFrame).data
              : null,
          )
        : null;
      return {
        ok: true,
        op: validated.op,
        url,
        title: typeof result.title === 'string' ? result.title.slice(0, 300) : null,
        ...(frame ? { frame } : {}),
        ...(result.signIn === true && validated.op !== 'locate' ? { signIn: true } : {}),
        ...browseSnapshotFields(validated.op, result as Record<string, unknown>),
        ...(validated.op === 'locate'
          ? {
              control:
                typeof result.control === 'string' && result.control
                  ? result.control.slice(0, 1000)
                  : null,
              fields: Array.isArray(result.fields)
                ? result.fields.slice(0, 200).map((name) => String(name).slice(0, 100))
                : null,
            }
          : {}),
      };
    }
    default:
      if (result?.ok !== true) throw invalid();
      return { ok: true };
  }
}
