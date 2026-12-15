import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from '../../contracts/index.ts';
import {
  MessageReactions,
  ReactionReceipt,
  ReactionSet,
  type MessageReactionsValue,
  type ReactionReceiptValue,
} from '../../contracts/index.ts';
import { MessageTarget, type MessageTargetValue } from '../../contracts/index.ts';

const Actor = z.string().min(1);
const Chat = z.string().min(1);
const SavedReaction = z.object({
  emoji: z.string().nullable(),
  revision: z.number().int().nonnegative().safe(),
});
const SavedOperation = z.object({
  payloadHash: z.string(),
  acceptedRevision: z.number().int().nonnegative().safe(),
});
const EmojiCount = z.object({ emoji: z.string(), count: z.number().int().positive().safe() });
const singleEmoji = new RegExp('^\\p{RGI_Emoji}$', 'v');
type Transaction = <T>(work: () => T) => T;

export class ReactionConflict extends Error {
  readonly reason: 'operation' | 'revision';
  constructor(reason: ReactionConflict['reason']) {
    super(
      reason === 'operation'
        ? 'This operation identity belongs to a different reaction.'
        : 'Your reaction changed on another device. Choose it again.',
    );
    this.reason = reason;
  }
}

export class MessageReactionStorage {
  readonly #db: DatabaseSync;
  readonly #transaction: Transaction;
  readonly #table: 'message_reactions' | 'group_message_reactions';
  readonly #scope: 'chat' | 'group';
  readonly #operations: 'message_reaction_operations' | 'group_message_reaction_operations';

  constructor(db: DatabaseSync, transaction: Transaction, scope: 'chat' | 'group' = 'chat') {
    this.#db = db;
    this.#transaction = transaction;
    this.#scope = scope;
    this.#operations =
      scope === 'group' ? 'group_message_reaction_operations' : 'message_reaction_operations';
    this.#table = scope === 'group' ? 'group_message_reactions' : 'message_reactions';
    db.exec(`CREATE TABLE IF NOT EXISTS ${this.#table} (
      chatId TEXT NOT NULL, entryId TEXT NOT NULL, messageIndex INTEGER NOT NULL,
      accountId TEXT NOT NULL, emoji TEXT, revision INTEGER NOT NULL,
      PRIMARY KEY(chatId,entryId,messageIndex,accountId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ${this.#operations} (
      accountId TEXT NOT NULL, operationId TEXT NOT NULL, chatId TEXT NOT NULL,
      payloadHash TEXT NOT NULL, acceptedRevision INTEGER NOT NULL,
      PRIMARY KEY(accountId,operationId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS message_reaction_identities (
      accountId TEXT NOT NULL, operationId TEXT NOT NULL, PRIMARY KEY(accountId,operationId)
    ) STRICT`);
  }

  read(accountId: string, chatId: string, input: MessageTargetValue): MessageReactionsValue {
    Actor.parse(accountId);
    Chat.parse(chatId);
    const target = MessageTarget.parse(input);
    const row = this.#db
      .prepare(
        `SELECT emoji,revision FROM ${this.#table} WHERE chatId=? AND entryId=? AND messageIndex=? AND accountId=?`,
      )
      .get(chatId, target.entryId, target.messageIndex, accountId);
    const own = row ? SavedReaction.parse(row) : { emoji: null, revision: 0 };
    const reactions = this.#db
      .prepare(`SELECT emoji,COUNT(*) AS count FROM ${this.#table}
      WHERE chatId=? AND entryId=? AND messageIndex=? AND emoji IS NOT NULL GROUP BY emoji ORDER BY emoji`)
      .all(chatId, target.entryId, target.messageIndex)
      .map((row) => {
        const count = EmojiCount.parse(row);
        return { ...count, mine: count.emoji === own.emoji };
      });
    return MessageReactions.parse({ target, revision: own.revision, reactions });
  }

  set(
    accountId: string,
    chatId: string,
    input: unknown,
  ): { changed: boolean; receipt: ReactionReceiptValue } {
    Actor.parse(accountId);
    Chat.parse(chatId);
    const change = ReactionSet.parse(input);
    if (change.emoji !== null && !singleEmoji.test(change.emoji))
      throw new Error('Choose one emoji.');
    const { operationId, target, emoji, expectedRevision } = change;
    const payloadHash = createHash('sha256')
      .update(
        JSON.stringify([
          ...(this.#scope === 'group' ? ['group'] : []),
          chatId,
          target.entryId,
          target.messageIndex,
          emoji,
          expectedRevision,
        ]),
      )
      .digest('hex');
    return this.#transaction(() => {
      const prior = this.#db
        .prepare(
          `SELECT payloadHash,acceptedRevision FROM ${this.#operations} WHERE accountId=? AND operationId=?`,
        )
        .get(accountId, operationId);
      if (prior) {
        const operation = SavedOperation.parse(prior);
        if (operation.payloadHash !== payloadHash) throw new ReactionConflict('operation');
        return {
          changed: false,
          receipt: ReactionReceipt.parse({
            operationId,
            acceptedRevision: operation.acceptedRevision,
            message: this.read(accountId, chatId, target),
          }),
        };
      }
      if (
        this.#db
          .prepare('SELECT 1 FROM message_reaction_identities WHERE accountId=? AND operationId=?')
          .get(accountId, operationId)
      )
        throw new ReactionConflict('operation');
      const current = this.read(accountId, chatId, target);
      if (current.revision !== expectedRevision) throw new ReactionConflict('revision');
      const previous = current.reactions.find((reaction) => reaction.mine)?.emoji ?? null;
      const changed = previous !== emoji;
      const revision = current.revision + (changed ? 1 : 0);
      if (changed)
        this.#db
          .prepare(`INSERT INTO ${this.#table} VALUES (?,?,?,?,?,?)
        ON CONFLICT(chatId,entryId,messageIndex,accountId) DO UPDATE SET emoji=excluded.emoji,revision=excluded.revision`)
          .run(chatId, target.entryId, target.messageIndex, accountId, emoji, revision);
      this.#db
        .prepare('INSERT INTO message_reaction_identities VALUES (?,?)')
        .run(accountId, operationId);
      this.#db
        .prepare(`INSERT INTO ${this.#operations} VALUES (?,?,?,?,?)`)
        .run(accountId, operationId, chatId, payloadHash, revision);
      return {
        changed,
        receipt: ReactionReceipt.parse({
          operationId,
          acceptedRevision: revision,
          message: this.read(accountId, chatId, target),
        }),
      };
    });
  }
}
