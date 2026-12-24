import { spawn } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statfsSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildManifest, listFiles, sha256, shipsInRelease, verifyAgainst } from './manifest.ts';
import { journeysTargets, startPlan } from './journeys.ts';
import { DATABASES, diffDatabase, judge } from './rehearsal.ts';
import {
  StepFailed,
  StepWaiting,
  backupsToRemove,
  evidenceOf,
  judgeHealth,
  parseReplay,
  replayFailure,
  parseTotals,
  sumTotals,
} from './pipeline.ts';
import { runConversationJourney } from './conversation-journey.ts';
import { exec, sleep } from './exec.ts';
import { journeysAsker } from './journeys-ask.ts';
import { releasePruner } from './prune.ts';
import { STARTUP_LINE, serviceProbes } from './service-probes.ts';
import { retrying, smokeOrigin } from './smoke.ts';
import type { ReleaseConfig } from './config.ts';
import type { ExecResult } from './exec.ts';
import type { Manifest } from './manifest.ts';
import type { RehearsalChanges } from './rehearsal.ts';
import type { FetchOutage, ReplayRecord, Run, StepName } from './run.ts';

const HERE = dirname(realpathSync(fileURLToPath(import.meta.url)));
const RAM_DISK = '/dev/shm';
const JOURNEY_PROBE = { count: 4, intervalMs: 15_000, timeoutMs: 2_000 };

export { DEFAULTS, loadConfig } from './config.ts';

const short = (sha: string) => sha.slice(0, 12);

