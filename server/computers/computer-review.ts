import { posix } from 'node:path';
import { programReasons } from './program-reasons.ts';
import {
  ADMIN,
  WRAPPERS,
  cantRead,
  credentialPath,
  flag,
  normalized,
  positional,
  reason,
  systemPath,
} from './review-reasons.ts';
import type { Maybe, ReviewReason, UnreadableNote } from './review-reasons.ts';
import { lex } from './shell-lexer.ts';
import type { LexSegment, Word } from './shell-lexer.ts';

export { CATEGORIES, RUNNERS, isTempPath } from './review-reasons.ts';
export type { ReviewCategory, ReviewReason, UnreadableNote } from './review-reasons.ts';
export type { Word } from './shell-lexer.ts';

export type ReviewSegment = {
  text: string;
  words: string[];
  redirects: { op: string; text: string }[];
  programs: string[];
  paths: string[];
  reasons: ReviewReason[];
  unreadable: UnreadableNote[];
};
export type CommandReview = {
  risky: boolean;
  reasons: ReviewReason[];
  segments: ReviewSegment[];
  operators: string[];
  parsed: boolean;
  plain: boolean;
};

const MAX_COMMAND = 16000;

export function reviewCommand(
  command: unknown,
  cwd: string | null = null,
  depth = 0,
): CommandReview {
  if (
    typeof command !== 'string' ||
    !command.trim() ||
    command.length > MAX_COMMAND ||
    command.includes('\0')
  ) {
    return {
      risky: true,
      reasons: [reason('unparsed', 'empty, oversized or binary command')],
      segments: [],
      operators: [],
      parsed: false,
      plain: false,
    };
  }
  const lexed = lex(command, depth);
  const reasons = lexed.problems.map((problem) => reason('unparsed', problem));
  const segments: ReviewSegment[] = [];
  const workdir = cwd && cwd !== '~' ? posix.normalize(cwd) : '~';
  const reviewSegment = (
    segment: LexSegment,
    unknownArgs = false,
    unreadable: UnreadableNote[] = [],
  ): ReviewReason[] => {
    let words = [...segment.words];
    const programs: string[] = [];
    const found: ReviewReason[] = [];
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!.text) && !words[0]!.quoted)
      words.shift();
    for (let guard = 0; guard < 8 && words.length; guard++) {
      const name = posix.basename(words[0]!.text);
      if (ADMIN.has(name)) {
        programs.push(name);
        found.push(reason('admin', name));
        words = words.slice(1);
        while (words.length && flag(words[0]!))
          words = words.slice(
            ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-U'].includes(words[0]!.text) ? 2 : 1,
          );
        if (name === 'su') {
          words = words.filter((w) => w.text !== '-');
          const c = words.findIndex((w) => w.text === '-c');
          words =
            c >= 0 && words[c + 1]
              ? [{ text: 'sh', dynamic: false }, { text: '-c', dynamic: false }, words[c + 1]!]
              : [];
        }
        continue;
      }
      const kind = WRAPPERS[name];
      if (!kind) break;
      if (name === 'command' && (['-v', '-V'] as Maybe[]).includes(words[1]?.text)) break;
      const envSplits =
        name === 'env' &&
        words.slice(1).some((w) => /^-[a-zA-Z]*S|^--split-string(?:=|$)/.test(w.text));
      if (
        envSplits ||
        !['env', 'timeout', 'gtimeout', 'nice', 'stdbuf', 'caffeinate', 'nohup'].includes(name)
      )
        unreadable.push(cantRead(`${name} runs another command`));
      programs.push(name);
      words = words.slice(1);
      if (kind === 'env')
        while (words.length && (flag(words[0]!) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!.text)))
          words = words.slice(['-u', '-C', '-S', '-P'].includes(words[0]!.text) ? 2 : 1);
      else if (kind === 'nice') {
        while (words.length && flag(words[0]!))
          words = words.slice(words[0]!.text === '-n' ? 2 : 1);
      } else if (kind === 'timeout') {
        while (words.length && flag(words[0]!))
          words = words.slice(
            ['-s', '-k', '--signal', '--kill-after'].includes(words[0]!.text) ? 2 : 1,
          );
        words = words.slice(1);
      } else if (kind === 'watch') {
        while (words.length && flag(words[0]!))
          words = words.slice(['-n', '-d', '--interval'].includes(words[0]!.text) ? 2 : 1);
      } else if (kind === 'xargs') {
        while (words.length && flag(words[0]!))
          words = words.slice(
            ['-I', '-n', '-P', '-L', '-s', '-d', '-E', '-J', '-R', '-S'].includes(words[0]!.text)
              ? 2
              : 1,
          );
        unknownArgs = true;
      } else if (kind === 'flags') while (words.length && flag(words[0]!)) words = words.slice(1);
    }
    const head = words[0];
    if (!head) {
      if (segment.redirects.length || programs.some((p) => WRAPPERS[p] === 'xargs'))
        found.push(
          ...(programs.includes('xargs')
            ? [reason('opaque', 'xargs runs a command built from its input')]
            : []),
        );
    } else if (head.dynamic) {
      found.push(reason('opaque', 'the program is chosen at run time'));
    } else {
      const program = posix.basename(head.text);
      programs.push(program);
      if (head.expands && !['[', '[['].includes(head.text))
        unreadable.push(cantRead('the program name is expanded when it runs'));
      found.push(
        ...programReasons(program, words.slice(1), workdir, {
          unknownArgs,
          piped: segment.piped,
          review: reviewSegment,
          unreadable,
          recurse: (script) => {
            if (depth >= 3) return [reason('unparsed', 'shell scripts are nested too deeply')];
            const inner = reviewCommand(script, cwd, depth + 1);
            segments.push(...inner.segments);
            return inner.reasons;
          },
        }),
      );
    }
    const args = words.slice(1);
    for (const word of [...args, ...segment.redirects.map((r) => r.target)]) {
      if (credentialPath(word.text)) {
        found.push(reason('credentials', word.text.slice(0, 120)));
        break;
      }
    }
    for (const redirect of segment.redirects) {
      const target = redirect.target.text;
      if (redirect.op === '<<<') unreadable.push(cantRead('a here-string feeds it text'));
      if (/^\/dev\/(tcp|udp)\//.test(target))
        found.push(reason('network', 'opens a network connection'));
      else if (redirect.op.startsWith('>') && systemPath(normalized(target, workdir)))
        found.push(reason('system', `writes ${target}`));
    }
    if (
      head &&
      ['cp', 'ln', 'install', 'tee', 'touch', 'mkdir', 'ditto', 'sed', 'perl', 'rsync'].includes(
        posix.basename(head.text),
      )
    ) {
      const name = posix.basename(head.text);
      if ((name !== 'sed' && name !== 'perl') || args.some((w) => /^-[a-zA-Z]*i/.test(w.text))) {
        const target = positional(args).find((w) => systemPath(normalized(w.text, workdir)));
        if (target) found.push(reason('system', `writes ${target.text}`));
      }
    }
    return found;
  };
  for (const segment of lexed.segments) {
    const unreadable: UnreadableNote[] = [];
    const found = reviewSegment(segment, false, unreadable);
    const words = segment.words.map((w) => w.text);
    segments.push({
      text: words.join(' '),
      words,
      redirects: segment.redirects.map((r) => ({ op: r.op, text: r.target.text })),
      programs: programsOf(segment.words),
      paths: pathsOf(segment, workdir),
      reasons: found,
      unreadable: [...new Map(unreadable.map((r) => [r.text, r])).values()],
    });
    reasons.push(...found);
  }
  for (const inner of lexed.nested) {
    const nested = reviewCommand(inner, cwd, depth + 1);
    segments.push(...nested.segments);
    reasons.push(...nested.reasons);
  }
  const unique = [...new Map(reasons.map((r) => [r.text, r])).values()];
  const plain =
    !lexed.problems.length &&
    !unique.some((r) => r.category === 'opaque' || r.category === 'unparsed') &&
    segments.every((s) => !s.unreadable.length);
  return {
    risky: unique.length > 0,
    reasons: unique,
    segments,
    operators: lexed.operators,
    parsed: !lexed.problems.length,
    plain,
  };
}

