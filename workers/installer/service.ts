import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export type ServiceInput = {
  platform: NodeJS.Platform;
  home: string;
  user: string;
  uid: number;
  node: string;
  entry: string;
  config: string;
  log: string;
  serviceSuffix?: string;
};
export type ServiceFile = { path: string; text: string };
export type ServiceRun = (
  binary: string,
  args: string[],
) => Promise<{ ok: boolean; output: string }>;
export type ServiceOutcome = { ok: boolean; detail: string; fix?: string };

export const SERVICE_NAME = 'botroom-helper';
export const LAUNCH_LABEL = 'life.botroom.helper';

export function serviceSuffixForHome(homeDir: string, defaultHome: string): string | undefined {
  const real = resolve(homeDir);
  if (real === resolve(defaultHome)) return undefined;
  const cleaned = basename(real)
    .toLowerCase()
    .replace(/^\.+/, '')
    .replace(/^botroom[-_]?/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const hash = createHash('sha256').update(real).digest('hex').slice(0, 6);
  return cleaned ? `${cleaned}-${hash}` : hash;
}

function unitNames(suffix?: string): { systemd: string; launch: string } {
  const clean = suffix
    ?.toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (!clean) return { systemd: SERVICE_NAME, launch: LAUNCH_LABEL };
  return { systemd: `${SERVICE_NAME}-${clean}`, launch: `${LAUNCH_LABEL}.${clean}` };
}

const quoted = (value: string) => `"${value.replace(/(["\\])/g, '\\$1')}"`;
const escapeXml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function serviceFile(input: ServiceInput): ServiceFile {
  const names = unitNames(input.serviceSuffix);
  if (input.platform === 'darwin') {
    const args = [input.node, input.entry, '--config', input.config];
    return {
      path: join(input.home, 'Library', 'LaunchAgents', `${names.launch}.plist`),
      text: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${names.launch}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((arg) => `    <string>${escapeXml(arg)}</string>`).join('\n')}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${escapeXml(input.log)}</string>
  <key>StandardErrorPath</key><string>${escapeXml(input.log)}</string>
</dict>
</plist>
`,
    };
  }
  return {
    path: join(input.home, '.config', 'systemd', 'user', `${names.systemd}.service`),
    text: `[Unit]
Description=Botroom helper
After=network-online.target

[Service]
ExecStart=${quoted(input.node)} ${quoted(input.entry)} --config ${quoted(input.config)}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`,
  };
}

export async function installService(
  input: ServiceInput,
  run: ServiceRun,
): Promise<ServiceOutcome> {
  const names = unitNames(input.serviceSuffix);
  const file = serviceFile(input);
  mkdirSync(dirname(file.path), { recursive: true });
  writeFileSync(file.path, file.text, { mode: 0o644 });
  if (input.platform === 'darwin') {
    const domain = `gui/${input.uid}`;
    await run('launchctl', ['bootout', `${domain}/${names.launch}`]);
    const started = await run('launchctl', ['bootstrap', domain, file.path]);
    if (!started.ok)
      return {
        ok: false,
        detail: 'macOS did not start the helper.',
        fix: `Run: launchctl bootstrap ${domain} ${file.path}`,
      };
    return { ok: true, detail: 'It starts when you sign in to this Mac.' };
  }
  const reload = await run('systemctl', ['--user', 'daemon-reload']);
  const started = reload.ok
    ? await run('systemctl', ['--user', 'enable', '--now', `${names.systemd}.service`])
    : reload;
  if (!started.ok)
    return {
      ok: false,
      detail: 'The user service did not start.',
      fix: `Run: systemctl --user enable --now ${names.systemd}.service`,
    };
  const lingering = await run('loginctl', ['enable-linger', input.user]);
  if (!lingering.ok)
    return {
      ok: false,
      detail: 'It runs while you are signed in, but not after a restart.',
      fix: `Run: sudo loginctl enable-linger ${input.user}`,
    };
  return { ok: true, detail: 'It keeps running after restarts.' };
}
