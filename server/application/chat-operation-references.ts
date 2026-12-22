import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { OperationId } from '../../contracts/index.ts';
import { OperationIdentityConflict } from '../access/index.ts';

const reference = z.strictObject({
  account: z.string().min(1),
  operationId: OperationId,
  chatId: z.string().min(1),
  payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
  nativeRequestId: z.string().min(1).max(200),
  ownerKind: z.enum(['run', 'dream']),
  ownerId: z.string().min(1),
  createdAt: z.number().int().nonnegative().safe(),
});
export type ChatOperationReference = z.infer<typeof reference>;

export class ChatOperationReferences {
  readonly #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS chat_operation_references (
      account TEXT NOT NULL, operationId TEXT NOT NULL, chatId TEXT NOT NULL,
      payloadHash TEXT NOT NULL, nativeRequestId TEXT NOT NULL UNIQUE,
      ownerKind TEXT NOT NULL CHECK(ownerKind IN ('run','dream')), ownerId TEXT NOT NULL,
      createdAt INTEGER NOT NULL, PRIMARY KEY(account, operationId)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS chat_operation_references_owner ON chat_operation_references(ownerKind,ownerId);
    CREATE TABLE IF NOT EXISTS chat_operation_identities (account TEXT NOT NULL, operationId TEXT NOT NULL, PRIMARY KEY(account,operationId)) STRICT`);
  }

  find(account: string, operationId: string): Readonly<ChatOperationReference> | null {
    const row = this.#db
      .prepare('SELECT * FROM chat_operation_references WHERE account=? AND operationId=?')
      .get(account, OperationId.parse(operationId));
    return row ? Object.freeze(reference.parse(row)) : null;
  }

  hasIdentity(account: string, operationId: string): boolean {
    return !!this.#db
      .prepare('SELECT 1 FROM chat_operation_identities WHERE account=? AND operationId=?')
      .get(account, OperationId.parse(operationId));
  }

  isMappedRun(runId: string): boolean {
    return !!this.#db
      .prepare(
        `SELECT 1 FROM chat_operation_references
         WHERE ownerKind='run'
           AND (ownerId=? OR ownerId=(SELECT rootRunId FROM runs WHERE id=?))
         LIMIT 1`,
      )
      .get(runId, runId);
  }

  bindOwnerRun(input: {
    account: string;
    chatId: string;
    nativeRequestId: string;
    runId: string;
    source: string;
  }): Readonly<ChatOperationReference> {
    return this.bind({
      account: input.account,
      operationId: randomUUID(),
      chatId: input.chatId,
      payloadHash: createHash('sha256')
        .update(
          JSON.stringify([
            'chat.owner-run',
            input.source,
            input.account,
            input.chatId,
            input.nativeRequestId,
          ]),
        )
        .digest('hex'),
      nativeRequestId: input.nativeRequestId,
      ownerKind: 'run',
      ownerId: input.runId,
      createdAt: Date.now(),
    });
  }

  bind(input: ChatOperationReference): Readonly<ChatOperationReference> {
    if (!this.#db.isTransaction)
      throw new Error('Operation references must commit with native admission.');
    const value = reference.parse(input);
    const prior = this.find(value.account, value.operationId);
    if (prior) {
      if (
        prior.chatId !== value.chatId ||
        prior.payloadHash !== value.payloadHash ||
        prior.nativeRequestId !== value.nativeRequestId ||
        prior.ownerKind !== value.ownerKind ||
        prior.ownerId !== value.ownerId
      ) {
        throw new OperationIdentityConflict();
      }
      this.#db
        .prepare('INSERT OR IGNORE INTO chat_operation_identities VALUES (?,?)')
        .run(value.account, value.operationId);
      return prior;
    }
    if (this.hasIdentity(value.account, value.operationId)) throw new OperationIdentityConflict();
    this.#db
      .prepare('INSERT INTO chat_operation_identities VALUES (?,?)')
      .run(value.account, value.operationId);
    this.#db
      .prepare('INSERT INTO chat_operation_references VALUES (?,?,?,?,?,?,?,?)')
      .run(
        value.account,
        value.operationId,
        value.chatId,
        value.payloadHash,
        value.nativeRequestId,
        value.ownerKind,
        value.ownerId,
        value.createdAt,
      );
    return Object.freeze(value);
  }
}
