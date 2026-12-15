import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { styleText } from 'node:util';
import {
  commandExists,
  detectPkgManager,
  detectPublicIp,
  dnsRecordName,
  extractTailscaleStatus,
  isValidDomain,
  isValidEmail,
  normalizeDomain,
  parseConfigureArgs,
  preflightBotComputers,
  readTailscaleStatus,
  renderInstallEnv,
  resolveIpv4Addresses,
  runShellChecked,
  writeInstallEnvFile,
  type InstallMode,
  type ResolvedInstallConfig,
} from './configure-helpers.ts';

export {
  dnsRecordName,
  extractTailscaleStatus,
  isValidDomain,
  isValidEmail,
  normalizeDomain,
  parseConfigureArgs,
  preflightBotComputers,
  renderInstallEnv,
};

type ClackModule = typeof import('@clack/prompts');

const USAGE = [
  'Usage:',
  '  bash configure.sh [options]               Interactive setup (choose standalone, Docker, or local)',
  '  sudo bash configure.sh --standalone       Skip picker and run Linux systemd install',
  '  bash configure.sh --docker [options]      Skip picker and run Docker Compose setup',
  '  bash configure.sh --foreground            Skip picker and run locally in this terminal',
  '',
  'In standalone Linux mode, collects setup answers up front, saves install.env',
  '(mode 0600), and runs install.sh without further prompts.',
  '',
  'Options:',
  '  --standalone                    Run standalone Linux systemd install without prompting for target',
  '  --docker                        Run Docker Compose setup without prompting for target',
  '  --foreground                    Run local foreground setup (node scripts/setup.ts + npm start)',
  '  --env-file <path>               Where to write the install env file (default: ./install.env)',
  '  --domain <botroom.example.com>  Pre-select custom domain mode',
  '  --tailscale                     Pre-select Tailscale Serve mode',
  '  --local                         Pre-select local-only mode',
  '  --email <you@example.com>       Pre-fill owner email address',
  '  --port <port>                   Local port (default: 4310)',
  '  --no-bot-computers              Disable built-in bot computers without prompting',
  '  --with-bot-computers            Enable built-in bot computers without prompting',
  '  --skip-dns-check                Skip interactive DNS check in custom domain mode',
  '  --force-env                     Overwrite an existing .env during install',
  '  --write-only                    Write install.env and exit without running install.sh',
  '  -h, --help                      Show this help',
].join('\n');

async function loadClack(): Promise<ClackModule> {
  try {
    return await import('@clack/prompts');
  } catch {
    const fallbackDir = process.env.BOTROOM_CLACK_DIR;
    if (!fallbackDir) {
      throw new Error('Could not load @clack/prompts. Run via configure.sh or run npm ci first.');
    }
    const entry = join(fallbackDir, 'node_modules', '@clack', 'prompts', 'dist', 'index.mjs');
    return (await import(pathToFileURL(entry).href)) as ClackModule;
  }
}

function unwrapPrompt<T>(clack: ClackModule, value: T): Exclude<T, symbol> {
  if (clack.isCancel(value)) {
    clack.cancel('Setup cancelled. Nothing was installed.');
    process.exit(130);
  }
  return value as Exclude<T, symbol>;
}

async function guideDnsUpfront(
  clack: ClackModule,
  domain: string,
  skipDnsCheck: boolean,
): Promise<void> {
  if (skipDnsCheck) return;
  const spin = clack.spinner();
  spin.start(`Checking DNS for ${domain}...`);
  const publicIp = detectPublicIp();
  const initialIps = resolveIpv4Addresses(domain);
  if (publicIp && initialIps.includes(publicIp)) {
    spin.stop(`DNS verified: ${domain} already points to ${publicIp}.`);
    return;
  }
  spin.stop(`DNS for ${domain} is not pointing to this server yet.`);

  clack.note(
    [
      'Type:  A',
      `Name:  ${dnsRecordName(domain)}`,
      `Value: ${publicIp || '<your VPS IP address>'}`,
    ].join('\n'),
    'Add this DNS record at your domain provider',
  );

  while (true) {
    const action = unwrapPrompt(
      clack,
      await clack.select({
        message: 'Check DNS now or finish it later?',
        options: [
          { value: 'verify', label: 'I added the DNS record, verify now' },
          {
            value: 'skip',
            label: 'Skip DNS check for now',
            hint: 'HTTPS activates automatically once DNS updates',
          },
        ],
      }),
    );
    if (action === 'skip') {
      clack.log.info('Skipping DNS check. HTTPS will activate automatically once DNS updates.');
      return;
    }
    const checkSpin = clack.spinner();
    checkSpin.start(`Checking ${domain}...`);
    const seen = resolveIpv4Addresses(domain);
    if (publicIp && seen.includes(publicIp)) {
      checkSpin.stop(`DNS verified: ${domain} now points to ${publicIp}.`);
      return;
    }
    checkSpin.stop(
      seen.length > 0
        ? `${domain} currently points to ${seen.join(', ')} instead of ${publicIp}. DNS can take 1 to 2 minutes.`
        : `${domain} is not visible in DNS yet. DNS can take 1 to 2 minutes.`,
    );
  }
}

