import { posix } from 'node:path';
import type { Word } from './shell-lexer.ts';

export const CATEGORIES = Object.freeze({
  delete: 'Deletes or moves files outside a temporary folder',
  message: 'Sends a message or changes data in a messaging app',
  payment: 'Makes a purchase or payment',
  credentials: 'Reads or changes passwords, keys or other credentials',
  system: 'Changes system settings or startup files',
  admin: 'Runs as administrator',
  install: 'Installs, updates or removes software',
  network: 'Sends or changes data on a network service',
  opaque: 'Runs code Botroom can’t read before it runs',
  unparsed: 'Botroom couldn’t read this command with confidence',
});
export type ReviewCategory = keyof typeof CATEGORIES;
export type ReviewReason = { category: ReviewCategory; text: string };
export type UnreadableNote = { category: 'unreadable'; text: string };
type PathWord = { text: string; dynamic?: boolean; tmpdir?: boolean };
export type Maybe = string | null | undefined;
const CANT_READ = 'Botroom can’t read exactly what this runs';
export const cantRead = (detail: string): UnreadableNote => ({
  category: 'unreadable',
  text: `${CANT_READ}: ${detail}`,
});

const TEMP_PREFIXES = [
  '/tmp/',
  '/private/tmp/',
  '/var/tmp/',
  '/private/var/tmp/',
  '/var/folders/',
  '/private/var/folders/',
];
const SYSTEM_PREFIXES = [
  '/etc/',
  '/private/etc/',
  '/Library/',
  '/System/',
  '/bin/',
  '/sbin/',
  '/usr/bin/',
  '/usr/sbin/',
  '/usr/lib/',
  '/usr/libexec/',
  '/usr/share/',
  '/Applications/',
  '~/Library/LaunchAgents/',
  '~/Library/Preferences/',
  '~/Library/LaunchDaemons/',
];
const STARTUP_FILES = [
  '~/.zshrc',
  '~/.zprofile',
  '~/.zshenv',
  '~/.zlogin',
  '~/.bashrc',
  '~/.bash_profile',
  '~/.profile',
  '~/.config/fish/config.fish',
];
const CREDENTIAL_PATTERNS = [
  /(^|\/)\.ssh(\/|$)/,
  /(^|\/)\.aws\//,
  /(^|\/)\.gnupg(\/|$)/,
  /(^|\/)\.netrc$/,
  /(^|\/)\.npmrc$/,
  /(^|\/)\.pypirc$/,
  /(^|\/)\.docker\/config\.json$/,
  /Library\/Keychains/,
  /(^|\/)\.config\/gh\/hosts\.yml$/,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/,
  /(^|\/)\.kube\/config$/,
  /(^|\/)\.env(\.[\w.-]+)?$/,
  /(^|\/)\.config\/op(\/|$)/,
  /(^|\/)\.password-store(\/|$)/,
  /(^|\/)credentials(\.json)?$/,
];

export const INTERPRETERS = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'ksh',
  'fish',
  'python',
  'python3',
  'python2',
  'node',
  'deno',
  'bun',
  'ruby',
  'perl',
  'php',
  'lua',
  'osascript',
  'pwsh',
  'tclsh',
  'Rscript',
]);
export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
export const WRAPPERS: Record<string, string> = {
  env: 'env',
  nohup: 'plain',
  time: 'plain',
  command: 'plain',
  builtin: 'plain',
  exec: 'plain',
  nice: 'nice',
  timeout: 'timeout',
  caffeinate: 'flags',
  stdbuf: 'flags',
  watch: 'watch',
  xargs: 'xargs',
  arch: 'flags',
  gtimeout: 'timeout',
};
export const ADMIN = new Set(['sudo', 'su', 'doas', 'pkexec', 'runas']);
export const RUNNERS = new Set([...Object.keys(WRAPPERS), ...ADMIN, 'find', 'xargs']);

export const reason = (category: ReviewCategory, detail?: string): ReviewReason => ({
  category,
  text: detail ? `${CATEGORIES[category]}: ${detail}` : CATEGORIES[category],
});
export const flag = (word: Word) => word.text.startsWith('-') && word.text !== '-';
export const positional = (words: Word[]) => {
  const out: Word[] = [];
  let options = true;
  for (const word of words) {
    if (options && word.text === '--') {
      options = false;
      continue;
    }
    if (options && flag(word)) continue;
    out.push(word);
  }
  return out;
};
export const firstVerb = (words: Word[]) => positional(words)[0]?.text ?? '';

export function normalized(text: string, cwd: string | null | undefined): string | null {
  if (!text) return null;
  if (text.startsWith('$TMPDIR')) return `/tmp/${text.slice('$TMPDIR'.length).replace(/^\/+/, '')}`;
  if (text === '~' || text.startsWith('~/')) return posix.normalize(text);
  if (text.startsWith('/')) return posix.normalize(text);
  if (text.startsWith('~')) return null;
  if (!cwd) return posix.normalize(`~/${text}`);
  return posix.normalize(`${cwd.replace(/\/+$/, '')}/${text}`);
}
export function isTempPath(word: PathWord, cwd?: string | null) {
  if (word.dynamic && !word.tmpdir) return false;
  const path = normalized(word.text, cwd);
  return (
    !!path &&
    TEMP_PREFIXES.some(
      (prefix) =>
        path.startsWith(prefix) &&
        path.length > prefix.length &&
        !path.slice(prefix.length).split('/').includes('..'),
    )
  );
}
export const systemPath = (path: string | null) =>
  !!path &&
  (SYSTEM_PREFIXES.some((prefix) => path.startsWith(prefix) || `${path}/` === prefix) ||
    STARTUP_FILES.includes(path));
export const credentialPath = (text: string) =>
  CREDENTIAL_PATTERNS.some((pattern) => pattern.test(text));
