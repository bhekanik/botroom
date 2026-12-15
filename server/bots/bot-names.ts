import { botName } from '../store/index.ts';
import { assertPersonAskedHere, required } from '../access/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { PreferenceChange, Store } from '../store/index.ts';

export type BotAlias = { name: string; since: number };
export type NamingState = { name: string; aliases: BotAlias[] };
type AuditedNaming = { name?: unknown; aliases?: unknown } | null | undefined;
type NameActor = string;
type NameChangeOptions = { expectedRevision?: number; actor: NameActor };
export type BotNameView = { id: string; name: string; formerNames: string[] };
type MentionPlace = {
  kind: 'responsibility' | 'schedule' | 'schedule_proposal' | 'setting_card';
  id: string;
  botId: string;
  label: string;
  editable: boolean;
  reason?: string;
};
export type Mention = MentionPlace & {
  before: string;
  after: string;
  count: number;
  lines: { before: string; after: string }[];
};
export type MentionChoice = { kind?: unknown; id?: unknown; before?: unknown };
export type NamePreferences = {
  names?: { undo(key: string, before: unknown, expectedRevision?: number): unknown };
  authorize(botId: string, setting: string, actor: NameActor): void;
  revision(key: string): number;
  change(
    input: { botId: string; setting: string; value: unknown; expectedRevision?: number },
    actor: NameActor,
  ): { auditId: number; revision: number };
};

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (name: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}_])${escape(name)}(?![\\p{L}\\p{N}_])`, 'giu');

function spans(text: string, name: string): [number, number][] {
  return [...text.matchAll(word(name))].map((match): [number, number] => [
    match.index,
    match.index + match[0].length,
  ]);
}

function replaceMentions(text: string, from: string, to: string) {
  const current = spans(text, to);
  let out = '',
    last = 0,
    count = 0;
  for (const [start, end] of spans(text, from)) {
    if (current.some(([a, b]) => start >= a && end <= b)) continue;
    out += text.slice(last, start) + to;
    last = end;
    count++;
  }
  return { text: out + text.slice(last), count };
}

function changedLines(before: string, after: string) {
  const a = before.split('\n'),
    b = after.split('\n');
  return a
    .map((line, i) => ({ before: line, after: b[i] ?? '' }))
    .filter((pair) => pair.before !== pair.after);
}

const hasTable = (db: DatabaseSync, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

export class BotNames {
  declare store: Store;
  declare db: DatabaseSync;
  declare preferences: NamePreferences;
  declare owns?: (account: string, botId: string) => boolean;
  constructor(store: Store, preferences: NamePreferences) {
    this.store = store;
    this.db = store.db;
    this.preferences = preferences;
    preferences.names = this;
  }
  state(botId: string): NamingState {
    return {
      name: this.store.bot(botId).name,
      aliases: (
        this.db
          .prepare('SELECT name,since FROM bot_aliases WHERE botId=? ORDER BY since, rowid')
          .all(botId) as BotAlias[]
      ).map((row) => ({ name: row.name, since: row.since })),
    };
  }
  formerNames(botId: string) {
    return this.state(botId)
      .aliases.map((alias) => alias.name)
      .reverse();
  }
  roster(include: (botId: string) => boolean = () => true) {
    const aliases = this.store.aliases();
    return this.store
      .bots()
      .filter((bot) => include(bot.id))
      .map((bot) =>
        aliases.has(bot.id)
          ? `${bot.name} (formerly ${aliases.get(bot.id)!.join(', ')})`
          : bot.name,
      );
  }
  write(botId: string, next: NamingState) {
    const problem =
      this.store.nameProblem(next.name, botId) ??
      next.aliases.map((alias) => this.store.nameProblem(alias.name, botId)).find(Boolean);
    if (problem) throw new Error(problem);
    this.db.prepare('UPDATE bots SET name=? WHERE id=?').run(next.name, botId);
    this.db.prepare('DELETE FROM bot_aliases WHERE botId=?').run(botId);
    for (const alias of next.aliases)
      this.db
        .prepare('INSERT INTO bot_aliases(name,botId,since) VALUES (?,?,?)')
        .run(alias.name, botId, alias.since);
  }
  change(
    botId: string,
    next: NamingState,
    { expectedRevision, actor }: NameChangeOptions,
  ): PreferenceChange<NamingState> {
    this.preferences.authorize(botId, 'name', actor);
    return this.store.changePreference(
      `name:${botId}`,
      next,
      () => this.state(botId),
      (value: NamingState) => this.write(botId, value),
      { expectedRevision, actor },
    );
  }
  view(botId: string): BotNameView {
    const bot = this.store.bot(botId);
    return { id: bot.id, name: bot.name, formerNames: this.formerNames(bot.id) };
  }
  rename(
    { botId, name, expectedRevision }: { botId: string; name: unknown; expectedRevision?: number },
    actor: NameActor = 'human',
  ) {
    const bot = this.store.bot(botId),
      next = botName(name);
    if (next === bot.name)
      return {
        changed: false,
        auditId: null,
        revision: this.preferences.revision(`name:${bot.id}`),
        bot: this.view(bot.id),
        formerName: null,
        mentions: [],
      };
    const problem = this.store.nameProblem(next, bot.id);
    if (problem) throw new Error(problem);
    const state = this.state(bot.id),
      wanted = next.toLowerCase();
    const aliases = state.aliases.filter((alias) => alias.name.toLowerCase() !== wanted);
    const formerName = bot.name.toLowerCase() === wanted ? null : bot.name;
    if (formerName) aliases.push({ name: formerName, since: Date.now() });
    const audit = this.change(bot.id, { name: next, aliases }, { expectedRevision, actor });
    this.store.log(
      null,
      'bot',
      actor === 'bot'
        ? `${bot.name} renamed itself ${next} at your request.`
        : `${bot.name} is now called ${next}.`,
    );
    return {
      changed: true,
      auditId: audit.auditId,
      revision: audit.revision,
      bot: this.view(bot.id),
      formerName,
      mentions: formerName ? this.mentions(bot.id, formerName) : [],
    };
  }
  release(
    { botId, name, expectedRevision }: { botId: string; name: unknown; expectedRevision?: number },
    actor: NameActor = 'human',
  ) {
    const bot = this.store.bot(botId),
      state = this.state(bot.id),
      wanted = required(name, 'Former name', 80).toLowerCase();
    if (!state.aliases.some((alias) => alias.name.toLowerCase() === wanted))
      throw new Error(`"${name}" isn’t a former name of ${bot.name}.`);
    const audit = this.change(
      bot.id,
      {
        name: state.name,
        aliases: state.aliases.filter((alias) => alias.name.toLowerCase() !== wanted),
      },
      { expectedRevision, actor },
    );
    this.store.log(null, 'bot', `${bot.name} released its former name ${name}.`);
    return { auditId: audit.auditId, revision: audit.revision, bot: this.view(bot.id) };
  }
  renameSelf({
    chat,
    bot,
    run,
    name,
    account,
  }: {
    chat: { parentId?: string | null };
    bot: { id: string };
    run?: { id: string } | null;
    name: unknown;
    account?: unknown;
  }) {
    assertPersonAskedHere(
      this.db,
      chat,
      run,
      'Only the person can ask you to rename yourself, in a message to you in this conversation.',
    );
    if (
      typeof this.owns === 'function' &&
      (typeof account !== 'string' || !this.owns(account, bot.id))
    )
      throw new Error('Only this bot’s owner can change it.');
    const result = this.rename({ botId: bot.id, name }, 'bot');
    return {
      status: result.changed ? 'renamed' : 'unchanged',
      name: result.bot.name,
      formerName: result.formerName,
      notice: result.changed
        ? `You are now ${result.bot.name}. Messages to ${result.formerName} still reach you. The person sees the change with Undo.`
        : 'That is already your name.',
    };
  }
  renamedNote(requested: unknown, target: { id: string; name: string }) {
    if (
      typeof requested !== 'string' ||
      requested === target.id ||
      requested.toLowerCase() === target.name.toLowerCase()
    )
      return null;
    const alias = this.state(target.id).aliases.find(
      (a) => a.name.toLowerCase() === requested.toLowerCase(),
    );
    return alias
      ? `Note: ${alias.name} is now called ${target.name}. Use the new name from now on.`
      : null;
  }
  pastNames(botId: string) {
    const names = new Set(this.formerNames(botId).map((n) => n.toLowerCase()));
    for (const row of this.db
      .prepare('SELECT beforeValue FROM preference_audit WHERE setting=?')
      .all(`name:${botId}`) as { beforeValue: string }[]) {
      try {
        const name = (JSON.parse(row.beforeValue) as AuditedNaming)?.name;
        if (typeof name === 'string') names.add(name.toLowerCase());
      } catch {}
    }
    return names;
  }
  mentions(botId: string, formerName: unknown): Mention[] {
    const bot = this.store.bot(botId),
      from = required(formerName, 'Former name', 80);
    if (
      from.toLowerCase() === bot.name.toLowerCase() ||
      !this.pastNames(bot.id).has(from.toLowerCase())
    )
      throw new Error(`"${from}" isn’t a former name of ${bot.name}.`);
    const out: Mention[] = [];
    const offer = (item: MentionPlace, text: string) => {
      const replaced = replaceMentions(text, from, bot.name);
      if (replaced.count)
        out.push({
          ...item,
          before: text,
          after: replaced.text,
          count: replaced.count,
          lines: changedLines(text, replaced.text),
        });
    };
    for (const other of this.store.bots())
      offer(
        {
          kind: 'responsibility',
          id: other.id,
          botId: other.id,
          label: `${other.name}’s instructions`,
          editable: true,
        },
        other.instructions,
      );
    if (hasTable(this.db, 'schedules'))
      for (const s of this.db
        .prepare(
          'SELECT s.id,s.botId,s.prompt,b.name FROM schedules s JOIN bots b ON b.id=s.botId ORDER BY s.rowid',
        )
        .all() as { id: string; botId: string; prompt: string; name: string }[]) {
        offer(
          {
            kind: 'schedule',
            id: s.id,
            botId: s.botId,
            label: `${s.name}’s schedule`,
            editable: true,
          },
          s.prompt,
        );
      }
    const pending =
      'Waiting for your answer, so it isn’t changed here. Answer or decline it, then ask again.';
    if (hasTable(this.db, 'schedule_proposals'))
      for (const p of this.db
        .prepare(
          "SELECT p.id,p.prompt,c.botId,b.name FROM schedule_proposals p JOIN chats c ON c.id=p.chatId JOIN bots b ON b.id=c.botId WHERE p.status='pending' ORDER BY p.rowid",
        )
        .all() as { id: string; prompt: string; botId: string; name: string }[]) {
        offer(
          {
            kind: 'schedule_proposal',
            id: p.id,
            botId: p.botId,
            label: `${p.name}’s proposed schedule`,
            editable: false,
            reason: pending,
          },
          p.prompt,
        );
      }
    if (hasTable(this.db, 'setting_cards'))
      for (const card of this.db
        .prepare(
          "SELECT s.id,s.payload,c.botId,b.name FROM setting_cards s JOIN chats c ON c.id=s.chatId JOIN bots b ON b.id=c.botId WHERE s.status='pending' ORDER BY s.rowid",
        )
        .all() as { id: string; payload: string; botId: string; name: string }[]) {
        let prompt: unknown = null;
        try {
          prompt =
            (JSON.parse(card.payload) as { schedule?: { prompt?: unknown } } | null)?.schedule
              ?.prompt ?? null;
        } catch {}
        if (typeof prompt === 'string')
          offer(
            {
              kind: 'setting_card',
              id: card.id,
              botId: card.botId,
              label: `${card.name}’s reminder card`,
              editable: false,
              reason: pending,
            },
            prompt,
          );
      }
    return out;
  }
  applyMentions(
    { botId, formerName, items }: { botId: string; formerName: unknown; items: MentionChoice[] },
    actor: NameActor = 'human',
  ) {
    if (!Array.isArray(items) || !items.length || items.length > 100)
      throw new Error('Choose the mentions to update.');
    const offered = this.mentions(botId, formerName);
    const ownTransaction = !this.db.isTransaction;
    if (ownTransaction) this.db.exec('BEGIN IMMEDIATE');
    try {
      const applied: {
        kind: Mention['kind'];
        id: string;
        botId: string;
        auditId: number;
        revision: number;
      }[] = [];
      for (const item of items) {
        if (
          !item ||
          typeof item !== 'object' ||
          Array.isArray(item) ||
          Object.keys(item).some((key) => !['kind', 'id', 'before'].includes(key))
        )
          throw new Error('Send each mention as {kind, id, before}.');
        const match = offered.find((m) => m.kind === item.kind && m.id === item.id);
        if (!match || !match.editable)
          throw new Error(
            'A mention you reviewed can’t be updated here any more. Review the list again.',
          );
        if (match.before !== item.before)
          throw new Error('A mention changed after you reviewed it. Review the list again.');
        if (applied.some((a) => a.kind === item.kind && a.id === item.id)) continue;
        const audit =
          match.kind === 'responsibility'
            ? this.preferences.change(
                {
                  botId: match.id,
                  setting: 'responsibility',
                  value: match.after,
                  expectedRevision: this.preferences.revision(`responsibility:${match.id}`),
                },
                actor,
              )
            : this.setSchedulePrompt(match.id, match.after, { actor });
        applied.push({
          kind: match.kind,
          id: match.id,
          botId: match.botId,
          auditId: audit.auditId,
          revision: audit.revision,
        });
      }
      if (ownTransaction) this.db.exec('COMMIT');
      return { applied, mentions: this.mentions(botId, formerName) };
    } catch (error) {
      if (ownTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  setSchedulePrompt(id: string, prompt: unknown, { expectedRevision, actor }: NameChangeOptions) {
    const schedule = this.db.prepare('SELECT botId FROM schedules WHERE id=?').get(id) as
      | { botId: string }
      | undefined;
    if (!schedule) throw new Error('Schedule not found.');
    const value = required(prompt, 'Scheduled prompt', 16000);
    this.preferences.authorize(schedule.botId, 'schedule_prompt', actor);
    return this.store.changePreference(
      `schedule_prompt:${id}`,
      value,
      () =>
        (
          this.db.prepare('SELECT prompt FROM schedules WHERE id=?').get(id) as
            | { prompt: string }
            | undefined
        )?.prompt ?? null,
      (next: string) => this.db.prepare('UPDATE schedules SET prompt=? WHERE id=?').run(next, id),
      { expectedRevision, actor },
    );
  }
  undo(key: string, before: AuditedNaming, expectedRevision?: number) {
    if (key.startsWith('schedule_prompt:'))
      return this.setSchedulePrompt(key.slice('schedule_prompt:'.length), before, {
        expectedRevision,
        actor: 'undo',
      });
    const botId = key.slice('name:'.length);
    if (!before || typeof before.name !== 'string' || !Array.isArray(before.aliases))
      throw new Error('This name change can’t be undone.');
    const result = this.change(
      botId,
      {
        name: botName(before.name),
        aliases: before.aliases.map((a: { name?: unknown; since?: unknown }) => ({
          name: botName(a.name),
          since: Number(a.since) || Date.now(),
        })),
      },
      { expectedRevision, actor: 'undo' },
    );
    this.store.log(null, 'bot', `Name change undone; the bot is called ${before.name} again.`);
    return { ...result, bot: this.view(botId) };
  }
}
