import { reviewCommand } from './computer-review.ts';
import { secretRefs } from '../vault/index.ts';
import type { SecretRef } from '../vault/index.ts';
import { directJsonWrite, networkDestinations } from './curl-destinations.ts';

type SecretUses = { hosts?: string[]; commands?: string[] };
export type SecretUseReview = {
  refs: SecretRef[];
  decision: 'allow' | 'ask' | 'deny';
  reasons: string[];
  declaredDirectRead?: boolean;
};
type SecretScopeCheck = {
  check(
    command: string,
    scope: { account: unknown; botId: unknown },
  ): { rows: Iterable<[string, { uses: string }]> };
};

const NETWORK = new Set([
  'curl',
  'wget',
  'http',
  'https',
  'xh',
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
  'lftp',
  'openssl',
  'nslookup',
  'dig',
  'host',
  'ping',
  'mail',
  'mailx',
  'sendmail',
  'mutt',
  'msmtp',
  'swaks',
  'git',
  'gh',
  'glab',
  'aws',
  'gcloud',
  'az',
  'npm',
  'pnpm',
  'yarn',
  'bun',
  'pip',
  'pip3',
  'docker',
  'podman',
  'kubectl',
  'helm',
  'psql',
  'mysql',
  'mongosh',
  'redis-cli',
  'terraform',
  'ansible',
  'ansible-playbook',
  'fly',
  'flyctl',
  'vercel',
  'netlify',
  'heroku',
  'wrangler',
  'stripe',
  'sftp',
  'tailscale',
]);
const INERT = new Set(['echo', 'printf', 'true', 'test', '[', ':']);
const FILE_EXTENSIONS = new Set([
  'txt',
  'json',
  'md',
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'jsx',
  'py',
  'sh',
  'log',
  'csv',
  'yml',
  'yaml',
  'conf',
  'cfg',
  'ini',
  'env',
  'pem',
  'key',
  'crt',
  'cer',
  'html',
  'css',
  'xml',
  'sql',
  'db',
  'sqlite',
  'tar',
  'gz',
  'tgz',
  'zip',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'pdf',
  'lock',
  'toml',
  'rb',
  'go',
  'rs',
  'java',
  'c',
  'h',
  'cpp',
  'bak',
  'tmp',
  'out',
  'pid',
  'sock',
  'plist',
]);
const PLACEHOLDER = '__SECRET__';

const DEST_LONG = new Set([
  'proxy',
  'preproxy',
  'noproxy',
  'socks4',
  'socks4a',
  'socks5',
  'socks5-hostname',
  'connect-to',
  'resolve',
  'config',
  'config-env',
  'execute',
  'unix-socket',
  'abstract-unix-socket',
  'doh-url',
  'dns-servers',
  'haproxy-protocol',
  'haproxy-clientip',
  'interface',
  'ssh-command',
  'proxy-header',
]);
const DEST_SHORT: Record<string, string> = {
  curl: 'xK',
  http: '',
  https: '',
  xh: '',
  wget: 'e',
  git: 'c',
  gh: 'c',
  glab: 'c',
  ssh: 'oJFeSLRDW',
  scp: 'oJFeSLRDW',
  sftp: 'oJFeSLRDW',
  rsync: 'oJFeSLRDW',
  sshpass: 'oJFeSLRDW',
  nc: 'xX',
  ncat: 'xX',
  netcat: 'xX',
  socat: '',
};
const PROXY_ENV = /^(?:[a-z]*_proxy|git_[a-z_]+|curl_[a-z_]+|wgetrc|ssh_[a-z_]+)=/i;
const HTTP_CLIENTS = new Set(['curl', 'wget', 'http', 'https', 'xh']);
const VALUE_SHORT: Record<string, string> = {
  curl: 'XHduoAebcFmwTrzyYEDxKCPQ',
  wget: 'OoatTwePUIl',
  http: '',
  https: '',
  xh: '',
};
const VALUE_LONG = new Set([
  'request',
  'header',
  'data',
  'data-raw',
  'data-binary',
  'data-urlencode',
  'data-ascii',
  'json',
  'user',
  'output',
  'user-agent',
  'referer',
  'cookie',
  'cookie-jar',
  'form',
  'max-time',
  'write-out',
  'upload-file',
  'range',
  'cert',
  'key',
  'cacert',
  'retry',
  'connect-timeout',
  'oauth2-bearer',
  'output-document',
  'post-data',
  'post-file',
  'tries',
  'timeout',
  'password',
  'http-user',
  'http-password',
  'limit-rate',
  'url',
  'retry-delay',
  'max-redirs',
]);

