import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type SetupModeChoice = 'local' | 'https' | 'tailscale';
export type BotComputersChoice = 'worker' | 'e2b' | 'off';

export type SetupOptions = {
  port: number;
  publicOrigin: string | null;
  mode: SetupModeChoice;
  owner: string | null;
  botComputers: BotComputersChoice;
  e2bKey: string | null;
  budgetMinutes: number;
  forceEnv: boolean;
  reinstall: boolean;
  skipInstall: boolean;
  skipBuild: boolean;
  quiet: boolean;
  help: boolean;
};

export type RenderedEnv = {
  content: string;
  origin: string;
  mode: SetupModeChoice;
  setupToken: string | null;
};

const USAGE = [
  'Usage: npm run setup -- [options]',
  '',
  'Options:',
  '  --port <port>                    Local port (default: 4310)',
  '  --public-origin <https://...>    Public HTTPS origin behind your proxy',
  '  --mode <local|https|tailscale>   Connection mode (default: local, or https with --public-origin)',
  '  --owner <email>                  Workspace owner email (required with --public-origin)',
  '  --bot-computers <worker|e2b|off> Bot computer mode (default: worker, or e2b with --e2b-key)',
  '  --e2b-key <key>                  E2B API key (selects --bot-computers e2b)',
  '  --budget-minutes <minutes>       Bot computer budget in minutes (default: 600 for worker, 60 for e2b)',
  '  --force-env                      Overwrite an existing .env file',
  '  --reinstall                      Re-run npm ci even when node_modules already exists',
  '  --skip-install                   Skip npm ci in root and web/',
  '  --skip-build                     Skip building web/',
  '  --quiet                          Suppress end-of-setup start instructions',
  '  -h, --help                       Show this help',
].join('\n');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseSetupArgs(argv: readonly string[]): SetupOptions {
  let port = 4310;
  let publicOrigin: string | null = null;
  let explicitMode: SetupModeChoice | null = null;
  let owner: string | null = null;
  let explicitBotComputers: BotComputersChoice | null = null;
  let e2bKey: string | null = null;
  let explicitBudget: number | null = null;
  let forceEnv = false;
  let reinstall = false;
  let skipInstall = false;
  let skipBuild = false;
  let quiet = false;
  let help = false;

  const take = (flag: string, index: number): string => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} requires a value.`);
    return value;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '-h' || arg === '--help') {
      help = true;
    } else if (arg === '--force-env') {
      forceEnv = true;
    } else if (arg === '--reinstall') {
      reinstall = true;
    } else if (arg === '--skip-install') {
      skipInstall = true;
    } else if (arg === '--skip-build') {
      skipBuild = true;
    } else if (arg === '--quiet') {
      quiet = true;
    } else if (arg === '--port') {
      const parsed = Number(take(arg, i));
      i += 1;
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535)
        throw new Error('--port must be an integer between 1 and 65535.');
      port = parsed;
    } else if (arg === '--public-origin') {
      const raw = take(arg, i).trim();
      i += 1;
      let parsed: URL;
      try {
        parsed = new URL(raw);
      } catch {
        throw new Error('--public-origin must be a valid https:// origin.');
      }
      if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash)
        throw new Error('--public-origin must be an https:// origin with no path or query.');
      publicOrigin = parsed.origin;
    } else if (arg === '--mode') {
      const raw = take(arg, i);
      i += 1;
      if (raw !== 'local' && raw !== 'https' && raw !== 'tailscale')
        throw new Error('--mode must be local, https, or tailscale.');
      explicitMode = raw;
    } else if (arg === '--owner') {
      const raw = take(arg, i).trim().toLowerCase();
      i += 1;
      if (!EMAIL_PATTERN.test(raw)) throw new Error('--owner must be a valid email address.');
      owner = raw;
    } else if (arg === '--bot-computers') {
      const raw = take(arg, i);
      i += 1;
      if (raw !== 'worker' && raw !== 'e2b' && raw !== 'off')
        throw new Error('--bot-computers must be worker, e2b, or off.');
      explicitBotComputers = raw;
    } else if (arg === '--e2b-key') {
      const raw = take(arg, i).trim();
      i += 1;
      if (!raw || /[\r\n]/.test(raw)) throw new Error('--e2b-key must be a single-line API key.');
      e2bKey = raw;
    } else if (arg === '--budget-minutes') {
      const parsed = Number(take(arg, i));
      i += 1;
      if (!Number.isInteger(parsed) || parsed < 0)
        throw new Error('--budget-minutes must be a non-negative integer.');
      explicitBudget = parsed;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  const mode: SetupModeChoice = explicitMode ?? (publicOrigin ? 'https' : 'local');
  if (mode === 'local' && publicOrigin)
    throw new Error('--mode local cannot be combined with --public-origin.');
  if (mode !== 'local' && !publicOrigin)
    throw new Error(`--mode ${mode} requires --public-origin https://...`);
  if (mode !== 'local' && !owner)
    throw new Error(`--mode ${mode} requires --owner you@example.com.`);

  const botComputers: BotComputersChoice = explicitBotComputers ?? (e2bKey ? 'e2b' : 'worker');
  if (botComputers === 'e2b' && !e2bKey)
    throw new Error('--bot-computers e2b requires --e2b-key <key>.');
  const budgetMinutes =
    explicitBudget ?? (botComputers === 'off' ? 0 : botComputers === 'e2b' ? 60 : 600);

  return {
    port,
    publicOrigin,
    mode,
    owner,
    botComputers,
    e2bKey,
    budgetMinutes,
    forceEnv,
    reinstall,
    skipInstall,
    skipBuild,
    quiet,
    help,
  };
}

