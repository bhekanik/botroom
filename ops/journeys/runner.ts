import { spawn } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import {
  CONTAINMENT_TEST,
  STATE,
  containmentFailure,
  finishUnit,
  parseJourneys,
  paths,
  readJson,
  recoverInterrupted,
  runTmp,
  takeNext,
  withPhoneProof,
} from './queue.ts';
import { PHONE_PROOF_ENV, readPhonePassed } from './phone-proof.ts';
import type { Answer, Unit } from './queue.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
type Config = {
  repo: string;
  branch: string;
  portBase: number;
  channel: string;
  timeoutMs: number;
  keep: number;
  workers: number | null;
};
type Verdict = Answer & {
  ok: boolean;
  passed: number;
  failed: number;
  flaky: number;
  phonePassed: number;
  seconds: number;
};
const CONFIG: Config = {
  repo: process.env.BOTROOM_REPO || '',
  branch: 'main',
  portBase: 27400,
  channel: 'chromium',
  timeoutMs: 3 * 60 * 60_000,
  keep: 30,
  workers: null,
  ...(readJson(join(HERE, 'config.json')) as Partial<Config> | null),
};
const MAC = process.platform === 'darwin';
const NODE_BIN = join(HERE, 'node', 'bin');
const p = paths(STATE);

function exec(
  cmd: string,
  args: readonly string[],
  {
    cwd,
    env,
    log,
    timeoutMs = 0,
  }: { cwd?: string; env?: NodeJS.ProcessEnv; log?: string; timeoutMs?: number } = {},
): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd,
      env: env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    let out = '';
    const take = (chunk: string | Buffer) => {
      out += chunk;
      if (log) appendFileSync(log, chunk);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = timeoutMs
      ? setTimeout(() => {
          take(`\n[timed out after ${timeoutMs} ms]\n`);
          try {
            process.kill(-child.pid!, 'SIGTERM');
          } catch {}
        }, timeoutMs)
      : null;
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 1, out });
    });
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      resolve({ code: 127, out: `${out}\n${error.message}` });
    });
  });
}

const git = (args: string[], log?: string) =>
  exec('git', ['--git-dir', p.repo, ...args], {
    log,
    env: {
      ...process.env,
      GIT_SSH_COMMAND: `ssh -F /dev/null -i ${join(HERE, 'deploy_key')} -o IdentitiesOnly=yes -o UserKnownHostsFile=${join(HERE, 'known_hosts')} -o StrictHostKeyChecking=yes -o BatchMode=yes`,
    },
  });