export function createHost(
  config: ReleaseConfig,
  {
    ciExec = exec,
    journeyExec = exec,
    journeySleep = sleep,
  }: {
    ciExec?: typeof exec;
    journeyExec?: typeof exec;
    journeySleep?: (ms: number) => Promise<unknown>;
  } = {},
) {
  const outageFile = join(config.stateDir, 'fetch-outage.json');
  const runDir = (sha: string) => join(config.stateDir, 'runs', short(sha));
  const logFile = (sha: string) => join(runDir(sha), 'log.txt');
  const workDir = (sha: string) => join(config.ciRoot, 'work', short(sha));
  const ciEnv = (sha: string, extra: Record<string, string> = {}) => ({
    HOME: join(config.ciRoot, 'home'),
    PATH: `${config.nodeBin}:/usr/local/bin:/usr/bin:/bin`,
    npm_config_cache: join(config.ciRoot, 'npm-cache'),
    npm_config_update_notifier: 'false',
    CI: '1',
    LANG: 'C.UTF-8',
    TZ: 'UTC',
    ...extra,
  });
  const node = join(config.nodeBin, 'node');
  const npm = join(config.nodeBin, 'npm');
  const git = (args: string[], sha?: string) =>
    exec('git', ['--git-dir', join(config.stateDir, 'repo.git'), ...args], {
      logFile: sha ? logFile(sha) : undefined,
      env: {
        ...process.env,
        GIT_SSH_COMMAND: `ssh -i ${join(config.configDir, 'deploy_key')} -o IdentitiesOnly=yes -o UserKnownHostsFile=${join(config.configDir, 'known_hosts')} -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4`,
      },
    });
  const must = async (step: StepName, promise: Promise<ExecResult>, what: string) => {
    const result = await promise;
    if (result.code !== 0)
      throw new StepFailed(step, `${what} exited ${result.code}`, {
        tail: result.out.slice(-2000),
      });
    return result;
  };
  const log = (sha: string, line: string) => {
    mkdirSync(runDir(sha), { recursive: true });
    appendFileSync(logFile(sha), `${new Date().toISOString()} ${line}\n`);
  };
  const cancelRequested = (sha: string) => existsSync(join(config.stateDir, 'cancels', sha));
  const liveDir = () => realpathSync(config.current);
  const releaseOf = (run: Run) => join(config.releases, run.steps.stage!.id);
  const canonical = (path: string) => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  };
  const hosts = config.origins.map((origin) => new URL(origin).host);
  const { lookAtJourneys } = journeysAsker({ config, journeyExec, log });
  const { restartCount, workersSeenSince, freshWorkers } = serviceProbes({ config, node });
  const { prune } = releasePruner({ config, liveDir, canonical });

  async function asCi(
    step: StepName,
    sha: string,
    cwd: string,
    cmd: string,
    args: string[],
    what: string,
    extra: Record<string, string> = {},
  ) {
    return must(
      step,
      ciExec(cmd, args, {
        cwd,
        user: config.ciUser,
        env: ciEnv(sha, extra),
        logFile: logFile(sha),
        nice: true,
        timeoutMs: 30 * 60_000,
      }),
      what,
    );
  }

  return {
    log,
    liveDir,
    now: () => new Date().toISOString(),
    paused: () => existsSync(join(config.configDir, 'paused')),

    async lock(): Promise<(() => Promise<void>) | null> {
      const info = join(config.lock, 'info');
      try {
        mkdirSync(config.lock);
      } catch {
        let text = '';
        try {
          text = readFileSync(info, 'utf8');
        } catch {
          return null;
        }
        const pid = Number(/^pid=(\d+)$/m.exec(text)?.[1]);
        if (!text.startsWith('holder=botroom-release\n') || !pid) return null;
        try {
          process.kill(pid, 0);
          return null;
        } catch {}
        rmSync(config.lock, { recursive: true, force: true });
        try {
          mkdirSync(config.lock);
        } catch {
          return null;
        }
      }
      writeFileSync(
        info,
        `holder=botroom-release\npid=${process.pid}\nat=${new Date().toISOString()}\n`,
      );
      return async () => {
        try {
          if (readFileSync(info, 'utf8').startsWith('holder=botroom-release\n'))
            rmSync(config.lock, { recursive: true, force: true });
        } catch {}
      };
    },

    async fetchMain() {
      const bare = join(config.stateDir, 'repo.git');
      if (!existsSync(bare)) {
        if (!config.repo)
          throw new Error('Set "repo" in release.json or BOTROOM_REPO before the first fetch.');
        const init = await exec('git', ['init', '--bare', '--quiet', bare]);
        if (init.code !== 0) throw new Error(`git init failed: ${init.out}`);
        await git(['remote', 'add', 'origin', config.repo]);
      }
      const fetched = await git([
        'fetch',
        '--quiet',
        '--prune',
        'origin',
        `+refs/heads/${config.branch}:refs/remotes/origin/${config.branch}`,
      ]);
      if (fetched.code !== 0) throw new Error(`git fetch failed: ${fetched.out.trim()}`);
      return (await git(['rev-parse', `refs/remotes/origin/${config.branch}`])).out.trim();
    },

    fetchOutage(): FetchOutage | null {
      try {
        return JSON.parse(readFileSync(outageFile, 'utf8')) as FetchOutage;
      } catch {
        return null;
      }
    },
    saveFetchOutage(outage: FetchOutage | null) {
      if (outage) writeFileSync(outageFile, JSON.stringify(outage, null, 2));
      else rmSync(outageFile, { force: true });
    },

    liveCommit() {
      try {
        return (
          (
            JSON.parse(
              readFileSync(join(dirname(liveDir()), 'release-manifest.json'), 'utf8'),
            ) as Manifest
          ).gitCommit ?? null
        );
      } catch {
        return null;
      }
    },
    loadRun(sha: string): Run | null {
      try {
        return JSON.parse(readFileSync(join(runDir(sha), 'run.json'), 'utf8')) as Run;
      } catch {
        return null;
      }
    },
    saveRun(run: Run, { current = true }: { current?: boolean } = {}) {
      mkdirSync(runDir(run.sha), { recursive: true });
      writeFileSync(join(runDir(run.sha), 'run.json'), JSON.stringify(run, null, 2));
      if (current)
        writeFileSync(
          join(config.stateDir, 'status.json'),
          JSON.stringify(
            {
              sha: run.sha,
              state: run.state,
              message: run.message ?? null,
              at: new Date().toISOString(),
            },
            null,
            2,
          ),
        );
    },
    currentRun(): Run | null {
      try {
        const { sha } = JSON.parse(readFileSync(join(config.stateDir, 'status.json'), 'utf8')) as {
          sha: string;
        };
        return JSON.parse(readFileSync(join(runDir(sha), 'run.json'), 'utf8')) as Run;
      } catch {
        return null;
      }
    },
    freeBytes(): number {
      try {
        const fs = statfsSync(config.backups);
        return fs.bavail * fs.bsize;
      } catch {
        return NaN;
      }
    },
    approved(sha: string, rehearsal: string | null): boolean {
      if (!rehearsal) return false;
      try {
        return readFileSync(join(config.stateDir, 'approvals', sha), 'utf8')
          .split('\n')
          .includes(`rehearsal ${rehearsal}`);
      } catch {
        return false;
      }
    },
    requestCancel(sha: string) {
      mkdirSync(join(config.stateDir, 'cancels'), { recursive: true });
      writeFileSync(
        join(config.stateDir, 'cancels', sha),
        `${new Date().toISOString()} ${process.env.SUDO_USER || process.env.USER || 'root'}\n`,
      );
    },
    cancelRequested,

    async changedPaths(from: string, to: string): Promise<string[] | null> {
      const result = await git(['diff', '--name-only', '--no-renames', '-z', from, to]);
      return result.code === 0 ? result.out.split('\0').filter(Boolean) : null;
    },

    async notify(state: string, sha: string): Promise<number> {
      mkdirSync(runDir(sha), { recursive: true });
      const result = await exec(
        'bash',
        [
          '-c',
          `set -a; . "$1"; set +a; exec env -i DATA_DIR="$DATA_DIR" BETTER_AUTH_SECRET="$BETTER_AUTH_SECRET" BOTROOM_OWNER_LOGIN="$BOTROOM_OWNER_LOGIN" BOTROOM_APNS_KEY_ID="$BOTROOM_APNS_KEY_ID" BOTROOM_APNS_TEAM_ID="$BOTROOM_APNS_TEAM_ID" BOTROOM_APNS_KEY_FILE="$BOTROOM_APNS_KEY_FILE" BOTROOM_APNS_TOPIC="$BOTROOM_APNS_TOPIC" setpriv --reuid=botroom --regid=botroom --init-groups -- "$2" "$3" "$4" "$5" "$6"`,
          'notify',
          config.envFile,
          node,
          join(HERE, 'notify.mjs'),
          liveDir(),
          state,
          sha,
        ],
        { logFile: logFile(sha) },
      );
      const delivered = /delivered=(\d+)/.exec(result.out)?.[1];
      log(
        sha,
        `told the owner the release is ${state} (notifier exit ${result.code}${delivered ? `, ${delivered} devices` : ''})`,
      );
      return Number(delivered ?? 0);
    },

    async source(run: Run) {
      const work = workDir(run.sha);
      rmSync(work, { recursive: true, force: true });
      mkdirSync(join(work, 'src'), { recursive: true });
      const tar = join(work, 'source.tar');
      const raw = await new Promise<number | null>((resolve) => {
        const child = spawn('git', [
          '--git-dir',
          join(config.stateDir, 'repo.git'),
          'archive',
          '--format=tar',
          '-o',
          tar,
          run.sha,
        ]);
        child.on('close', resolve);
      });
      if (raw !== 0) throw new StepFailed('source', 'git archive failed');
      await must('source', exec('tar', ['-x', '-f', tar, '-C', join(work, 'src')]), 'tar');
      rmSync(tar);
      await must(
        'source',
        exec('chown', ['-R', `${config.ciUser}:${config.ciUser}`, work]),
        'chown',
      );
      const tree = (await git(['rev-parse', `${run.sha}^{tree}`])).out.trim();
      return { tree };
    },

    async 'e2e-start'(run: Run) {
      if (config.journeys === false) return { off: true };
      const targets = journeysTargets(config.journeys);
      if (!targets.length) return { asked: 'nobody' };
      run.journeys = startPlan(targets);
      const asked = await lookAtJourneys(run, 'start');
      log(
        run.sha,
        `e2e-start: ${asked.plan.shards.map((entry) => `${entry.shard ?? 'journeys'} ${entry.taken ? 'taken' : 'not taken'} by ${entry.target}`).join('; ')}`,
      );
      return {
        asked: asked.plan.shards.map((entry) => ({
          shard: entry.shard,
          target: entry.target,
          taken: entry.taken,
        })),
      };
    },

    async e2e(run: Run) {
      if (config.journeys === false) return { off: true };
      const targets = journeysTargets(config.journeys);
      if (!targets.length)
        throw new StepFailed(
          'e2e',
          'no journeys machine is configured: set "journeys" in release.json (ops/journeys/README.md)',
        );
      run.journeys ??= startPlan(targets.slice(0, 1));
      const checkedAt = new Date().toISOString();
      let look = await lookAtJourneys(run, 'want');
      const { count, intervalMs, timeoutMs } = JOURNEY_PROBE;
      if (
        !run.waitingSince?.e2e &&
        config.journeysWaitMs >= count * (intervalMs + timeoutMs) &&
        targets.length === 1 &&
        run.journeys.shards.length === 1 &&
        run.journeys.shards[0]!.shard === null &&
        look.verdict === 'wait' &&
        look.states.get('') === 'running'
      ) {
        (run.waitingSince ??= {}).e2e = checkedAt;
        for (let probe = 0; probe < count; probe++) {
          await journeySleep(intervalMs);
          if (cancelRequested(run.sha)) break;
          const next = await lookAtJourneys(run, 'status', timeoutMs);
          if (cancelRequested(run.sha)) break;
          look = next;
          if (look.verdict !== 'wait' || look.states.get('') !== 'running') break;
        }
      }
      const { verdict, totals, failing, waitingOn } = look;
      if (verdict === 'pass') return totals;
      if (verdict === 'fail')
        throw new StepFailed(
          'e2e',
          `journeys failed: ${totals.failed} failed of ${totals.passed + totals.failed}${failing.length ? `, first: ${failing[0]}` : ''}`,
          { ...totals, failing },
        );
      const why = waitingOn
        .map(
          (entry) =>
            `${entry.shard ?? 'journeys'} ${look.states.get(entry.shard ?? '') ?? 'moved'} on ${entry.target}`,
        )
        .join('; ');
      throw new StepWaiting('e2e', `journeys are waiting: ${why}`, {
        limitMs: config.journeysWaitMs,
      });
    },

    async checks(run: Run) {
      const src = join(workDir(run.sha), 'src');
      const steps: [string, string, string[], string, Record<string, string>?][] = [
        [src, npm, ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], 'root npm ci'],
        [src, npm, ['run', 'format:check'], 'format check'],
        [src, npm, ['run', 'typecheck'], 'root typecheck'],
        [src, npm, ['run', 'check:runtime-catalog'], 'runtime catalog check'],
        [src, npm, ['run', 'check:tool-governance'], 'tool governance check'],
        [src, npm, ['run', 'check:agent-reliability'], 'agent reliability check'],
        [src, npm, ['run', 'check:docs-truth'], 'docs truth check'],
        [src, npm, ['run', 'check:comments'], 'comment check'],
        [src, npm, ['run', 'check:layers'], 'layer check'],
        [
          join(src, 'web'),
          npm,
          ['ci', '--ignore-scripts', '--no-audit', '--no-fund'],
          'web npm ci',
        ],
        [src, npm, ['run', 'lint:typed'], 'typed lint'],
        [src, npm, ['run', 'doctor:web'], 'react doctor'],
        [
          join(src, 'web'),
          npm,
          ['run', 'build'],
          'web typecheck and build',
          {
            BOTROOM_COMPRESSION_CACHE_DIR: join(config.ciRoot, 'npm-cache', 'botroom-compression'),
          },
        ],
        [join(src, 'web'), npm, ['test'], 'web unit tests'],
      ];
      const done: string[] = [];
      for (const [cwd, cmd, args, what, extra] of steps) {
        log(run.sha, `checks: ${what}`);
        await asCi('checks', run.sha, cwd, cmd, args, what, extra);
        done.push(what);
      }
      return { passed: done };
    },

    async stage(run: Run) {
      const src = join(workDir(run.sha), 'src');
      const stage = join(config.stateDir, 'stage', short(run.sha));
      rmSync(stage, { recursive: true, force: true });
      const app = join(stage, 'app');
      mkdirSync(app, { recursive: true });
      const tracked = (await git(['ls-tree', '-r', '--name-only', '-z', run.sha])).out
        .split('\0')
        .filter(Boolean);
      let copied = 0;
      for (const path of tracked.filter(shipsInRelease)) {
        mkdirSync(dirname(join(app, path)), { recursive: true });
        cpSync(join(src, path), join(app, path));
        copied++;
      }
      const dist = join(src, 'web', 'dist');
      if (!existsSync(join(dist, 'index.html')))
        throw new StepFailed('stage', 'web/dist was not built');
      cpSync(dist, join(app, 'web', 'dist'), { recursive: true });

      const live = liveDir();
      const base = JSON.parse(
        readFileSync(join(dirname(live), 'release-manifest.json'), 'utf8'),
      ) as Manifest;
      const manifest = buildManifest(app, {
        gitCommit: run.sha,
        gitTree: run.steps.source!.tree,
        baseDigest: base.digest.slice(0, 12),
      });
      const id = manifest.digest.slice(0, 12);

      const sameLock =
        sha256(readFileSync(join(app, 'package-lock.json'))) ===
        sha256(readFileSync(join(live, 'package-lock.json')));
      if (sameLock)
        symlinkSync(realpathSync(join(live, 'node_modules')), join(app, 'node_modules'));
      else {
        const prod = join(workDir(run.sha), 'prod');
        mkdirSync(prod, { recursive: true });
        for (const file of ['package.json', 'package-lock.json'])
          cpSync(join(app, file), join(prod, file));
        await must(
          'stage',
          exec('chown', ['-R', `${config.ciUser}:${config.ciUser}`, prod]),
          'chown',
        );
        await asCi(
          'stage',
          run.sha,
          prod,
          npm,
          ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
          'production npm ci',
        );
        cpSync(join(prod, 'node_modules'), join(app, 'node_modules'), { recursive: true });
      }
      writeFileSync(join(stage, 'release-manifest.json'), JSON.stringify(manifest, null, 2));
      writeFileSync(join(stage, 'made-by'), 'botroom-release\n');
      await must('stage', exec('chown', ['-R', 'root:root', stage]), 'chown');
      await must('stage', exec('chmod', ['-R', 'u=rwX,go=rX', stage]), 'chmod');

      const target = join(config.releases, id);
      if (existsSync(target)) {
        const existing = JSON.parse(
          readFileSync(join(target, 'release-manifest.json'), 'utf8'),
        ) as Manifest;
        if (
          existing.digest !== manifest.digest ||
          verifyAgainst(join(target, 'app'), existing).length
        )
          throw new StepFailed('stage', `release directory ${id} exists and does not match`);
        rmSync(stage, { recursive: true, force: true });
      }
      const created = !existsSync(target);
      if (created) renameSync(stage, target);
      const problems = verifyAgainst(join(target, 'app'), manifest);
      if (problems.length)
        throw new StepFailed(
          'stage',
          `staged payload does not match its manifest: ${problems.slice(0, 5).join(', ')}`,
        );
      return {
        id,
        digest: manifest.digest,
        files: Object.keys(manifest.files).length,
        bytes: manifest.bytes,
        copied,
        sameLock,
        base: base.digest.slice(0, 12),
        created,
      };
    },

    async suite(run: Run) {
      const app = join(releaseOf(run), 'app');
      const ram = (() => {
        try {
          const fs = statfsSync(RAM_DISK);
          return fs.bavail * fs.bsize >= 2 * 1024 ** 3;
        } catch {
          return false;
        }
      })();
      const tempRoot = join(ram ? RAM_DISK : config.ciRoot, 'botroom-suite');
      rmSync(tempRoot, { recursive: true, force: true });
      const temp = join(tempRoot, short(run.sha));
      const files = (readdirSync(join(app, 'test'), { recursive: true }) as string[])
        .filter((name) => /\.test\.ts$/.test(name))
        .sort()
        .map((name) => `test/${name.split(sep).join('/')}`);
      const started = Date.now();
      const shards = [1, 2].map((index) => {
        const dir = join(temp, `shard-${index}`);
        mkdirSync(join(dir, 'home'), { recursive: true });
        mkdirSync(join(dir, 'tmp'));
        return { dir, tap: join(runDir(run.sha), `suite-${index}.txt`), index };
      });
      await must(
        'suite',
        exec('chown', ['-R', `${config.ciUser}:${config.ciUser}`, temp]),
        'chown',
      );
      const runShard = ({ dir, tap, index }: (typeof shards)[number]) => {
        writeFileSync(tap, '');
        return exec(
          node,
          [
            '--test',
            '--test-isolation=none',
            '--test-force-exit',
            `--test-shard=${index}/${shards.length}`,
            ...files,
          ],
          {
            cwd: app,
            user: config.ciUser,
            nice: true,
            timeoutMs: config.suiteTimeoutMs,
            logFile: tap,
            env: ciEnv(run.sha, {
              HOME: join(dir, 'home'),
              TMPDIR: join(dir, 'tmp'),
              BOTROOM_TEST_TMPDIR: join(dir, 'tmp'),
            }),
          },
        );
      };
      let results: ExecResult[];
      if (availableParallelism() > 2) {
        results = await Promise.all(shards.map(runShard));
      } else {
        results = [];
        for (const shard of shards) results.push(await runShard(shard));
      }
      const shardTotals = results.map((result) => parseTotals(result.out));
      const totals = sumTotals(shardTotals);
      writeFileSync(
        join(releaseOf(run), 'remote-tests-final.tap'),
        shards.map(({ tap }) => readFileSync(tap, 'utf8')).join('\n'),
      );
      rmSync(temp, { recursive: true, force: true });
      const failing = results
        .flatMap((result) => result.out.split('\n').filter((line) => line.startsWith('✖')))
        .slice(0, 10);
      const code = results.map((result) => result.code).find((value) => value !== 0) ?? 0;
      if (code !== 0 || !totals.ok) {
        const emptyShard = shardTotals.findIndex((shard) => shard.complete && shard.pass === 0);
        const reason = !totals.complete
          ? 'a shard printed no totals line'
          : totals.fail || totals.cancelled
            ? `${totals.fail} failed, ${totals.cancelled} cancelled`
            : emptyShard !== -1
              ? `shard ${emptyShard + 1} reported no passes`
              : 'a shard exited unsuccessfully';
        throw new StepFailed('suite', `suite exit ${code}: ${reason}`, { failing });
      }
      return { ...totals, seconds: Math.round((Date.now() - started) / 1000), files: files.length };
    },

    async replay(run: Run) {
      const app = join(releaseOf(run), 'app');
      const temp = join(config.ciRoot, 'botroom-replay', short(run.sha));
      rmSync(temp, { recursive: true, force: true });
      mkdirSync(join(temp, 'home'), { recursive: true });
      mkdirSync(join(temp, 'tmp'));
      try {
        await must(
          'replay',
          ciExec('chown', ['-R', `${config.ciUser}:${config.ciUser}`, temp]),
          'chown',
        );
        const result = await ciExec(node, ['scripts/eval/replay-gate.ts'], {
          cwd: app,
          user: config.ciUser,
          nice: true,
          timeoutMs: 10 * 60_000,
          logFile: join(runDir(run.sha), 'replay.txt'),
          env: ciEnv(run.sha, { HOME: join(temp, 'home'), TMPDIR: join(temp, 'tmp') }),
        });
        let record: ReplayRecord;
        try {
          record = parseReplay(result.out);
        } catch (error) {
          throw new StepFailed(
            'replay',
            `the replay gate could not run: ${(error as Error).message} (exit ${result.code}): ${result.out.trim().split('\n').slice(-3).join(' ').slice(0, 300)}`,
          );
        }
        const problems = [];
        if (result.code !== 0) problems.push(`the replay script exited with code ${result.code}`);
        if (record.blocking.length) problems.push(replayFailure(record));
        if (record.cases.length > 0 && record.cases.every((entry) => entry.verdict !== 'passed'))
          problems.push('no recorded conversations were replayed');
        if (problems.length)
          throw new StepFailed('replay', problems.join('. '), { replay: record });
        return { replay: record };
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    },

    async rehearsal(run: Run) {
      const app = join(releaseOf(run), 'app');
      const base = liveDir();
      const r = join(
        config.rehearsalRoot,
        `${REHEARSAL_PREFIX}${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}Z`,
      );
      for (const dir of [
        'data',
        'home/.pi/agent',
        'tmp',
        'snap/before',
        'snap/first',
        'snap/second',
      ])
        mkdirSync(join(r, dir), { recursive: true });
      const envSha = sha256(readFileSync(config.envFile));
      const authSha = existsSync(config.ownerAuth) ? sha256(readFileSync(config.ownerAuth)) : null;
      const snap = async (from: string, to: string) =>
        must('rehearsal', exec(node, [join(HERE, 'snapshot.mjs'), from, to]), `snapshot ${from}`);
      for (const db of DATABASES) {
        await snap(join(config.liveData, `${db}.sqlite`), join(r, 'data', `${db}.sqlite`));
        await snap(join(r, 'data', `${db}.sqlite`), join(r, 'snap', 'before', `${db}.sqlite`));
      }
      for (const dir of ['knowledge', 'attachments', 'computer', 'pages'])
        if (existsSync(join(config.liveData, dir)))
          cpSync(join(config.liveData, dir), join(r, 'data', dir), { recursive: true });
      writeFileSync(join(r, 'home', '.pi', 'agent', 'auth.json'), '{}\n');
      await must('rehearsal', exec('chown', ['-R', 'botroom:botroom', r]), 'chown');
      chmodSync(r, 0o700);
      const env = {
        ...process.env,
        BOTROOM_REHEARSAL_HOSTS: hosts.join(' '),
        BOTROOM_NODE: node,
        BOTROOM_ENV_FILE: config.envFile,
      };
      for (const [n, label] of [
        [1, 'first'],
        [2, 'second'],
      ] as const) {
        const started = await exec(
          'bash',
          [join(HERE, 'sandbox-start.sh'), app, r, join(r, `server-${n}.log`)],
          { env, logFile: logFile(run.sha), timeoutMs: 5 * 60_000 },
        );
        if (started.code !== 0)
          throw new StepFailed('rehearsal', `rehearsal start ${n} failed (exit ${started.code})`, {
            kept: r,
            tail: started.out.slice(-1500),
          });
        for (const db of DATABASES)
          await snap(join(r, 'data', `${db}.sqlite`), join(r, 'snap', label, `${db}.sqlite`));
      }
      const changes = Object.fromEntries(
        DATABASES.map((db) => [
          db,
          {
            start1: diffDatabase(
              join(r, 'snap', 'before', `${db}.sqlite`),
              join(r, 'snap', 'first', `${db}.sqlite`),
            ),
            start2: diffDatabase(
              join(r, 'snap', 'first', `${db}.sqlite`),
              join(r, 'snap', 'second', `${db}.sqlite`),
            ),
          },
        ]),
      ) as RehearsalChanges;
      const verdict = judge(changes);
      if (sha256(readFileSync(config.envFile)) !== envSha)
        throw new StepFailed('rehearsal', 'the live env file changed during the rehearsal');
      if (authSha && sha256(readFileSync(config.ownerAuth)) !== authSha)
        throw new StepFailed('rehearsal', 'the live owner auth changed during the rehearsal');
      writeFileSync(
        join(releaseOf(run), 'rehearsal-result.json'),
        JSON.stringify({ base, ...verdict, changes }, null, 1),
      );
      rmSync(r, { recursive: true, force: true });
      return {
        base,
        verdict: verdict.verdict,
        schemaChanged: verdict.schemaChanged,
        reasons: verdict.reasons,
      };
    },

    async activate(run: Run) {
      const idleGate = () =>
        exec(node, [join(HERE, 'idle-gate.mjs'), join(config.liveData, 'app.sqlite')]);
      const deadline = Date.now() + config.idleWaitMs;
      while ((await idleGate()).out.trim() !== '0') {
        if (Date.now() > deadline)
          throw new StepWaiting('activate', 'a bot has been busy; trying again on the next tick');
        await sleep(30_000);
      }
      const workersBefore = freshWorkers();
      const result = await exec(
        'bash',
        [
          join(HERE, 'activate.sh'),
          run.steps.stage!.id,
          run.steps.rehearsal!.base,
          'botroom-release',
        ],
        {
          logFile: logFile(run.sha),
          env: {
            ...process.env,
            BOTROOM_NODE: node,
            BOTROOM_RELEASES: config.releases,
            BOTROOM_CURRENT: config.current,
            BOTROOM_LIVE_DATA: config.liveData,
            BOTROOM_BACKUPS: config.backups,
            BOTROOM_OWNER_AUTH: config.ownerAuth,
            BOTROOM_ENV_FILE: config.envFile,
            BOTROOM_RELEASE_LOCK: config.lock,
          },
        },
      );
      const field = (name: string) => new RegExp(`^${name}=(.*)$`, 'm').exec(result.out)?.[1];
      const detail = {
        previous: field('PREVIOUS'),
        backup: field('BACKUP'),
        started: field('STARTED'),
        workersBefore,
      };
      if (result.code === 5)
        throw new StepWaiting(
          'activate',
          'a bot started work just before the stop; trying again on the next tick',
        );
      if (result.code === 0) return { ...detail, restartsAfterStart: await restartCount() };
      const switched = liveDir() === canonical(join(releaseOf(run), 'app'));
      throw new StepFailed('activate', `activation exited ${result.code}`, { ...detail, switched });
    },

    async smoke(run: Run) {
      const manifest = JSON.parse(
        readFileSync(join(releaseOf(run), 'release-manifest.json'), 'utf8'),
      ) as Manifest;
      const problems: string[] = [];
      for (const origin of config.origins) {
        const got = await retrying(() => smokeOrigin(origin, manifest));
        problems.push(...got.map((p) => `${origin}: ${p}`));
      }
      if (problems.length) throw new StepFailed('smoke', problems.join('; '));
      return { origins: config.origins };
    },

    async health(run: Run) {
      await sleep(config.healthMs);
      const active = (await exec('systemctl', ['is-active', 'botroom'])).out.trim();
      const journal = (
        await exec('journalctl', [
          '-u',
          'botroom',
          '--since',
          `@${run.steps.activate!.started}`,
          '--no-pager',
          '-o',
          'cat',
        ])
      ).out
        .split('\n')
        .filter((line) => line && !STARTUP_LINE.test(line))
        .join('\n');
      const workersBefore = run.steps.activate!.workersBefore ?? [],
        workersAfter = freshWorkers();
      const workersSinceSwitch = workersSeenSince(Number(run.steps.activate!.started) * 1000);
      const problems = judgeHealth({
        active,
        restartsBefore: run.steps.activate!.restartsAfterStart,
        restartsAfter: await restartCount(),
        journal,
        workersBefore,
        workersAfter,
        workersSinceSwitch,
      });
      if (problems.length) throw new StepFailed('health', problems.join('; '));
      const quiet = workersBefore.filter((name) => !workersAfter.includes(name));
      return {
        seconds: Math.round(config.healthMs / 1000),
        journalLines: journal.split('\n').filter(Boolean).length,
        ...(quiet.length ? { quietAfterCheckIn: quiet } : {}),
      };
    },

    async conversation(run: Run) {
      const file = join(config.configDir, 'conversation-journey.json');
      if (!existsSync(file)) throw new Error(`no test account: ${file} does not exist`);
      const { email, password, botModel } = JSON.parse(readFileSync(file, 'utf8')) as {
        botModel?: { provider: string; model: string };
        email: string;
        password: string;
      };
      const result = await runConversationJourney({
        origin: config.origins[0]!,
        email,
        password,
        botModel,
        script: join(releaseOf(run), 'app', 'scripts', 'examples', 'conversation.sh'),
      });
      writeFileSync(join(runDir(run.sha), 'conversation-journey.txt'), `${result.output}\n`);
      const { output: _output, ...record } = result;
      return { conversation: record };
    },

    async rollback(run: Run) {
      const previous = run.steps.activate?.previous;
      if (!previous || !existsSync(join(previous, 'server.mjs')))
        throw new Error('no previous release recorded');
      await exec('ln', ['-sfn', previous, config.current]);
      await exec('systemctl', ['restart', 'botroom']);
      const manifest = JSON.parse(
        readFileSync(join(dirname(previous), 'release-manifest.json'), 'utf8'),
      ) as Manifest;
      await sleep(10_000);
      const problems: string[] = [];
      for (const origin of config.origins)
        problems.push(...(await retrying(() => smokeOrigin(origin, manifest))));
      if (problems.length)
        throw new Error(`previous release fails smoke too: ${problems.join('; ')}`);
      return { restored: previous, at: new Date().toISOString() };
    },

    async record(run: Run) {
      if (run.scope === 'verify') {
        appendFileSync(
          join(config.stateDir, 'history.jsonl'),
          `${JSON.stringify({ at: new Date().toISOString(), sha: run.sha, release: null, state: 'verified' })}\n`,
        );
        const staged = releaseOf(run);
        const removable =
          run.steps.stage!.created &&
          canonical(staged) !== dirname(liveDir()) &&
          existsSync(join(staged, 'made-by'));
        if (removable) rmSync(staged, { recursive: true, force: true });
        rmSync(workDir(run.sha), { recursive: true, force: true });
        return { verified: true, removedStage: removable ? staged : null };
      }
      const evidence = evidenceOf(run, new Date().toISOString());
      writeFileSync(
        join(releaseOf(run), 'release-evidence.json'),
        JSON.stringify(evidence, null, 2),
      );
      appendFileSync(
        join(config.stateDir, 'history.jsonl'),
        `${JSON.stringify({ at: evidence.finishedAt, sha: run.sha, release: evidence.release, state: 'live' })}\n`,
      );
      const shipped = join(releaseOf(run), 'app', 'ops', 'release');
      if (existsSync(join(shipped, 'botroom-release.mjs'))) {
        const next = `${config.toolDir}.next`;
        rmSync(next, { recursive: true, force: true });
        cpSync(shipped, next, { recursive: true });
        rmSync(`${config.toolDir}.previous`, { recursive: true, force: true });
        if (existsSync(config.toolDir)) renameSync(config.toolDir, `${config.toolDir}.previous`);
        renameSync(next, config.toolDir);
      }
      const pruned = prune({ previous: run.steps.activate!.previous });
      rmSync(workDir(run.sha), { recursive: true, force: true });
      return { evidence: join(releaseOf(run), 'release-evidence.json'), pruned };
    },

    sweep(sha: string, stageId: string | null): string[] {
      const removed: string[] = [];
      const drop = (path: string) => {
        rmSync(path, { recursive: true, force: true });
        removed.push(path);
      };
      for (const parent of [join(config.ciRoot, 'work'), join(config.stateDir, 'stage')]) {
        for (const name of listDir(parent)) if (name !== short(sha)) drop(join(parent, name));
      }
      const rehearsals = listDir(config.rehearsalRoot)
        .filter((name) => name.startsWith(REHEARSAL_PREFIX))
        .sort();
      for (const name of rehearsals.slice(
        0,
        Math.max(0, rehearsals.length - config.keepRehearsals),
      ))
        drop(join(config.rehearsalRoot, name));
      removed.push(...prune({ also: stageId }));
      for (const name of backupsToRemove(listDir(config.backups), Date.now()))
        drop(join(config.backups, name));
      return removed;
    },
  };
}

const REHEARSAL_PREFIX = 'botroom-rehearsal-';

function listDir(path: string): string[] {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}