function destinationProblem(program: string, words: string[], directRequest: boolean) {
  const at = words.findIndex((w) => w === program || w.endsWith(`/${program}`));
  const args = words.slice(at + 1);
  if (words.some((w) => PROXY_ENV.test(w))) return 'sets a proxy or tool-configuration variable';
  const short = DEST_SHORT[program] ?? '';
  const valueShort = VALUE_SHORT[program] ?? '';
  const client = HTTP_CLIENTS.has(program);
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    if (word === '--') {
      if (
        client &&
        args
          .slice(i + 1)
          .some((w) => !w.includes('://') && !hostsIn(w).length && !w.includes(PLACEHOLDER))
      )
        return 'names a destination Botroom can’t read';
      break;
    }
    if (word.startsWith('--')) {
      const name = word.slice(2).split('=')[0]!;
      if (
        directRequest &&
        program === 'curl' &&
        name === 'noproxy' &&
        (word === '--noproxy=*' || (word === '--noproxy' && args[i + 1] === '*'))
      ) {
        if (word === '--noproxy') i++;
        continue;
      }
      if (DEST_LONG.has(name) || name.startsWith('proxy-') || name.startsWith('socks'))
        return `uses --${name}, which changes where the request goes`;
      if (client && VALUE_LONG.has(name) && !word.includes('=')) i++;
      continue;
    }
    if (word.startsWith('-') && word.length > 1) {
      for (let c = 1; c < word.length; c++) {
        if (short.includes(word[c]!))
          return `uses -${word[c]}, which changes where the request goes`;
        if (valueShort.includes(word[c]!)) {
          if (c === word.length - 1) i++;
          break;
        }
      }
      continue;
    }
    const httpie = program !== 'curl' && program !== 'wget';
    const item = httpie && /[=:]/.test(word) && !/^\[?[0-9a-f]*:[0-9a-f]*:/i.test(word);
    if (
      client &&
      !word.includes('://') &&
      !word.includes(PLACEHOLDER) &&
      !hostsIn(word).length &&
      !item &&
      !(httpie && /^[A-Z]+$/.test(word))
    )
      return `names “${word.slice(0, 40)}”, a destination Botroom can’t attribute to a declared host`;
  }
  return null;
}

export function hostsIn(text: string) {
  const hosts = new Set<string>();
  let rest = text.replace(
    /[a-z][a-z0-9+.-]*:\/\/(?:[^\s/@'"]*@)?(\[[0-9a-f:]+\]|[^\s/:?#'"]+)[^\s'"]*/gi,
    (_m: string, host: string) => {
      hosts.add(host.toLowerCase());
      return ' ';
    },
  );
  rest = rest.replace(/[\w.+-]+@([a-z0-9][a-z0-9.-]*)/gi, (_m: string, host: string) => {
    hosts.add(host.toLowerCase());
    return ' ';
  });
  for (const m of rest.matchAll(/(?<![\w.-])(\d{1,3}(?:\.\d{1,3}){3})(?![\w-])/g)) hosts.add(m[1]!);
  for (const m of rest.matchAll(/(?<![\w.-])((?:[a-z0-9][a-z0-9-]*\.)+([a-z]{2,24}))(?![\w-])/gi))
    if (!FILE_EXTENSIONS.has(m[2]!.toLowerCase())) hosts.add(m[1]!.toLowerCase());
  if (/(?<![\w.-])localhost(?![\w.-])/i.test(rest)) hosts.add('localhost');
  return [...hosts];
}
export const declares = (declared: readonly string[], host: string) =>
  declared.some(
    (d) =>
      d === host || (d.startsWith('*.') && host.endsWith(d.slice(1)) && host.length > d.length - 1),
  );

function hasExpansion(text: string) {
  let single = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && !single) {
      i++;
      continue;
    }
    if (c === "'") single = !single;
    else if (!single && (c === '$' || c === '`')) return true;
  }
  return false;
}

function hasFileWrite(text: string) {
  let quote = null as string | null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && quote !== "'") {
      i++;
      continue;
    }
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    else if (c === '>') return true;
  }
  return false;
}

const strip = (command: string, refs: SecretRef[]) =>
  refs.reduceRight(
    (text, r) => text.slice(0, r.index) + PLACEHOLDER + text.slice(r.index + r.length),
    command,
  );

