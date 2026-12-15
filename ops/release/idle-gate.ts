import type { DatabaseSync } from 'node:sqlite';

export function releaseBlockers(db: DatabaseSync): number {
  return (
    db
      .prepare(`SELECT (SELECT count(*) FROM runs WHERE status='running')
    + (SELECT count(*) FROM execution_jobs WHERE status IN ('pending','running','cancelling')
      OR (status IN ('waiting_approval','waiting_dependency')
        AND NOT (workerId IS NULL AND generation IS 0 AND received IS 0 AND dispatchedAt IS 0)))
    + (SELECT count(*) FROM dream_jobs WHERE status='running') AS n`)
      .get() as { n: number }
  ).n;
}
