import { mentionedBots } from './group-mentions.ts';
export { escalatedPeople } from './group-mentions.ts';
import { createGroupTranscript } from './group-transcript.ts';
import type {
  GroupRunnerOptions,
  GroupDeliveryInput,
  GroupPost,
  Thrown,
} from './group-runner-types.ts';
export type {
  GroupMember,
  GroupItem,
  GroupPost,
  GroupDeliveryInput,
  GroupRunnerOptions,
} from './group-runner-types.ts';
import { randomUUID } from 'node:crypto';

import type { GroupMessageRow, GroupQueueRow, GroupQuote, GroupRunInputRow } from './groups.ts';

import type { RunRow } from '../store/index.ts';

import { GroupMessageTarget } from '../../contracts/index.ts';
import { ApplicationFailure } from '../access/index.ts';

export function createGroupRunner({
  store,
  groups,
  privacy,
  requesters,
  submit,
  createChat,
  stopTree,
  monitor,
  publish,
  pending = () => [],
  activeTools = new Map(),
  names = () => [],
  pauseSchedules = () => {},
  retryView = () => null,
  leaksSecret = () => false,
  secretRefusal = 'That message contains a saved secret, so it wasn’t sent.',
}: GroupRunnerOptions) {
  const draining = new Set<string>();
  const scheduled = new Set<NodeJS.Immediate>(),
    inFlight = new Set<Promise<void>>();
  let closed = false;
  const nameOf = (key: string | null | undefined) =>
    names().find((person) => person.key === key)?.name ?? 'Someone';
  const botName = (botId: string) => {
    try {
      return store.bot(botId).name;
    } catch {
      return 'A bot';
    }
  };
  const announce = (groupId: string) =>
    publish('group.updated', { groupId }, new Set(groups.people(groupId)));

  const groupTranscript = createGroupTranscript({
    store,
    groups,
    requesters,
    monitor,
    publish,
    pending,
    activeTools,
    names,
    retryView,
    nameOf,
    botName,
  });
  const { escalate, digest, passedOnly } = groupTranscript;

  function drain(groupId: string): Promise<void> {
    if (closed) return Promise.resolve();
    const work = deliver(groupId);
    inFlight.add(work);
    void work.finally(() => inFlight.delete(work));
    return work;
  }
  async function deliver(groupId: string): Promise<void> {
    if (draining.has(groupId)) return;
    draining.add(groupId);
    try {
      const group = groups.get(groupId);
      if (!group || group.archivedAt) return;
      for (const botId of groups.bots(groupId)) {
        if (closed) return;
        const chatId = groups.backingChat(groupId, botId);
        if (chatId && store.run(chatId)) continue;
        const item = groups.nextQueued(groupId, botId);
        if (!item) continue;
        if (!groups.isMember(item.account, groupId)) {
          groups.markQueue(item.id, 'cancelled', 'left the group');
          continue;
        }
        groups.markQueue(item.id, 'delivering');
        try {
          let target = chatId;
          if (!target) {
            const chat = await createChat(botId, '', null, group.owner);
            target = chat.id;
            groups.setBackingChat(groupId, botId, target);
          }
          const message = store.db
            .prepare('SELECT * FROM group_messages WHERE id=?')
            .get(item.messageId) as GroupMessageRow;
          const { text: input, window } = await digest(group, botId, message, item.account);
          groups.windows.record(item.id, groupId, botId, window);
          groups.setCursor(groupId, botId, message.created);
          const quote = groups.quoteOf(message.id);
          await submit(target, input, `group-${item.id}`, null, {
            source: 'owner',
            words: 'person',
            account: item.account,
            ...(quote ? { reply: quote } : {}),
          });
          groups.markQueue(item.id, 'delivered');
        } catch (error) {
          groups.markQueue(
            item.id,
            'failed',
            String((error as Thrown)?.message ?? error).slice(0, 300),
          );
          groups.system(
            groupId,
            `${botName(botId)} couldn’t start: ${String((error as Thrown)?.message ?? 'something went wrong').slice(0, 200)}`,
          );
        }
        announce(groupId);
      }
    } catch (error) {
      store.log(
        null,
        'groups',
        `Couldn’t deliver group requests: ${String((error as Thrown)?.message ?? error).slice(0, 200)}`,
      );
    } finally {
      draining.delete(groupId);
    }
  }

  return {
    mentionedBots,
    async post({
      groupId,
      account,
      content,
      addressed = [],
      requestId,
      replyTo = null,
      assertCurrent = async () => {},
    }: GroupPost): Promise<{ id: number; addressed: string[] }> {
      const group = groups.require(groupId);
      if (!groups.isMember(account, groupId)) throw new Error('Group not found.');
      if (group.archivedAt) throw new Error('This group was tidied. Restore it to keep talking.');
      if (!Array.isArray(addressed) || addressed.some((id) => typeof id !== 'string'))
        throw new Error('Address bots by id.');
      if (leaksSecret(account, String(content ?? ''))) throw new Error(secretRefusal);
      const bots = groups.bots(groupId).map((id) => ({ id, name: botName(id) }));
      const order = [...new Set([...addressed, ...mentionedBots(String(content ?? ''), bots)])];
      const prior = groups.messageByRequest(groupId, requestId);
      if (!prior && order.some((id) => !groups.hasBot(groupId, id)))
        throw new Error('That bot isn’t in this group.');
      let quote: GroupQuote | null = null;
      if (replyTo !== null) {
        replyTo = GroupMessageTarget.parse(replyTo);
        quote = prior ? groups.quoteOf(prior.id) : await this.quote(groupId, account, replyTo);
      }
      await assertCurrent();
      const current = groups.require(groupId);
      if (!groups.isMember(account, groupId))
        throw new ApplicationFailure('not_found', 'Group not found.');
      if (current.archivedAt) throw new Error('This group was tidied. Restore it to keep talking.');
      if (!prior && order.some((id) => !groups.hasBot(groupId, id)))
        throw new Error('That bot isn’t in this group.');
      const { message, created } = (
        prior ? groups.addMessage.bind(groups) : groups.addRequest.bind(groups)
      )({
        groupId,
        author: account,
        body: String(content ?? ''),
        addressed: prior ? (JSON.parse(prior.addressed) as string[]) : order,
        requestedAddressed: addressed,
        requestId,
        replyTo,
        quote,
      });
      groups.markRead(groupId, account, message.id);
      if (created && groups.clearEscalations(groupId, 'replied', { account }).length)
        publish('attention.changed', { accountContext: null }, new Set([account]));
      announce(groupId);
      void drain(groupId);
      return { id: message.id, addressed: JSON.parse(message.addressed) as string[] };
    },
    quotes: groupTranscript.quotes,
    async quote(groupId: string, account: string, input: unknown): Promise<GroupQuote> {
      return (await this.quotes(groupId, account, [input]))[0]!;
    },
    inputForDelivery(
      chatId: string,
      requestId: string,
      account: string,
      {
        retryOf = null,
        edited = false,
        content = '',
      }: { retryOf?: string | null; edited?: boolean; content?: string } = {},
    ): GroupDeliveryInput | null {
      const prior = retryOf
        ? (store.db.prepare('SELECT * FROM runs WHERE id=? AND chatId=?').get(retryOf, chatId) as
            | RunRow
            | undefined)
        : (store.db
            .prepare('SELECT * FROM runs WHERE requestId=? AND chatId=?')
            .get(requestId, chatId) as RunRow | undefined);
      if ((retryOf && !prior) || (prior && requesters.root(prior.rootRunId) !== account))
        return null;
      const asked =
        prior && prior.id !== prior.rootRunId
          ? (store.db
              .prepare('SELECT * FROM runs WHERE id=? AND chatId=?')
              .get(prior.rootRunId, chatId) as RunRow | undefined)
          : prior;
      if (prior && !asked) return null;
      const saved = asked
        ? (store.db.prepare('SELECT * FROM group_run_inputs WHERE runId=?').get(asked.id) as
            | GroupRunInputRow
            | undefined)
        : null;
      const match = /^group-([1-9]\d*)$/.exec(
        saved ? `group-${saved.queueId}` : (asked?.requestId ?? requestId),
      );
      if (!match || !Number.isSafeInteger(Number(match[1]))) return null;
      const item = store.db
        .prepare(`SELECT q.* FROM group_queue q JOIN threads b ON b.kind='group' AND b.audience='group:' || q.groupId AND b.botId=q.botId
        WHERE q.id=? AND b.chatId=? AND q.account=?`)
        .get(Number(match[1]), chatId, account) as GroupQueueRow | undefined;
      if (
        !item ||
        !(prior ? ['delivering', 'delivered'].includes(item.status) : item.status === 'delivering')
      )
        return null;
      if (
        !groups.isMember(account, item.groupId) ||
        !groups.hasBot(item.groupId, item.botId) ||
        groups.get(item.groupId)?.archivedAt !== null
      )
        return null;
      const message = store.db
        .prepare('SELECT author,groupId,kind,body FROM group_messages WHERE id=?')
        .get(item.messageId) as
        | Pick<GroupMessageRow, 'author' | 'groupId' | 'kind' | 'body'>
        | undefined;
      if (
        !message ||
        message.kind !== 'person' ||
        message.author !== account ||
        message.groupId !== item.groupId
      )
        return null;
      return {
        queueId: item.id,
        ownerText: retryOf && edited ? content : (saved?.ownerText ?? message.body),
        quote: groups.quoteOf(item.messageId),
      };
    },
    admitInput(runId: string, input: Pick<GroupDeliveryInput, 'queueId' | 'ownerText'>): void {
      if (!store.db.isTransaction) throw new Error('A group input must commit with its run.');
      const prior = store.db.prepare('SELECT * FROM group_run_inputs WHERE runId=?').get(runId) as
        | GroupRunInputRow
        | undefined;
      if (prior && (prior.queueId !== input.queueId || prior.ownerText !== input.ownerText))
        throw new Error('A replayed group input changed its sender words.');
      if (!prior)
        store.db
          .prepare('INSERT INTO group_run_inputs VALUES (?,?,?)')
          .run(runId, input.queueId, input.ownerText);
    },
    drain,
    onRunChange(chatId: string): void {
      const groupId = groups.groupOfChat(chatId);
      if (!groupId) return;
      if (closed) {
        if (!store.run(chatId)) groups.replied(groupId);
        announce(groupId);
        return;
      }
      const work = (async () => {
        if (!store.run(chatId) && !(await passedOnly(chatId))) groups.replied(groupId);
        if (!store.run(chatId)) await escalate(groupId, chatId);
        announce(groupId);
        if (closed) return;
        const next = setImmediate(() => {
          scheduled.delete(next);
          void drain(groupId);
        });
        scheduled.add(next);
      })().catch((error) =>
        store.log(
          chatId,
          'groups',
          `Couldn’t note a group run’s end: ${String(error?.message ?? error).slice(0, 200)}`,
        ),
      );
      inFlight.add(work);
      void work.finally(() => inFlight.delete(work));
    },
    async close(): Promise<void> {
      closed = true;
      for (const next of scheduled) clearImmediate(next);
      scheduled.clear();
      await Promise.allSettled([...inFlight]);
    },
    async stopRequestsOf(account: string, groupId: string): Promise<void> {
      groups.cancelQueued(groupId, { account });
      for (const { chatId } of groups.chatsOf(groupId)) {
        const run = store.run(chatId);
        if (run && requesters.root(run.rootRunId) === account)
          await stopTree(chatId).catch(() =>
            store.log(chatId, 'error', 'Could not stop work after leaving a group.'),
          );
      }
    },
    async stopBot(groupId: string, botId: string): Promise<void> {
      groups.cancelQueued(groupId, { botId });
      const chatId = groups.backingChat(groupId, botId);
      if (chatId && store.run(chatId))
        await stopTree(chatId).catch(() =>
          store.log(chatId, 'error', 'Could not stop a bot removed from a group.'),
        );
    },
    transcript: groupTranscript.transcript,
    window: groupTranscript.window,
    assertBotAllowed(account: string, botId: string, people: string[]): void {
      if (!privacy.canSeeBot(account, botId)) throw new Error('Bot not found.');
      if (privacy.ownsBot(account, botId)) return;
      if (!people.every((person) => privacy.canSeeBot(person, botId)))
        throw new Error(
          `Only ${botName(botId)}’s owner can add it to a group with people it isn’t shared with.`,
        );
    },
    create({
      account,
      name,
      people,
      botIds,
      persistent,
      actionId,
      message,
    }: {
      account: string;
      name: unknown;
      people: string[];
      botIds: string[];
      persistent: unknown;
      actionId: unknown;
      message?: unknown;
    }): { id: string } {
      if (!Array.isArray(people) || !Array.isArray(botIds))
        throw new Error('Choose people and bots.');
      const everyone = [...new Set([account, ...people])];
      for (const botId of new Set(botIds)) this.assertBotAllowed(account, botId, everyone);
      const created = groups.create({
        id: randomUUID(),
        name,
        people,
        bots: botIds,
        persistent,
        actor: account,
        actionId,
      });
      if (!groups.messages(created.id, 1).length)
        groups.system(created.id, `${nameOf(account)} started this group`, account);
      announce(created.id);
      return created;
    },
    async addBot(account: string, groupId: string, botId: string): Promise<void> {
      if (!groups.isMember(account, groupId)) throw new Error('Group not found.');
      this.assertBotAllowed(account, botId, groups.people(groupId));
      if (groups.addMember(groupId, botId, 'bot', account))
        groups.system(groupId, `${nameOf(account)} added ${botName(botId)}`, account);
      announce(groupId);
    },
    async removeBot(account: string, groupId: string, botId: string): Promise<void> {
      if (!groups.isMember(account, groupId)) throw new Error('Group not found.');
      if (groups.bots(groupId).length <= 1 && groups.hasBot(groupId, botId))
        throw new Error('A group needs at least one bot.');
      await this.stopBot(groupId, botId);
      if (groups.removeMember(groupId, botId))
        groups.system(groupId, `${nameOf(account)} removed ${botName(botId)}`, account);
      announce(groupId);
    },
    async addPerson(account: string, groupId: string, person: string): Promise<void> {
      const group = groups.require(groupId);
      if (!groups.isMember(account, groupId)) throw new Error('Group not found.');
      if (group.owner !== account)
        throw new Error('Only the person who started this group can add or remove people.');
      for (const botId of groups.bots(groupId))
        if (!privacy.ownsBot(account, botId) && !privacy.canSeeBot(person, botId))
          throw new Error(`Share ${botName(botId)} with them first.`);
      if (groups.addMember(groupId, person, 'person', account))
        groups.system(groupId, `${nameOf(account)} added ${nameOf(person)}`, account);
      announce(groupId);
    },
    async removePerson(account: string, groupId: string, person: string): Promise<void> {
      const group = groups.require(groupId);
      if (!groups.isMember(account, groupId)) throw new Error('Group not found.');
      if (person !== account && group.owner !== account)
        throw new Error('Only the person who started this group can add or remove people.');
      if (!groups.isMember(person, groupId)) return;
      const audience = new Set(groups.people(groupId));
      await this.stopRequestsOf(person, groupId);
      groups.removeMember(groupId, person);
      const roots = new Set(groups.chatsOf(groupId).map((row) => row.chatId));
      pauseSchedules(
        person,
        store
          .chats()
          .filter((chat) => roots.has(chat.rootId))
          .map((chat) => chat.id),
      );
      groups.system(
        groupId,
        person === account
          ? `${nameOf(person)} left`
          : `${nameOf(account)} removed ${nameOf(person)}`,
        account,
      );
      publish('group.updated', { groupId }, audience);
    },
    newGroupId: () => randomUUID(),
  };
}
