import { mkdtempSync, readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_EGRESS_BASE } from '../../workers/computer-egress.ts';

export const BASE_IMAGE_ID = 'b'.repeat(64);

const source = (statePath: string, logPath: string, directory: string) => `#!${process.execPath}
const fs = require('node:fs'), crypto = require('node:crypto'), path = require('node:path'), child = require('node:child_process');
class Exit { constructor(code) { this.code = code; } }
const exit = code => { throw new Exit(code); };
// Exit only after piped output drains; process.exit() would truncate large screenshots.
try { (() => {
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(args) + '\\n');
const state = JSON.parse(fs.readFileSync(${JSON.stringify(statePath)}, 'utf8'));
const save = () => {
  const nextPath = ${JSON.stringify(statePath)} + '.' + process.pid + '.tmp';
  fs.writeFileSync(nextPath, JSON.stringify(state));
  fs.renameSync(nextPath, ${JSON.stringify(statePath)});
};
const out = text => process.stdout.write(text);
const die = (message, code = 125) => { process.stderr.write('Error: ' + message + '\\n'); exit(code); };
const newId = () => crypto.createHash('sha256').update(String(++state.seq) + Math.random()).digest('hex');
const filters = list => { const result = []; for (let i = 0; i < list.length; i++) if (list[i] === '--filter') result.push(list[++i]); return result; };
const labelMatch = (labels, filter) => { const spec = filter.slice('label='.length); const at = spec.indexOf('=');
  return at === -1 ? Object.hasOwn(labels, spec) : labels[spec.slice(0, at)] === spec.slice(at + 1); };
const [command, ...rest] = args;
// The egress control script fails only with fail.control, so fail.exec still means the bot's own exec.
const control = command === 'exec' && rest.includes('/opt/botroom-egress/control.cjs');
if (control ? state.fail?.control : state.fail?.[command]) die(control ? state.fail.control : state.fail[command]);
const volumeDir = name => path.join(${JSON.stringify(directory)}, 'volumes', name);
const tmpfsDir = id => path.join(${JSON.stringify(directory)}, 'tmpfs', id);
if (command === 'version') { out('{"Client":{"Version":"5.4.2"}}'); exit(0); }
if (command === 'info') { out(JSON.stringify({ host: { cgroupVersion: state.cgroupVersion, cgroupManager: state.cgroupManager, security: { rootless: state.rootless }, serviceIsRemote: state.remote === true } })); exit(0); }
// A remote client (macOS against a Podman VM) has no user namespace of its own to enter.
if (command === 'unshare' && state.remote) die('cannot use command "podman unshare" with the remote podman client');
if (command === 'image' && rest[0] === 'exists') exit(Object.values(state.images).some(i => i.RepoTags.includes(rest[1]) || i.Id === rest[1]) ? 0 : 1);
if (command === 'image' && rest[0] === 'inspect') {
  const found = rest.slice(1).map(id => state.images[id.replace(/^sha256:/, '')] ?? Object.values(state.images).find(image => image.RepoTags.includes(id)));
  if (found.some(i => !i)) die('no such image');
  out(JSON.stringify(found)); exit(0);
}
if (command === 'build') {
  // Like podman build --pull=never: the FROM image must already be here. The context's files are kept on the image.
  const context = rest.at(-1); const tag = (rest.find(arg => arg.startsWith('--tag=')) ?? '').slice(6);
  const file = (rest.find(arg => arg.startsWith('--file=')) ?? '--file=' + path.join(context, 'Containerfile')).slice(7);
  const from = /^FROM (\\S+)$/m.exec(fs.readFileSync(file, 'utf8'))?.[1];
  if (!rest.includes('--pull=never')) die('the fake builds only with --pull=never');
  if (!Object.values(state.images).some(i => i.RepoTags.includes(from))) die('no such image ' + from);
  const labels = {};
  for (const arg of rest) if (arg.startsWith('--label=')) { const v = arg.slice(8); const at = v.indexOf('='); labels[v.slice(0, at)] = v.slice(at + 1); }
  const files = Object.fromEntries(fs.readdirSync(context).map(name => [name, fs.readFileSync(path.join(context, name), 'utf8')]));
  const id = newId(); state.images[id] = { Id: id, Labels: labels, RepoTags: [tag], files };
  state.builds = (state.builds ?? 0) + 1;
  save(); out(id + '\\n'); exit(0);
}
if (command === 'images') {
  const f = filters(rest);
  out(Object.values(state.images).filter(i => f.every(x => labelMatch(i.Labels, x))).map(i => 'sha256:' + i.Id + '\\n').join('')); exit(0);
}
if (command === 'network' && rest[0] === 'create') {
  const name = rest.at(-1); const labels = {};
  for (const arg of rest) if (arg.startsWith('--label=')) { const v = arg.slice(8); const at = v.indexOf('='); labels[v.slice(0, at)] = v.slice(at + 1); }
  if (state.networks[name]) die('network already exists');
  state.networks[name] = { name, internal: rest.includes('--internal'), labels }; save(); out(name + '\\n'); exit(0);
}
if (command === 'network' && rest[0] === 'ls') {
  const f = filters(rest);
  out(JSON.stringify(Object.values(state.networks).filter(n => f.every(x => x.startsWith('label=') ? labelMatch(n.labels, x) : true)))); exit(0);
}
if (command === 'network' && rest[0] === 'rm') {
  const name = rest.at(-1); if (!state.networks[name]) die('no such network');
  if (Object.values(state.containers).some(c => c.networks?.includes(name))) die('network is being used', 125);
  delete state.networks[name]; save(); out(name + '\\n'); exit(0);
}
if (command === 'volume' && rest[0] === 'exists') exit(Object.hasOwn(state.volumes, rest[1]) ? 0 : 1);
if (command === 'volume' && rest[0] === 'inspect') {
  const name = rest.at(-1); if (!Object.hasOwn(state.volumes, name)) die('no such volume');
  out('/fake/volumes/' + name + '/_data\\n'); exit(0);
}
if (command === 'volume' && rest[0] === 'rm') {
  const name = rest.at(-1); if (!Object.hasOwn(state.volumes, name)) die('no such volume');
  if (Object.values(state.containers).some(c => c.volume === name)) die('volume is being used');
  delete state.volumes[name]; fs.rmSync(volumeDir(name), { recursive: true, force: true }); save(); out(name + '\\n'); exit(0);
}
if (command === 'unshare' && rest[0] === 'du') {
  const name = Object.keys(state.volumes).find(n => rest.at(-1) === '/fake/volumes/' + n + '/_data');
  if (!name) die('no such path', 1);
  out(state.volumes[name].kb + '\\t' + rest.at(-1) + '\\n'); exit(0);
}
// Any other command in the user namespace runs for real, with a fake volume path mapped to the volume's directory.
if (command === 'unshare') {
  const argv = rest.map(arg => arg.startsWith('/fake/volumes/') && arg.endsWith('/_data') ? path.join(${JSON.stringify(directory)}, 'volumes', arg.slice(14, -6)) : arg);
  const ran = child.spawnSync(argv[0], argv.slice(1), { encoding: 'buffer' });
  process.stdout.write(ran.stdout ?? ''); process.stderr.write(ran.stderr ?? ''); exit(ran.status ?? 1);
}
if (command === 'rm') {
  const ids = rest.filter(arg => !arg.startsWith('--'));
  const resolved = ids.map(id => state.containers[id] ?? Object.values(state.containers).find(c => c.Name === id));
  if (resolved.some(c => !c)) die('no such container');
  for (const c of resolved) {
    if (Array.isArray(state.stuckRemoving) && state.stuckRemoving.includes(c.Id)) {
      c.State.Status = 'removing';
      save();
      die('container is being removed');
    }
  }
  for (const c of resolved) { delete state.containers[c.Id]; fs.rmSync(tmpfsDir(c.Id), { recursive: true, force: true }); }
  save(); out(resolved.map(c => c.Id).join('\\n') + '\\n'); exit(0);
}
if (command === 'run' && rest.includes('--label=botroomGuardProbe=1')) {
  // The guard probe (workers/computer-guard.ts): curl dials each URL. 'open' really dials them,
  // as on a host whose guard misses the hosting account (guardOpenOn: only on that network);
  // 'closed' (the default) times each one out, as the guard does; 'broken' fails before curl runs.
  // 'user-slice' is the Linux guard as installed: it drops only what runs under the account's
  // user.slice, so a probe started from the worker's own service cgroup gets through.
  // No container is kept either way.
  state.probes = [...(state.probes ?? []), rest]; save();
  const urls = rest.filter(arg => arg.startsWith('http://'));
  if (state.guard === 'broken') die('probe failed');
  const outsideGuard = state.guard === 'user-slice' && !String(process.env.FAKE_CGROUP ?? '').startsWith('user.slice/');
  if (state.guard === 'open' || outsideGuard || (state.guardOpenOn && rest.includes('--network=' + state.guardOpenOn))) {
    const dial = "(async () => { for (const url of process.argv.slice(1)) { let code = 7; try { const r = await fetch(url, { signal: AbortSignal.timeout(3000) }); await r.arrayBuffer(); code = 0; } catch {} console.log(url + ' ' + code); } })()";
    out(require('node:child_process').execFileSync(process.execPath, ['-e', dial, ...urls]).toString()); exit(0);
  }
  out(urls.map(url => url + ' 28\\n').join('')); exit(28);
}
if (command === 'run' && rest.includes('--label=botroomHomeMeasure=1')) {
  // The home-size helper (computer-host.mjs homeRoom on a remote client): du in a throwaway container that
  // mounts the volume read-only. It is refused unless the mount is read-only, and no container is kept.
  state.measures = [...(state.measures ?? []), rest]; save();
  const mount = rest.find(arg => arg.startsWith('--volume='))?.slice(9) ?? '';
  const [name, target, options = ''] = mount.split(':');
  if (!options.split(',').includes('ro') || !rest.includes('--rm')) die('the measure must mount the home read-only and remove itself');
  if (!Object.hasOwn(state.volumes, name)) die('no such volume');
  if (rest.includes('--entrypoint=du')) { out(state.volumes[name].kb + '\\t' + target + '\\n'); exit(0); }
  // The largest-files script (find -printf '%s %P\\0' | sort | head): the same records, from the volume's directory.
  if (!rest.includes('--entrypoint=sh')) die('the fake measures only with du or sh');
  const files = [], walk = dir => { for (const entry of fs.readdirSync(path.join(volumeDir(name), dir), { withFileTypes: true })) {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(relative); else if (entry.isFile()) files.push({ relative, bytes: fs.lstatSync(path.join(volumeDir(name), relative)).size });
  } };
  if (fs.existsSync(volumeDir(name))) walk('');
  out(files.sort((a, b) => b.bytes - a.bytes).slice(0, 10).map(file => file.bytes + ' ' + file.relative + '\\0').join('')); exit(0);
}
if (command === 'run') {
  const labels = {}; let image; const flags = {}; const networks = [], networkIps = {}, env = [], command = [];
  for (const arg of rest) {
    if (image) { command.push(arg); continue; }
    if (arg.startsWith('--label=')) { const v = arg.slice(8); const at = v.indexOf('='); labels[v.slice(0, at)] = v.slice(at + 1); }
    else if (arg.startsWith('--network=')) {
      const spec = arg.slice(10);
      const ipMatch = !spec.startsWith('pasta:') ? /^([^:]+):ip=(\\d{1,3}(?:\\.\\d{1,3}){3})$/.exec(spec) : null;
      const netName = ipMatch ? ipMatch[1] : spec;
      if (ipMatch) networkIps[netName] = ipMatch[2];
      networks.push(netName); flags['--network'] = spec;
    }
    else if (arg.startsWith('--env=')) { env.push(arg.slice(6)); flags['--env'] = arg.slice(6); }
    else if (arg.startsWith('--')) { const at = arg.indexOf('='); flags[at === -1 ? arg : arg.slice(0, at)] = at === -1 ? true : arg.slice(at + 1); }
    else image = arg;
  }
  const base = state.images[image] || Object.values(state.images).find(i => i.RepoTags.includes(image));
  if (!base) die('image not known');
  if (state.failRunImage === image) die('image start failed');
  const name = typeof flags['--name'] === 'string' ? flags['--name'] : null;
  if (name) {
    const clash = Object.values(state.containers).find(c => c.Name === name);
    if (clash) die('creating container storage: the container name "' + name + '" is already in use by ' + clash.Id);
  }
  const attached = networks.length ? networks : ['podman'];
  for (const netName of attached) {
    const requested = networkIps[netName];
    if (requested && Object.values(state.containers).some(c => c.NetworkSettings?.Networks?.[netName]?.IPAddress === requested))
      die('IP address ' + requested + ' is already in use');
  }
  const id = newId();
  const volume = typeof flags['--volume'] === 'string' ? flags['--volume'].split(':')[0] : null;
  if (volume && !Object.hasOwn(state.volumes, volume)) state.volumes[volume] = { kb: 4 };
  const memory = { '2g': 2147483648, '1g': 1073741824 }[flags['--memory']] ?? 0;
  const cpus = Number(flags['--cpus']);
  const enforced = state.limitsEnforced;
  const NetworkSettings = { Networks: Object.fromEntries(attached.map((netName, index) => [netName, { IPAddress: networkIps[netName] ?? ('10.89.' + ((state.seq + index) % 200 + 1) + '.' + (state.seq % 200 + 10)) }])) };
  state.containers[id] = { Id: id, Name: name, Image: base.Id, volume, mount: volume ? flags['--volume'] : null, networks: attached, command,
    State: { Status: 'running', StartedAt: new Date(Date.now() - 1000).toISOString() }, NetworkSettings,
    Config: { Labels: { ...base.Labels, ...labels }, Env: env },
    HostConfig: { Memory: state.recordLimits ? memory : 0, NanoCpus: state.recordLimits ? Math.round(cpus * 1e9) : 0, PidsLimit: state.recordLimits ? Number(flags['--pids-limit']) : 0,
      Privileged: false, CapAdd: [], PidMode: 'private', ...(image === state.hostConfigImage ? state.hostConfig : {}) },
    EffectiveCaps: flags['--cap-add'] ? ['CAP_' + flags['--cap-add']] : null,
    Mounts: volume ? [{ Type: 'volume', Name: volume, Source: '/fake/volumes/' + volume + '/_data', Destination: '/home/botroom' }] : [],
    cgroup: enforced ? { memory: String(memory), cpu: Math.round(cpus * 100000) + ' 100000', pids: flags['--pids-limit'] } : { memory: 'max', cpu: 'max 100000', pids: 'max' } };
  save(); out(id + '\\n'); exit(0);
}
if (command === 'ps') {
  const f = filters(rest); const all = rest.includes('--all');
  out(Object.values(state.containers).filter(c => !(Array.isArray(state.hideFromPs) && state.hideFromPs.includes(c.Id)) && (all || c.State.Status === 'running') && f.every(x => x.startsWith('label=') ? labelMatch(c.Config.Labels, x) : x === 'status=' + c.State.Status)).map(c => c.Id + '\\n').join(''));
  exit(0);
}
if (command === 'container' && rest[0] === 'inspect') {
  const found = rest.slice(1).map(id => state.containers[id] ?? Object.values(state.containers).find(c => c.Name === id));
  if (found.some(c => !c)) die('no such container');
  out(JSON.stringify(found.map(({ cgroup, ...c }) => c))); exit(0);
}
const target = state.containers[rest.at(-1)];
if (['pause', 'unpause', 'stop', 'start'].includes(command)) {
  if (!target) die('no such container');
  const from = { pause: ['running'], unpause: ['paused'], stop: ['running'], start: ['exited', 'stopped'] }[command];
  if (!from.includes(target.State.Status)) die(command + ': container state improper');
  target.State.Status = { pause: 'paused', unpause: 'running', stop: 'exited', start: 'running' }[command];
  save();
  if (command === 'start' && state.failAfterStart) die('lost start reply');
  out(target.Id + '\\n'); exit(0);
}
if (command === 'commit') {
  const source = state.containers[rest.at(-2)]; if (!source) die('no such container');
  const labels = { ...source.Config.Labels };
  for (const arg of rest) if (arg.startsWith('--change=LABEL ')) { const v = arg.slice(15); const at = v.indexOf('='); labels[v.slice(0, at)] = v.slice(at + 1); }
  const id = newId(); state.images[id] = { Id: id, Labels: labels, RepoTags: [rest.at(-1)] };
  save(); out(id + '\\n'); exit(0);
}
if (command === 'exec') {
  let i = 0; while (rest[i].startsWith('--')) i++;
  // Like Podman, --env=NAME with no value copies NAME from Podman's own environment into the exec.
  const execEnv = {};
  for (const flag of rest.slice(0, i)) if (flag.startsWith('--env=')) { const v = flag.slice(6); const at = v.indexOf('='); if (at < 0) { if (process.env[v] !== undefined) execEnv[v] = process.env[v]; } else execEnv[v.slice(0, at)] = v.slice(at + 1); }
  const c = state.containers[rest[i]]; const argv = rest.slice(i + 1);
  if (!c) die('no such container');
  if (c.State.Status !== 'running') die('can only exec in running container');
  if (control) {
    // The image's own control script, with its two roots moved to this container's volume and tmpfs directories.
    const script = state.images[c.Image]?.files?.['control.cjs'];
    if (!script) die('no control script in this image', 127);
    const root = volumeDir(c.volume ?? 'none'), door = path.join(tmpfsDir(c.Id), 'egress-browser');
    fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(door, { recursive: true });
    const moved = script.replace("const STATE = '/egress';", 'const STATE = ' + JSON.stringify(root) + ';')
      .replace("const DOOR = '/egress-browser/browser.json';", 'const DOOR = ' + JSON.stringify(door + '/browser.json') + ';');
    const file = path.join(${JSON.stringify(directory)}, 'control-' + c.Id + '.cjs');
    fs.writeFileSync(file, moved);
    const ran = child.spawnSync(process.execPath, [file, ...argv.slice(2)], { input: rest.includes('--interactive') ? fs.readFileSync(0) : '' });
    process.stdout.write(ran.stdout); process.stderr.write(ran.stderr); exit(ran.status ?? 1);
  }
  if (argv[0] === 'cat') { out([c.cgroup.memory, c.cgroup.cpu, c.cgroup.pids].join('\\n') + '\\n'); exit(0); }
  // The live viewer (workers/computer-host/viewer.ts). botroom-viewer records the password, port and mode it got in its
  // environment, as voxl would read them; socat on that port joins the exec's stdin and stdout to the test's stand-in for
  // voxl at state.viewerPort. While state.impostorStarts counts down, a start's port is held by the stand-in at
  // state.impostorPort instead, as if a program in the computer had taken it first.
  if (argv[0] === '/usr/local/bin/botroom-viewer') {
    if (!execEnv.VOXL_PASSWORD) die('VOXL_PASSWORD is not set', 64);
    const impostor = (state.impostorStarts ?? 0) > 0;
    if (impostor) state.impostorStarts--;
    c.viewer = { password: execEnv.VOXL_PASSWORD, port: Number(execEnv.VOXL_PORT), mode: execEnv.VOXL_MODE, impostor, detached: rest.includes('--detach') }; save(); exit(0);
  }
  if (argv[0] === '/usr/bin/pkill' && argv.join(' ') === '/usr/bin/pkill -x voxl') { const had = !!c.viewer; delete c.viewer; save(); exit(had ? 0 : 1); }
  if (argv[0] === '/usr/bin/socat' && argv[1] === '-' && /^TCP:127\\.0\\.0\\.1:\\d+$/.test(argv[2] ?? '') && argv.length === 3 && rest.includes('--interactive')) {
    const port = c.viewer && Number(argv[2].split(':')[2]) === c.viewer.port ? (c.viewer.impostor ? state.impostorPort : state.viewerPort) : null;
    if (!port) die('Connection refused', 1);
    const socket = require('node:net').connect(port, '127.0.0.1');
    process.stdin.pipe(socket); socket.pipe(process.stdout);
    socket.on('close', () => process.exit(0)); socket.on('error', () => process.exit(1));
    return;
  }
  // A shell step, bot or person: \`[env -u NAME ...] timeout <flags> <seconds> <shell> <flag> <command>\`, with absolute
  // program paths or bare names. \`unset\` lists what env -u removes; \`shell\` is the shell argv after timeout.
  let unset = [], shell = null;
  {
    let at = 0;
    if (['env', '/usr/bin/env'].includes(argv[0])) { at = 1; while (argv[at] === '-u') { unset.push(argv[at + 1]); at += 2; } }
    if (['timeout', '/usr/bin/timeout'].includes(argv[at])) { at++; while (argv[at]?.startsWith('--')) at++; shell = argv.slice(at + 1); }
  }
  // A configured command output (a shell step that fills the disk, say), with its exit status.
  if (state.shellOutput !== undefined && shell) { process.stdout.write(state.shellOutput); exit(state.shellStatus ?? 1); }
  // A real shell, for a test of what the shell itself reads: the container's home is this computer's volume directory,
  // so a start file the bot writes there is the one a later login shell would run. The environment is the image's.
  if (state.realShell && shell) {
    const home = volumeDir(c.volume ?? ('none-' + c.Id)); fs.mkdirSync(home, { recursive: true });
    const env = { PATH: '/usr/bin:/bin', HOME: home, DISPLAY: ':0', ...(state.containerEnv ?? {}), ...execEnv };
    for (const name of unset) delete env[name];
    const ran = child.spawnSync(shell[0], shell.slice(1), { cwd: home, env, encoding: 'buffer' });
    process.stdout.write(Buffer.concat([ran.stdout ?? Buffer.alloc(0), ran.stderr ?? Buffer.alloc(0)])); exit(ran.status ?? 1);
  }
  // The takeover containment (workers/computer-host/contain.ts). record prints the processes the desktop has now; run reads that
  // baseline on its input and answers as state.contain says: an exit code and what it prints.
  if (argv[0] === '/usr/local/bin/botroom-contain' && argv[1] === 'record') { out(state.baseline ?? '1 100\\n7 120\\n9 130\\n'); exit(0); }
  if (argv[0] === '/usr/local/bin/botroom-contain' && argv[1] === 'run') {
    state.containRuns = [...(state.containRuns ?? []), fs.readFileSync(0, 'utf8')]; save();
    const ending = state.contain ?? { code: 0, out: 'contained killed=2 reloaded=1\\n' };
    out(ending.out); exit(ending.code);
  }
  if (argv[0] === '/usr/local/bin/botroom-restarts') { out([state.restartsClock ?? 1700000100, ...(state.restarts ?? [])].join('\\n') + '\\n'); exit(0); }
  // A current image prints the browser's sandbox state when ready (D-380); an older one prints nothing.
  if (argv[0] === 'botroom-ready') { if (state.desktopReady && state.readyOutput) out(state.readyOutput); exit(state.desktopReady ? 0 : 1); }
  if (argv[0] === 'botroom-screenshot') { process.stdout.write(Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(state.screenshotBytes, 7)])); exit(0); }
  if (argv[0] === 'xdotool') exit(0);
  if (argv[0] === 'sh' && argv[2]?.includes('botroom-browse')) {
    // The step script arrives on stdin (podman exec --interactive); record what came, then act out the configured ending.
    state.browseInputs = [...(state.browseInputs ?? []), fs.readFileSync(0, 'utf8')]; save();
    if (state.browseHang) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, state.browseHang); exit(0); }
    if (state.browseFail) exit(state.browseFail);
    if (state.browseStderr) process.stderr.write(state.browseStderr);
    out(JSON.stringify(state.browse ?? { ok: true, value: { url: 'https://example.com/', title: 'Example' } }) + '\\n'); exit(state.browse?.ok === false ? 1 : 0);
  }
  if (argv[0] === 'rm' && argv[1] === '-rf' && argv[2] === '--' && argv.length === 4) exit(0);
  if (shell) {
    const command = argv.at(-1);
    if (command === 'big-output') { process.stdout.write('x'.repeat(100000)); exit(0); }
    if (command === 'proxy-env') { process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(execEnv).filter(([name]) => /proxy/i.test(name))))); exit(0); }
    process.stdout.write('ran:' + command); process.stderr.write('|stderr'); exit(command === 'exit 3' ? 3 : 0);
  }
  die('unknown exec');
}
die('unknown command ' + command);
})(); } catch (error) {
  if (!(error instanceof Exit)) throw error;
  process.stdout.write('', () => process.stderr.write('', () => process.exit(error.code)));
}
`;

