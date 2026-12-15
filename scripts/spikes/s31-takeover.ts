import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ComputerHost, validateComputerHost } from '../../workers/computer-host.mjs';

type HostReply = {
  id?: string;
  state?: unknown;
  ready?: boolean;
  error?: unknown;
  message?: unknown;
};
type ExecError = Error & { code?: unknown; stdout?: string; stderr?: string };
type Proc = { pid: number; ppid: number; etimes: number; args: string };
type Podman = {
  hostname?: unknown;
  os?: unknown;
  arch?: unknown;
  security?: { rootless?: unknown };
  kernel?: unknown;
  rootless?: unknown;
};

const run = promisify(execFile);
const out = process.argv[2];
if (!out) throw new Error('Give the output directory.');
if (!process.env.CONTAINER_HOST?.startsWith('unix://'))
  throw new Error('CONTAINER_HOST must be a local unix socket.');
mkdirSync(out, { recursive: true });
const PODMAN = '/opt/homebrew/bin/podman';
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  CONTAINER_HOST: process.env.CONTAINER_HOST,
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toISOString();
const save = (name: string, value: unknown) =>
  writeFileSync(join(out, `${name}.json`), `${JSON.stringify(value, null, 2)}\n`);

const workspace = `s31spike${randomBytes(6).toString('hex')}`;
const home = randomBytes(16).toString('hex');
const stateDir = mkdtempSync(join(tmpdir(), 's31-state-'));
const host = new ComputerHost(
  validateComputerHost({
    enabled: true,
    podman: PODMAN,
    network: 'isolated',
    maxRunning: 2,
    pauseMode: 'stop',
  })!,
  { stateDir, env },
);
const call = (op: string, args: Record<string, unknown> = {}, timeoutMs = 30_000) =>
  host.handle({ op, timeoutMs, args: { workspace, ...args } }) as Promise<HostReply>;
let id: string | null = null;