async function run({ sha, shard }: Unit): Promise<Verdict> {
  const started = Date.now();
  const name = `${sha.slice(0, 12)}${shard ? `-${shard.replace('/', '-')}` : ''}`;
  const log = join(p.logs, `${name}.log`);
  writeFileSync(
    log,
    `${new Date().toISOString()} journeys for ${sha}${shard ? `, shard ${shard}` : ''}\n`,
  );
  const work = join(p.work, name);
  const unit = shard ? { sha, shard } : { sha };
  let tmp: string | null = null;
  const fail = (reason: string) => ({
    ...unit,
    state: 'done',
    ok: false,
    passed: 0,
    failed: 0,
    flaky: 0,
    skipped: 0,
    phonePassed: 0,
    failing: [reason],
    seconds: Math.round((Date.now() - started) / 1000),
  });
  try {
    if (!CONFIG.repo) return fail('set "repo" in config.json or BOTROOM_REPO');
    if (!existsSync(p.repo)) {
      await exec('git', ['init', '--bare', '--quiet', p.repo]);
      await git(['remote', 'add', 'origin', CONFIG.repo]);
    }
    const fetched = await git(
      [
        'fetch',
        '--quiet',
        '--prune',
        'origin',
        `+refs/heads/${CONFIG.branch}:refs/remotes/origin/${CONFIG.branch}`,
      ],
      log,
    );
    if (fetched.code !== 0) return fail(`git fetch failed: ${fetched.out.trim().slice(-200)}`);
    if (
      (await git(['merge-base', '--is-ancestor', sha, `refs/remotes/origin/${CONFIG.branch}`]))
        .code !== 0
    )
      return fail(`${sha} is not on ${CONFIG.branch}`);
    rmSync(work, { recursive: true, force: true });
    const src = join(work, 'src');
    await exec('mkdir', ['-p', src]);
    const archive = await exec(
      'bash',
      [
        '-c',
        'git --git-dir "$1" archive --format=tar "$2" | tar -x -C "$3"',
        'archive',
        p.repo,
        sha,
        src,
      ],
      { log },
    );
    if (archive.code !== 0) return fail('git archive failed');

    tmp = runTmp(name, homedir());
    rmSync(tmp, { recursive: true, force: true });
    await exec('mkdir', ['-p', tmp]);
    const env = {
      ...process.env,
      TMPDIR: tmp,
      PATH: `${NODE_BIN}:${process.env.PATH}`,
      CI: '1',
      npm_config_update_notifier: 'false',
      E2E_PORT_BASE: String(CONFIG.portBase),
      E2E_CHANNEL: CONFIG.channel,
      TZ: 'UTC',
      LANG: MAC ? 'en_US.UTF-8' : 'C.UTF-8',
      BOTROOM_COMPRESSION_CACHE_DIR: join(STATE, 'compression'),
      ...(CONFIG.workers ? { E2E_WORKERS: String(CONFIG.workers) } : {}),
    };
    for (const [cwd, args, what] of [
      [src, ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], 'root npm ci'],
      [join(src, 'web'), ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], 'web npm ci'],
      [join(src, 'web'), ['exec', '--', 'playwright', 'install', 'chromium'], 'playwright install'],
    ] as const) {
      appendFileSync(log, `\n== ${what}\n`);
      const step = await exec(join(NODE_BIN, 'npm'), args, {
        cwd,
        env,
        log,
        timeoutMs: 20 * 60_000,
      });
      if (step.code !== 0) return fail(`${what} exited ${step.code}`);
    }
    if (!MAC) {
      appendFileSync(log, '\n== containment\n');
      const containment = await exec(
        join(NODE_BIN, 'node'),
        [
          '--test',
          '--test-isolation=none',
          '--test-force-exit',
          '--test-reporter=spec',
          CONTAINMENT_TEST,
        ],
        { cwd: src, env, log, timeoutMs: 10 * 60_000 },
      );
      const reason = containmentFailure(containment.out, containment.code);
      if (reason) return fail(reason);
    }
    appendFileSync(log, '\n== journeys\n');
    const proof = join(work, 'phone-proof');
    await exec('mkdir', ['-p', proof]);
    const journeys = await exec(
      join(NODE_BIN, 'npm'),
      [
        'run',
        'e2e',
        '--',
        `--reporter=line,${join(HERE, 'phone-proof.ts')}`,
        '--retries=1',
        ...(shard ? [`--shard=${shard}`] : []),
      ],
      {
        cwd: join(src, 'web'),
        env: { ...env, [PHONE_PROOF_ENV]: proof },
        log,
        timeoutMs: CONFIG.timeoutMs,
      },
    );
    const parsed = withPhoneProof(
      parseJourneys(journeys.out, journeys.code),
      readPhonePassed(proof),
      shard,
    );
    const shipped = join(src, 'ops', 'journeys');
    if (existsSync(join(shipped, 'runner.mjs')))
      for (const file of readdirSync(shipped))
        if (/\.(mjs|ts)$/.test(file)) cpSync(join(shipped, file), join(HERE, file));
    return {
      ...unit,
      state: 'done',
      ...parsed,
      exit: journeys.code,
      seconds: Math.round((Date.now() - started) / 1000),
      finishedAt: new Date().toISOString(),
    };
  } finally {
    const results = join(work, 'src', 'web', 'test-results');
    try {
      if (existsSync(results) && readdirSync(results).length)
        cpSync(results, join(p.traces, name), { recursive: true });
    } catch {}
    rmSync(work, { recursive: true, force: true });
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
}

function prune() {
  for (const dir of [p.results, p.logs, p.traces]) {
    const files = readdirSync(dir)
      .map((name) => join(dir, name))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    for (const file of files.slice(CONFIG.keep)) rmSync(file, { recursive: true, force: true });
  }
}

recoverInterrupted(STATE);

if (MAC)
  spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], {
    stdio: 'ignore',
    detached: true,
  }).unref();

for (let unit = takeNext(); unit; unit = takeNext()) {
  const { sha, shard } = unit,
    started = Date.now();
  const result: Verdict = await run(unit).catch((error: Error) => ({
    sha,
    ...(shard ? { shard } : {}),
    state: 'done',
    ok: false,
    passed: 0,
    failed: 0,
    flaky: 0,
    skipped: 0,
    phonePassed: 0,
    failing: [`runner error: ${error.message}`],
    seconds: Math.round((Date.now() - started) / 1000),
  }));
  finishUnit(unit, result);
  console.log(
    `${sha.slice(0, 12)}${shard ? ` ${shard}` : ''} ${result.ok ? 'passed' : 'failed'}: ${result.passed} passed, ${result.failed} failed, ${result.flaky} flaky, ${result.phonePassed} passed on a phone in ${result.seconds}s`,
  );
  prune();
}
