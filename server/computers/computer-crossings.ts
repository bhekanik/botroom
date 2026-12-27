import { posix } from 'node:path';
import type { CommandReview, NativePayload, ReviewSegment } from './computer-review.ts';
import { reviewCommand, nativeReviewCommand } from './computer-review.ts';
import { directJsonWrite, networkDestinations } from './curl-destinations.ts';
import type { NetworkDestinations } from './curl-destinations.ts';
import { literalHeader, MAX_RULE_HOSTS } from '../trust/index.ts';
import { exactHttpsHost } from '../../workers/protocol/computer-browse.ts';
import { credentialChange } from './credential-change.ts';
import { isMxrReadOnlyArgs, mxrComposeSendTarget } from './mxr-commands.ts';
import type { MxrSendTarget } from './mxr-commands.ts';
import { isLocalPythonProbe, SYSTEM_BIN_PATH, XMLNS_URI } from './python-diagnostic.ts';
import { HOME_WORKSPACE } from '../access/index.ts';

export type LineSegment = Omit<ReviewSegment, 'words' | 'redirects'> & {
  words?: string[];
  redirects?: { op: string; text: string }[];
};
export type Sink = 'credential.change' | 'local_read' | 'net.send' | 'net.read' | 'unknown';
export type Crossing = {
  sink: Sink;
  destination?: string;
  proven?: boolean;
  opaque?: boolean;
  unshown?: boolean;
  recipients?: string[];
  hosts?: string[];
  methods?: string[];
  paths?: string[];
  hasQuery?: boolean;
  url?: string;
  fields?: unknown[];
  bytes?: number;
};
type SendTarget = Omit<MxrSendTarget, 'recipients'> & {
  recipients?: string[];
  hosts?: string[];
  methods?: string[];
};

export const normalizeCommand = (text: unknown) => String(text).trim().replace(/\s+/g, ' ');

