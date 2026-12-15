import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const PROJECTS = [
  { name: 'desktop-dark', filtered: false },
  { name: 'phone-dark', filtered: true },
];
const bin = createRequire(import.meta.url).resolve('@playwright/test/cli');
const SHARDS = Math.max(1, Number(process.env.E2E_SHARDS || 1));
const extra = process.argv.slice(2);
const failed = [];
for (const { name, filtered } of PROJECTS) {
  for (let shard = 1; shard <= SHARDS; shard++) {
    const label = SHARDS > 1 ? `${name} ${shard}/${SHARDS}` : name;
    console.log(`\n=== ${label} ===`);
    const args = [
      'test',
      `--project=${name}`,
      `--output=test-results/${label.replace(/[^a-z0-9-]+/gi, '-')}`,
    ];
    if (SHARDS > 1) args.push(`--shard=${shard}/${SHARDS}`);
    if (filtered) args.push('--pass-with-no-tests');
    const result = spawnSync(process.execPath, [bin, ...args, ...extra], {
      stdio: 'inherit',
      cwd: import.meta.dirname + '/..',
    });
    if (result.status !== 0) failed.push(label);
  }
}
console.log(failed.length ? `\nFailed: ${failed.join(', ')}` : '\nAll projects passed');
process.exit(failed.length ? 1 : 0);
