import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import { homedir, hostname, platform, tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { commandPath } from '../agent/command-path.ts';
import { validateConfig } from '../agent/config.ts';
import { enrollWithCode } from '../agent/enroll.ts';
import { loginShell } from '../agent/paths.ts';
import { DEFAULT_EGRESS_BASE } from '../computer-egress.ts';
import { DEFAULT_COMPUTER_IMAGE } from '../computer-host/config.ts';
import { buildConfig, isHostingOnly, missingNames, wantedFrom } from './plan.ts';
import type { Answers, InstallPlan } from './plan.ts';
import { reportStep } from './progress.ts';
import type { StepReport } from './progress.ts';
import { terminalAsker } from './prompts.ts';
import type { Asker } from './prompts.ts';
import { installService, serviceSuffixForHome } from './service.ts';

const exec = promisify(execFile);
const USAGE =
  'Usage: node main.ts --server <origin> --code <code> --home <folder> [--name <name>] [--folder <id=path>] [--non-interactive]';

export type InstallerOptions = {
  server: string;
  code: string;
  home: string;
  name?: string;
  folders: Record<string, string>;
  nonInteractive: boolean;
};

function parseEnvFolders(raw: string | undefined): Record<string, string> {
  if (!raw?.trim()) return {};
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('BOTROOM_FOLDERS must be a JSON object mapping folder names to paths.');
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === 'string' && value.trim()) out[key] = value.trim();
  }
  return out;
}

export function parseInstallerOptions(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): InstallerOptions {
  const found: Record<string, string> = {};
  const folders = parseEnvFolders(env.BOTROOM_FOLDERS);
  let nonInteractive = env.BOTROOM_NONINTERACTIVE === '1';
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === '--non-interactive') {
      nonInteractive = true;
      continue;
    }
    const value = argv[index + 1];
    if (!key?.startsWith('--') || value === undefined) throw new Error(USAGE);
    index += 1;
    if (key === '--folder') {
      const eq = value.indexOf('=');
      if (eq <= 0 || eq === value.length - 1)
        throw new Error('--folder must have the form <name>=<path>.');
      folders[value.slice(0, eq)] = value.slice(eq + 1);
      continue;
    }
    found[key.slice(2)] = value;
  }
  const { server, code, home } = found;
  if (!server || !code || !home) throw new Error(USAGE);
  const name = found.name || env.BOTROOM_COMPUTER_NAME?.trim() || undefined;
  return { server, code, home: resolve(home), name, folders, nonInteractive };
}

const say = (line = '') => process.stdout.write(`${line}\n`);
const shortHost = () => hostname().split('.')[0] || 'computer';

function resolveDirectory(path: string): string {
  const real = realpathSync(path.replace(/^~(?=\/|$)/, homedir()));
  if (!statSync(real).isDirectory()) throw new Error('not a folder');
  return real;
}

async function askName(asker: Asker | null, preset?: string): Promise<string> {
  if (preset) {
    if (preset.length > 80) throw new Error('Computer name must be 80 characters or fewer.');
    return preset;
  }
  if (!asker) return shortHost();
  for (;;) {
    const name = await asker.ask('Name for this computer', shortHost());
    if (name.length <= 80) return name;
    say('Use 80 characters or fewer.');
  }
}

async function askFolders(
  asker: Asker | null,
  folders: string[],
  presets: Record<string, string>,
): Promise<Record<string, string>> {
  const chosen: Record<string, string> = {};
  for (const folder of folders) {
    const preset = presets[folder];
    if (preset) {
      chosen[folder] = resolveDirectory(preset);
      continue;
    }
    if (!asker) continue;
    for (;;) {
      const path = await asker.ask(`Folder for “${folder}” (full path, or Enter to skip)`);
      if (!path) break;
      try {
        chosen[folder] = resolveDirectory(path);
        break;
      } catch {
        say(`${path} is not a folder on this computer.`);
      }
    }
  }
  return chosen;
}

async function binaries(names: string[]): Promise<Record<string, string>> {
  const shell = loginShell();
  const found: Record<string, string> = {};
  await Promise.all(
    names.map(async (name) => {
      const path = await commandPath(shell, name);
      if (path) found[name] = path;
    }),
  );
  return found;
}