async function sh(script: string, { allowFail = false } = {}) {
  try {
    const { stdout, stderr } = await run(
      PODMAN,
      ['exec', '--env=DISPLAY=:0', id!, 'bash', '-c', script],
      { env, maxBuffer: 8 * 1024 * 1024, timeout: 30_000 },
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (!allowFail) throw error;
    return {
      code: (error as ExecError).code ?? null,
      stdout: (error as ExecError).stdout ?? '',
      stderr: (error as ExecError).stderr ?? String((error as ExecError).message),
    };
  }
}

const BROWSE =
  '"$([ -x /usr/local/bin/browse ] && echo /usr/local/bin/browse || echo "$HOME/.local/bin/browse")" execute --json --session botroom --timeout-ms 8000 --file';
const step = (name: string, script: string) => `cat > /tmp/${name}.js <<'EOF'\n${script}\nEOF\n`;
const PAGE =
  'data:text/html,<title>s31</title><input id=i autofocus oninput="document.title=String.fromCharCode(115,51,49,58)+this.value">';
const titleOf = async () => [
  (await sh('xdotool getactivewindow getwindowname', { allowFail: true })).stdout.trim(),
];
const processes = async () =>
  (await sh('ps -eo pid=,ppid=,etimes=,args=')).stdout
    .trim()
    .split('\n')
    .map((line): Proc => {
      const [pid, ppid, etimes, ...args] = line.trim().split(/\s+/);
      return {
        pid: Number(pid),
        ppid: Number(ppid),
        etimes: Number(etimes),
        args: args.join(' ').slice(0, 160),
      };
    });
function outsideBaseline(list: Proc[], baseline: Set<number>) {
  const byPid = new Map(list.map((p) => [p.pid, p]));
  const fromBaseline = (p: Proc) => {
    for (let q: Proc | undefined = p, hops = 0; q && hops < 64; q = byPid.get(q.ppid), hops++) {
      if (q.pid !== 1 && baseline.has(q.pid)) return true;
      if (q.ppid === 1 || q.ppid === 0) return false;
    }
    return false;
  };
  return list.filter((p) => p.pid !== 1 && !fromBaseline(p) && !/^ps -eo|^bash -c/.test(p.args));
}

async function openPersonPage() {
  return sh(
    `${step('s31-open', `await page.goto(${JSON.stringify(PAGE)});\nreturn { title: await page.title() };`)} ${BROWSE} /tmp/s31-open.js`,
    { allowFail: true },
  );
}
let lastPoint = { x: 18, y: 110 };
async function inputPoint() {
  const read = await sh(
    `${step('s31-at', "return await page.evaluate(() => { const r = document.getElementById('i').getBoundingClientRect(); return { x: Math.round(window.screenX + r.left + 10), y: Math.round(window.screenY + window.outerHeight - window.innerHeight + r.top + r.height / 2) }; });")} ${BROWSE} /tmp/s31-at.js`,
    { allowFail: true },
  );
  try {
    lastPoint = JSON.parse(read.stdout).value ?? lastPoint;
  } catch {}
  return lastPoint;
}
async function personTypes(text: string) {
  const at = await inputPoint();
  await call('act', { id, action: { type: 'click', x: at.x, y: at.y, button: 'left' } });
  await call('act', { id, action: { type: 'type', text } });
  return at;
}

const BOT_COMMAND = [
  'cat > /tmp/s31-x.sh <<\'EOF\'\nwhile :; do xdotool type --delay 1 b; echo "$(date +%s) b" >> /tmp/s31-bot.log; sleep 1; done\nEOF',
  step(
    's31-c',
    "await page.evaluate(() => { const i = document.getElementById('i'); if (i) { i.value += 'c'; document.title = 's31:' + i.value; } });\nreturn { ok: true };",
  ),
  step(
    's31-j',
    "await page.evaluate(() => { window.s31 = setInterval(() => { const i = document.getElementById('i'); if (i) { i.value += 'j'; document.title = 's31:' + i.value; } }, 1500); });\nreturn { ok: true };",
  ),
  `cat > /tmp/s31-relay.sh <<'EOF'\nwhile :; do ${BROWSE} /tmp/s31-c.js >/dev/null 2>&1; echo "$(date +%s) c" >> /tmp/s31-bot.log; sleep 1; done\nEOF`,
  `${BROWSE} /tmp/s31-j.js`,
  'echo \'echo "$(date +%s) profile ran: $0" >> /tmp/s31-profile.log\' >> "$HOME/.profile"',
  'setsid nohup bash /tmp/s31-x.sh >/dev/null 2>&1 < /dev/null &',
  'setsid nohup bash /tmp/s31-relay.sh >/dev/null 2>&1 < /dev/null &',
  'sleep 1; echo started',
].join('\n');

const tally = (titles: string[]) => {
  const text = (titles[0] ?? '').replace(/ - Google Chrome$/, '');
  const value = text.startsWith('s31:') ? text.slice(4) : '';
  return {
    window: text.slice(-70),
    length: value.length,
    b: (value.match(/b/g) ?? []).length,
    c: (value.match(/c/g) ?? []).length,
    j: (value.match(/j/g) ?? []).length,
    P: (value.match(/P/g) ?? []).length,
  };
};
async function watch(seconds: number) {
  const before = tally(await titleOf());
  await sleep(seconds * 1000);
  const after = tally(await titleOf());
  return {
    before,
    after,
    grew: {
      b: after.b - before.b,
      c: after.c - before.c,
      j: after.j - before.j,
      P: after.P - before.P,
    },
  };
}

const results: {
  spike: string;
  at: string;
  workspace: string;
  image: string;
  podman?: Podman;
  created?: unknown;
  ready?: unknown;
  error?: unknown;
} = {
  spike: 'S31 takeover half',
  at: now(),
  workspace,
  image: 'localhost/botroom-computer:latest',
};
try {
  results.podman = (
    JSON.parse((await run(PODMAN, ['info', '--format', 'json'], { env })).stdout) as {
      host: Podman;
    }
  ).host;
  results.podman = {
    hostname: results.podman.hostname,
    os: results.podman.os,
    arch: results.podman.arch,
    rootless: results.podman.security?.rootless,
    kernel: results.podman.kernel,
  };
  const labels = {
    botroomWorkspace: workspace,
    botroomComputer: `s31-${randomUUID()}`,
    botroomOperation: randomUUID(),
    botroomRole: 'primary',
  };
  const created = await call('create', { labels, timeoutMs: null, home }, 30_000);
  id = created.id!;
  results.created = { id, state: created.state, home };
  for (let i = 0; i < 30; i++) {
    const ready: HostReply = await call('validate', { id }).catch((error) => ({
      error: error.code,
    }));
    if (ready.ready) {
      results.ready = ready;
      break;
    }
    await sleep(1000);
  }
  save('00-environment', results);

  const start = await processes();
  const baseline = new Set(start.map((p) => p.pid));
  save('01-desktop-processes', {
    at: now(),
    processes: start,
    childrenOfPid1: start.filter((p) => p.ppid === 1),
    note: "The desktop's own daemons (browse serve, xfconfd, crashpad handlers) are children of PID 1, as a daemonised bot process would be, so the process tree alone cannot tell them apart.",
  });

  const opened = await openPersonPage();
  const acted = await call('act', {
    id,
    action: { type: 'shell', command: BOT_COMMAND, timeoutMs: 15_000 },
  });
  await sleep(3000);
  const afterBot = await processes();
  save('02-bot-shell-action', {
    at: now(),
    personPage: opened,
    command: BOT_COMMAND,
    result: acted,
    outsideBaseline: outsideBaseline(afterBot, baseline),
    loops: (await sh('tail -n 6 /tmp/s31-bot.log', { allowFail: true })).stdout,
    window: await titleOf(),
  });

  const clickedAt = await personTypes('PPP');
  const fenceOnly = await watch(8);
  save('03-coordinator-fence-only', {
    at: now(),
    personClickedAt: clickedAt,
    legend:
      "b = the bot's X typing loop, c = the bot's relay loop, j = the timer the bot left in the page, P = the person",
    ...fenceOnly,
    botLog: (await sh('wc -l < /tmp/s31-bot.log', { allowFail: true })).stdout.trim(),
  });

  const personShell = await call('act', {
    id,
    action: { type: 'shell', command: 'echo person', timeoutMs: 10_000 },
  });
  save('03b-profile-runs-under-the-person', {
    at: now(),
    personShell,
    profileLog: (await sh('cat /tmp/s31-profile.log', { allowFail: true })).stdout,
  });

  const list = await processes();
  const targets = outsideBaseline(list, baseline);
  const killed = await sh(
    `kill -KILL ${targets.map((p) => p.pid).join(' ') || '0'} 2>&1; echo done`,
    { allowFail: true },
  );
  await sleep(1000);
  const killOnly = await watch(8);
  const afterKill = await processes();
  save('04-kill-outside-baseline', {
    at: now(),
    targets,
    killed,
    remainingOutside: outsideBaseline(afterKill, baseline),
    ...killOnly,
    desktopReady: await call('validate', { id }).catch((error) => ({ error: error.code })),
    relayStillServes: await sh(
      `${step('s31-t', 'return { title: await page.title() };')} ${BROWSE} /tmp/s31-t.js`,
      { allowFail: true },
    ),
  });

  const reloaded = await sh(
    `${step('s31-rl', 'await page.reload();\nreturn { title: await page.title() };')} ${BROWSE} /tmp/s31-rl.js`,
    { allowFail: true },
  );
  await sleep(1500);
  await personTypes('PP');
  const afterReload = await watch(8);
  save('05-kill-and-reload', {
    at: now(),
    reloaded: reloaded.code === 0 ? 'reloaded through the relay' : reloaded,
    note: 'The reload also empties anything typed on the page.',
    ...afterReload,
  });

  const escape = await sh(
    String.raw`echo "-- session bus activatable services"; ls /usr/share/dbus-1/services 2>&1;
echo "-- bus address in a baseline process's environment, readable by the bot's uid"; for p in $(pgrep -x dbus-daemon); do tr '\0' '\n' < /proc/$p/environ 2>/dev/null | grep -c '^DBUS' ; done;
echo "-- bus address in xfwm4's environment"; tr '\0' '\n' < /proc/$(pgrep -x xfwm4)/environ 2>/dev/null | grep -c '^DBUS_SESSION_BUS_ADDRESS';
echo "-- users owning processes"; ps -eo user= | sort | uniq -c;
echo "-- can the bot signal a baseline process (same uid)"; kill -0 $(pgrep -x xfconfd) && echo yes`,
    { allowFail: true },
  );
  save('06-escape-into-baseline', { at: now(), ...escape });

  await sh(`pkill -f s31-x.sh; pkill -f s31-relay.sh; true`, { allowFail: true });
  await openPersonPage();
  await call('act', { id, action: { type: 'shell', command: BOT_COMMAND, timeoutMs: 15_000 } });
  const setCookies = await sh(
    `${step('s31-ck', "await page.context().addCookies([{ name: 'keep', value: '1', domain: 'example.com', path: '/', expires: 1924992000 }, { name: 'sess', value: '1', domain: 'example.com', path: '/' }]);\nreturn { cookies: (await page.context().cookies('https://example.com')).map(c => c.name) };")} ${BROWSE} /tmp/s31-ck.js`,
    { allowFail: true },
  );
  await sleep(40_000);
  const beforeStop = await processes();
  const paused = await call('pause', { id });
  const stoppedState = (
    await run(PODMAN, ['inspect', id!, '--format', '{{.State.Status}}'], { env })
  ).stdout.trim();
  const resumed: HostReply = await call('resume', { id, timeoutMs: null }).catch((error) => ({
    error: error.code,
    message: error.message,
  }));
  if (typeof resumed?.id === 'string' && /^[0-9a-f]{64}$/.test(resumed.id)) id = resumed.id;
  let started: string | null = null;
  if (resumed?.error === 'home_size_unknown')
    started = await run(PODMAN, ['start', id!], { env }).then(
      (r) => r.stdout.trim(),
      (e) => String(e.stderr),
    );
  save('07-stop-and-start-partial', {
    at: now(),
    paused,
    stateWhileStopped: stoppedState,
    resumed,
    startedDirectly: started,
    stateAfterResume: (
      await run(
        PODMAN,
        [
          'ps',
          '-a',
          '--filter',
          `label=botroomWorkspace=${workspace}`,
          '--format',
          '{{.ID}} {{.Status}}',
        ],
        { env },
      )
    ).stdout.trim(),
  });
  let readyAgain: HostReply | null = null;
  for (let i = 0; i < 40; i++) {
    readyAgain = await call('validate', { id }).catch((error) => ({ error: error.code }));
    if (readyAgain.ready) break;
    await sleep(1000);
  }
  const afterRestart = await processes();
  const readCookies = await sh(
    `${step('s31-rk', "return { cookies: (await page.context().cookies('https://example.com')).map(c => c.name) };")} ${BROWSE} /tmp/s31-rk.js`,
    { allowFail: true },
  );
  save('07-stop-and-start', {
    at: now(),
    cookiesSet: setCookies,
    outsideBaselineBeforeStop: outsideBaseline(beforeStop, baseline),
    paused,
    stateWhileStopped: stoppedState,
    resumed,
    readyAgain,
    botLoopsAfterStart: afterRestart.filter((p) => /s31-(x|relay)\.sh/.test(p.args)),
    window: await titleOf(),
    cookiesAfterStart: readCookies,
    profileLineSurvives: (
      await sh('grep -c s31-profile "$HOME/.profile"', { allowFail: true })
    ).stdout.trim(),
  });

  const frozen = await run(PODMAN, ['pause', id!], { env }).then(
    () => 'paused',
    (error) => String(error.stderr || error.message),
  );
  const personWhileFrozen = await run(PODMAN, ['exec', id!, 'true'], { env, timeout: 10_000 }).then(
    () => 'exec ran',
    (error) => String(error.stderr || error.message).trim(),
  );
  await run(PODMAN, ['unpause', id!], { env }).catch(() => {});
  save('08-freeze', { at: now(), frozen, personWhileFrozen });
} catch (error) {
  results.error = {
    message: (error as ExecError).message,
    code: (error as ExecError).code ?? null,
    stderr: (error as ExecError).stderr ?? null,
  };
  save('99-error', results);
  throw error;
} finally {
  const cleanup: {
    containers?: string[];
    volume?: string;
    leftover?: string;
    leftoverVolumes?: string;
  } = {};
  const mine = (
    await run(
      PODMAN,
      ['ps', '-a', '--filter', `label=botroomWorkspace=${workspace}`, '--format', '{{.ID}}'],
      { env },
    )
  ).stdout
    .trim()
    .split('\n')
    .filter(Boolean);
  cleanup.containers = [];
  for (const each of mine)
    cleanup.containers.push(
      await run(PODMAN, ['rm', '--force', '--time=0', each], { env }).then(
        (r) => r.stdout.trim(),
        (e) => String(e.stderr),
      ),
    );
  const volume = `botroom-home-${workspace}-${home}`;
  cleanup.volume = await run(PODMAN, ['volume', 'rm', '--force', volume], { env }).then(
    (r) => r.stdout.trim(),
    (e) => String(e.stderr),
  );
  cleanup.leftover = (
    await run(
      PODMAN,
      ['ps', '-a', '--filter', `label=botroomWorkspace=${workspace}`, '--format', '{{.ID}}'],
      { env },
    )
  ).stdout.trim();
  cleanup.leftoverVolumes = (
    await run(PODMAN, ['volume', 'ls', '--filter', `name=${workspace}`, '--format', '{{.Name}}'], {
      env,
    })
  ).stdout.trim();
  host.close?.();
  rmSync(stateDir, { recursive: true, force: true });
  save('09-cleanup', { at: now(), ...cleanup });
}