export function secretUseHosts(command: string) {
  return hostsIn(strip(command, secretRefs(command)));
}

export function reviewSecretUse(command: string, uses: Map<string, SecretUses>): SecretUseReview {
  const refs = secretRefs(command);
  if (!refs.length) return { refs, decision: 'allow', reasons: [], declaredDirectRead: false };
  const names = [...new Set(refs.map((r) => r.name))];
  const declaredHosts = [...new Set(names.flatMap((n) => uses.get(n)?.hosts ?? []))];
  const programsFor = names.map((n) => new Set(uses.get(n)?.commands ?? []));
  const stripped = strip(command, refs);
  const reasons: string[] = [];
  const ask = (text: string) => {
    if (!reasons.includes(text)) reasons.push(text);
  };
  const label = names.map((n) => `“${n}”`).join(', ');

  const read = networkDestinations(command);
  const write = directJsonWrite(command);
  const directRequest =
    read !== null ||
    (write !== null &&
      names.every((name) =>
        write.hosts.every((host) => declares(uses.get(name)?.hosts ?? [], host)),
      ));
  const review = reviewCommand(stripped);
  const inlineInterpreter = review.segments.some(
    (segment) =>
      segment.programs.some((p) =>
        /^(?:python[\d.]*|node|ruby|perl|php|osascript|awk|gawk|mawk|nawk)$/.test(p),
      ) && segment.words.some((w) => /^-[a-zA-Z]*[ce][a-zA-Z]*$|^--eval$/.test(w)),
  );
  if (
    !review.parsed ||
    inlineInterpreter ||
    review.reasons.some((r) => ['opaque', 'unparsed'].includes(r.category))
  )
    ask(`Botroom can’t read where this command sends ${label}.`);
  if (hasExpansion(stripped))
    ask(`It uses a variable or substitution, which could hide where ${label} goes.`);
  if (hasFileWrite(stripped) || stripped.split(/[\s|;&]+/).includes('tee'))
    ask(
      `It writes output to a file, where ${label} could be kept and sent later without a reference to review.`,
    );
  const undeclared = hostsIn(stripped).filter((h) => !declares(declaredHosts, h));
  if (undeclared.length)
    ask(
      `It sends to ${undeclared.slice(0, 3).join(', ')}, which ${names.length > 1 ? 'those secrets don’t' : `“${names[0]}” doesn’t`} declare.`,
    );

  for (const segment of review.segments) {
    const program = segment.programs.at(-1);
    if (!program || INERT.has(program)) continue;
    const moved = NETWORK.has(program)
      ? destinationProblem(program, segment.words, directRequest)
      : null;
    if (moved) {
      ask(`${program} ${moved}.`);
      continue;
    }
    if (programsFor.every((set) => set.has(program))) continue;
    if (NETWORK.has(program)) {
      const segmentHosts = hostsIn(segment.text);
      if (!segmentHosts.length || segmentHosts.some((h) => !declares(declaredHosts, h)))
        ask(`${program} reaches the network and ${label} doesn’t declare where it may go.`);
    } else
      ask(
        `${program} isn’t a program ${label} is declared for, and it runs in the same command as ${label}.`,
      );
  }
  const declaredDirectRead =
    !reasons.length &&
    !!read &&
    read.hosts.length > 0 &&
    names.every((name) => read.hosts.every((host) => declares(uses.get(name)?.hosts ?? [], host)));
  return { refs, decision: reasons.length ? 'ask' : 'allow', reasons, declaredDirectRead };
}

export function reviewJobSecrets(
  vault: SecretScopeCheck,
  command: string,
  { account, botId }: { account: unknown; botId: unknown },
): SecretUseReview {
  let refs: SecretRef[];
  try {
    refs = secretRefs(command);
  } catch (error) {
    return {
      refs: [],
      decision: 'deny',
      reasons: [(error as Error).message],
      declaredDirectRead: false,
    };
  }
  if (!refs.length) return { refs, decision: 'allow', reasons: [], declaredDirectRead: false };
  let rows: Iterable<[string, { uses: string }]>;
  try {
    ({ rows } = vault.check(command, { account, botId }));
  } catch (error) {
    return {
      refs,
      decision: 'deny',
      reasons: [(error as Error).message],
      declaredDirectRead: false,
    };
  }
  return reviewSecretUse(
    command,
    new Map<string, SecretUses>(
      [...rows].map(([name, row]) => [name, JSON.parse(row.uses) as SecretUses]),
    ),
  );
}
