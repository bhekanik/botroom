import { reviewCommand } from './computer-review.ts';
import { secretRefs } from '../vault/index.ts';
import { MAX_RULE_HOSTS, literalHeader } from '../trust/index.ts';
import { exactHttpsHost } from '../../workers/protocol/computer-browse.ts';

const SECRET = 'BOTROOMSECRET';
const FLAGS = new Set(['s', 'S', 'f', 'i', 'I', 'G', 'v', 'g', 'N']);
const LONG_FLAGS = new Set([
  'silent',
  'show-error',
  'fail',
  'fail-with-body',
  'include',
  'head',
  'get',
  'verbose',
  'globoff',
  'no-buffer',
  'compressed',
  'http1.1',
  'http2',
  'no-progress-meter',
]);
const VALUES = new Set([
  'H',
  'X',
  'u',
  'A',
  'm',
  'header',
  'request',
  'user',
  'user-agent',
  'max-time',
  'connect-timeout',
  'range',
  'url',
  'noproxy',
]);

export type NetworkDestinations = {
  hosts: string[];
  methods: string[];
  paths: string[];
  hasQuery: boolean;
};

function literalCall(text: string) {
  let quote = null as string | null;
  for (const c of text) {
    if (quote === "'") {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '\\' || c === '$' || c === '`') return false;
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    else if (/[|;&<>(){}\[\]*?~#]/.test(c)) return false;
  }
  return quote === null;
}

function httpsUrl(word: string) {
  if (!/^https:\/\//i.test(word) || /[{}\[\]\s\\]/.test(word)) return null;
  const authority = /^https:\/\/([^/?#]+)/i.exec(word)?.[1];
  if (!authority || !exactHttpsHost(authority.toLowerCase())) return null;
  let url: URL;
  try {
    url = new URL(word);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !exactHttpsHost(url.hostname) ||
    url.hostname.includes(SECRET.toLowerCase())
  )
    return null;
  return url;
}

export function networkDestinations(command: unknown): NetworkDestinations | null {
  if (typeof command !== 'string' || /[\r\n\0]/.test(command)) return null;
  let refs: { index: number; length: number }[];
  try {
    refs = secretRefs(command);
  } catch {
    return null;
  }
  const text = refs.reduceRight(
    (s, r) => s.slice(0, r.index) + SECRET + s.slice(r.index + r.length),
    command,
  );
  if (!literalCall(text)) return null;
  const review = reviewCommand(text);
  if (!review.parsed || !review.plain || review.segments.length !== 1) return null;
  const words = review.segments[0]!.words;
  if (words[0] !== 'curl' || !(['-q', '--disable'] as (string | undefined)[]).includes(words[1]))
    return null;
  const urls: URL[] = [];
  let method = 'GET';
  let direct = false;
  const option = (name: string, value?: string) => {
    if (name === 'X' || name === 'request') {
      if (!(['GET', 'HEAD'] as (string | undefined)[]).includes(value)) return false;
      method = value as string;
    }
    if (name === 'I' || name === 'head') method = 'HEAD';
    if (name === 'noproxy') {
      if (value !== '*') return false;
      direct = true;
    }
    if ((name === 'H' || name === 'header') && !literalHeader(value as string)) return false;
    if (name === 'url') {
      const url = httpsUrl(value as string);
      if (!url) return false;
      urls.push(url);
    }
    return true;
  };
  for (let i = 2; i < words.length; i++) {
    const word = words[i]!;
    if (word.startsWith('--')) {
      const [name, inline] = word.slice(2).split(/=(.*)/s) as [string, string?];
      if (LONG_FLAGS.has(name) && inline === undefined) {
        option(name);
        continue;
      }
      if (!VALUES.has(name)) return null;
      const value = inline ?? words[++i];
      if (value === undefined || !option(name, value)) return null;
    } else if (word.startsWith('-')) {
      if (word === '-') return null;
      for (let c = 1; c < word.length; c++) {
        const name = word[c]!;
        if (FLAGS.has(name)) {
          option(name);
          continue;
        }
        if (!VALUES.has(name)) return null;
        const value = word.slice(c + 1) || words[++i];
        if (value === undefined || !option(name, value)) return null;
        break;
      }
    } else {
      const url = httpsUrl(word);
      if (!url) return null;
      urls.push(url);
    }
  }
  if (!urls.length || urls.length > MAX_RULE_HOSTS || !direct) return null;
  return {
    hosts: [...new Set(urls.map((url) => url.hostname))].sort(),
    methods: [method],
    paths: urls.map((url) => url.pathname),
    hasQuery: urls.some((url) => url.search !== ''),
  };
}
