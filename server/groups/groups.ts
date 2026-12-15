import { GROUP_LIMITS } from './group-records.ts';
import { GROUP_AUDIENCE, initializeGroupSchema } from './group-schema.ts';
import { GroupWindows } from './group-windows.ts';
import type {
  GroupQueueStatus,
  GroupEscalationClear,
  GroupMemberKind,
  GroupRow,
  GroupBotChat,
  GroupMessageRow,
  GroupQueueRow,
  GroupEscalationRow,
  GroupQuote,
  GroupMessageInput,
  StoredGroupMessage,
  GroupCreateInput,
} from './group-records.ts';
export { GROUP_LIMITS, GROUP_QUEUE_TRANSITIONS, GROUP_ESCALATION_EVENTS } from './group-records.ts';
export type {
  GroupQueueStatus,
  GroupEscalationStatus,
  GroupEscalationClear,
  GroupMemberKind,
  GroupRow,
  GroupBotChat,
  GroupMessageRow,
  GroupQueueRow,
  GroupEscalationRow,
  GroupRunInputRow,
  GroupQuote,
  GroupMessageInput,
  StoredGroupMessage,
  GroupCreateInput,
} from './group-records.ts';
import {
  enqueue,
  nextQueued,
  queued,
  markQueue,
  cancelQueued,
  cursor,
  setCursor,
} from './group-delivery-queue.ts';
import {
  markRead,
  unread,
  lastMessageId,
  raiseEscalation,
  clearEscalations,
  openEscalations,
} from './group-attention.ts';
import type { DatabaseSync } from 'node:sqlite';
import { WORKSPACE_OWNER } from '../access/index.ts';
import type { Store } from '../store/index.ts';
import { applyGroupClosingEvent } from './group-closing.ts';
import { GroupMessageTarget, GroupMessageQuote } from '../../contracts/index.ts';

const valid = (account: unknown) =>
  account === WORKSPACE_OWNER ||
  (typeof account === 'string' && /^account:.{1,200}$/.test(account));
const short = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

type GroupActionRow = {
  actionId: string;
  groupId: string | null;
  fingerprint: string;
  result: string;
};
type GroupMessageInputRow = {
  messageId: number;
  addressedJson: string;
  replyTargetJson: string | null;
  quoteJson: string | null;
};

export class Groups {
  declare store: Store;
  declare db: DatabaseSync;
  declare now: () => number;
  declare windows: GroupWindows;
  constructor(store: Store, { now = Date.now }: { now?: () => number } = {}) {
    this.store = store;
    this.db = store.db;
    this.now = now;
    initializeGroupSchema(this.db);
    this.windows = new GroupWindows(this.db, now);
  }