async function ensureTailscaleUpfront(
  clack: ClackModule,
  initialEmail: string,
): Promise<{ domain: string; email: string }> {
  const pm = detectPkgManager();
  if (!commandExists('tailscale')) {
    clack.log.step('Installing Tailscale so you can sign in once before the unattended install...');
    if (pm === 'apt-get' || pm === 'dnf') {
      runShellChecked('curl -fsSL https://tailscale.com/install.sh | sh');
    } else {
      runShellChecked('pacman -Sy --noconfirm --needed tailscale');
    }
  }
  spawnSync('systemctl', ['enable', '--now', 'tailscaled'], { stdio: 'ignore' });

  const current = readTailscaleStatus();
  if (!current || current.state !== 'Running') {
    clack.log.step('Sign in to Tailscale using the link below, then come back here:');
    const up = spawnSync('tailscale', ['up'], { stdio: 'inherit' });
    if (up.error) throw up.error;
    if (up.status !== 0) throw new Error('tailscale up failed.');
  }

  const status = readTailscaleStatus();
  if (!status || !status.dns) {
    throw new Error(
      'Could not detect your Tailscale MagicDNS hostname. Enable MagicDNS and HTTPS Certificates in your Tailscale admin console.',
    );
  }
  const domain = status.dns;
  let email = initialEmail;

  if (!email) {
    if (isValidEmail(status.login)) {
      email = status.login;
      clack.log.success(`Connected to Tailscale (${domain}) as ${email}.`);
    } else {
      clack.log.warn(
        'Tailscale Serve verifies your Tailscale account email when you create your first Botroom account.',
      );
      email = unwrapPrompt(
        clack,
        await clack.text({
          message: 'What is the exact email address on your Tailscale account?',
          placeholder: 'you@example.com',
          validate: (val) =>
            val && isValidEmail(val) ? undefined : 'Enter a valid email address.',
        }),
      )
        .trim()
        .toLowerCase();
    }
  } else {
    if (!isValidEmail(email)) throw new Error(`Invalid email address: ${email}`);
    if (isValidEmail(status.login) && email !== status.login) {
      clack.log.warn(
        `Your Tailscale login is ${status.login}, while --email was set to ${email}. Tailscale Serve requires BOTROOM_OWNER_LOGIN to match your Tailscale login on first setup.`,
      );
    }
  }

  return { domain, email };
}

