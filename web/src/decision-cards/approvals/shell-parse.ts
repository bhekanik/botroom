export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'ash', 'tcsh', 'csh']);
export const INTERPRETERS = new Set([
  ...SHELLS,
  'node',
  'nodejs',
  'bun',
  'deno',
  'python',
  'python3',
  'ruby',
  'perl',
  'php',
  'osascript',
]);
const NO_VALUE = new Set([
  '-b',
  '-E',
  '-H',
  '-n',
  '-S',
  '-V',
  '-k',
  '-l',
  '-s',
  '-v',
  '--login',
  '--preserve-env',
]);
const VALUE_FLAGS = new Set([
  '-C',
  '--git-dir',
  '--work-tree',
  '-o',
  '--output',
  '-u',
  '--user',
  '-g',
  '--group',
  '--prefix',
  '--registry',
  '--filter',
  '--config-file',
  '--cwd',
  '--dir',
]);

export const base = (program: string): string => program.split('/').pop() || program;
const assignment = (word: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*=/.test(word);
const name = (word: string): string => word.slice(0, word.indexOf('='));
const unquote = (value: string): string => {
  const trimmed = value.trim();
  return trimmed.length > 1 && /^(['"]).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
};

export function takeValue(args: string[], flags: string[]): string | null {
  const wanted = new Set(flags);
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    if (wanted.has(arg) && typeof args[index + 1] === 'string') return args[index + 1] ?? null;
    const joined = flags.find((flag) => arg.startsWith(`${flag}=`));
    if (joined) return arg.slice(joined.length + 1);
  }
  return null;
}
export const hasFlag = (args: string[], flags: string[]): boolean => {
  const wanted = new Set(flags);
  return args.some(
    (arg) =>
      wanted.has(arg) ||
      (arg.startsWith('--') && wanted.has(arg.split('=')[0] ?? '')) ||
      (/^-[A-Za-z]+$/.test(arg) && [...arg.slice(1)].some((letter) => wanted.has(`-${letter}`))) ||
      (/^-[A-Za-z].+$/.test(arg) && !arg.startsWith('--') && wanted.has(arg.slice(0, 2))),
  );
};
export function positional(args: string[]): string[] {
  const out: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    if (arg.startsWith('-')) {
      if (VALUE_FLAGS.has(arg)) index++;
      continue;
    }
    if (assignment(arg)) continue;
    out.push(arg);
  }
  return out;
}

function readQuoted(
  text: string,
  start: number,
): { value: string; end: number; unbalanced?: boolean } {
  const quote = text[start] ?? '';
  let index = start + 1;
  let value = '';
  while (index < text.length) {
    const char = text[index] ?? '';
    if (char === quote) return { value, end: index + 1 };
    if (quote !== "'" && char === '\\' && index + 1 < text.length) {
      value += text[index + 1] ?? '';
      index += 2;
      continue;
    }
    if (quote === '"' && char === '$' && text[index + 1] === '(') {
      const inner = readSub(text, index + 1);
      value += `$(${inner.value})`;
      index = inner.end;
      continue;
    }
    value += char;
    index++;
  }
  return { value, end: text.length, unbalanced: true };
}

function readSub(
  text: string,
  start: number,
): { value: string; end: number; unbalanced?: boolean } {
  let index = start + 1;
  let depth = 1;
  let value = '';
  let quote: string | null = null;
  while (index < text.length) {
    const char = text[index] ?? '';
    if (quote) {
      if (char === quote) quote = null;
      value += char;
      index++;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      value += char;
      index++;
      continue;
    }
    if (char === '\\') {
      value += char + (text[index + 1] ?? '');
      index += 2;
      continue;
    }
    if (char === '(') depth++;
    if (char === ')') {
      depth--;
      if (!depth) return { value, end: index + 1 };
    }
    value += char;
    index++;
  }
  return { value, end: text.length, unbalanced: true };
}

export function splitStages(command: string): { text: string; op: string | null }[] {
  const stages: { text: string; op: string | null }[] = [];
  let current = '';
  let quote: string | null = null;
  let depth = 0;
  let index = 0;
  const push = (op: string | null) => {
    if (current.trim()) stages.push({ text: current, op });
    current = '';
  };
  while (index < command.length) {
    const char = command[index] ?? '';
    const next = command[index + 1] ?? '';
    const previous = command[index - 1] ?? '';
    if (quote) {
      current += char;
      if (char === '\\' && quote !== "'") {
        current += next;
        index += 2;
        continue;
      }
      if (char === quote) quote = null;
      index++;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      current += char;
      index++;
      continue;
    }
    if (char === '\\') {
      current += char + next;
      index += 2;
      continue;
    }
    if (char === '$' && next === '(') {
      depth++;
      current += '$(';
      index += 2;
      continue;
    }
    if (depth) {
      if (char === '(') depth++;
      else if (char === ')') depth--;
      current += char;
      index++;
      continue;
    }
    if (char === '|' && next === '|') {
      push('||');
      index += 2;
      continue;
    }
    if (char === '&' && next === '&') {
      push('&&');
      index += 2;
      continue;
    }
    if (char === '|') {
      push('|');
      index++;
      continue;
    }
    if (char === ';' || char === '\n') {
      push(char);
      index++;
      continue;
    }
    if (char === '&' && next !== '>' && !/[<>]/.test(previous)) {
      push('&');
      index++;
      continue;
    }
    current += char;
    index++;
  }
  push(null);
  return stages;
}

export type Token =
  | { word: string; redirect?: undefined; fd?: undefined; target?: undefined }
  | { redirect: string; fd: string; target: string | null; word?: undefined };

function tokenize(text: string): { tokens: Token[]; unbalanced: boolean } {
  const tokens: Token[] = [];
  let index = 0;
  let unbalanced = false;
  while (index < text.length) {
    const char = text[index] ?? '';
    if (/\s/.test(char)) {
      index++;
      continue;
    }
    const redirect = /^(?:(\d+)|(&))?(<<-?|>>&|>>|>&|&>>|&>|>|<)/.exec(text.slice(index));
    if (redirect) {
      index += redirect[0].length;
      let target: string | null = null;
      const rest = /^\s*(\S+)/.exec(text.slice(index));
      if (rest && !/^[|;&]/.test(rest[1] ?? '')) {
        target = rest[1] ?? null;
        index += rest[0].length;
      }
      tokens.push({
        redirect: redirect[3] ?? '<',
        fd: redirect[1] || (redirect[2] ? '&' : ''),
        target: target && unquote(target),
      });
      continue;
    }
    if (/[|;<>]/.test(char)) {
      index++;
      continue;
    }
    let value = '';
    while (index < text.length && !/[\s|;<>]/.test(text[index] ?? '')) {
      const current = text[index] ?? '';
      if (current === '\\') {
        value += text[index + 1] ?? '';
        index += 2;
        continue;
      }
      if (current === "'" || current === '"' || current === '`') {
        const quoted = readQuoted(text, index);
        value += quoted.value;
        unbalanced ||= Boolean(quoted.unbalanced);
        index = quoted.end;
        continue;
      }
      if (current === '$' && text[index + 1] === '(') {
        const sub = readSub(text, index + 1);
        value += `$(${sub.value})`;
        unbalanced ||= Boolean(sub.unbalanced);
        index = sub.end;
        continue;
      }
      value += current;
      index++;
    }
    tokens.push({ word: value });
  }
  return { tokens, unbalanced };
}

export type Stage = {
  program: string;
  args: string[];
  env: string[];
  wrappers: string[];
  redirects: Extract<Token, { redirect: string }>[];
  unbalanced: boolean;
};

export function parseStage(text: string): Stage {
  const { tokens, unbalanced } = tokenize(text);
  const words = tokens
    .filter((token): token is Extract<Token, { word: string }> => token.word !== undefined)
    .map((token) => token.word);
  const redirects = tokens.filter(
    (token): token is Extract<Token, { redirect: string }> => token.redirect !== undefined,
  );
  const env: string[] = [];
  let index = 0;
  while (index < words.length && assignment(words[index] ?? '')) {
    env.push(name(words[index] ?? ''));
    index++;
  }
  while (index < words.length) {
    const word = words[index] ?? '';
    if (word === 'sudo') {
      index++;
      while (index < words.length && (words[index] ?? '').startsWith('-')) {
        const flag = words[index] ?? '';
        const next = words[index + 1] ?? '';
        index +=
          NO_VALUE.has(flag) || flag.startsWith('--preserve-env=')
            ? 1
            : next && !next.startsWith('-')
              ? 2
              : 1;
      }
      continue;
    }
    if (word === 'env') {
      index++;
      while (
        index < words.length &&
        ((words[index] ?? '').startsWith('-') || assignment(words[index] ?? ''))
      ) {
        if (assignment(words[index] ?? '')) env.push(name(words[index] ?? ''));
        index++;
      }
      continue;
    }
    if (['command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'ionice'].includes(word)) {
      index++;
      while (
        index < words.length &&
        ((words[index] ?? '').startsWith('-') ||
          (word === 'nice' && /^\d+$/.test(words[index] ?? '')))
      )
        index++;
      continue;
    }
    break;
  }
  return {
    program: words[index] ?? '',
    args: words.slice(index + 1),
    env,
    wrappers: words.slice(0, index),
    redirects,
    unbalanced,
  };
}

export function heredocsIn(line: string): string[] {
  const found: string[] = [];
  let quote: string | null = null;
  for (let index = 0; index < line.length; index++) {
    const char = line[index] ?? '';
    if (quote) {
      if (char === '\\' && quote !== "'") index++;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '\\') {
      index++;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char !== '<' || line[index + 1] !== '<' || line[index + 2] === '<') continue;
    const match = /^-?\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))/.exec(
      line.slice(index + 2),
    );
    const delimiter = match?.[1] ?? match?.[2] ?? match?.[3];
    if (delimiter) found.push(delimiter);
  }
  return found;
}

export function hasSubstitution(text: string): boolean {
  let quote: string | null = null;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] ?? '';
    if (quote) {
      if (quote === "'") {
        if (char === "'") quote = null;
        continue;
      }
      if (char === '\\') {
        index++;
        continue;
      }
      if (char === quote) {
        quote = null;
        continue;
      }
      if (char === '$' && text[index + 1] === '(') return true;
      continue;
    }
    if (char === '\\') {
      index++;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (char === '$' && text[index + 1] === '(') return true;
  }
  return false;
}