  get(id: unknown): GroupRow | null {
    return typeof id === 'string'
      ? ((this.db.prepare('SELECT * FROM groups WHERE id=?').get(id) as GroupRow | undefined) ??
          null)
      : null;
  }
  require(id: unknown): GroupRow {
    const group = this.get(id);
    if (!group) throw new Error('Group not found.');
    return group;
  }
  people(id: string): string[] {
    return (
      this.db
        .prepare(
          "SELECT member FROM group_members WHERE groupId=? AND kind='person' ORDER BY added, rowid",
        )
        .all(id) as { member: string }[]
    ).map((row) => row.member);
  }
  bots(id: string): string[] {
    return (
      this.db
        .prepare(
          "SELECT member FROM group_members WHERE groupId=? AND kind='bot' ORDER BY added, rowid",
        )
        .all(id) as { member: string }[]
    ).map((row) => row.member);
  }
  isMember(account: string, id: string): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM group_members WHERE groupId=? AND member=? AND kind='person'")
      .get(id, account);
  }
  hasBot(id: string, botId: string): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM group_members WHERE groupId=? AND member=? AND kind='bot'")
      .get(id, botId);
  }
  listFor(account: string): GroupRow[] {
    return this.db
      .prepare(
        "SELECT g.* FROM groups g JOIN group_members m ON m.groupId=g.id AND m.kind='person' AND m.member=? ORDER BY g.lastActivity DESC",
      )
      .all(account) as GroupRow[];
  }
  groupOfChat(chatId: unknown): string | null {
    const root =
      typeof chatId === 'string'
        ? (
            this.db.prepare('SELECT rootId FROM chats WHERE id=?').get(chatId) as
              | { rootId: string }
              | undefined
          )?.rootId
        : null;
    const audience = root
      ? (
          this.db
            .prepare("SELECT audience FROM threads WHERE chatId=? AND kind='group'")
            .get(root) as { audience: string } | undefined
        )?.audience
      : null;
    return audience ? audience.slice(GROUP_AUDIENCE.length) : null;
  }
  backingChats(): Map<string, string> {
    return new Map(
      (
        this.db.prepare("SELECT chatId, audience FROM threads WHERE kind='group'").all() as {
          chatId: string;
          audience: string;
        }[]
      ).map((row) => [row.chatId, row.audience.slice(GROUP_AUDIENCE.length)]),
    );
  }
  backingChat(id: string, botId: string): string | null {
    return (
      (
        this.db
          .prepare("SELECT chatId FROM threads WHERE kind='group' AND audience=? AND botId=?")
          .get(`${GROUP_AUDIENCE}${id}`, botId) as { chatId: string } | undefined
      )?.chatId ?? null
    );
  }
  chatsOf(id: string): GroupBotChat[] {
    return this.db
      .prepare("SELECT botId, chatId FROM threads WHERE kind='group' AND audience=?")
      .all(`${GROUP_AUDIENCE}${id}`) as GroupBotChat[];
  }
  setBackingChat(id: string, botId: string, chatId: string): void {
    this.store.setThread(chatId, botId, 'group', `${GROUP_AUDIENCE}${id}`);
  }

  replay<Result>(
    actionId: unknown,
    groupId: string | null | undefined,
    fingerprint: string,
    work: () => Result,
  ): Result {
    if (typeof actionId !== 'string' || !actionId || actionId.length > 160)
      throw new Error('Provide a bounded action ID.');
    const prior = this.db.prepare('SELECT * FROM group_actions WHERE actionId=?').get(actionId) as
      | GroupActionRow
      | undefined;
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new Error('This group request changed on retry.');
      return JSON.parse(prior.result) as Result;
    }
    const own = !this.db.isTransaction;
    if (own) this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db
        .prepare('INSERT INTO group_actions VALUES (?,?,?,?)')
        .run(
          actionId,
          groupId ?? (result as { id?: string } | null | undefined)?.id ?? null,
          fingerprint,
          JSON.stringify(result ?? null),
        );
      if (own) this.db.exec('COMMIT');
      return result;
    } catch (error) {
      if (own) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  create({ id, name, people, bots, persistent, actor, actionId }: GroupCreateInput): {
    id: string;
  } {
    if (!valid(actor)) throw new Error('Sign in to start a group.');
    const others = [...new Set(people)].filter((person) => person !== actor);
    if (!others.length) throw new Error('Add at least one other person.');
    if (others.length + 1 > GROUP_LIMITS.people)
      throw new Error(`A group has at most ${GROUP_LIMITS.people} people.`);
    if (others.some((person) => !valid(person)))
      throw new Error('Choose people in this workspace.');
    const botIds = [...new Set(bots)];
    if (!botIds.length) throw new Error('Add at least one bot.');
    if (botIds.length > GROUP_LIMITS.bots)
      throw new Error(`A group has at most ${GROUP_LIMITS.bots} bots.`);
    const title = typeof name === 'string' && name.trim() ? name.trim() : '';
    if (title.length > GROUP_LIMITS.name)
      throw new Error(`Keep the name under ${GROUP_LIMITS.name} characters.`);
    if (typeof persistent !== 'boolean') throw new Error('Say whether to keep this group.');
    return this.replay(
      actionId,
      null,
      JSON.stringify(['create', actor, title, [...others].sort(), [...botIds].sort(), persistent]),
      () => {
        if (
          (
            this.db
              .prepare(
                "SELECT COUNT(*) AS n FROM groups g JOIN group_members m ON m.groupId=g.id AND m.member=? AND m.kind='person' WHERE g.archivedAt IS NULL",
              )
              .get(actor) as { n: number }
          ).n >= GROUP_LIMITS.open
        )
          throw new Error(`You can be in ${GROUP_LIMITS.open} open groups at once.`);
        const now = this.now();
        this.db
          .prepare(
            'INSERT INTO groups (id,name,owner,persistent,created,lastActivity,revision) VALUES (?,?,?,?,?,?,1)',
          )
          .run(id, title, actor, persistent ? 1 : 0, now, now);
        for (const person of [actor, ...others])
          this.db
            .prepare("INSERT INTO group_members VALUES (?,?,'person',?,?)")
            .run(id, person, actor, now);
        for (const botId of botIds)
          this.db
            .prepare("INSERT INTO group_members VALUES (?,?,'bot',?,?)")
            .run(id, botId, actor, now);
        return { id };
      },
    );
  }

  addMessage(input: GroupMessageInput): StoredGroupMessage {
    const own = !this.db.isTransaction;
    if (own) this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.#recordMessage(input);
      if (own) this.db.exec('COMMIT');
      return result;
    } catch (error) {
      if (own) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  #recordMessage({
    groupId,
    author,
    body,
    addressed,
    requestId,
    requestedAddressed = addressed,
    replyTo = null,
    quote = null,
  }: GroupMessageInput): StoredGroupMessage {
    if (!short(body?.trim?.(), GROUP_LIMITS.message))
      throw new Error(`A message is 1–${GROUP_LIMITS.message} characters.`);
    if (!short(requestId, 200)) throw new Error('Provide a bounded request ID.');
    const targetJson = replyTo === null ? null : JSON.stringify(GroupMessageTarget.parse(replyTo));
    const quoteJson = quote === null ? null : JSON.stringify(GroupMessageQuote.parse(quote));
    if (
      (targetJson === null) !== (quoteJson === null) ||
      (quote && JSON.stringify(quote.target) !== targetJson)
    )
      throw new Error('The quoted message changed.');
    const prior = this.messageByRequest(groupId, requestId);
    if (prior) {
      const saved = this.db
        .prepare('SELECT * FROM group_message_inputs WHERE messageId=?')
        .get(prior.id) as GroupMessageInputRow | undefined;
      const same = saved
        ? saved.addressedJson === JSON.stringify(requestedAddressed) &&
          saved.replyTargetJson === targetJson
        : targetJson === null && prior.addressed === JSON.stringify(addressed);
      if (prior.author !== author || prior.body !== body || !same)
        throw new Error('This message changed on retry.');
      return { message: prior, created: false };
    }
    const now = this.now();
    const id = Number(
      this.db
        .prepare(
          "INSERT INTO group_messages (groupId,author,kind,body,addressed,requestId,created) VALUES (?,?,'person',?,?,?,?)",
        )
        .run(groupId, author, body, JSON.stringify(addressed), requestId, now).lastInsertRowid,
    );
    this.db
      .prepare('INSERT INTO group_message_inputs VALUES (?,?,?,?)')
      .run(id, JSON.stringify(requestedAddressed), targetJson, quoteJson);
    this.touch(groupId);
    return {
      message: this.db
        .prepare('SELECT * FROM group_messages WHERE id=?')
        .get(id) as GroupMessageRow,
      created: true,
    };
  }
  addRequest({
    groupId,
    author,
    body,
    addressed,
    requestId,
    requestedAddressed = addressed,
    replyTo = null,
    quote = null,
  }: GroupMessageInput): StoredGroupMessage {
    const own = !this.db.isTransaction;
    if (own) this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.addMessage({
        groupId,
        author,
        body,
        addressed,
        requestId,
        requestedAddressed,
        replyTo,
        quote,
      });
      for (const botId of JSON.parse(result.message.addressed) as string[])
        this.enqueue(groupId, botId, result.message.id, author);
      if (own) this.db.exec('COMMIT');
      return result;
    } catch (error) {
      if (own) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  messageByRequest(groupId: string, requestId: string): GroupMessageRow | undefined {
    return this.db
      .prepare('SELECT * FROM group_messages WHERE groupId=? AND requestId=?')
      .get(groupId, requestId) as GroupMessageRow | undefined;
  }
  quoteOf(messageId: number): GroupQuote | null {
    const row = this.db
      .prepare('SELECT quoteJson FROM group_message_inputs WHERE messageId=?')
      .get(messageId) as Pick<GroupMessageInputRow, 'quoteJson'> | undefined;
    return row?.quoteJson ? GroupMessageQuote.parse(JSON.parse(row.quoteJson)) : null;
  }
  system(groupId: string, body: string, actor = 'system'): void {
    this.db
      .prepare(
        "INSERT INTO group_messages (groupId,author,kind,body,addressed,requestId,created) VALUES (?,?,'system',?,'[]',NULL,?)",
      )
      .run(groupId, actor, body, this.now());
  }
  messages(groupId: string, limit = 300): GroupMessageRow[] {
    return this.db
      .prepare(
        'SELECT * FROM (SELECT * FROM group_messages WHERE groupId=? ORDER BY id DESC LIMIT ?) ORDER BY id',
      )
      .all(groupId, limit) as GroupMessageRow[];
  }
  touch(groupId: string): void {
    applyGroupClosingEvent(this.db, groupId, 'activity', { at: this.now() });
  }
  replied(groupId: string): void {
    applyGroupClosingEvent(this.db, groupId, 'botReplied', { at: this.now() });
  }

  enqueue(groupId: string, botId: string, messageId: number, account: string): void {
    return enqueue(this, groupId, botId, messageId, account);
  }
  nextQueued(groupId: string, botId: string): GroupQueueRow | null {
    return nextQueued(this, groupId, botId);
  }
  queued(groupId: string): GroupQueueRow[] {
    return queued(this, groupId);
  }
  markQueue(id: number, status: GroupQueueStatus, error: string | null = null): boolean {
    return markQueue(this, id, status, error);
  }
  cancelQueued(
    groupId: string,
    { account, botId }: { account?: string; botId?: string } = {},
  ): void {
    return cancelQueued(this, groupId, { account, botId });
  }
  cursor(groupId: string, botId: string): number {
    return cursor(this, groupId, botId);
  }
  setCursor(groupId: string, botId: string, throughAt: number): void {
    return setCursor(this, groupId, botId, throughAt);
  }

  markRead(groupId: string, account: string, throughId: number, at?: number): void {
    return markRead(this, groupId, account, throughId, at);
  }
  unread(group: Pick<GroupRow, 'id' | 'botReplyAt'>, account: string): number {
    return unread(this, group, account);
  }
  lastMessageId(groupId: string): number {
    return lastMessageId(this, groupId);
  }
  raiseEscalation(input: {
    groupId: string;
    chatId: string;
    botId: string;
    replyId: string;
    account: string;
    at: number;
  }): boolean {
    return raiseEscalation(this, input);
  }
  clearEscalations(
    groupId: string,
    event: GroupEscalationClear,
    { account }: { account?: string } = {},
  ): string[] {
    return clearEscalations(this, groupId, event, { account });
  }
  openEscalations(groupId: string | null = null): GroupEscalationRow[] {
    return openEscalations(this, groupId);
  }

  addMember(groupId: string, member: string, kind: GroupMemberKind, actor: string): boolean {
    const group = this.require(groupId);
    if (kind === 'person' && this.people(groupId).length >= GROUP_LIMITS.people)
      throw new Error(`A group has at most ${GROUP_LIMITS.people} people.`);
    if (kind === 'bot' && this.bots(groupId).length >= GROUP_LIMITS.bots)
      throw new Error(`A group has at most ${GROUP_LIMITS.bots} bots.`);
    const added =
      this.db
        .prepare('INSERT OR IGNORE INTO group_members VALUES (?,?,?,?,?)')
        .run(groupId, member, kind, actor, this.now()).changes > 0;
    if (added) this.db.prepare('UPDATE groups SET revision=revision+1 WHERE id=?').run(group.id);
    return added;
  }
  removeMember(groupId: string, member: string): boolean {
    const removed =
      this.db.prepare('DELETE FROM group_members WHERE groupId=? AND member=?').run(groupId, member)
        .changes > 0;
    if (!removed) return false;
    const group = this.require(groupId);
    if (group.owner === member) {
      const next = this.people(groupId)[0];
      if (next) this.db.prepare('UPDATE groups SET owner=? WHERE id=?').run(next, groupId);
    }
    if (!this.people(groupId).length && !group.archivedAt) {
      applyGroupClosingEvent(this.db, groupId, 'lastPersonLeft', { at: this.now() });
      this.clearEscalations(groupId, 'closed');
    }
    this.db.prepare('UPDATE groups SET revision=revision+1 WHERE id=?').run(groupId);
    return true;
  }
  settings(groupId: string, { name, persistent }: { name?: unknown; persistent?: unknown }): void {
    if (name !== undefined) {
      const title = typeof name === 'string' ? name.trim() : '';
      if (title.length > GROUP_LIMITS.name)
        throw new Error(`Keep the name under ${GROUP_LIMITS.name} characters.`);
      this.db.prepare('UPDATE groups SET name=? WHERE id=?').run(title, groupId);
    }
    if (persistent !== undefined) {
      if (typeof persistent !== 'boolean') throw new Error('Say whether to keep this group.');
      applyGroupClosingEvent(this.db, groupId, 'keepChanged', { persistent });
    }
    this.db.prepare('UPDATE groups SET revision=revision+1 WHERE id=?').run(groupId);
  }
}