const runCommand = async (binary: string, args: string[], timeout = 30_000) => {
  try {
    const { stdout, stderr } = await exec(binary, args, { timeout });
    return { ok: true, output: `${stdout}${stderr}` };
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
};

function spawnInherited(
  binary: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<{ status: number | null; error?: Error }> {
  return new Promise((done) => {
    const child = spawn(binary, args, {
      stdio: 'inherit',
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(options.env ? { env: options.env } : {}),
    });
    child.once('error', (error) => done({ status: null, error }));
    child.once('close', (status) => done({ status }));
  });
}

async function runLinuxHostSetup(
  opts: InstallerOptions,
  report: (step: StepReport) => Promise<InstallPlan>,
  workerName: string,
) {
  const helperRoot = join(opts.home, 'helper');
  const setupScript = join(helperRoot, 'workers', 'host', 'setup-linux-host.sh');
  const fixCommand = `sudo bash ${setupScript} --from-dir ${helperRoot} --coordinator ${opts.server} --enroll-file <code-file>`;
  if (!existsSync(setupScript)) {
    await report({
      id: 'checks',
      status: 'failed',
      detail: 'The host setup script is missing from this helper bundle.',
      fix: 'Get a new command in Botroom and run it again.',
    });
    throw new Error('setup-linux-host.sh is missing from the helper bundle.');
  }
  await report({ id: 'checks', status: 'running', detail: 'Setting up Linux bot-computer host' });
  const tempDir = mkdtempSync(join(tmpdir(), 'botroom-host-enroll-'));
  const codeFile = join(tempDir, 'enroll.code');
  try {
    chmodSync(tempDir, 0o700);
    writeFileSync(codeFile, `${opts.code}\n`, { mode: 0o600 });
    const sudoArgs = [
      ...(opts.nonInteractive ? ['-n'] : []),
      'bash',
      setupScript,
      '--from-dir',
      helperRoot,
      '--coordinator',
      opts.server,
      '--enroll-file',
      codeFile,
      '--worker-name',
      workerName,
    ];
    say('Setting up this Linux machine to host bot computers (requires sudo)...');
    const result = await spawnInherited('sudo', sudoArgs);
    if (result.error || result.status !== 0) {
      await report({
        id: 'checks',
        status: 'failed',
        detail: 'Bot-computer host setup did not complete.',
        fix: `Run: ${fixCommand}`,
      });
      throw new Error(
        `Linux bot-computer host setup failed (exit ${result.status ?? 'error'}). ${fixCommand}`,
      );
    }
    await report({
      id: 'checks',
      status: 'done',
      detail: 'Rootless Podman and egress guard ready',
    });
    await report({ id: 'connect', status: 'done' });
    await report({
      id: 'service',
      status: 'done',
      detail: 'Bot-computer host service is running.',
    });
    say();
    say('This computer is ready to host bot computers. Go back to Botroom.');
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function prepareMacHost(
  helperRoot: string,
  report: (step: StepReport) => Promise<InstallPlan>,
): Promise<boolean> {
  const podmanPath = await commandPath(loginShell(), 'podman');
  if (!podmanPath) {
    await report({
      id: 'checks',
      status: 'failed',
      detail: 'Podman is not installed on this Mac.',
      fix: 'Run: brew install podman && podman machine init && podman machine start',
    });
    return false;
  }
  const info = await runCommand(podmanPath, ['info', '--format', '{{.Host.Security.Rootless}}']);
  if (!info.ok || info.output.trim() !== 'true') {
    await report({
      id: 'checks',
      status: 'failed',
      detail: 'Podman machine is not running in rootless mode.',
      fix: 'Run: podman machine init && podman machine start',
    });
    return false;
  }
  const hasBase = await runCommand(podmanPath, ['image', 'exists', DEFAULT_EGRESS_BASE]);
  if (!hasBase.ok) {
    say(`Pulling egress proxy base image (${DEFAULT_EGRESS_BASE})...`);
    const pulled = await runCommand(podmanPath, ['pull', DEFAULT_EGRESS_BASE], 300_000);
    if (!pulled.ok) {
      await report({
        id: 'checks',
        status: 'failed',
        detail: 'Could not pull the egress proxy base image.',
        fix: `Run: podman pull ${DEFAULT_EGRESS_BASE}`,
      });
      return false;
    }
  }
  const desktop = await runCommand(podmanPath, [
    'image',
    'inspect',
    '--format',
    '{{ index .Config.Labels "org.botroom.cli" }}',
    DEFAULT_COMPUTER_IMAGE,
  ]);
  if (!desktop.ok || desktop.output.trim() !== '1') {
    const buildScript = join(helperRoot, 'workers', 'host', 'build-computer-image.sh');
    say('Building bot computer desktop image (this takes a few minutes the first time)...');
    const built = await spawnInherited('bash', [buildScript, DEFAULT_COMPUTER_IMAGE], {
      cwd: helperRoot,
      env: {
        ...process.env,
        BOTROOM_PRUNE_BUILD_CACHE: '1',
        BOTROOM_COMPUTER_BASE_IMAGE: process.env.BOTROOM_COMPUTER_BASE_IMAGE ?? 'auto',
      },
    });
    if (built.error || built.status !== 0) {
      await report({
        id: 'checks',
        status: 'failed',
        detail: 'Could not build the bot computer image.',
        fix: `Run: bash ${buildScript}`,
      });
      return false;
    }
  }
  return true;
}

export async function install(argv: string[]) {
  const opts = parseInstallerOptions(argv);
  const { server, code, home, nonInteractive } = opts;
  const report = (step: StepReport) => reportStep(server, code, step);
  const stateDir = join(home, 'state');
  const configPath = join(home, 'worker.json');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  chmodSync(stateDir, 0o700);

  const plan: InstallPlan = await report({ id: 'code', status: 'done' });
  const wanted = wantedFrom(plan);
  const hostingOnly = isHostingOnly(plan, wanted);
  const enrolled = existsSync(join(stateDir, 'credentials.json'));

  if (hostingOnly && platform() === 'linux') {
    const asker = nonInteractive ? null : terminalAsker();
    let workerName: string;
    try {
      workerName = await askName(asker, opts.name || `${shortHost()} bot computers`);
    } finally {
      asker?.close();
    }
    await runLinuxHostSetup(opts, report, workerName);
    return;
  }

  if (!enrolled) {
    const asker = nonInteractive ? null : terminalAsker();
    try {
      if (!nonInteractive) {
        say();
        say('A few questions about this computer. Nothing is shared until a bot you allowed asks.');
      }
      const name = await askName(asker, opts.name);
      const folders = await askFolders(asker, wanted.folders, opts.folders);
      const scratch = join(home, 'scratch');
      mkdirSync(scratch, { recursive: true });
      await report({ id: 'checks', status: 'running' });

      let computerHost: Answers['computerHost'];
      if (hostingOnly && platform() === 'darwin') {
        const ready = await prepareMacHost(join(home, 'helper'), report);
        if (!ready) throw new Error('Podman bot-computer host setup on macOS did not complete.');
        computerHost = {
          enabled: true,
          maxRunning: 2,
          memory: '2g',
          cpus: 1,
          network: 'isolated',
          pauseMode: 'auto',
          homeSizeMb: 10240,
          egress: { enabled: true },
        };
      }

      const answers: Answers = {
        name,
        folders,
        scratch,
        stateDir,
        binaries: await binaries([...wanted.tools, ...wanted.engines]),
        ...(computerHost ? { computerHost } : {}),
      };
      const config = buildConfig(server, plan, answers);
      validateConfig(config);
      writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
      const missing = missingNames(plan, answers);
      const found = computerHost
        ? 'Podman bot-computer host ready'
        : [
            `${Object.keys(folders).length} folders`,
            `${wanted.tools.filter((tool) => answers.binaries[tool]).length} tools`,
            `${wanted.engines.filter((engine) => answers.binaries[engine]).length} agents`,
          ].join(', ');
      await report({
        id: 'checks',
        status: 'done',
        detail: missing.length ? `${found}. Not found here: ${missing.join(', ')}.` : found,
      });
      await report({ id: 'connect', status: 'running' });
      try {
        await enrollWithCode({
          coordinatorUrl: server,
          name,
          stateDir,
          code,
          fetchImpl: fetch,
        });
      } catch (error) {
        await report({
          id: 'connect',
          status: 'failed',
          detail: 'Botroom did not accept this code.',
          fix: 'Get a new code in Botroom and run the command again.',
        });
        throw error;
      }
      await report({ id: 'connect', status: 'done' });
    } finally {
      asker?.close();
    }
  }

  const defaultHome = join(homedir(), '.botroom');
  const serviceSuffix = hostingOnly ? 'host' : serviceSuffixForHome(home, defaultHome);
  const outcome = await installService(
    {
      platform: platform(),
      home: homedir(),
      user: userInfo().username,
      uid: userInfo().uid,
      node: process.execPath,
      entry: join(home, 'helper', 'workers', 'agent.mjs'),
      config: configPath,
      log: join(home, 'helper.log'),
      ...(serviceSuffix ? { serviceSuffix } : {}),
    },
    runCommand,
  );
  await report({
    id: 'service',
    status: outcome.ok ? 'done' : 'failed',
    detail: outcome.detail,
    ...(outcome.fix ? { fix: outcome.fix } : {}),
  });
  say();
  say(
    outcome.ok
      ? 'This computer is connected. Go back to Botroom.'
      : `${outcome.detail} ${outcome.fix ?? ''}`,
  );
  if (outcome.ok && wanted.hosting && !hostingOnly && platform() === 'linux') {
    say();
    say(
      'To also host isolated bot computers on this Linux machine, create a hosting-only code in Settings > Computers and run:',
    );
    say(
      `  sudo bash ${join(home, 'helper', 'workers', 'host', 'setup-linux-host.sh')} --from-dir ${join(home, 'helper')} --coordinator ${server} --enroll-file <code-file>`,
    );
  }
}