export function renderEnvFile(
  options: SetupOptions,
  secretHex: () => string = () => randomBytes(32).toString('hex'),
): RenderedEnv {
  const lines: string[] = ['HOST=127.0.0.1', `PORT=${options.port}`, 'DATA_DIR=./data'];
  let setupToken: string | null = null;
  let origin = `http://localhost:${options.port}`;

  if (options.mode !== 'local' && options.publicOrigin && options.owner) {
    origin = options.publicOrigin;
    lines.push(
      '',
      `BOTROOM_PUBLIC_ORIGIN=${options.publicOrigin}`,
      `BOTROOM_CONNECTION_MODE=${options.mode}`,
      `BOTROOM_SETUP_MODE=${options.mode === 'https' ? 'token' : 'tailscale'}`,
      `BOTROOM_OWNER_LOGIN=${options.owner}`,
      `BETTER_AUTH_SECRET=${secretHex()}`,
    );
    if (options.mode === 'https') {
      setupToken = secretHex();
      lines.push(`BOTROOM_SETUP_TOKEN=${setupToken}`);
    }
  } else if (options.owner) {
    lines.push(`BOTROOM_OWNER_LOGIN=${options.owner}`);
  }

  if (options.botComputers === 'worker') {
    lines.push(
      '',
      'BOTROOM_CLOUD_ENABLED=true',
      'BOTROOM_CLOUD_PROVIDER=worker',
      `BOTROOM_CLOUD_BUDGET_MINUTES=${options.budgetMinutes}`,
    );
  } else if (options.botComputers === 'e2b' && options.e2bKey) {
    lines.push(
      '',
      'BOTROOM_CLOUD_ENABLED=true',
      'BOTROOM_CLOUD_PROVIDER=e2b',
      `BOTROOM_CLOUD_BUDGET_MINUTES=${options.budgetMinutes}`,
      `E2B_API_KEY=${options.e2bKey}`,
    );
  } else {
    lines.push('', 'BOTROOM_CLOUD_ENABLED=false');
  }

  return {
    content: `${lines.join('\n')}\n`,
    origin,
    mode: options.mode,
    setupToken,
  };
}

function runCommand(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(' ')} exited with status ${result.status}.`);
}

function checkNodeVersion() {
  const major = Number(process.versions.node.split('.')[0]);
  if (!Number.isInteger(major) || major < 24) {
    throw new Error(
      `Node.js 24 or newer is required (found ${process.versions.node}). Install Node.js 24 from https://nodejs.org/en/download.`,
    );
  }
}

export function runSetup(argv: readonly string[], rootDir: string) {
  const options = parseSetupArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return;
  }
  checkNodeVersion();
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const webDir = join(rootDir, 'web');

  if (!options.skipInstall) {
    if (options.reinstall || !existsSync(join(rootDir, 'node_modules'))) {
      console.log('1. Installing server dependencies...');
      runCommand(npmBin, ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], rootDir);
    } else {
      console.log('1. Server dependencies already installed (pass --reinstall to refresh).');
    }
    if (options.reinstall || !existsSync(join(webDir, 'node_modules'))) {
      console.log('2. Installing web interface dependencies...');
      runCommand(npmBin, ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], webDir);
    } else {
      console.log('2. Web interface dependencies already installed.');
    }
    console.log('Installing the Botroom terminal command without pairing this computer...');
    runCommand(process.execPath, [join(rootDir, 'scripts/install-cli.ts')], rootDir);
  }

  if (!options.skipBuild) {
    console.log('3. Building web interface...');
    runCommand(npmBin, ['run', 'build'], webDir);
  }

  if (existsSync(join(rootDir, '.git')) && existsSync(join(rootDir, 'node_modules'))) {
    runCommand(npmBin, ['run', 'prepare'], rootDir);
  }

  const envPath = join(rootDir, '.env');
  let rendered: RenderedEnv | null = null;
  if (!existsSync(envPath) || options.forceEnv) {
    rendered = renderEnvFile(options);
    writeFileSync(envPath, rendered.content, { mode: 0o600 });
    chmodSync(envPath, 0o600);
    console.log(`4. Wrote ${envPath} (mode 0600).`);
  } else {
    console.log(`4. Kept existing ${envPath} (pass --force-env to overwrite).`);
  }

  const origin = rendered?.origin ?? options.publicOrigin ?? `http://localhost:${options.port}`;
  const config = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  if (!options.skipInstall && rendered && !existsSync(join(config, 'botroom', 'origin'))) {
    runCommand(join(homedir(), '.local/bin/botroom'), ['use', origin], rootDir);
  }
  if (options.quiet) return;
  console.log('');
  console.log('Botroom is ready.');
  console.log(`  Start it:  npm start`);
  console.log(`  Open it:   ${origin}`);
  if (rendered?.setupToken) {
    console.log(`  First-account setup token (saved in .env): ${rendered.setupToken}`);
  }
  if (options.botComputers === 'worker') {
    console.log('');
    console.log('To host bot computers on this Linux machine (requires sudo + Podman):');
    console.log(`  1. Start Botroom and create an enrolment code in Settings > Computers.`);
    console.log(
      `  2. Run: sudo npm run setup:computer-host -- --coordinator ${origin} --enroll-file <code-file>`,
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runSetup(process.argv.slice(2), resolve(fileURLToPath(import.meta.url), '..', '..'));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