export async function runConfigure(argv: readonly string[], rootDir: string): Promise<number> {
  const options = parseConfigureArgs(argv, rootDir);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  const isRoot = typeof process.getuid === 'function' ? process.getuid() === 0 : true;
  if (!options.writeOnly && !isRoot) {
    throw new Error('Please run this with sudo:\n  sudo bash configure.sh');
  }
  if (options.mode === 'tailscale' && !isRoot && (!options.domain || !options.email)) {
    throw new Error('Tailscale sign-in needs sudo:\n  sudo bash configure.sh');
  }

  const clack = await loadClack();
  clack.intro(styleText(['bgCyan', 'black'], ' Botroom Setup '));
  clack.log.info('Answer a few questions now and the rest installs on its own.');

  const mode: InstallMode =
    options.mode ??
    unwrapPrompt(
      clack,
      await clack.select<InstallMode>({
        message: 'How would you like to open Botroom?',
        initialValue: 'tailscale',
        options: [
          {
            value: 'tailscale',
            label: 'Private link with Tailscale',
            hint: 'recommended, private HTTPS, no domain needed',
          },
          {
            value: 'https',
            label: 'Your own web address',
            hint: 'automatic HTTPS with Caddy, e.g. botroom.yourdomain.com',
          },
          {
            value: 'local',
            label: 'This computer only',
            hint: `http://localhost:${options.port}`,
          },
        ],
      }),
    );

  let domain = options.domain;
  let email = options.email;

  if (mode === 'https') {
    if (!domain) {
      domain = normalizeDomain(
        unwrapPrompt(
          clack,
          await clack.text({
            message: 'What web address do you want to use?',
            placeholder: 'botroom.yourdomain.com',
            validate: (val) => {
              const normalized = normalizeDomain(val ?? '');
              return isValidDomain(normalized)
                ? undefined
                : 'Enter a valid domain name (for example, botroom.yourdomain.com).';
            },
          }),
        ),
      );
    } else if (!isValidDomain(domain)) {
      throw new Error(`Invalid domain name: ${domain}`);
    }

    if (!email) {
      email = unwrapPrompt(
        clack,
        await clack.text({
          message: 'What is your email address?',
          placeholder: 'you@example.com',
          validate: (val) =>
            val && isValidEmail(val)
              ? undefined
              : 'Enter a valid email address (for example, you@example.com).',
        }),
      )
        .trim()
        .toLowerCase();
    } else if (!isValidEmail(email)) {
      throw new Error(`Invalid email address: ${email}`);
    }

    await guideDnsUpfront(clack, domain, options.skipDnsCheck);
  } else if (mode === 'tailscale') {
    if (options.writeOnly && domain && email) {
      if (!isValidDomain(domain)) throw new Error(`Invalid domain name: ${domain}`);
      if (!isValidEmail(email)) throw new Error(`Invalid email address: ${email}`);
    } else {
      const resolved = await ensureTailscaleUpfront(clack, email);
      domain = resolved.domain;
      email = resolved.email;
    }
  } else if (email && !isValidEmail(email)) {
    throw new Error(`Invalid email address: ${email}`);
  }

  let botComputers: boolean;
  if (options.botComputers !== null) {
    botComputers = options.botComputers;
  } else {
    const preflight = options.writeOnly ? { ready: true, reasons: [] } : preflightBotComputers();
    if (!preflight.ready) {
      clack.log.warn(
        `Built-in bot computers prerequisites are missing on this host: ${preflight.reasons.join('; ')}.`,
      );
    }
    botComputers = unwrapPrompt(
      clack,
      await clack.confirm({
        message: 'Install built-in bot computers on this server?',
        initialValue: false,
        active: 'Yes, include Podman and bot computers',
        inactive: 'No, server only',
      }),
    );
  }

  const config: ResolvedInstallConfig = {
    mode,
    domain: mode === 'local' ? '' : domain,
    email,
    port: options.port,
    botComputers,
    forceEnv: options.forceEnv,
  };

  writeInstallEnvFile(options.envFile, renderInstallEnv(config));

  const envDir = dirname(options.envFile);
  const logFile = join(envDir, 'install.log');
  const summaryFile = join(envDir, 'install-summary.txt');
  const address =
    config.mode === 'local' ? `http://localhost:${config.port}` : `https://${config.domain}`;

  const summaryLines = [
    `Mode:          ${config.mode}`,
    `Address:       ${address}`,
    ...(config.email ? [`Owner email:   ${config.email}`] : []),
    `Bot computers: ${config.botComputers ? 'enabled' : 'disabled'}`,
    `Config file:   ${options.envFile}`,
  ];
  if (!options.writeOnly) {
    summaryLines.push(`Full log:      ${logFile}`, `Final summary: ${summaryFile}`);
  }

  clack.note(summaryLines.join('\n'), 'Saved configuration');

  if (options.writeOnly) {
    clack.outro(
      `Run unattended install when ready: sudo bash ${join(rootDir, 'install.sh')} --env-file ${options.envFile}`,
    );
    return 0;
  }

  const startNow = process.stdin.isTTY
    ? unwrapPrompt(
        clack,
        await clack.confirm({
          message: 'Start the install now? It needs no more input.',
          initialValue: true,
          active: 'Yes, start the install',
          inactive: 'No, save config only',
        }),
      )
    : true;

  if (!startNow) {
    clack.outro(
      `Saved ${options.envFile}. Run when ready: sudo bash ${join(rootDir, 'install.sh')} --env-file ${options.envFile}`,
    );
    return 0;
  }

  clack.outro('Installing now. No more input is needed.');

  const installResult = spawnSync(
    'bash',
    [join(rootDir, 'install.sh'), '--env-file', options.envFile],
    { stdio: 'inherit' },
  );
  if (installResult.error) throw installResult.error;
  return installResult.status ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rootDir = resolve(fileURLToPath(import.meta.url), '..', '..');
  runConfigure(process.argv.slice(2), rootDir).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(`\nError: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    },
  );
}
