import { randomUUID } from 'node:crypto';
import { actionAllowed, validateAction } from '../protocol/computer-actions.ts';
import {
  browseDestination,
  browseOutcome,
  browseScript,
  FRAME_WAIT_MS,
} from '../protocol/computer-browse.ts';
import { normalizeDoorHosts, TOKEN_SECRET } from '../protocol/computer-egress.ts';
import { PERSON_SHELL, PERSON_COMMAND } from '../person-shell.ts';
import { browserRestarts } from './contain.ts';
import { fail } from './errors.ts';
import { HOME_PATH } from './labels.ts';
import type { ComputerAction } from '../protocol/computer-actions.ts';
import type { ComputerHost } from '../computer-host.ts';
import type {
  ActArgs,
  ActResult,
  ComputerRoute,
  HostFault,
  PerformArgs,
  RunResult,
  ShellResult,
} from './records.ts';

const BROWSE_PROGRAM = `$([ -x /usr/local/bin/browse ] && echo /usr/local/bin/browse || echo ${HOME_PATH}/.local/bin/browse)`;
const SCREENSHOT_LIMIT = 8 * 1024 * 1024;
const SHELL_OUTPUT_LIMIT = 65_536;
const BROWSE_OUTPUT_LIMIT = 262_144;
const NO_SPACE = /No space left on device/;
const PROXY_VARIABLES = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
];
const KEYSYMS: Record<string, string> = {
  enter: 'Return',
  space: 'space',
  tab: 'Tab',
  escape: 'Escape',
  esc: 'Escape',
  backspace: 'BackSpace',
  delete: 'Delete',
  home: 'Home',
  end: 'End',
  page_up: 'Prior',
  page_down: 'Next',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  ctrl: 'ctrl',
  control: 'ctrl',
  alt: 'alt',
  shift: 'shift',
  super: 'super',
};

export async function act(host: ComputerHost, args: ActArgs, workspace: string, deadline: number) {
  let action: ComputerAction;
  try {
    action = validateAction(args.action);
  } catch {
    throw fail('invalid_action', true);
  }
  const container = await host.owned(args.id, workspace, deadline);
  if (container?.State?.Status !== 'running') throw fail('computer_not_running', true);
  const profile =
    container.Config?.Labels?.botroomProfile === 'protected' ? 'protected' : 'general';
  if (!actionAllowed(profile, action)) throw fail('action_not_permitted', true);
  if (args.person !== undefined && typeof args.person !== 'boolean')
    throw fail('invalid_action', true);
  if (args.person === true && action.type === 'browse') throw fail('action_not_permitted', true);
  const egress = await host.prepareEgress(
    args,
    workspace,
    container.Config?.Labels?.botroomHome ?? null,
    deadline,
    container,
  );
  if (args.token != null && (typeof args.token !== 'string' || !TOKEN_SECRET.test(args.token)))
    throw fail('invalid_egress_tokens', true);
  let door: string[] = [];
  try {
    door = args.given == null ? [] : normalizeDoorHosts(args.given);
  } catch {
    throw fail('invalid_egress_tokens', true);
  }
  const publicBrowsing = container.Config?.Labels?.botroomProfile === 'public';
  const publicWeb = args.publicWeb === true;
  if (publicWeb && !egress) throw fail('egress_unavailable', true);
  if ((args.publicBrowsing === true && !publicBrowsing) || (publicBrowsing && !egress))
    throw fail('egress_unavailable', true);
  return host.withDenials(egress, async () => {
    await host.browserDoor(egress, container, args.browserToken, deadline);
    const performed = await host.perform(
      action,
      { ...args, publicBrowsing: publicBrowsing || publicWeb },
      deadline,
      egress,
      door,
    );
    const restarted = await browserRestarts(host, args.id as string, deadline);
    const output = restarted ? { ...performed, browserRestarts: restarted } : performed;
    if (
      action.type !== 'shell' ||
      (output as ShellResult).exitCode === 0 ||
      !NO_SPACE.test((output as ShellResult).output)
    )
      return output;
    return {
      ...output,
      largest: await host.largestFiles(workspace, container.Config?.Labels?.botroomHome, deadline),
    };
  });
}

