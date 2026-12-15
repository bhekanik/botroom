import type { DatabaseSync } from 'node:sqlite';
import {
  BotRosterPreference,
  type BotRosterValue,
  type BotRosterPreferenceValue,
  type GroupRosterValue,
} from '../../contracts/index.ts';
import { ApplicationFailure } from '../access/index.ts';

type Bot = { id: string; created?: string; access?: { groupOnly?: boolean } | null };
const quiet: GroupRosterValue = { signal: null, waiting: null };
const waits = (signal: BotRosterValue['signal'] | undefined) =>
  signal === 'approval' || signal === 'input';
const empty: BotRosterPreferenceValue = { pinned: false, pinOrder: null, revision: 0 };

export class BotRosterPreferences {
  readonly #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS bot_roster_preferences (
      account TEXT NOT NULL, botId TEXT NOT NULL, pinned INTEGER NOT NULL CHECK(pinned IN (0,1)),
      pinOrder INTEGER, revision INTEGER NOT NULL, updatedAt INTEGER NOT NULL,
      PRIMARY KEY(account,botId), CHECK((pinned=1 AND pinOrder IS NOT NULL) OR (pinned=0 AND pinOrder IS NULL))
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS bot_roster_preferences_delete AFTER DELETE ON bots
      BEGIN DELETE FROM bot_roster_preferences WHERE botId=OLD.id; END;`);
  }

  read(account: string, botId: string): BotRosterPreferenceValue {
    const row = this.#db
      .prepare(
        'SELECT pinned,pinOrder,revision FROM bot_roster_preferences WHERE account=? AND botId=?',
      )
      .get(account, botId);
    return row ? BotRosterPreference.parse({ ...row, pinned: row.pinned === 1 }) : { ...empty };
  }

  update(
    account: string,
    botId: string,
    pinned: boolean,
    expectedRevision: number,
  ): BotRosterPreferenceValue {
    const before = this.read(account, botId);
    if (before.revision !== expectedRevision)
      throw new ApplicationFailure('stale_cursor', 'Your pins changed on another device.');
    if (before.pinned === pinned) return before;
    const next = this.#db
      .prepare(
        'SELECT COALESCE(MAX(pinOrder),0)+1 AS value FROM bot_roster_preferences WHERE account=?',
      )
      .get(account);
    const pinOrder = pinned ? Number(next?.value) : null;
    const revision = before.revision + 1;
    this.#db
      .prepare(`INSERT INTO bot_roster_preferences VALUES (?,?,?,?,?,?)
      ON CONFLICT(account,botId) DO UPDATE SET pinned=excluded.pinned,pinOrder=excluded.pinOrder,revision=excluded.revision,updatedAt=excluded.updatedAt`)
      .run(account, botId, pinned ? 1 : 0, pinOrder, revision, Date.now());
    return { pinned, pinOrder, revision };
  }

  project<T extends Bot>(
    account: string,
    audience: string,
    bots: T[],
    visibleChatIds: string[],
    signals: ReadonlyMap<string, GroupRosterValue>,
  ): Array<T & { roster?: BotRosterValue }> {
    const visible = JSON.stringify(visibleChatIds);
    const messages = this.#db
      .prepare(`WITH latest AS (
      SELECT chatId,MAX(seq) AS seq FROM journal_entries
      WHERE chatId IN (SELECT value FROM json_each(?)) AND kind='message'
        AND authorKind IN ('person','bot') AND helperRunId IS NULL GROUP BY chatId
    ) SELECT t.botId,t.chatId,j.id,j.createdAt FROM threads t
      LEFT JOIN latest l ON l.chatId=t.chatId LEFT JOIN journal_entries j ON j.chatId=l.chatId AND j.seq=l.seq
      WHERE t.kind='desk' AND t.audience=? AND t.chatId IN (SELECT value FROM json_each(?))`)
      .all(visible, audience, visible);
    const latest = new Map(
      messages.map((row) => [
        String(row.botId),
        {
          lastMessageAt: row.createdAt === null ? null : Number(row.createdAt),
          lastMessageId: row.id === null ? null : String(row.id),
        },
      ]),
    );
    const preferences = new Map(
      this.#db
        .prepare(
          'SELECT botId,pinned,pinOrder,revision FROM bot_roster_preferences WHERE account=?',
        )
        .all(account)
        .map((row) => [
          String(row.botId),
          BotRosterPreference.parse({ ...row, pinned: row.pinned === 1 }),
        ]),
    );
    const projected: Array<T & { roster?: BotRosterValue }> = bots.map((bot) =>
      bot.access?.groupOnly
        ? bot
        : {
            ...bot,
            roster: {
              ...(signals.get(bot.id) ?? quiet),
              ...(preferences.get(bot.id) ?? empty),
              ...(latest.get(bot.id) ?? { lastMessageAt: null, lastMessageId: null }),
            },
          },
    );
    return projected.sort((a, b) => {
      const left = a.roster,
        right = b.roster;
      if (left?.pinned && right?.pinned)
        return left.pinOrder! - right.pinOrder! || a.id.localeCompare(b.id);
      if (left?.pinned !== right?.pinned && (left?.pinned || right?.pinned))
        return left?.pinned ? -1 : 1;
      return (
        Number(waits(right?.signal)) - Number(waits(left?.signal)) ||
        (right?.lastMessageAt ?? -1) - (left?.lastMessageAt ?? -1) ||
        (a.created ?? '').localeCompare(b.created ?? '') ||
        a.id.localeCompare(b.id)
      );
    });
  }
}
