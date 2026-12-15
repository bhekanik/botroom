import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { OperationId } from '../../contracts/index.ts';
import { OperationIdentityConflict } from '../access/index.ts';

const receipt = z.object({
  account: z.string().min(1),
  operationId: OperationId,
  operation: z.enum([
    'approval.decide',
    'approval.recheck',
    'run.stop',
    'bot.roster.update',
    'conversation.clear',
  ]),
  targetId: z.string().min(1),
  payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
  status: z.enum(['pending', 'succeeded', 'failed', 'unknown']),
  outcome: z.enum(['accepted', 'not_accepted', 'unknown']).nullish(),
  reasonCode: z.string().nullish(),
  result: z.string(),
  created: z.number().int().nonnegative().safe(),
  updated: z.number().int().nonnegative().safe(),
});
export type ApplicationReceipt = z.infer<typeof receipt>;
type ReceiptStatus = ApplicationReceipt['status'];

const OUTCOMES = Object.freeze({
  pending: { outcome: null, reasonCode: null },
  succeeded: { outcome: 'accepted', reasonCode: null },
  failed: { outcome: 'not_accepted', reasonCode: null },
  unknown: { outcome: 'unknown', reasonCode: 'outcome_unknown' },
} as const);

export const applicationReceiptCompletions: Readonly<
  Record<ReceiptStatus, readonly ReceiptStatus[]>
> = Object.freeze({
  pending: Object.freeze(['succeeded', 'failed', 'unknown'] as const),
  unknown: Object.freeze(['succeeded', 'unknown'] as const),
  succeeded: Object.freeze([] as const),
  failed: Object.freeze([] as const),
});
export function decideReceiptCompletion(
  from: ReceiptStatus,
  to: ReceiptStatus,
): 'applied' | 'ignored' | 'refused' {
  if (applicationReceiptCompletions[from].includes(to)) return 'applied';
  return applicationReceiptCompletions[from].length === 0 ? 'ignored' : 'refused';
}

export class ApplicationReceipts {
  readonly #db: DatabaseSync;
  readonly #now: () => number;
  constructor(db: DatabaseSync, { now = Date.now }: { now?: () => number } = {}) {
    this.#db = db;
    this.#now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS application_operation_receipts (
      account TEXT NOT NULL, operationId TEXT NOT NULL, operation TEXT NOT NULL,
      targetId TEXT NOT NULL, payloadHash TEXT NOT NULL, status TEXT NOT NULL,
      result TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
      PRIMARY KEY(account, operationId)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS application_operation_receipts_target
      ON application_operation_receipts(operation, targetId)`);
    const have = new Set(
      (
        db.prepare('PRAGMA table_info(application_operation_receipts)').all() as { name: string }[]
      ).map((column) => column.name),
    );
    for (const name of ['outcome', 'reasonCode'])
      if (!have.has(name))
        db.exec(`ALTER TABLE application_operation_receipts ADD COLUMN ${name} TEXT`);
  }

  find(account: string, operationId: string): Readonly<ApplicationReceipt> | null {
    const row = this.#db
      .prepare('SELECT * FROM application_operation_receipts WHERE account=? AND operationId=?')
      .get(account, OperationId.parse(operationId));
    return row ? Object.freeze(receipt.parse(row)) : null;
  }

  unknownTargets(account: string, operation: ApplicationReceipt['operation']) {
    const rows = this.#db
      .prepare(
        "SELECT targetId, operationId, payloadHash, created FROM application_operation_receipts WHERE account=? AND operation=? AND status='unknown' ORDER BY updated, rowid",
      )
      .all(account, operation) as Pick<
      ApplicationReceipt,
      'targetId' | 'operationId' | 'payloadHash' | 'created'
    >[];
    return new Map(rows.map(({ targetId, ...row }) => [targetId, row]));
  }

  resumableTargets(account: string, operation: ApplicationReceipt['operation']) {
    const rows = this.#db
      .prepare(
        "SELECT targetId, operationId, payloadHash, created FROM application_operation_receipts WHERE account=? AND operation=? AND status IN ('unknown', 'pending') ORDER BY updated, rowid",
      )
      .all(account, operation) as Pick<
      ApplicationReceipt,
      'targetId' | 'operationId' | 'payloadHash' | 'created'
    >[];
    return new Map(rows.map(({ targetId, ...row }) => [targetId, row]));
  }

  resumableForTarget(operation: ApplicationReceipt['operation'], targetId: string) {
    return this.#db
      .prepare(
        "SELECT account, operationId, created, updated FROM application_operation_receipts WHERE operation=? AND targetId=? AND status IN ('unknown', 'pending') ORDER BY created, rowid",
      )
      .all(operation, targetId) as Pick<
      ApplicationReceipt,
      'account' | 'operationId' | 'created' | 'updated'
    >[];
  }

  earliestSucceededCreated(
    operation: ApplicationReceipt['operation'],
    targetId: string,
  ): number | null {
    const row = this.#db
      .prepare(
        "SELECT MIN(created) AS created FROM application_operation_receipts WHERE operation=? AND targetId=? AND status='succeeded'",
      )
      .get(operation, targetId) as { created: number | null } | undefined;
    return row?.created ?? null;
  }

  claim(input: {
    account: string;
    operationId: string;
    operation: ApplicationReceipt['operation'];
    targetId: string;
    payloadHash: string;
    pending?: unknown;
  }): { receipt: Readonly<ApplicationReceipt>; created: boolean } {
    const value = receipt.parse({
      ...input,
      status: 'pending',
      ...OUTCOMES.pending,
      result: JSON.stringify(input.pending ?? {}),
      created: this.#now(),
      updated: this.#now(),
    });
    const prior = this.find(value.account, value.operationId);
    if (prior) {
      if (
        prior.operation !== value.operation ||
        prior.targetId !== value.targetId ||
        prior.payloadHash !== value.payloadHash
      )
        throw new OperationIdentityConflict();
      return { receipt: prior, created: false };
    }
    this.#db
      .prepare(
        'INSERT INTO application_operation_receipts (account,operationId,operation,targetId,payloadHash,status,result,created,updated) VALUES (?,?,?,?,?,?,?,?,?)',
      )
      .run(
        value.account,
        value.operationId,
        value.operation,
        value.targetId,
        value.payloadHash,
        value.status,
        value.result,
        value.created,
        value.updated,
      );
    return { receipt: Object.freeze(value), created: true };
  }

  transaction<T>(action: () => T): T {
    this.#db.exec('SAVEPOINT application_receipt');
    try {
      const result = action();
      this.#db.exec('RELEASE application_receipt');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK TO application_receipt; RELEASE application_receipt');
      throw error;
    }
  }

  complete(
    account: string,
    operationId: string,
    status: ReceiptStatus,
    result: unknown,
  ): Readonly<ApplicationReceipt> {
    const stored = this.find(account, operationId);
    if (!stored) throw new Error('No receipt was claimed for this operation.');
    if (decideReceiptCompletion(stored.status, status) !== 'applied') return stored;
    const value = receipt.parse({
      ...stored,
      status,
      ...OUTCOMES[status],
      result: JSON.stringify(result ?? {}),
      updated: this.#now(),
    });
    this.#db
      .prepare(
        'UPDATE application_operation_receipts SET status=?,outcome=?,reasonCode=?,result=?,updated=? WHERE account=? AND operationId=? AND status=?',
      )
      .run(
        value.status,
        value.outcome ?? null,
        value.reasonCode ?? null,
        value.result,
        value.updated,
        value.account,
        value.operationId,
        stored.status,
      );
    return Object.freeze(value);
  }
}