const NETWORK_PROGRAMS = new Set([
  'curl',
  'wget',
  'http',
  'https',
  'xh',
  'httpie',
  'aria2c',
  'nc',
  'ncat',
  'netcat',
  'socat',
  'telnet',
  'ssh',
  'scp',
  'sftp',
  'rsync',
  'ftp',
  'tftp',
  'lftp',
  'dig',
  'nslookup',
  'host',
  'ping',
  'ping6',
  'traceroute',
  'whois',
  'gh',
  'mail',
  'mailx',
  'sendmail',
  'mxr',
]);
const GIT_NETWORK_VERBS = new Set([
  'clone',
  'fetch',
  'pull',
  'push',
  'ls-remote',
  'remote',
  'submodule',
  'send-email',
  'request-pull',
]);
const SCRIPT_RUNNERS = new Set<string | undefined>(
  'python python3 node deno bun ruby perl php bash sh zsh fish'.split(' '),
);
const PACKAGE_RUNNERS = new Set<string | undefined>(
  'npm npx pnpm yarn bun pip pip3 pipx uv uvx poetry brew cargo go gem bundle composer make'.split(
    ' ',
  ),
);
const byPath = (word: string) => /^(\.\.?\/|\/|~\/)/.test(word);
function runsUnreadCode(segment: LineSegment) {
  const words = segment.words ?? [];
  const at = words.findIndex((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word));
  const head = words[at];
  if (!head) return false;
  if (byPath(head) && !SYSTEM_BIN_PATH.test(head)) return true;
  const program = segment.programs.at(-1);
  if (PACKAGE_RUNNERS.has(program)) return true;
  const args = words.slice(at + 1);
  return (
    SCRIPT_RUNNERS.has(program) &&
    !isLocalPythonProbe(program, args) &&
    args.some((word) => !word.startsWith('-'))
  );
}
const URL_LIKE =
  /(^|[^A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:\/\/|\b(mailto|sms|tel|facetime|imessage):/i;
export function namesNetwork(segments: LineSegment[], whole: string) {
  return (
    URL_LIKE.test(whole.replace(XMLNS_URI, '')) ||
    segments.some(
      (segment) =>
        segment.reasons.some((r) => r.category === 'network') ||
        segment.programs.some((program) => NETWORK_PROGRAMS.has(program)) ||
        (segment.programs.includes('git') &&
          segment.words?.some((word) => GIT_NETWORK_VERBS.has(word))),
    )
  );
}
export function reachesNetwork(review: CommandReview, segments: LineSegment[], whole: string) {
  return !review.plain || namesNetwork(segments, whole) || segments.some(runsUnreadCode);
}
export function commandReachesNetwork(command: unknown, cwd: string | null = null) {
  const { review, segments, whole } = reviewLine(command, cwd);
  return reachesNetwork(review, segments, whole);
}
export function reviewLine(command: unknown, cwd: string | null | undefined) {
  const workdir = cwd && cwd !== HOME_WORKSPACE ? posix.normalize(cwd) : HOME_WORKSPACE;
  const review = reviewCommand(command, workdir);
  const whole = normalizeCommand(command ?? '');
  const segments: LineSegment[] = review.segments.length
    ? review.segments
    : [{ text: whole, programs: [], paths: [], reasons: review.reasons, unreadable: [] }];
  return { workdir, review, whole, segments };
}

export function localHelpCommand(command: string): string {
  if (command.length > 4000 || !command.includes('--help')) return command;
  const parts = command.split(/(;|&&)/);
  if (
    !parts.every(
      (part, index) =>
        index % 2 === 1 ||
        /^[ \t]*mxr(?:[ \t]+[a-zA-Z0-9][a-zA-Z0-9_-]*)*[ \t]+--help[ \t]*$/.test(part),
    )
  )
    return command;
  const local = parts
    .map((part, index) => (index % 2 === 1 ? part : part.replace('mxr', 'mxr --local-read')))
    .join('');
  return localReadTarget(local)?.command ?? command;
}

const LOCAL_READ_JOINS = new Set([';', '&&']);
export function localReadTarget(command: unknown) {
  if (
    typeof command !== 'string' ||
    !command.trim() ||
    command.length > 4000 ||
    /[$`<>|\r\n\0]/.test(command)
  )
    return null;
  const { review, segments } = reviewLine(command, null);
  if (
    !review.parsed ||
    !review.plain ||
    segments.length !== review.operators.length + 1 ||
    !review.operators.every((operator) => LOCAL_READ_JOINS.has(operator))
  )
    return null;
  const local = segments.every(({ words = [] }) => {
    const [program, mode, verb] = words;
    return program === 'mxr' && mode === '--local-read' && verb !== undefined;
  });
  return local ? { sink: 'local_read', command } : null;
}

const GH_READ_SUBCOMMANDS: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  pr: new Set(['list', 'view', 'checks', 'diff', 'status']),
  issue: new Set(['list', 'view', 'status']),
  run: new Set(['list', 'view']),
  repo: new Set(['view', 'list']),
});
const GH_API_MUTATING_FLAGS = new Set(['-f', '--raw-field', '-F', '--field', '--input']);
const GIT_READ_VERBS = new Set(['status', 'log', 'branch', 'diff', 'show', 'rev-parse']);
const SAFE_COMPANION_READS = new Set('echo printf ls pwd head tail wc sort uniq'.split(' '));

function isReadOnlyGhSegment(words: string[]): boolean {
  const [, sub, verb] = words;
  if (!sub) return false;
  if (sub === 'status') return true;
  if (sub === 'api') {
    if (words.length < 3) return false;
    for (let i = 2; i < words.length; i += 1) {
      const word = words[i]!;
      if (GH_API_MUTATING_FLAGS.has(word)) return false;
      if (
        word.startsWith('-f') ||
        word.startsWith('-F') ||
        word.startsWith('--field=') ||
        word.startsWith('--raw-field=') ||
        word.startsWith('--input=')
      )
        return false;
      if (word === '-X' || word === '--method') {
        const method = String(words[i + 1] ?? '').toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') return false;
        i += 1;
        continue;
      }
      if (word.startsWith('-X') || word.startsWith('--method=')) {
        const method = (word.startsWith('-X') ? word.slice(2) : word.slice(9)).toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') return false;
      }
    }
    return true;
  }
  const allowed = GH_READ_SUBCOMMANDS[sub];
  return Boolean(allowed && verb && allowed.has(verb));
}

function isReadOnlyCliSegment(words: string[]): 'cli' | 'companion' | null {
  const [program, second] = words;
  if (!program) return null;
  if (program === 'gh') return isReadOnlyGhSegment(words) ? 'cli' : null;
  if (program === 'mxr') return isMxrReadOnlyArgs(words.slice(1)) ? 'cli' : null;
  if (program === 'git') return second && GIT_READ_VERBS.has(second) ? 'companion' : null;
  if (SAFE_COMPANION_READS.has(program)) return 'companion';
  return null;
}

export function readOnlyCliTarget(command: unknown): boolean {
  if (
    typeof command !== 'string' ||
    !command.trim() ||
    command.length > 4000 ||
    /[$`<>|\r\n\0]/.test(command)
  )
    return false;
  const { review, segments } = reviewLine(command, null);
  if (
    !review.parsed ||
    !review.plain ||
    review.risky ||
    segments.length !== review.operators.length + 1 ||
    !review.operators.every((operator) => LOCAL_READ_JOINS.has(operator))
  )
    return false;
  let hasCli = false;
  for (const segment of segments) {
    const kind = isReadOnlyCliSegment(segment.words ?? []);
    if (!kind) return false;
    if (kind === 'cli') hasCli = true;
  }
  return hasCli;
}

const SEND_METHODS = new Set<string | null | undefined>(['POST', 'PUT', 'PATCH', 'DELETE']);
const unknownSend = (): SendTarget => ({ sink: 'net.send', recipients: [], dataClass: 'private' });
function sendUrl(value: string | undefined) {
  try {
    const url = new URL(value as string);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !exactHttpsHost(url.hostname)
    )
      return null;
    return url.hostname;
  } catch {
    return null;
  }
}
function curlSendTarget(words: string[]): SendTarget | null {
  const start = (['-q', '--disable'] as (string | undefined)[]).includes(words[1]) ? 2 : 1;
  let method = null as string | null | undefined,
    body = false,
    invalid = start === 1,
    urls = 0;
  const hosts = new Set<string>();
  const flags = new Set(['s', 'S', 'f', 'i', 'I', 'v', 'g', 'N']);
  const longFlags = new Set([
    'silent',
    'show-error',
    'fail',
    'fail-with-body',
    'include',
    'head',
    'get',
    'verbose',
    'globoff',
    'no-progress-meter',
  ]);
  const valueFlags = new Set(['H', 'A', 'm', 'u', 'e', 'b', 'c']);
  const longValues = new Set(['header', 'user-agent', 'max-time', 'user', 'cookie', 'cookie-jar']);
  const addHost = (value: string | undefined) => {
    urls++;
    const host = sendUrl(value);
    if (host) hosts.add(host);
    else invalid = true;
  };
  for (let i = start; i < words.length; i++) {
    const word = words[i]!;
    if (word.startsWith('--')) {
      const [name, inline] = word.slice(2).split(/=(.*)/s) as [string, string?];
      if (name === 'request') {
        method = inline ?? words[++i];
        continue;
      }
      if (
        [
          'data',
          'data-raw',
          'data-binary',
          'data-urlencode',
          'json',
          'form',
          'upload-file',
        ].includes(name)
      ) {
        body = true;
        if (inline === undefined && words[++i] === undefined) invalid = true;
        continue;
      }
      if (name === 'url') {
        addHost(inline ?? words[++i]);
        continue;
      }
      if (name === 'noproxy') {
        if ((inline ?? words[++i]) !== '*') invalid = true;
        continue;
      }
      if (longFlags.has(name) && inline === undefined) continue;
      if (longValues.has(name)) {
        const value = inline ?? words[++i];
        if (value === undefined || (name === 'header' && !literalHeader(value))) invalid = true;
        continue;
      }
      invalid = true;
      break;
    }
    if (word.startsWith('-') && word !== '-') {
      if (word.startsWith('-X')) {
        method = word.slice(2) || words[++i];
        continue;
      }
      if (/^-(?:d|F|T).+/.test(word)) {
        body = true;
        continue;
      }
      if (['-d', '-F', '-T'].includes(word)) {
        body = true;
        if (words[++i] === undefined) invalid = true;
        continue;
      }
      for (let c = 1; c < word.length; c++) {
        const flag = word[c]!;
        if (flags.has(flag)) continue;
        if (valueFlags.has(flag)) {
          const value = word.slice(c + 1) || words[++i];
          if (value === undefined || (flag === 'H' && !literalHeader(value))) invalid = true;
          break;
        }
        invalid = true;
        break;
      }
      continue;
    }
    addHost(word);
  }
  const sending = body || SEND_METHODS.has(method);
  if (!sending) return null;
  if (
    invalid ||
    !hosts.size ||
    urls > MAX_RULE_HOSTS ||
    (['GET', 'HEAD'] as (string | null | undefined)[]).includes(method) ||
    (method && !SEND_METHODS.has(method))
  )
    return unknownSend();
  return {
    sink: 'net.send',
    hosts: [...hosts].sort(),
    methods: [method ?? 'POST'],
    dataClass: 'private',
  };
}
export function sendsStoredDraft(command: unknown): boolean {
  const { review } = reviewLine(command, null);
  return review.reasons.some(
    (reason) => reason.category === 'message' && /\bmxr (send|reply|forward)$/.test(reason.text),
  );
}
export function sendTarget(command: unknown): SendTarget | null {
  if (typeof command !== 'string') return null;
  const { review, segments } = reviewLine(command, null);
  const message = review.reasons.some((reason) => reason.category === 'message');
  if (!review.parsed || !review.plain || /[$`\r\n\0]/.test(command))
    return message ? unknownSend() : null;
  if (segments.length === 1 && segments[0]!.words?.[0] === 'curl') {
    const target = curlSendTarget(segments[0]!.words!);
    if (target) return target;
  }
  if (segments.length === 1 && segments[0]!.words?.[0] === 'mxr') {
    const target = mxrComposeSendTarget(segments[0]!.words!);
    if (target) return target;
  }
  return message ? unknownSend() : null;
}

export function shellCrossing(command: unknown, cwd: string | null | undefined = null): Crossing {
  const { review, segments, whole, workdir } = reviewLine(command, cwd);
  const program = credentialChange({ segments, workdir, parsed: review.parsed, whole });
  if (program) return { sink: 'credential.change', destination: program };
  if (localReadTarget(command)) return { sink: 'local_read', proven: true };
  if (sendsStoredDraft(command)) return { sink: 'net.send', opaque: true, unshown: true };
  const write = directJsonWrite(command);
  if (write) return write;
  const send = sendTarget(command);
  if (send) {
    const recipients = send.recipients ?? [],
      hosts = send.hosts ?? [];
    if (!recipients.length && !hosts.length) return { sink: 'net.send', opaque: true };
    return {
      sink: 'net.send',
      ...(recipients.length ? { recipients } : {}),
      ...(hosts.length ? { hosts, methods: send.methods } : {}),
    };
  }
  const read: NetworkDestinations | null = networkDestinations(command);
  if (read)
    return {
      sink: 'net.read',
      hosts: read.hosts,
      methods: read.methods,
      paths: read.paths,
      hasQuery: read.hasQuery,
    };
  return commandReachesNetwork(command, cwd)
    ? { sink: 'net.read', opaque: true }
    : { sink: 'local_read', proven: false };
}

export function nativeCrossing(payload: NativePayload): Crossing {
  const mapped = nativeReviewCommand(payload);
  if (mapped.unknown) return { sink: 'unknown' };
  const tool = payload?.engine === 'claude' ? String(payload.details?.toolName ?? '') : '';
  if (tool === 'WebFetch') {
    let url = null as URL | null;
    try {
      url = new URL(payload!.details?.input?.url as string);
    } catch {
      url = null;
    }
    if (
      url?.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      exactHttpsHost(url.hostname)
    ) {
      return {
        sink: 'net.read',
        hosts: [url.hostname],
        methods: ['GET'],
        paths: [url.pathname],
        hasQuery: url.search !== '',
      };
    }
    return { sink: 'net.read', opaque: true };
  }
  if (tool === 'WebSearch') return { sink: 'net.read', opaque: true };
  return shellCrossing(mapped.command, mapped.cwd);
}
