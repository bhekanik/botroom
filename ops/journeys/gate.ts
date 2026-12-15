import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { answer, isSha, parseShard, readJson } from './queue.ts';

const MAX_LOAD = Number(
  process.env.BOTROOM_JOURNEYS_MAX_LOAD ??
    (
      readJson(join(dirname(fileURLToPath(import.meta.url)), 'config.json')) as {
        maxLoad?: unknown;
      } | null
    )?.maxLoad ??
    0.5,
);

const [verb, sha, part, extra] = (process.env.SSH_ORIGINAL_COMMAND ?? '').trim().split(/\s+/);
const shard = part === undefined ? null : parseShard(part);
if (
  !['want', 'start', 'status'].includes(verb!) ||
  !isSha(sha) ||
  (part !== undefined && !shard) ||
  extra !== undefined
) {
  console.log(
    JSON.stringify({ state: 'refused', reason: 'expected "want|start|status <sha> [k/n]"' }),
  );
  process.exit(2);
}
console.log(
  JSON.stringify(
    answer(sha, { shard, fresh: verb === 'start', enqueue: verb !== 'status', maxLoad: MAX_LOAD }),
  ),
);