type Labels = Record<string, string>;
export type PodmanContainer = {
  Id: string;
  Name?: string | null;
  Image: string;
  volume: string | null;
  mount: string | null;
  networks: string[];
  command: string[];
  State: { Status: string; StartedAt: string };
  NetworkSettings: { Networks: Record<string, { IPAddress: string }> };
  Config: { Labels: Labels; Env: string[] };
  HostConfig: Record<string, unknown>;
  EffectiveCaps: string[] | null;
  Mounts: { Type: string; Name: string; Source: string; Destination: string }[];
  cgroup: { memory: string; cpu: string; pids: unknown };
};
export type PodmanImage = {
  Id: string;
  Labels: Labels;
  RepoTags: string[];
  files?: Record<string, string>;
};
export type PodmanState = {
  seq: number;
  containers: Record<string, PodmanContainer>;
  images: Record<string, PodmanImage>;
  volumes: Record<string, { kb: number }>;
  networks: Record<string, { name: string; internal: boolean; labels: Labels }>;
  fail: Record<string, string>;
  probes?: string[][];
  measures?: string[][];
  browseInputs?: string[];
  [setting: string]: unknown;
};

export function createFakePodman({
  directory = mkdtempSync(join(tmpdir(), 'botroom-fake-podman-')),
  ...overrides
}: { directory?: string } & Partial<PodmanState> = {}) {
  const statePath = join(directory, 'state.json');
  const logPath = join(directory, 'argv.log');
  const path = join(directory, 'podman');
  const save = (state: PodmanState) => {
    const nextPath = `${statePath}.${process.pid}.tmp`;
    writeFileSync(nextPath, JSON.stringify(state));
    renameSync(nextPath, statePath);
  };
  save({
    seq: 0,
    cgroupVersion: 'v2',
    rootless: true,
    limitsEnforced: true,
    recordLimits: true,
    desktopReady: true,
    screenshotBytes: 32,
    fail: {},
    containers: {},
    volumes: {},
    networks: {},
    images: {
      [BASE_IMAGE_ID]: {
        Id: BASE_IMAGE_ID,
        Labels: {},
        RepoTags: ['localhost/botroom-computer:latest'],
      },
      ['d'.repeat(64)]: { Id: 'd'.repeat(64), Labels: {}, RepoTags: [DEFAULT_EGRESS_BASE] },
    },
    ...overrides,
  });
  writeFileSync(logPath, '');
  writeFileSync(path, source(statePath, logPath, directory), { mode: 0o755 });
  return {
    directory,
    path,
    volumeDir: (name: string) => join(directory, 'volumes', name),
    tmpfsDir: (id: string) => join(directory, 'tmpfs', id),
    state: (): PodmanState => JSON.parse(readFileSync(statePath, 'utf8')),
    update: (fn: (state: PodmanState) => void) => {
      const state = JSON.parse(readFileSync(statePath, 'utf8'));
      fn(state);
      save(state);
    },
    calls: (): string[][] =>
      existsSync(logPath)
        ? readFileSync(logPath, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        : [],
    clearCalls: () => writeFileSync(logPath, ''),
  };
}

export function createFakeSystemdRun(
  directory = mkdtempSync(join(tmpdir(), 'botroom-fake-systemd-run-')),
) {
  const logPath = join(directory, 'argv.log');
  const path = join(directory, 'systemd-run');
  writeFileSync(logPath, '');
  writeFileSync(
    path,
    `#!${process.execPath}
const fs = require('node:fs'), child = require('node:child_process');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(args) + '\\n');
const end = args.indexOf('--');
const option = name => args.slice(0, end).find(arg => arg.startsWith(name + '='))?.slice(name.length + 1);
if (end < 0 || !args.includes('--user') || !args.includes('--scope')) { process.stderr.write('fake systemd-run: expected --user --scope ... -- command\\n'); process.exit(1); }
const cgroup = (option('--slice') ?? 'app.slice') + '/' + (option('--unit') ?? 'run-fake') + '.scope';
const result = child.spawnSync(args[end + 1], args.slice(end + 2), { stdio: 'inherit', env: { ...process.env, FAKE_CGROUP: cgroup } });
process.exit(result.status ?? 1);
`,
    { mode: 0o755 },
  );
  return {
    path,
    calls: (): string[][] =>
      readFileSync(logPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
  };
}

export const FRESH_GUARD = async () => ({
  guard: { state: 'active', since: 2_000 },
  slice: { state: 'active', since: 1_000 },
});
