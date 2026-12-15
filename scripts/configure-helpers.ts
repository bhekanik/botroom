import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export type InstallMode = 'https' | 'tailscale' | 'local';

export type ConfigureOptions = {
  envFile: string;
  mode: InstallMode | null;
  domain: string;
  email: string;
  port: number;
  botComputers: boolean | null;
  forceEnv: boolean;
  skipDnsCheck: boolean;
  writeOnly: boolean;
  help: boolean;
};

export type ResolvedInstallConfig = {
  mode: InstallMode;
  domain: string;
  email: string;
  port: number;
  botComputers: boolean;
  forceEnv: boolean;
};

export type TailscaleStatusSummary = {
  state: string;
  dns: string;
  login: string;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const IPV4_PATTERN = /^\d{1,3}(\.\d{1,3}){3}$/;

export function normalizeDomain(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

export function isValidDomain(domain: string): boolean {
  return DOMAIN_PATTERN.test(domain);
}

export function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim().toLowerCase());
}

export function dnsRecordName(domain: string): string {
  const dots = domain.split('.').length - 1;
  return dots >= 2 ? (domain.split('.')[0] ?? '@') : '@';
}

export function extractTailscaleStatus(rawJson: string): TailscaleStatusSummary {
  const parsed = JSON.parse(rawJson) as {
    BackendState?: unknown;
    Self?: { DNSName?: unknown; UserID?: unknown };
    User?: Record<string, { LoginName?: unknown }>;
  };
  const state = typeof parsed.BackendState === 'string' ? parsed.BackendState : '';
  const dns =
    typeof parsed.Self?.DNSName === 'string' ? parsed.Self.DNSName.replace(/\.$/, '') : '';
  const uid = parsed.Self?.UserID != null ? String(parsed.Self.UserID) : '';
  const rawLogin = uid && parsed.User?.[uid]?.LoginName;
  const login = typeof rawLogin === 'string' ? rawLogin.trim().toLowerCase() : '';
  return { state, dns, login };
}

export function renderInstallEnv(config: ResolvedInstallConfig): string {
  return [
    `BOTROOM_INSTALL_MODE=${config.mode}`,
    `BOTROOM_INSTALL_DOMAIN=${config.domain}`,
    `BOTROOM_INSTALL_EMAIL=${config.email}`,
    `BOTROOM_INSTALL_PORT=${config.port}`,
    `BOTROOM_INSTALL_BOT_COMPUTERS=${config.botComputers ? 1 : 0}`,
    `BOTROOM_INSTALL_FORCE_ENV=${config.forceEnv ? 1 : 0}`,
    '',
  ].join('\n');
}

export function parseConfigureArgs(argv: readonly string[], rootDir: string): ConfigureOptions {
  let envFile = join(rootDir, 'install.env');
  let mode: InstallMode | null = null;
  let domain = '';
  let email = '';
  let port = 4310;
  let botComputers: boolean | null = null;
  let forceEnv = false;
  let skipDnsCheck = false;
  let writeOnly = false;
  let help = false;

  const take = (flag: string, index: number): string => {
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`${flag} needs a value.`);
    return value;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '-h' || arg === '--help') {
      help = true;
    } else if (arg === '--env-file') {
      envFile = resolve(take(arg, i));
      i += 1;
    } else if (arg === '--domain') {
      if (!mode) mode = 'https';
      domain = normalizeDomain(take(arg, i));
      i += 1;
    } else if (arg === '--tailscale') {
      mode = 'tailscale';
    } else if (arg === '--local') {
      mode = 'local';
    } else if (arg === '--email') {
      email = take(arg, i).trim().toLowerCase();
      i += 1;
    } else if (arg === '--port') {
      const parsed = Number(take(arg, i));
      i += 1;
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
        throw new Error('--port must be between 1 and 65535.');
      }
      port = parsed;
    } else if (arg === '--no-bot-computers') {
      botComputers = false;
    } else if (arg === '--with-bot-computers') {
      botComputers = true;
    } else if (arg === '--skip-dns-check') {
      skipDnsCheck = true;
    } else if (arg === '--force-env') {
      forceEnv = true;
    } else if (arg === '--write-only') {
      writeOnly = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    envFile,
    mode,
    domain,
    email,
    port,
    botComputers,
    forceEnv,
    skipDnsCheck,
    writeOnly,
    help,
  };
}