function programsOf(words: Word[]) {
  const out: string[] = [];
  for (const word of words) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word.text) && !word.quoted) continue;
    if (word.dynamic) break;
    const name = posix.basename(word.text);
    out.push(name);
    if (!WRAPPERS[name] && !ADMIN.has(name)) break;
  }
  return out;
}
function pathsOf(segment: LexSegment, cwd: string) {
  return [...segment.words.slice(1), ...segment.redirects.map((r) => r.target)]
    .filter(
      (w) =>
        !w.dynamic &&
        !w.text.startsWith('-') &&
        (w.text.includes('/') || w.text.startsWith('~') || w.text === '.' || w.text === '..'),
    )
    .map((w) => normalized(w.text, cwd))
    .filter(Boolean) as string[];
}

export const shellQuote = (value: unknown) => `'${String(value).replaceAll("'", `'\\''`)}'`;

type NativeChange =
  | { path?: unknown; kind?: { type?: unknown; move_path?: unknown } | null }
  | null
  | undefined;
type NativeInput = {
  file_path?: unknown;
  notebook_path?: unknown;
  path?: unknown;
  command?: unknown;
  url?: unknown;
};
type NativeDetails = {
  command?: unknown;
  cwd?: unknown;
  changes?: NativeChange[];
  input?: NativeInput | null;
  toolName?: unknown;
};
export type NativePayload =
  | { engine?: unknown; kind?: unknown; details?: NativeDetails | null }
  | null
  | undefined;
export type NativeReview =
  | { command: string; cwd: string | null; unknown?: undefined }
  | { unknown: string; command?: undefined; cwd?: undefined };
export function nativeReviewCommand(payload: NativePayload): NativeReview {
  const details: NativeDetails =
    payload?.details && typeof payload.details === 'object' ? payload.details : {};
  if (
    payload?.engine === 'codex' &&
    payload.kind === 'command' &&
    typeof details.command === 'string'
  )
    return { command: details.command, cwd: typeof details.cwd === 'string' ? details.cwd : null };
  if (
    payload?.engine === 'codex' &&
    payload.kind === 'file_change' &&
    Array.isArray(details.changes)
  ) {
    const parts = details.changes.map((change) => {
      const path = typeof change?.path === 'string' ? change.path : '';
      if (change?.kind?.type === 'delete') return `rm -- ${shellQuote(path)}`;
      if (change?.kind?.type === 'update' && typeof change.kind.move_path === 'string')
        return `mv -- ${shellQuote(path)} ${shellQuote(change.kind.move_path)}`;
      return `tee -- ${shellQuote(path)}`;
    });
    return parts.length
      ? { command: parts.join('; '), cwd: null }
      : { unknown: 'An empty file change' };
  }
  if (payload?.engine === 'claude' && payload.kind === 'tool') {
    const input: NativeInput =
      details.input && typeof details.input === 'object' ? details.input : {};
    const cwd = typeof details.cwd === 'string' ? details.cwd : null;
    const tool = String(details.toolName || '');
    const file =
      typeof input.file_path === 'string'
        ? input.file_path
        : typeof input.notebook_path === 'string'
          ? input.notebook_path
          : typeof input.path === 'string'
            ? input.path
            : null;
    if (tool === 'Bash' && typeof input.command === 'string')
      return { command: input.command, cwd };
    if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool) && file)
      return { command: `tee -- ${shellQuote(file)}`, cwd };
    if (['Read', 'NotebookRead'].includes(tool) && file)
      return { command: `cat -- ${shellQuote(file)}`, cwd };
    if (['Glob', 'Grep', 'LS'].includes(tool))
      return { command: file ? `ls -- ${shellQuote(file)}` : 'ls', cwd };
    if (['WebFetch', 'WebSearch', 'TodoWrite'].includes(tool)) return { command: 'true', cwd };
    return { unknown: `The ${tool || 'unnamed'} tool isn’t in the review table` };
  }
  return { unknown: 'This kind of native action isn’t in the review table' };
}
