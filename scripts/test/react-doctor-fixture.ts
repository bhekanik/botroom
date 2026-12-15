import assert from 'node:assert/strict';
import type { hookFixture } from './hook-fixture.ts';

type Repo = Awaited<ReturnType<typeof hookFixture>>;

export const keyedByIndex = (
  name: string,
) => `export function ${name}({ rows }: { rows: string[] }) {
  return (
    <ul>
      {rows.map((row, index) => (
        <li key={index}>{row}</li>
      ))}
    </ul>
  );
}
`;

export async function rejectsWith(repo: Pick<Repo, 'git'>, rule: string, ...args: string[]) {
  const head = await repo.git('rev-parse', 'HEAD');
  await assert.rejects(
    repo.git('commit', '--quiet', '-m', 'test: refuse a React finding', ...args),
    (error: Error & { stdout: string; stderr: string }) => {
      assert.match(`${error.stdout}${error.stderr}`, new RegExp(`react-doctor/${rule}\\b`));
      return true;
    },
  );
  assert.equal(await repo.git('rev-parse', 'HEAD'), head);
  assert.equal(await repo.git('stash', 'list'), '');
}

export const commit = (repo: Pick<Repo, 'git'>, ...args: string[]) =>
  repo.git('commit', '--quiet', '-m', 'test: accept the change', ...args);
