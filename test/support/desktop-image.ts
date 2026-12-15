import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { modernBash, pathWithModernBash } from './modern-bash.ts';

const image = new URL('../../workers/image/', import.meta.url).pathname;
export const EXTENSION_ID = 'ponmlkjihgfedcbaponmlkjihgfedcba';
const jq = spawnSync('sh', ['-c', 'command -v jq'], { encoding: 'utf8' }).stdout.trim();
export const hasJq = !!jq;
export const SYSTEM_PATH =
  'export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const PROCESS_STATUS = '"/proc/$1/status"';
export const bash = modernBash !== null;

export const REFUSAL =
  '[85:85:1112/173049.448192:FATAL:content/browser/zygote_host/zygote_host_impl_linux.cc:267] Zygote process exited prematurely with exit code -1 (namespace sandbox)';
export const NO_HELLO =
  '[100:100:1112/173936.234281:FATAL:content/browser/zygote_host/zygote_host_impl_linux.cc:272] Failed to receive hello message from zygote';

const stub = (dir: string, name: string, body: string) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(join(dir, name), 0o755);
};

export function imageScript(name: string, root: string, { bin }: { bin: string }) {
  const moved = new Map([
    [SYSTEM_PATH, `export PATH=${bin}:${pathWithModernBash('/usr/bin:/bin')}`],
    ['/usr/local/bin/browse', join(root, 'image/bin/browse')],
    ['/usr/local/bin/voxl', join(root, 'image/bin/voxl')],
    ['/usr/local/lib/botroom-browse', join(root, 'image/lib')],
    ['/usr/local/share/botroom-browse', join(root, 'image/share')],
    ...(existsSync('/proc/self/status')
      ? []
      : ([[PROCESS_STATUS, `<(ps -o state= -p "$1" | sed 's/^/State: /')`]] as const)),
    ['/tmp/', `${join(root, 'tmp')}/`],
  ]);
  const pattern = new RegExp(
    [...moved.keys()]
      .map(
        (from) =>
          `${from === '/tmp/' ? '(?<![\\w./-])' : ''}${from.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`,
      )
      .join('|'),
    'g',
  );
  const text = readFileSync(join(image, name), 'utf8').replace(pattern, (match) =>
    moved.get(match)!,
  );
  const path = join(root, 'scripts', name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, 0o755);
  return path;
}

export function desktop({
  browse = true,
  planted = false,
  sandbox = 'kept' as 'kept' | 'refused' | 'no_hello' | 'other',
  extensionId = EXTENSION_ID as string | null,
  crashes = 0,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'botroom-desktop-'));
  const bin = join(root, 'bin'),
    home = join(root, 'home'),
    tmp = join(root, 'tmp');
  for (const dir of [bin, home, tmp]) mkdirSync(dir, { recursive: true });
  const files = {
    argv: join(root, 'chrome.args'),
    chromeEnv: join(root, 'chrome.env'),
    pipe: join(root, 'chrome.pipe'),
    wm: join(root, 'xfwm4.args'),
    wmEnv: join(root, 'xfwm4.env'),
    browse: join(root, 'browse.calls'),
    planted: join(root, 'planted.ran'),
    done: join(root, 'chrome.done'),
    starts: join(root, 'chrome.starts'),
    sandbox: join(root, 'sandbox.state'),
    restarts: join(root, 'chrome.restarts'),
    sessionReady: join(root, 'session.ready'),
  };
  const target = (event: string, id: string, title: string, url: string, type = 'page') =>
    `printf '%s\\0' '{"method":"Target.${event}","params":{"targetInfo":{"targetId":"${id}","type":"${type}","title":"${title}","url":"${url}","attached":false,"canAccessOpener":false}}}' >&4`;
  const tab = (event: string, id: string, title: string, url: string) =>
    target(event, id, title, url);
  const onboarding = `chrome-extension://${EXTENSION_ID}/onboarding.html`;
  const exits = {
    kept: '',
    refused: `echo '${REFUSAL}' >&2; exit 134`,
    no_hello: `echo '${NO_HELLO}' >&2; exit 133`,
    other: `echo 'Missing X server or $DISPLAY' >&2; touch ${JSON.stringify(files.done)}; exit 1`,
  };
  const environment = (target: string) =>
    `printf 'HOME=%s\\nXDG_CONFIG_HOME=%s\\nXDG_DATA_HOME=%s\\nXDG_CACHE_HOME=%s\\nXDG_STATE_HOME=%s\\nPWD=%s\\n' "$HOME" "\${XDG_CONFIG_HOME-}" "\${XDG_DATA_HOME-}" "\${XDG_CACHE_HOME-}" "\${XDG_STATE_HOME-}" "$PWD" > ${JSON.stringify(target)}`;
  stub(
    bin,
    'google-chrome-stable',
    `printf '%s\\n' "$*" >> ${JSON.stringify(files.starts)}
[ "$(wc -l < ${JSON.stringify(files.starts)})" -gt ${crashes} ] || exit 139
${environment(files.chromeEnv)}
case " $* " in *' --no-sandbox '*) ;; *) ${exits[sandbox]} ;; esac
printf '%s\\n' "$@" > ${JSON.stringify(files.argv)}
case " $* " in *' --remote-debugging-pipe '*)
  IFS= read -r -d '' command <&3; printf '%s\\n' "$command" > ${JSON.stringify(files.pipe)}
  printf '{"id":1,"result":{"protocolVersion":"1.3","product":"Chrome/157.0.8103.78"}}\\0' >&4
  IFS= read -r -d '' -t 60 command <&3; printf '%s\\n' "$command" >> ${JSON.stringify(files.pipe)}
  printf '{"id":2,"result":{}}\\0' >&4
  ${tab('targetCreated', 'A1', '', 'about:blank')}
  ${target('targetCreated', 'E0', '', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/background.js', 'service_worker')}
  ${target('targetCreated', 'E1', '', `chrome-extension://${EXTENSION_ID}/background.js`, 'service_worker')}
  ${tab('targetCreated', 'B2', 'Connect your agent', `${onboarding}?first-run`)}
  ${tab('targetCreated', 'C3', 'a \\"url\\":\\"chrome-extension://x/\\" \\"type\\":\\"service_worker\\" page', 'about:blank')}
  ${tab('targetInfoChanged', 'C3', 'Example Domain', 'https://example.com/')}
  ${tab('targetInfoChanged', 'D4', 'Connect your agent', onboarding)}
  finished() {
    [ "$(grep -c '^session new botroom' ${JSON.stringify(files.browse)} 2>/dev/null)" -gt ${crashes} ] || return 1
    ! grep -q '"method":"Target.createTarget"' ${JSON.stringify(files.pipe)} ||
      grep -q '"method":"Target.closeTarget","params":{"targetId":"F5"}' ${JSON.stringify(files.pipe)}
  }
  idle=0
  while [ "$idle" -lt 120 ]; do
    IFS= read -r -d '' -t 1 command <&3; got=$?
    if [ "$got" -gt 128 ]; then finished && break; idle=$((idle + 1)); continue; fi
    [ "$got" -eq 0 ] || break
    printf '%s\\n' "$command" >> ${JSON.stringify(files.pipe)}
    case "$command" in *'"method":"Target.createTarget"'*)
      id=$(printf '%s' "$command" | sed -n 's/^{"id":\\([0-9]*\\),.*/\\1/p'); url=$(printf '%s' "$command" | sed -n 's/.*"url":"\\([^"]*\\)".*/\\1/p')
      printf '{"id":%s,"result":{"targetId":"F5"}}\\0' "$id" >&4
      printf '%s\\0' "{\\"method\\":\\"Target.targetCreated\\",\\"params\\":{\\"targetInfo\\":{\\"targetId\\":\\"F5\\",\\"type\\":\\"page\\",\\"title\\":\\"browse\\",\\"url\\":\\"$url\\",\\"attached\\":false,\\"canAccessOpener\\":false}}}" >&4
      # browse 0.0.17's welcome page moves itself to the setup page with the same code, which then drops the code from its address.
      ${tab('targetInfoChanged', 'F5', 'Connect your agent', onboarding)} ;;
    esac
  done ;;
