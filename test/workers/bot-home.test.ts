import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
  existsSync,
  lstatSync,
  readlinkSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkerAgent } from '../../workers/agent.mjs';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { DispatchedJob } from '../../workers/agent.mjs';

const TEMP = realpathSync(process.env.BOTROOM_TEST_TMPDIR || tmpdir());
const CREDENTIALS = {
  SSH_AUTH_SOCK: '/tmp/agent.sock',
  SSH_AGENT_PID: '42',
  AWS_PROFILE: 'person',
  AWS_SECRET_ACCESS_KEY: 'sentinel',
  GOOGLE_APPLICATION_CREDENTIALS: '/person/key.json',
  GH_TOKEN: 'sentinel',
  GITHUB_TOKEN: 'sentinel',
  NPM_TOKEN: 'sentinel',
  OP_SESSION_my: 'sentinel',
};

function withEnv(t: TestContext, values: Record<string, string>) {
  const before = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [key, value] of Object.entries(before))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  });
}

function worker(t: TestContext, extra = {}, options = {}) {
  const dir = mkdtempSync(join(TEMP, 'botroom-bot-home-'));
  mkdirSync(join(dir, 'w'));
  const config = {
    coordinatorUrl: 'http://127.0.0.1:1',
    name: 'Mac',
    stateDir: join(dir, 'state'),
    workspaces: { w: join(dir, 'w') },
    generalExecution: true,
    ...extra,
  };
  const agent = new WorkerAgent(config, {
    send: () => {},
    shellBinary: () => '/bin/sh',
    ...options,
  });
  t.after(() => agent.close());
  agent.loginPath = async () => '/usr/bin:/bin';
  agent.installedBinary = async () => false;
  return { dir, agent, state: realpathSync(join(dir, 'state')) };
}

