import type { PreferenceAuditRow, PreferenceChange } from '../store/index.ts';
import type { ModelRef, PreferenceActor, Preferences } from './preferences.ts';

export const BOTS_MODEL = 'bots_model';
export const NEW_BOT_SETTING = 'models:new_bot';
export const botsModelKey = (account: string) => `${BOTS_MODEL}:${account}`;

export type BotsModelScope = 'all_bots' | 'new_bots';
export type BotsModelState = { bots: Record<string, ModelRef>; newBots?: ModelRef | null };
export type NewBotModel = {
  read(): ModelRef | null;
  validate(value: ModelRef): void;
  set(value: ModelRef | null, options: { actor: string }): { auditId: number };
};
export type BotsModelInput = { model: unknown; scope?: BotsModelScope };
export type BotsModelRequester = { account: string; paidByPerson?: boolean; newBots: boolean };
export type BotsModelApplied = PreferenceChange<BotsModelState> & {
  model: ModelRef;
  changedBots: number;
  newBots: boolean;
  chatsKeepingModel: number;
};

type Port = Pick<
  Preferences,
  'store' | 'owns' | 'policy' | 'newBots' | 'assertModel' | 'change' | 'revision'
>;

const same = (a: ModelRef | null | undefined, b: ModelRef) =>
  !!a && a.provider === b.provider && a.model === b.model;

function modelOf(value: unknown): ModelRef {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => key !== 'provider' && key !== 'model') ||
    typeof (value as ModelRef).provider !== 'string' ||
    typeof (value as ModelRef).model !== 'string'
  )
    throw new Error('Choose a model as {provider, model}.');
  const { provider, model } = value as ModelRef;
  return { provider, model };
}

function newBotPort(prefs: Port): NewBotModel {
  if (!prefs.newBots) throw new Error('The new-bot model is unavailable.');
  return prefs.newBots;
}

function authorizeNewBots(prefs: Port, actor: PreferenceActor) {
  const result = prefs.policy?.decide({ action: 'preference', resource: 'model' }, ['owner']);
  if (result && (result.decision === 'deny' || (result.decision === 'ask' && actor === 'bot')))
    throw new Error(`Preference blocked by policy: ${result.reason}`);
}

function ownedBots(prefs: Port, account: string) {
  const owns = prefs.owns ?? (() => false);
  return prefs.store.bots().filter((bot) => owns(account, bot.id));
}

function chatsKeepingModel(prefs: Port, botIds: string[]): number {
  if (!botIds.length) return 0;
  return (
    prefs.store.db
      .prepare(
        `SELECT COUNT(*) AS count FROM chat_models m JOIN chats c ON c.id=m.chatId WHERE c.botId IN (${botIds.map(() => '?').join(',')})`,
      )
      .get(...botIds) as { count: number }
  ).count;
}

function snapshot(prefs: Port, target: BotsModelState): BotsModelState {
  const bots: Record<string, ModelRef> = {};
  for (const botId of Object.keys(target.bots)) {
    const bot = prefs.store.bot(botId);
    bots[botId] = { provider: bot.provider, model: bot.model };
  }
  return 'newBots' in target ? { bots, newBots: newBotPort(prefs).read() } : { bots };
}

function commit(
  prefs: Port,
  account: string,
  target: BotsModelState,
  actor: PreferenceActor,
  requester: { account: string; paidByPerson?: boolean },
): PreferenceChange<BotsModelState> {
  const db = prefs.store.db;
  const own = !db.isTransaction;
  if (own) db.exec('BEGIN IMMEDIATE');
  try {
    const members: number[] = [];
    const write = () => {
      for (const [botId, value] of Object.entries(target.bots))
        members.push(
          (
            prefs.change({ botId, setting: 'model', value }, actor, requester) as {
              auditId: number;
            }
          ).auditId,
        );
      if ('newBots' in target)
        members.push(newBotPort(prefs).set(target.newBots ?? null, { actor }).auditId);
    };
    const header = prefs.store.changePreference(
      botsModelKey(account),
      target,
      () => snapshot(prefs, target),
      write,
      { actor },
    );
    const mark = db.prepare('UPDATE preference_audit SET batch=? WHERE id=?');
    for (const id of members) mark.run(header.auditId, id);
    if (own) db.exec('COMMIT');
    return header;
  } catch (error) {
    if (own) db.exec('ROLLBACK');
    throw error;
  }
}