export function commandExists(name: string): boolean {
  const result = spawnSync('sh', ['-c', 'command -v "$1" >/dev/null 2>&1', '_', name], {
    stdio: 'ignore',
  });
  return result.status === 0;
}

export function detectPkgManager(): 'apt-get' | 'dnf' | 'pacman' {
  if (commandExists('apt-get')) return 'apt-get';
  if (commandExists('dnf')) return 'dnf';
  if (commandExists('pacman')) return 'pacman';
  throw new Error(
    'This installer supports Ubuntu/Debian (apt-get), Fedora/RHEL (dnf), and Arch Linux (pacman).',
  );
}

export type BotComputersPreflight = {
  ready: boolean;
  reasons: string[];
};

export function preflightBotComputers({
  cgroupControllersPath = '/sys/fs/cgroup/cgroup.controllers',
  resolvConfPath = '/etc/resolv.conf',
}: {
  cgroupControllersPath?: string;
  resolvConfPath?: string;
} = {}): BotComputersPreflight {
  const reasons: string[] = [];
  if (!existsSync(cgroupControllersPath)) {
    reasons.push('cgroup v2 is not mounted (/sys/fs/cgroup/cgroup.controllers missing)');
  }
  let hasNameserver = false;
  if (existsSync(resolvConfPath)) {
    try {
      const text = readFileSync(resolvConfPath, 'utf8');
      hasNameserver = /^\s*nameserver\s+\S+/m.test(text);
    } catch {
      hasNameserver = false;
    }
  }
  if (!hasNameserver) {
    reasons.push('no nameserver entry found in /etc/resolv.conf');
  }
  return { ready: reasons.length === 0, reasons };
}

export function detectPublicIp(): string {
  if (commandExists('curl')) {
    const res = spawnSync('curl', ['-4fsS', '--max-time', '5', 'https://api.ipify.org'], {
      encoding: 'utf8',
    });
    const candidate = res.stdout.trim();
    if (res.status === 0 && IPV4_PATTERN.test(candidate)) return candidate;
  }
  const route = spawnSync('ip', ['-4', 'route', 'get', '1.1.1.1'], { encoding: 'utf8' });
  const match = /\bsrc\s+(\d+\.\d+\.\d+\.\d+)\b/.exec(route.stdout);
  return match?.[1] ?? '';
}

export function resolveIpv4Addresses(domain: string): string[] {
  const res = spawnSync('getent', ['ahostsv4', domain], { encoding: 'utf8' });
  if (res.status !== 0) return [];
  const unique = new Set<string>();
  for (const line of res.stdout.split('\n')) {
    const ip = line.trim().split(/\s+/)[0];
    if (ip && IPV4_PATTERN.test(ip)) unique.add(ip);
  }
  return [...unique];
}

export function writeInstallEnvFile(envFile: string, content: string): void {
  const dir = dirname(envFile);
  mkdirSync(dir, { recursive: true });
  const tmpFile = join(dir, `.install.env.${process.pid}.tmp`);
  writeFileSync(tmpFile, content, { mode: 0o600 });
  chmodSync(tmpFile, 0o600);
  renameSync(tmpFile, envFile);
  chmodSync(envFile, 0o600);
  const sudoUser = process.env.SUDO_USER;
  if (sudoUser && sudoUser !== 'root') {
    spawnSync('chown', [`${sudoUser}:`, envFile], { stdio: 'ignore' });
  }
}

export function runShellChecked(command: string, env: NodeJS.ProcessEnv = process.env): void {
  const result = spawnSync('bash', ['-ec', command], { stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Command failed with exit code ${result.status}.`);
}

export function readTailscaleStatus(): TailscaleStatusSummary | null {
  const res = spawnSync('tailscale', ['status', '--json'], { encoding: 'utf8' });
  if (res.status !== 0 || !res.stdout.trim()) return null;
  try {
    return extractTailscaleStatus(res.stdout);
  } catch {
    return null;
  }
}
