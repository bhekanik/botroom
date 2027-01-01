import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

const nativeId = z.union([z.string().min(1), z.number().int().safe()]);
const requestIdentity = z.strictObject({
  taskId: nativeId,
  kind: z.literal('pi.generation'),
  phase: z.literal('request'),
  version: z.number().int().positive(),
  attempt: z.number().int().positive(),
  cutoff: nativeId,
  compacted: nativeId.nullable(),
  provider: z.string().min(1),
  model: z.string().min(1),
});
export type GenerationRequestIdentity = z.infer<typeof requestIdentity>;
type UncheckedIdentity = { [Member in keyof GenerationRequestIdentity]: unknown };

const compactedOf = (request: GenerationRequestIdentity) =>
  request.compacted === null ? null : String(request.compacted);
const keyOf = (request: GenerationRequestIdentity) =>
  JSON.stringify([
    request.kind,
    request.version,
    String(request.taskId),
    request.phase,
    compactedOf(request),
    request.attempt,
    String(request.cutoff),
    request.provider,
    request.model,
  ]);

export const requestDispatchClaims = Object.freeze({
  new: Object.freeze({
    clear: Object.freeze({ record: true, mark: false, unknown: false }),
    uncertain: Object.freeze({ record: false, mark: false, unknown: true }),
  }),
  repeat: Object.freeze({
    clear: Object.freeze({ record: false, mark: true, unknown: true }),
    uncertain: Object.freeze({ record: false, mark: true, unknown: true }),
  }),
});
export type RequestDispatchClaim = {
  runId: string;
  identity: 'new' | 'repeat';
  runUncertain: boolean;
};
function decideRequestDispatchClaim(runs: readonly RequestDispatchClaim[]): {
  record: boolean;
  unknown: boolean;
  mark: string[];
} {
  const rows = runs.map((run) => ({
    runId: run.runId,
    ...requestDispatchClaims[run.identity][run.runUncertain ? 'uncertain' : 'clear'],
  }));
  const unknown = rows.some((row) => row.unknown);
  return {
    record: !unknown,
    unknown,
    mark: rows.filter((row) => row.mark).map((row) => row.runId),
  };
}

export class RequestOutcomeUnknown extends Error {
  readonly code = 'outcome_unknown';
  constructor() {
    super(
      'The original model request may have been sent. Recover its native outcome before starting new work.',
    );
  }
}

export class RequestDispatches {
  readonly #db: DatabaseSync;
  readonly #isMappedRun: (runId: string) => boolean;
  readonly #isPersonRequest: (runId: string) => boolean;
  readonly #startedAt = Date.now();

  constructor(
    db: DatabaseSync,
    isMappedRun: (runId: string) => boolean,
    isPersonRequest: (runId: string) => boolean = () => false,
  ) {
    this.#db = db;
    this.#isMappedRun = isMappedRun;
    this.#isPersonRequest = isPersonRequest;
    db.exec(`CREATE TABLE IF NOT EXISTS operation_request_dispatches (
      runId TEXT NOT NULL, requestKey TEXT NOT NULL, createdAt INTEGER NOT NULL, uncertainAt INTEGER,
      PRIMARY KEY(runId, requestKey)
    ) STRICT`);
  }

  hasUncertainty(runId: string): boolean {
    return !!this.#db
      .prepare(
        'SELECT 1 FROM operation_request_dispatches WHERE runId=? AND uncertainAt IS NOT NULL',
      )
      .get(runId);
  }

  hasDispatch(runId: string): boolean {
    return !!this.#db
      .prepare('SELECT 1 FROM operation_request_dispatches WHERE runId=?')
      .get(runId);
  }

  withdraw(runIds: readonly string[], identity: UncheckedIdentity): void {
    const remove = this.#db.prepare(
      'DELETE FROM operation_request_dispatches WHERE runId=? AND requestKey=? AND uncertainAt IS NULL',
    );
    const key = keyOf(requestIdentity.parse(identity));
    for (const runId of new Set(runIds)) remove.run(runId, key);
  }

  claim(runIds: readonly string[], identity: UncheckedIdentity): void {
    const mapped = [...new Set(runIds)].filter(
      (runId) => this.#isMappedRun(runId) || this.#isPersonRequest(runId),
    );
    if (!mapped.length) return;
    const request = requestIdentity.parse(identity);
    const compacted = compactedOf(request);
    const key = keyOf(request);
    let unknown = false;
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const find = this.#db.prepare(
        "SELECT requestKey,createdAt FROM operation_request_dispatches WHERE runId=? AND json_extract(requestKey,'$[0]')=? AND json_extract(requestKey,'$[1]')=? AND json_extract(requestKey,'$[2]')=? AND json_extract(requestKey,'$[3]')=? AND json_extract(requestKey,'$[4]') IS ?",
      );
      const unresolved = this.#db.prepare(
        'SELECT 1 FROM operation_request_dispatches WHERE runId=? AND uncertainAt IS NOT NULL',
      );
      const priorKeys = new Map<string, string>();
      const decision = decideRequestDispatchClaim(
        mapped.map((runId) => {
          const prior = find.get(
            runId,
            request.kind,
            request.version,
            String(request.taskId),
            request.phase,
            compacted,
          );
          const repeat =
            !!prior && (this.#isMappedRun(runId) || Number(prior.createdAt) < this.#startedAt);
          if (repeat) priorKeys.set(runId, z.string().parse(prior.requestKey));
          return {
            runId,
            identity: repeat ? 'repeat' : 'new',
            runUncertain: !!unresolved.get(runId),
          } as const;
        }),
      );
      unknown = decision.unknown;
      const now = Date.now();
      if (decision.mark.length) {
        const mark = this.#db.prepare(
          'UPDATE operation_request_dispatches SET uncertainAt=coalesce(uncertainAt,?) WHERE runId=? AND requestKey=?',
        );
        for (const runId of decision.mark) mark.run(now, runId, priorKeys.get(runId) as string);
      }
      if (decision.record) {
        const insert = this.#db.prepare(
          'INSERT INTO operation_request_dispatches VALUES (?,?,?,NULL)',
        );
        for (const runId of mapped) insert.run(runId, key, now);
      }
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
    if (unknown) throw new RequestOutcomeUnknown();
  }
}