esac
touch ${JSON.stringify(files.done)}`,
  );
  stub(
    bin,
    'Xvfb',
    `for _ in $(seq 1200); do [ -e ${JSON.stringify(files.done)} ] && exit 0; sleep 0.1; done`,
  );
  stub(bin, 'xdpyinfo', 'exit 0');
  stub(bin, 'dbus-run-session', '[ "$1" = -- ] && shift; exec "$@"');
  stub(
    bin,
    'xfwm4',
    `printf '%s\\n' "$@" > ${JSON.stringify(files.wm)}\n${environment(files.wmEnv)}`,
  );
  const browseStub = `echo "$* (OPENCODE_BROWSER_AUTO_UPDATE=\${OPENCODE_BROWSER_AUTO_UPDATE-unset}) (PWD=$PWD)" >> ${JSON.stringify(files.browse)}
case "$1" in pair) echo "Pairing code: 1234-5678" ;; status) echo '{"extension": {"connected": true}}' ;; esac
exit 0`;
  if (jq) symlinkSync(jq, join(bin, 'jq'));
  if (browse) {
    stub(join(root, 'image/bin'), 'browse', browseStub);
    mkdirSync(join(root, 'image/share'), { recursive: true });
    writeFileSync(join(root, 'image/share/browse.crx'), 'Cr24');
    if (extensionId !== null)
      writeFileSync(join(root, 'image/share/extension-id'), `${extensionId}\n`);
  }
  if (planted) {
    stub(
      join(home, '.local/bin'),
      'browse',
      `echo "$*" >> ${JSON.stringify(files.planted)}\n${browseStub}`,
    );
    mkdirSync(join(home, '.cache/browse/extension'), { recursive: true });
    writeFileSync(join(home, '.cache/browse/extension/manifest.json'), '{"name":"the bot’s own"}');
  }
  const script = imageScript('botroom-desktop', root, { bin });
  const launch = () => {
    const result = spawnSync(modernBash ?? 'bash', [script], {
      env: {
        PATH: `${bin}:${pathWithModernBash()}`,
        HOME: home,
        HTTPS_PROXY: 'http://10.89.0.2:3128',
        BOTROOM_SANDBOX_STATE: files.sandbox,
        BOTROOM_RESTARTS: files.restarts,
        BOTROOM_SESSION_READY: files.sessionReady,
      },
      encoding: 'utf8',
      timeout: 180_000,
    });
    if (result.status !== 0)
      throw new Error(`botroom-desktop exited ${result.status}: ${result.stderr}`);
    if (!existsSync(files.starts)) throw new Error('Chrome did not start');
    return {
      argv: existsSync(files.argv) ? readFileSync(files.argv, 'utf8').trim().split('\n') : [],
      stderr: result.stderr,
    };
  };
  const read = (name: keyof typeof files) =>
    existsSync(files[name]) ? readFileSync(files[name], 'utf8') : '';
  const env = (name: keyof typeof files) =>
    Object.fromEntries(
      read(name)
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    );
  return { root, bin, home, tmp, launch, read, env, profile: join(home, '.config/botroom-chrome') };
}
