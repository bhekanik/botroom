import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { platform } from 'node:os';
import type { Stats } from 'node:fs';

export type BotBinOptions = {
  personHome: string;
  ssh?: string | false | null;
  signedIn?: Record<string, string | false | null | undefined>;
  source?: NodeJS.ProcessEnv;
};

const BOT_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$/;

const ALLOWED = new Set([
  'LANG',
  'LANGUAGE',
  'TZ',
  'TMPDIR',
  'USER',
  'LOGNAME',
  'SHELL',
  'TERM',
  'COLORTERM',
  '__CF_USER_TEXT_ENCODING',
]);
const allowed: (key: string) => boolean = (key) => ALLOWED.has(key) || /^LC_[A-Z]+$/.test(key);

const XDG = { XDG_CONFIG_HOME: '.config', XDG_DATA_HOME: '.local/share', XDG_CACHE_HOME: '.cache' };
const SIGNED_IN_ENV = [
  ...Object.keys(XDG),
  'XDG_STATE_HOME',
  'XDG_RUNTIME_DIR',
  'DBUS_SESSION_BUS_ADDRESS',
];

const CLAUDE_LINKS = ['.claude', '.claude.json'];
const KEYCHAIN = 'Library/Keychains/login.keychain-db';

function ownedDirectory(path: string, { replace = false }: { replace?: boolean } = {}) {
  if (replace) {
    try {
      const stat = lstatSync(path);
      if (stat.isSymbolicLink() || !stat.isDirectory()) rmSync(path, { force: true });
    } catch {}
  }
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !stat.isDirectory())
    throw new Error('A bot home must be a real directory');
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid())
    throw new Error('A bot home must belong to the worker account');
  chmodSync(path, 0o700);
  return path;
}

function writeOwned(path: string, content: string, mode: number) {
  let current: string | null = null;
  try {
    if (!lstatSync(path).isSymbolicLink()) current = readFileSync(path, 'utf8');
    else unlinkSync(path);
  } catch {}
  if (current !== content) writeFileSync(path, content, { mode });
  chmodSync(path, mode);
}

function ownedLink(path: string, target: string) {
  let stat: Stats | null = null;
  try {
    stat = lstatSync(path);
  } catch {}
  if (stat?.isSymbolicLink() && readlinkSync(path) === target) return;
  if (stat) rmSync(path, { recursive: true, force: true });
  symlinkSync(target, path);
}

export function botHome(stateDir: string, botId: unknown, root = 'bot-homes') {
  if (typeof botId !== 'string' || !BOT_ID.test(botId))
    throw new Error('A bot job needs its bot id; no process started');
  const home = ownedDirectory(join(ownedDirectory(join(stateDir, root)), botId));
  for (const folder of ['.config', '.local', '.local/share', '.cache', '.ssh'])
    ownedDirectory(join(home, folder), { replace: true });
  const config = join(home, '.ssh', 'config');
  let stat: Stats | null = null;
  try {
    stat = lstatSync(config);
  } catch {}
  if (!stat?.isFile()) {
    if (stat) rmSync(config, { recursive: true, force: true });
    writeFileSync(config, '', { mode: 0o600 });
  }
  chmodSync(config, 0o600);
  return home;
}

export function claudeHome(stateDir: string, botId: unknown, personHome: string) {
  const home = botHome(stateDir, botId, 'bot-homes-claude');
  for (const name of CLAUDE_LINKS)
    if (existsSync(join(personHome, name))) ownedLink(join(home, name), join(personHome, name));
  if (platform() === 'darwin' && existsSync(join(personHome, KEYCHAIN))) {
    ownedDirectory(join(home, 'Library'), { replace: true });
    ownedDirectory(join(home, 'Library', 'Keychains'), { replace: true });
    ownedLink(join(home, KEYCHAIN), join(personHome, KEYCHAIN));
  }
  return home;
}

export function botEnvironment(
  home: string,
  path: string,
  source: NodeJS.ProcessEnv = process.env,
  extra: Record<string, string> = {},
): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(source).filter(([key, value]) => typeof value === 'string' && allowed(key)),
  );
  Object.assign(env, { HOME: home, PATH: path });
  for (const [key, folder] of Object.entries(XDG)) env[key] = join(home, folder);
  return { ...env, ...extra };
}

export function personalEnvironment(home: string, path: string, staging: string) {
  const env = botEnvironment(home, path, process.env, { BOTROOM_BOT_HOME: staging });
  for (const key of SIGNED_IN_ENV) {
    if (process.env[key] === undefined) delete env[key];
    else env[key] = process.env[key];
  }
  return env;
}

const quote: (value: unknown) => string = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

export function writeBotBin(
  stateDir: string,
  { personHome, ssh, signedIn = {}, source = process.env }: BotBinOptions,
) {
  const dir = ownedDirectory(join(stateDir, 'bot-bin'));
  const wanted = new Map<string, string>();
  if (ssh) {
    wanted.set(
      'ssh',
      [
        '#!/bin/sh',
        "# Written by the Botroom worker: ssh with the bot's own ~/.ssh, never the person's keys or agent.",
        `exec ${quote(ssh)} -F "$HOME/.ssh/config" -o IdentityAgent=none -o IdentitiesOnly=yes -o IdentityFile="$HOME/.ssh/id_ed25519" -o UserKnownHostsFile="$HOME/.ssh/known_hosts" "$@"`,
        '',
      ].join('\n'),
    );
  }
  for (const [name, binary] of Object.entries(signedIn)) {
    if (!BOT_ID.test(name) || !binary) continue;
    const restored = SIGNED_IN_ENV.map((key) =>
      typeof source[key] === 'string'
        ? `${key}=${quote(source[key])}; export ${key}`
        : `unset ${key}`,
    );
    wanted.set(
      name,
      [
        '#!/bin/sh',
        `# Written by the Botroom worker: ${name} runs as the person, with their own home and sign-in.`,
        `HOME=${quote(personHome)}; export HOME`,
        ...restored,
        `PATH=\${PATH#${quote(`${dir}:`)}}; export PATH`,
        `exec ${quote(binary)} "$@"`,
        '',
      ].join('\n'),
    );
  }
  for (const name of readdirSync(dir))
    if (!wanted.has(name)) rmSync(join(dir, name), { force: true });
  for (const [name, content] of wanted) writeOwned(join(dir, name), content, 0o700);
  return dir;
}
