import { posix } from 'node:path';
import { CONNECTOR_CLIS } from '../../workers/protocol/connector-registry.ts';
import { RUNNERS } from './computer-review.ts';

type CredentialDeclaration = {
  commands: readonly (readonly string[])[];
  paths: readonly string[];
  valueFlags: readonly string[];
};
type WriteMode = 'delete' | 'last' | 'every' | 'output';
type CredentialSegment = { words?: string[]; redirects?: { op: string; text: string }[] };
const CONNECTORS = Object.entries(CONNECTOR_CLIS).filter(([, spec]) => spec.credentialChange) as [
  string,
  { credentialChange: CredentialDeclaration },
][];
const CONNECTOR_PROGRAMS = new Set(CONNECTORS.map(([program]) => program));
const dynamic = (text: string) => /[$`*?[{]/.test(text);
const assignment = (text: string) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(text);
const name = (text: string) => posix.basename(text).toLowerCase();
const KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!']);

const MODES = new Map<string, WriteMode>([
  ...['rm', 'rmdir', 'unlink', 'shred', 'srm', 'trash', 'mv'].map((p) => [p, 'delete']),
  ...['cp', 'ln', 'install', 'ditto', 'rsync'].map((p) => [p, 'last']),
  ...['truncate', 'touch', 'mkdir', 'tee', 'sed', 'perl'].map((p) => [p, 'every']),
  ...['curl', 'wget', 'dd'].map((p) => [p, 'output']),
] as [string, WriteMode][]);
const READERS = new Set([
  'cat',
  'head',
  'tail',
  'less',
  'more',
  'ls',
  'stat',
  'file',
  'wc',
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'du',
  'df',
  'diff',
  'cmp',
  'shasum',
  'sha256sum',
  'md5',
  'strings',
  'hexdump',
  'xxd',
  'od',
  'realpath',
  'readlink',
  'test',
  '[',
  '[[',
  'echo',
  'printf',
  'cd',
  'pushd',
  'popd',
  'pwd',
  'basename',
  'dirname',
  'true',
  'false',
  'type',
  'which',
  'find',
]);

function resolve(text: string, cwd: string | null) {
  const word = text.replace(/^\$\{?HOME\}?(?=\/|$)/, '~');
  if (word === '~' || word.startsWith('~/') || word.startsWith('/')) return posix.normalize(word);
  return word.startsWith('~') ? null : posix.normalize(`${cwd ?? '~'}/${word}`);
}
const parts = (path: string) =>
  (path.startsWith('~') ? path.slice(1) : path).toLowerCase().split('/').filter(Boolean);
const WILD = /(\$\(…\)|\$\{?\w+\}?|\*|\?|\[[^\]]*\]|\{[^}]*\}|`)/;
function partMatches(mine: string, wanted: string) {
  if (mine === wanted) return true;
  if (!dynamic(mine)) return false;
  const pattern = mine
    .split(WILD)
    .map((piece, i) => (i % 2 ? '.*' : piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('')
    .replace(/(?:\.\*)+/g, '.*');
  return new RegExp(`^${pattern}$`).test(wanted);
}
const startsWith = (long: string[], short: string[]) =>
  short.length <= long.length && short.every((part, i) => partMatches(long[i]!, part));
const endsWith = (long: string[], short: string[]) =>
  short.length <= long.length &&
  short.every((part, i) => partMatches(long[long.length - short.length + i]!, part));
const contains = (long: string[], short: string[]) =>
  long.some((_, i) => startsWith(long.slice(i), short));

function touches(path: string, raw: string, declared: readonly string[], above: boolean) {
  const mine = parts(path);
  return declared.some((decl) => {
    const wanted = decl.slice(2).toLowerCase().split('/');
    if (contains(mine, wanted)) return true;
    if (
      raw.startsWith('$') &&
      contains(
        parts(raw.replace(/^[^/]*/, '')),
        wanted.slice(wanted.at(-1)!.includes('.') ? -2 : -1),
      )
    )
      return true;
    return (
      above &&
      !dynamic(raw) &&
      (mine.length === 0 ||
        wanted.slice(0, -1).some((_, i) => endsWith(mine, wanted.slice(0, i + 1))))
    );
  });
}

function commandWords(words: string[], valueFlags: readonly string[]) {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const text = words[i]!;
    if (text === '--') break;
    if (text.startsWith('-') && text !== '-') {
      if (valueFlags.includes(text)) i++;
      continue;
    }
    out.push(text);
  }
  return out;
}
function runsCommand(words: string[], { commands, valueFlags }: CredentialDeclaration) {
  const named = commandWords(words, valueFlags);
  for (let from = 0; from <= named.length; from++) {
    if (from > 0 && !dynamic(named[from - 1]!)) return false;
    if (
      commands.some((wanted) =>
        wanted.every(
          (word, i) =>
            named[from + i] !== undefined &&
            (named[from + i]!.toLowerCase() === word || dynamic(named[from + i]!)),
        ),
      )
    )
      return true;
  }
  return false;
}
function programAt(words: string[], program: string) {
  const first = words.findIndex((word) => !assignment(word));
  const runs = first >= 0 && (RUNNERS.has(name(words[first]!)) || KEYWORDS.has(words[first]!));
  return words.flatMap((word, i) =>
    i >= first &&
    first >= 0 &&
    (name(word) === program || (i === first && dynamic(word))) &&
    (i === first || runs)
      ? [i]
      : [],
  );
}

function written(words: string[], redirects: { op: string; text: string }[]) {
  const redirected = redirects.filter((r) => r.op.startsWith('>')).map((r) => r.text);
  const at = words.findIndex((word) => MODES.has(name(word)));
  const program = at < 0 ? null : name(words[at]!);
  if (program === null) {
    let i = 0;
    while (
      i < words.length &&
      (assignment(words[i]!) ||
        words[i]!.startsWith('-') ||
        (RUNNERS.has(name(words[i]!)) && !READERS.has(name(words[i]!))))
    )
      i++;
    const reads =
      i >= words.length || READERS.has(name(words[i]!)) || CONNECTOR_PROGRAMS.has(name(words[i]!));
    const deleting =
      name(words[i] ?? '') === 'find' &&
      words.some((word) => ['-delete', '-exec', '-execdir', '-ok', '-okdir'].includes(word));
    return {
      paths: [...redirected, ...(reads && !deleting ? [] : words.slice(i + 1))],
      above: deleting,
    };
  }
  const rest = words.slice(at + 1);
  const args: string[] = [],
    dirs: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const text = rest[i]!;
    if (text === '--') {
      args.push(...rest.slice(i + 1));
      break;
    }
    if (['-t', '--target-directory'].includes(text) && rest[i + 1] !== undefined)
      dirs.push(rest[++i]!);
    else if (text.startsWith('--target-directory=')) dirs.push(text.slice(19));
    else if (!text.startsWith('-') || text === '-') args.push(text);
  }
  const mode = MODES.get(program);
  if (mode === 'output') {
    const output = rest.flatMap((text, i) =>
      /^(-o|--output|-O|--output-document)$/.test(text)
        ? [rest[i + 1]]
        : /^(--output|--output-document)=/.test(text)
          ? [text.slice(text.indexOf('=') + 1)]
          : text.startsWith('of=')
            ? [text.slice(3)]
            : [],
    );
    return { paths: [...redirected, ...output.filter((text) => text !== undefined)], above: false };
  }
  return {
    paths: [
      ...redirected,
      ...dirs,
      ...(mode !== 'last' ? args : dirs.length ? [] : args.slice(-1)),
    ],
    above: mode === 'delete',
  };
}

export function credentialChange({
  segments,
  workdir,
  parsed,
  whole,
}: {
  segments: CredentialSegment[];
  workdir: string;
  parsed: boolean;
  whole: string;
}): string | null {
  let cwd = workdir === '~' ? null : workdir;
  for (const segment of segments) {
    const words = segment.words ?? [];
    const { paths, above } = written(words, segment.redirects ?? []);
    for (const [program, { credentialChange: declared }] of CONNECTORS) {
      if (programAt(words, program).some((at) => runsCommand(words.slice(at + 1), declared)))
        return program;
      if (paths.some((text) => touches(resolve(text, cwd) ?? text, text, declared.paths, above)))
        return program;
    }
    if (['cd', 'pushd'].includes(name(words[0] ?? '')) && words[1] !== undefined)
      cwd = resolve(words[1], cwd);
  }
  if (parsed) return null;
  const tokens = new Set(whole.toLowerCase().split(/[^a-z0-9_.-]+/));
  return (
    CONNECTORS.find(
      ([program, { credentialChange: declared }]) =>
        tokens.has(program) &&
        declared.commands.some((wanted) => wanted.every((word) => tokens.has(word))),
    )?.[0] ?? null
  );
}