const shell = (id: string, command: string, botId = 'bot-a'): DispatchedJob => ({
  id,
  kind: 'shell',
  workspaceId: '~',
  botId,
  command,
  timeoutMs: 5000,
  deadline: Date.now() + 5000,
});
function envOf(agent: WorkerAgent, id: string) {
  const result = JSON.parse(agent.row(id)!.result!);
  assert.equal(agent.row(id)!.status, 'completed', JSON.stringify(result));
  return Object.fromEntries(
    result.output
      .trim()
      .split('\n')
      .map((line: string) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
}

test("a shell job runs with its own bot's 0700 HOME, XDG folders inside it, and no credential variables", async (t) => {
  withEnv(t, CREDENTIALS);
  const { agent, state } = worker(t);
  await agent.execute(shell('env-a', 'env'), 1);
  const env = envOf(agent, 'env-a');
  const home = join(state, 'bot-homes', 'bot-a');
  assert.equal(env.HOME, home);
  assert.equal(env.XDG_CONFIG_HOME, join(home, '.config'));
  assert.equal(env.XDG_DATA_HOME, join(home, '.local/share'));
  assert.equal(env.XDG_CACHE_HOME, join(home, '.cache'));
  assert.equal(statSync(home).mode & 0o777, 0o700);
  for (const key of Object.keys(CREDENTIALS))
    assert.equal(env[key], undefined, `${key} reached the bot's shell`);
  assert.ok(env.PATH.startsWith(`${join(state, 'bot-bin')}:`), 'bot-bin goes first on PATH');
  assert.equal(
    env.PATH.slice(join(state, 'bot-bin').length + 1),
    '/usr/bin:/bin',
    "the person's login PATH follows",
  );
  await agent.execute(shell('env-b', 'env', 'bot-b'), 1);
  assert.equal(
    envOf(agent, 'env-b').HOME,
    join(state, 'bot-homes', 'bot-b'),
    'another bot gets its own home',
  );
});

test('a shell or native job without a valid bot id fails closed before any process starts', async (t) => {
  const { agent, dir } = worker(t);
  const marker = join(dir, 'ran');
  await agent.execute({ ...shell('no-bot', `touch ${marker}`), botId: undefined }, 1);
  await agent.execute(shell('bad-bot', `touch ${marker}`, '../escape'), 1);
  const binary = join(dir, 'native');
  writeFileSync(binary, `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o700 });
  agent.config.engines = { claude: { binary }, codex: { binary } };
  const native = [];
  for (const engine of ['claude', 'codex'] as const)
    for (const botId of [undefined, '../escape']) {
      const id = `${engine}-${botId ? 'bad' : 'no'}-bot`;
      native.push(id);
      await agent.execute(
        {
          id,
          kind: 'agent',
          engine,
          botId,
          workspaceId: 'w',
          prompt: 'hello',
          deadline: Date.now() + 5000,
        },
        1,
      );
    }
  for (const id of ['no-bot', 'bad-bot', ...native]) {
    assert.equal(agent.row(id)!.status, 'failed');
    assert.match(JSON.parse(agent.row(id)!.result!).error, /bot id/);
  }
  assert.equal(existsSync(marker), false);
});

test("a bot's ssh reads only its own ~/.ssh, and a signed-in CLI runs with the person's HOME", async (t) => {
  withEnv(t, {
    XDG_STATE_HOME: '/person/.local/state',
    XDG_RUNTIME_DIR: '/run/user/1000',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
  });
  const { agent, dir, state } = worker(t);
  const fakeSsh = join(dir, 'ssh');
  writeFileSync(fakeSsh, '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o700 });
  const fakeGh = join(dir, 'gh');
  writeFileSync(
    fakeGh,
    '#!/bin/sh\necho "HOME=$HOME"\necho "XDG=${XDG_CONFIG_HOME-unset}"\necho "XDG_STATE_HOME=${XDG_STATE_HOME-unset}"\necho "XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR-unset}"\necho "DBUS_SESSION_BUS_ADDRESS=${DBUS_SESSION_BUS_ADDRESS-unset}"\necho "PATH=$PATH"\n',
    { mode: 0o700 },
  );
  agent.installedBinary = async (name) => ({ ssh: fakeSsh, gh: fakeGh })[name] || false;
  await agent.execute(shell('plain', 'env'), 1);
  const plain = envOf(agent, 'plain');
  assert.equal(plain.XDG_RUNTIME_DIR, undefined);
  assert.equal(plain.DBUS_SESSION_BUS_ADDRESS, undefined);
  await agent.execute(shell('ssh', 'ssh git@example.com'), 1);
  const argv = JSON.parse(agent.row('ssh')!.result!).output.trim().split('\n');
  const home = join(state, 'bot-homes', 'bot-a');
  assert.deepEqual(argv.slice(0, 2), ['-F', `${home}/.ssh/config`]);
  assert.ok(
    argv.includes('IdentityAgent=none') &&
      argv.includes('IdentitiesOnly=yes') &&
      argv.includes(`IdentityFile=${home}/.ssh/id_ed25519`),
  );
  assert.equal(argv.at(-1), 'git@example.com');
  assert.equal(readFileSync(join(home, '.ssh', 'config'), 'utf8'), '');
  await agent.execute(shell('gh', 'gh auth status'), 1);
  const gh = envOf(agent, 'gh');
  assert.equal(gh.HOME, homedir(), "a signed-in CLI keeps the person's own sign-in");
  assert.equal(gh.XDG_STATE_HOME, '/person/.local/state');
  assert.equal(gh.XDG_RUNTIME_DIR, '/run/user/1000');
  assert.equal(gh.DBUS_SESSION_BUS_ADDRESS, 'unix:path=/run/user/1000/bus');
  assert.equal(gh.PATH, '/usr/bin:/bin', 'and does not see bot-bin');
});

test("a bot that swaps its ~/.ssh/config for a link to the person's gets an empty file back", async (t) => {
  const { agent, dir, state } = worker(t);
  await agent.execute(shell('first', 'true'), 1);
  const person = join(dir, 'person-ssh-config');
  writeFileSync(person, 'Host *\n  IdentityFile ~/.ssh/person\n');
  const config = join(state, 'bot-homes', 'bot-a', '.ssh', 'config');
  await agent.execute(shell('swap', `rm ${config} && ln -s ${person} ${config}`), 1);
  await agent.execute(shell('after', 'true'), 1);
  assert.equal(lstatSync(config).isSymbolicLink(), false);
  assert.equal(readFileSync(config, 'utf8'), '');
});

test("a connector job keeps the person's HOME, and the credential variables never reach any child", async (t) => {
  withEnv(t, CREDENTIALS);
  const { agent, dir } = worker(t);
  const gog = join(dir, 'gog');
  writeFileSync(
    gog,
    '#!/bin/sh\necho "HOME=$HOME"\nenv | grep -E "^(SSH_AUTH_SOCK|GH_TOKEN|GITHUB_TOKEN|NPM_TOKEN|OP_SESSION_)" || true\n',
    { mode: 0o700 },
  );
  agent.connectorBinary = async () => gog;
  const result = await agent.connector(
    fake<Parameters<WorkerAgent['connector']>[0]>({
      cli: 'gog',
      operation: 'drive_search',
      account: 'owner@example.com',
      params: { query: 'budget' },
      deadline: Date.now() + 5000,
    }),
    new AbortController().signal,
  );
  assert.equal(result.output!.trim(), `HOME=${homedir()}`);
});

test('a connector job names a registered CLI before any shell looks it up', async (t) => {
  const { agent } = worker(t);
  const probed: string[] = [];
  agent.connectorBinary = async (cli) => {
    probed.push(cli);
    return false;
  };
  const job = (cli: unknown) =>
    fake<Parameters<WorkerAgent['connector']>[0]>({
      cli,
      operation: 'drive_search',
      account: 'owner@example.com',
      params: { query: 'budget' },
      deadline: Date.now() + 5000,
    });
  await assert.rejects(
    agent.connector(job('gog; touch /tmp/botroom-owned'), new AbortController().signal),
    /registered connector CLI/,
  );
  assert.deepEqual(probed, []);
  await assert.rejects(
    agent.connector(job('gog'), new AbortController().signal),
    /gog is not installed/,
  );
  assert.deepEqual(probed, ['gog']);
});

const NATIVE_RECORDER = (file: string, engine: string) => `
const fs = require('node:fs');
const args = process.argv.slice(2);
const record = () => fs.appendFileSync(${JSON.stringify(file)}, JSON.stringify({ engine: ${JSON.stringify(engine)}, HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME, SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK, GH_TOKEN: process.env.GH_TOKEN }) + '\\n');
`;

test("native agent jobs start in the bot's home: Claude with only its own sign-in linked in, Codex with CODEX_HOME", async (t) => {
  withEnv(t, CREDENTIALS);
  const { agent, dir, state } = worker(t);
  const log = join(dir, 'native.log');
  const claude = join(dir, 'claude.cjs');
  writeFileSync(
    claude,
    `#!${process.execPath}\n${NATIVE_RECORDER(log, 'claude')}
if (args[0] === '--version') { console.log('2.1.300 (Claude Code)'); process.exit(); }
if (args.includes('auth')) { record(); console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'})); process.exit(); }
const id = args[args.indexOf('--session-id')+1];
let text=''; process.stdin.on('data',c=>text+=c); process.stdin.on('end',()=>{ record();
 console.log(JSON.stringify({type:'system',subtype:'init',apiKeySource:'none',model:'fixture',session_id:id}));
 console.log(JSON.stringify({type:'result',subtype:'success',result:'ok',permission_denials:[],session_id:id}));
});`,
    { mode: 0o700 },
  );
  const codex = join(dir, 'codex.cjs');
  writeFileSync(
    codex,
    `#!${process.execPath}\n${NATIVE_RECORDER(log, 'codex')}
const send=m=>console.log(JSON.stringify(m)); let session='thread-fixture';
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{ const m=JSON.parse(line);
 if(m.method==='initialize') { record(); send({id:m.id,result:{}}); }
 else if(m.method==='account/read') send({id:m.id,result:{account:{type:'chatgpt',planType:'plus'},requiresOpenaiAuth:true}});
 else if(m.method==='model/list') send({id:m.id,result:{data:[{id:'fixture',model:'fixture'}]}});
 else if(m.method==='thread/start') send({id:m.id,result:{thread:{id:session}}});
 else if(m.method==='turn/start') { send({id:m.id,result:{turn:{id:'t'}}}); send({method:'turn/started',params:{threadId:session,turn:{id:'t'}}});
  send({method:'item/started',params:{threadId:session,item:{id:'i',type:'agentMessage'}}});
  send({method:'item/agentMessage/delta',params:{threadId:session,delta:'ok'}});
  send({method:'turn/completed',params:{threadId:session,turn:{id:'t',status:'completed'}}}); }
});`,
    { mode: 0o700 },
  );
  agent.config.engines = { claude: { binary: claude }, codex: { binary: codex } };
  const personHome = mkdtempSync(join(TEMP, 'botroom-person-'));
  mkdirSync(join(personHome, '.claude'));
  writeFileSync(join(personHome, '.claude.json'), '{}');
  agent.personHome = () => personHome;
  for (const engine of ['claude', 'codex'] as const) {
    await agent.execute(
      {
        id: `native-${engine}`,
        kind: 'agent',
        engine,
        botId: 'bot-a',
        workspaceId: 'w',
        prompt: 'hello',
        deadline: Date.now() + 5000,
      },
      1,
    );
    assert.equal(
      agent.row(`native-${engine}`)!.status,
      'completed',
      agent.row(`native-${engine}`)!.result!,
    );
  }
  const seen = readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const claudeHome = join(state, 'bot-homes-claude', 'bot-a');
  for (const entry of seen) {
    assert.equal(entry.SSH_AUTH_SOCK, undefined);
    assert.equal(entry.GH_TOKEN, undefined);
    if (entry.engine === 'claude') {
      assert.equal(entry.HOME, claudeHome);
      assert.equal(entry.CODEX_HOME, undefined);
    } else {
      assert.equal(entry.HOME, join(state, 'bot-homes', 'bot-a'));
      assert.equal(entry.CODEX_HOME, join(personHome, '.codex'));
    }
  }
  assert.deepEqual([...new Set(seen.map((entry) => entry.engine))].sort(), ['claude', 'codex']);
  assert.equal(readlinkSync(join(claudeHome, '.claude')), join(personHome, '.claude'));
  assert.equal(readlinkSync(join(claudeHome, '.claude.json')), join(personHome, '.claude.json'));
  assert.equal(
    existsSync(join(state, 'bot-homes', 'bot-a', '.claude')),
    false,
    "the shell home never holds Claude's sign-in",
  );
  const config = join(claudeHome, '.claude.json');
  await import('node:fs').then((fs) => {
    fs.rmSync(config);
    fs.writeFileSync(config, '{"copy":true}');
  });
  await agent.execute(
    {
      id: 'native-claude-2',
      kind: 'agent',
      engine: 'claude',
      botId: 'bot-a',
      workspaceId: 'w',
      prompt: 'again',
      deadline: Date.now() + 5000,
    },
    1,
  );
  assert.equal(readlinkSync(config), join(personHome, '.claude.json'));
});

test('a configured command still runs as the person, with their HOME', async (t) => {
  withEnv(t, CREDENTIALS);
  const { agent } = worker(t, { commands: { whoami: { binary: '/usr/bin/env' } } });
  await agent.execute(
    {
      id: 'command',
      kind: 'command',
      command: 'whoami',
      args: [],
      workspaceId: 'w',
      botId: 'bot-a',
      deadline: Date.now() + 5000,
    },
    1,
  );
  const env = envOf(agent, 'command');
  assert.equal(env.HOME, process.env.HOME);
  for (const key of ['SSH_AUTH_SOCK', 'GH_TOKEN', 'GITHUB_TOKEN', 'AWS_PROFILE'])
    assert.equal(env[key], undefined, key);
});

test('Full access uses the personal profile for unlisted tools without forwarding tokens', async (t) => {
  const { agent, dir, state } = worker(t);
  const config = join(dir, 'custom');
  mkdirSync(config);
  writeFileSync(join(config, 'profile'), 'personal');
  writeFileSync(
    join(dir, 'sample-cli'),
    '#!/bin/sh\necho "profile=$(cat "$XDG_CONFIG_HOME/profile")"\nenv\n',
    { mode: 0o700 },
  );
  agent.personHome = () => dir;
  agent.loginPath = async () => dir + ':/usr/bin:/bin';
  withEnv(t, { ...CREDENTIALS, XDG_CONFIG_HOME: config });
  await agent.execute({ ...shell('personal', 'sample-cli'), personalProfile: true }, 1);
  const env = envOf(agent, 'personal');
  assert.equal(env.HOME, dir);
  assert.equal(env.profile, 'personal');
  assert.equal(env.PATH, await agent.loginPath());
  assert.equal(env.BOTROOM_BOT_HOME, join(state, 'bot-homes', 'bot-a'));
  for (const key of Object.keys(CREDENTIALS)) assert.equal(env[key], undefined);
  for (const engine of ['claude', 'codex'] as const) {
    const job = {
      id: 'native',
      workspaceId: '~',
      kind: 'agent' as const,
      botId: 'bot-a',
      engine,
      fullAccess: true,
      deadline: Date.now() + 5000,
      prompt: 'check',
    };
    const native = await agent.nativeEnvironment({ ...job, personalProfile: true });
    assert.equal(native.HOME, dir);
    assert.equal(native.XDG_CONFIG_HOME, config);
    assert.notEqual((await agent.nativeEnvironment(job)).HOME, dir);
  }
  await agent.execute({ ...shell('invalid', 'env', '../escape'), personalProfile: true }, 1);
  assert.equal(agent.row('invalid')!.status, 'failed');
});