export async function perform(
  host: ComputerHost,
  action: ComputerAction,
  args: PerformArgs,
  deadline: number,
  egress: ComputerRoute | null,
  door: string[] = [],
): Promise<ActResult> {
  const browseOptions = { exact: true, defaultDeny: !args.publicBrowsing };
  const reach =
    !egress || args.publicBrowsing ? [] : [...((args.egress as string[]) ?? []), ...door];
  if (egress && action.type === 'browse' && action.op === 'open') {
    try {
      browseDestination(action.url, reach, browseOptions);
    } catch (error) {
      return {
        ok: false,
        op: 'open',
        error: (error as HostFault | null)?.code ?? 'browse_origin_denied',
      };
    }
  }
  const exec = ['exec', '--env=DISPLAY=:0', args.id as string];
  const input: (argv: string[]) => Promise<{ ok: boolean }> = async (argv) => {
    await host.podman([...exec, ...argv], { deadline });
    return { ok: true };
  };
  switch (action.type) {
    case 'screenshot': {
      const result = await host.run([...exec, 'botroom-screenshot'], {
        deadline,
        maxBytes: SCREENSHOT_LIMIT + 1,
      });
      const png = result.stdout;
      if (
        result.timedOut ||
        result.code !== 0 ||
        result.overflow ||
        png.length < 8 ||
        !png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      )
        throw fail('invalid_screenshot');
      return { mimeType: 'image/png', data: png.toString('base64') };
    }
    case 'click':
      return input([
        'xdotool',
        'mousemove',
        '--sync',
        String(action.x),
        String(action.y),
        'click',
        { left: '1', middle: '2', right: '3' }[action.button],
      ]);
    case 'type':
      return input(['xdotool', 'type', '--delay', '2', '--', action.text]);
    case 'press':
      return input([
        'xdotool',
        'key',
        '--clearmodifiers',
        '--',
        action.keys
          .map(
            (key) => KEYSYMS[key.toLowerCase()] ?? (/^f\d+$/i.test(key) ? key.toUpperCase() : key),
          )
          .join('+'),
      ]);
    case 'scroll':
      return input([
        'xdotool',
        'click',
        '--repeat',
        String(action.ticks),
        '--delay',
        '20',
        action.direction === 'up' ? '4' : '5',
      ]);
    case 'browse': {
      const budget = Math.min(action.timeoutMs, deadline - host.now());
      if (budget < 1) throw fail('deadline_exceeded', true);
      const scriptTimeout = Math.max(1000, budget - 1500);
      const stepTimeout = Math.max(500, scriptTimeout - 1000 - FRAME_WAIT_MS);
      const stepAction = {
        ...action,
        timeoutMs: stepTimeout,
        frameMs: Math.min(FRAME_WAIT_MS, scriptTimeout - 1000 - stepTimeout),
      };
      const dir = `/tmp/botroom-browse-${randomUUID()}`;
      const command =
        `umask 077 && mkdir -m 700 ${dir} && trap 'rm -rf ${dir}' EXIT && trap 'exit 143' HUP INT TERM && cat > ${dir}/step.js && ` +
        `${BROWSE_PROGRAM} execute --json --session botroom --timeout-ms ${scriptTimeout} --file ${dir}/step.js`;
      let result: RunResult;
      try {
        result = await host.run(['exec', '--interactive', ...exec.slice(1), 'sh', '-lc', command], {
          deadline,
          maxBytes: BROWSE_OUTPUT_LIMIT,
          limitMs: 30_000,
          input: browseScript(stepAction),
        });
      } finally {
        await host
          .run(['exec', args.id as string, 'rm', '-rf', '--', dir], { limitMs: 5000 })
          .catch(() => {});
      }
      if (result.timedOut) return { ok: false, op: action.op, error: 'browse_timeout' };
      const stdout = result.stdout.toString('utf8').slice(0, BROWSE_OUTPUT_LIMIT);
      if (!stdout.trim()) return { ok: false, op: action.op, error: 'browse_unavailable' };
      return browseOutcome(action, stdout, egress ? reach : [], egress ? browseOptions : {});
    }
    case 'shell': {
      const budget = Math.min(action.timeoutMs, deadline - host.now());
      if (budget < 1) throw fail('deadline_exceeded', true);
      const seconds = Math.max(0.001, (budget - Math.min(2000, budget / 10)) / 1000);
      const proxy =
        egress && args.token ? `http://job:${args.token}@${egress.forwarder}:3128` : null;
      const shell =
        args.person === true
          ? [
              ...PERSON_SHELL,
              '/usr/bin/timeout',
              '--signal=TERM',
              '--kill-after=1s',
              `${seconds}s`,
              ...PERSON_COMMAND,
              action.command,
            ]
          : [
              'timeout',
              '--signal=TERM',
              '--kill-after=1s',
              `${seconds}s`,
              'sh',
              '-lc',
              action.command,
            ];
      const result = await host.run(
        [
          ...exec.slice(0, -1),
          ...(proxy ? PROXY_VARIABLES.map((name) => `--env=${name}`) : []),
          args.id as string,
          ...shell,
        ],
        {
          deadline,
          combine: true,
          maxBytes: SHELL_OUTPUT_LIMIT,
          limitMs: 30_000,
          ...(proxy
            ? { env: Object.fromEntries(PROXY_VARIABLES.map((name) => [name, proxy])) }
            : {}),
        },
      );
      if (result.timedOut || !Number.isInteger(result.code)) throw fail('command_outcome_unknown');
      return {
        exitCode: result.code,
        output: result.stdout.toString('utf8'),
        truncatedAtBytes: SHELL_OUTPUT_LIMIT,
      };
    }
  }
  throw fail('invalid_action', true);
}