export function applyBotsModel(
  prefs: Port,
  { model: value, scope = 'all_bots' }: BotsModelInput,
  actor: PreferenceActor,
  { account, paidByPerson = false, newBots }: BotsModelRequester,
): BotsModelApplied {
  if (actor !== 'human' && actor !== 'bot')
    throw new Error('Only a person, or a bot the person asked, can change the model of every bot.');
  if (scope !== 'all_bots' && scope !== 'new_bots') throw new Error('Choose all_bots or new_bots.');
  const model = modelOf(value);
  prefs.assertModel(model, actor, account, paidByPerson);
  if (scope === 'new_bots' && !newBots)
    throw new Error('Only the workspace owner can change the model new bots start with.');
  if (newBots) {
    newBotPort(prefs).validate(model);
    authorizeNewBots(prefs, actor);
  }
  const owned = scope === 'all_bots' ? ownedBots(prefs, account) : [];
  const target: BotsModelState = { bots: {} };
  for (const bot of owned)
    if (!same({ provider: bot.provider, model: bot.model }, model)) target.bots[bot.id] = model;
  if (newBots && !same(newBotPort(prefs).read(), model)) target.newBots = model;
  const changedBots = Object.keys(target.bots).length;
  if (!changedBots && !('newBots' in target))
    throw new Error(
      scope === 'new_bots'
        ? 'New bots already start on that model. Nothing changed.'
        : 'Your bots already use that model. Nothing changed.',
    );
  const result = commit(prefs, account, target, actor, { account, paidByPerson });
  return {
    ...result,
    model,
    changedBots,
    newBots: 'newBots' in target,
    chatsKeepingModel: chatsKeepingModel(
      prefs,
      owned.map((bot) => bot.id),
    ),
  };
}

export function undoBotsModel(
  prefs: Port,
  { id, expectedRevision }: { id: number; expectedRevision?: number },
  account: string,
): PreferenceChange<BotsModelState> {
  const key = botsModelKey(account);
  const db = prefs.store.db;
  const row = db.prepare('SELECT * FROM preference_audit WHERE id=? AND setting=?').get(id, key) as
    | PreferenceAuditRow
    | undefined;
  if (!row) throw new Error('That model change was not found.');
  if (prefs.revision(key) !== expectedRevision || expectedRevision !== id)
    throw new Error('A newer edit exists; undo cannot overwrite it.');
  const members = db
    .prepare('SELECT * FROM preference_audit WHERE batch=? ORDER BY id')
    .all(id) as PreferenceAuditRow[];
  const before = JSON.parse(row.beforeValue) as BotsModelState;
  const target: BotsModelState = { bots: {} };
  for (const member of members) {
    if (prefs.revision(member.setting) !== member.id) {
      const botId = member.setting.startsWith('model:') ? member.setting.slice(6) : null;
      throw new Error(
        botId
          ? `${prefs.store.bot(botId).name}’s model changed again since; undo cannot overwrite it. Nothing changed.`
          : 'The new-bot model changed again since; undo cannot overwrite it. Nothing changed.',
      );
    }
    if (member.setting === NEW_BOT_SETTING) target.newBots = before.newBots ?? null;
    else {
      const botId = member.setting.slice('model:'.length);
      if (before.bots[botId]) target.bots[botId] = before.bots[botId];
    }
  }
  if (!Object.keys(target.bots).length && !('newBots' in target))
    throw new Error('Nothing is left to undo.');
  return commit(prefs, account, target, 'undo', { account });
}
