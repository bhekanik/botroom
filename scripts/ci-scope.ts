import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const SERVER_TESTS = 'Server tests';
const APPS_AND_WORDS = [/^apple\//, /^linux\//, /^docs\//, /^site\//, /^[^/]+\.md$/, /^LICENSE$/];
const IN_THE_LINUX_APP = [/^linux\//, /^web\//, /^\.github\/workflows\//];
const OUTSIDE_THE_IMAGE = [...APPS_AND_WORDS, /^evals\//, /^ops\//, /^test\/(?!support\/)/];

export interface Scope {
  server: 'all' | 'readers' | 'none';
  image: boolean;
  linux: boolean;
}

const EVERYTHING: Scope = { server: 'all', image: true, linux: true };
const matches = (rules: readonly RegExp[], file: string) => rules.some((rule) => rule.test(file));

export function pullRequestScope(files: readonly string[]): Scope {
  if (!files.length) return EVERYTHING;
  return {
    server: files.some((file) => !matches(APPS_AND_WORDS, file)) ? 'all' : 'readers',
    image: files.some((file) => !matches(OUTSIDE_THE_IMAGE, file)),
    linux: files.some((file) => matches(IN_THE_LINUX_APP, file)),
  };
}

export interface CheckRun {
  name: string;
  conclusion: string | null;
  app: { slug: string } | null;
}

export function pushScope(tree: string, tested: string | null, runs: readonly CheckRun[]): Scope {
  const passed = runs.some(
    (run) =>
      run.name === SERVER_TESTS &&
      run.conclusion === 'success' &&
      run.app?.slug === 'github-actions',
  );
  return { server: tested === tree && passed ? 'none' : 'all', image: true, linux: true };
}

const read = (command: string, args: string[]) =>
  execFileSync(command, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trim();
const treeOf = (commit: string) => read('git', ['rev-parse', `${commit}^{tree}`]);

function mergedPullRequest(repository: string, sha: string): Scope {
  const pulls: { number: number; merge_commit_sha: string | null; head: { sha: string } }[] =
    JSON.parse(read('gh', ['api', `repos/${repository}/commits/${sha}/pulls`]));
  const pull = pulls.find((candidate) => candidate.merge_commit_sha === sha);
  if (!pull) return EVERYTHING;
  read('git', ['fetch', '--quiet', '--depth=1', 'origin', `refs/pull/${pull.number}/head`]);
  const { check_runs: runs }: { check_runs: CheckRun[] } = JSON.parse(
    read('gh', ['api', `repos/${repository}/commits/${pull.head.sha}/check-runs?per_page=100`]),
  );
  return pushScope(treeOf(sha), treeOf(pull.head.sha), runs);
}

function currentScope(): Scope {
  if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
    const changed = read('git', ['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD']);
    return pullRequestScope(changed.split('\0').filter(Boolean));
  }
  return mergedPullRequest(process.env.GITHUB_REPOSITORY!, process.env.GITHUB_SHA!);
}

if (import.meta.main) {
  let scope = EVERYTHING;
  try {
    scope = currentScope();
  } catch (error) {
    console.error('Could not read the change, so every job runs.', error);
  }
  const lines = `server=${scope.server}\nimage=${scope.image}\nlinux=${scope.linux}\n`;
  process.stdout.write(lines);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
}
