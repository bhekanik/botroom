import { required } from '../access/index.ts';
import { isCustomProvider } from '../vault/index.ts';
import { validateFace, resolveFace } from '../bots/index.ts';
import { assertOrchestratorModel, OPENROUTER, strongFirst, type Tier } from '../models/index.ts';
import type { BotRow, PreferenceAuditRow, Store } from '../store/index.ts';
import {
  assertThinkingChange,
  changeChatThinking,
  chatThinkingKey,
  createChatThinking,
  readChatThinking,
} from './chat-thinking.ts';
import type { ChatThinking, ThinkingChange } from './chat-thinking.ts';
import { BOTS_MODEL, applyBotsModel, botsModelKey, undoBotsModel } from './bots-model.ts';
import type { BotsModelInput, BotsModelRequester, NewBotModel } from './bots-model.ts';

export type ModelRef = { provider: string; model: string };
export type ChatModelRows = {
  overrides: Map<string, ModelRef>;
  revisions: Map<string, number>;
};
export type ModelChoice = { provider: string; id: string };
export type PreferenceActor = string;
export type PreferenceRequester = {
  actor?: PreferenceActor;
  account?: string;
  paidByPerson?: boolean;
};
export type PreferenceChangeInput = {
  botId: string;
  chatId?: string;
  setting: string;
  value?: unknown;
  expectedRevision?: number | null;
};
export type ValidatedPreferenceChange = { botId: string; expectedRevision?: number } & (
  | { setting: 'responsibility'; chatId?: string; value: string }
  | { setting: 'timezone'; chatId?: string; value: string }
  | { setting: 'chat_model'; chatId: string; value: ModelRef | null; expectedRevision: number }
  | ThinkingChange
  | { setting: 'model'; chatId?: string; value: ModelRef }
);
export type PreferenceUndoInput = {
  botId: string;
  chatId?: string;
  id: number;
  expectedRevision?: number;
};
export type FaceChangeInput = { botId: string; face: unknown; expectedRevision?: number };
type AuditedFields = { provider?: string | null; model?: string | null };

export type PreferencePolicy = {
  decide(
    request: { action: string; resource: string },
    lineage: string[],
  ): { decision: string; reason?: string };
};
export type PreferenceUndoOwner = {
  undo(key: string, before: unknown, expectedRevision?: number): unknown;
};
export type SettingsUndoOwner = {
  keys(requester: { account: string; botId: string }): string[];
  owns(key: string, requester: { account: string; botId: string }): boolean;
  undo(row: PreferenceAuditRow, requester: { account: string; botId: string }): unknown;
};
export type ModelList = { knows(account: string, model: string): boolean };
export type CustomModelList = { knows(account: string, provider: string, model: string): boolean };
const MODEL_RULED: ReadonlySet<string> = new Set(['chat_model', 'chat_thinking', BOTS_MODEL]);
type UndoRoute = 'change' | 'face' | 'names' | 'schedules' | 'heartbeats' | 'bots';

const object: (value: unknown, keys: string[]) => asserts value is Record<string, unknown> = (
  value,
  keys,
) => {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new Error('Unsupported preference value fields.');
};
const PREFERENCE_UNDO_ROUTES: Readonly<Record<string, UndoRoute>> = Object.freeze({
  responsibility: 'change',
  model: 'change',
  timezone: 'change',
  chat_model: 'change',
  chat_thinking: 'change',
  face: 'face',
  name: 'names',
  schedule_prompt: 'names',
  schedule: 'schedules',
  heartbeat: 'heartbeats',
  [BOTS_MODEL]: 'bots',
});
const undoIsCurrent = ({
  revision,
  expectedRevision,
  id,
}: {
  revision: number;
  expectedRevision?: number;
  id: number;
}) => revision === expectedRevision && expectedRevision === id;

export class Preferences {
  declare store: Store;
  declare choices: () => ModelChoice[];
  declare paid: ModelList;
  declare custom?: CustomModelList;
  declare modelInfo?: (
    account: string,
    provider: string,
    model: string,
  ) => { tier?: Tier | null; intelligence?: number | null } | null;
  declare policy?: PreferencePolicy;
  declare names?: PreferenceUndoOwner;
  declare schedules?: PreferenceUndoOwner;
  declare heartbeats?: PreferenceUndoOwner;
  declare responsibilityChanged?: (botId: string, revision: number) => void;
  declare owns?: (account: string, botId: string) => boolean;
  declare ownerOf?: (botId: string) => string;
  declare newBots?: NewBotModel;
  declare settings?: SettingsUndoOwner;
  constructor(store: Store) {
    this.store = store;
    this.choices = () => [];
    this.paid = { knows: () => false };
    store.db.exec(
      'CREATE TABLE IF NOT EXISTS chat_models(chatId TEXT PRIMARY KEY,provider TEXT NOT NULL,model TEXT NOT NULL)',
    );
    createChatThinking(store);
  }
  chatModels(): ChatModelRows {
    const overrides = new Map<string, ModelRef>();
    for (const row of this.store.db
      .prepare('SELECT chatId,provider,model FROM chat_models')
      .all() as (ModelRef & { chatId: string })[])
      overrides.set(row.chatId, { provider: row.provider, model: row.model });
    const revisions = new Map<string, number>();
    for (const row of this.store.db
      .prepare(
        "SELECT setting, MAX(id) AS revision FROM preference_audit WHERE setting>='chat_model:' AND setting<'chat_model;' GROUP BY setting",
      )
      .all() as { setting: string; revision: number }[])
      revisions.set(row.setting, row.revision);
    return { overrides, revisions };
  }
  chatModel(
    chatId: string,
    loaded?: { rows: ChatModelRows; chat: { botId: string }; bot: BotRow | undefined },
  ) {
    const chat = loaded?.chat ?? this.store.chat(chatId),
      bot = loaded?.bot ?? this.store.bot(chat.botId);
    const override = loaded
      ? (loaded.rows.overrides.get(chatId) ?? null)
      : (this.store.db
          .prepare('SELECT provider,model FROM chat_models WHERE chatId=?')
          .get(chatId) as ModelRef | undefined) || null;
    return {
      override,
      effective: override || { provider: bot.provider, model: bot.model },
      revision: loaded
        ? (loaded.rows.revisions.get(`chat_model:${chatId}`) ?? 0)
        : this.revision(`chat_model:${chatId}`),
    };
  }
  chatThinking(chatId: string): ChatThinking {
    return {
      override: readChatThinking(this.store, chatId),
      revision: this.revision(chatThinkingKey(chatId)),
    };
  }
  authorize(botId: string, setting: string, actor: PreferenceActor, chatId?: string) {
    if (!this.policy) return;
    const chat = chatId ? this.store.chat(chatId) : null;
    const result = this.policy.decide(
      { action: 'preference', resource: setting },
      chat ? [...chat.lineage, botId] : [botId],
    );
    if (result.decision === 'deny' || (result.decision === 'ask' && actor === 'bot'))
      throw new Error(`Preference blocked by policy: ${result.reason}`);
  }
  history(botId: string, chatId?: string) {
    const owner = this.ownerOf?.(botId);
    const siblingResponsibilities =
      owner && this.owns
        ? this.store
            .bots()
            .filter((b) => b.id !== botId && this.owns!(owner, b.id))
            .map((b) => `responsibility:${b.id}`)
        : [];
    return this.store.preferenceHistory(
      botId,
      chatId,
      owner
        ? [
            botsModelKey(owner),
            ...siblingResponsibilities,
            ...(this.settings?.keys({ account: owner, botId }) ?? []),
          ]
        : [],
    );
  }
  revision(key: string) {
    return (
      (
        this.store.db
          .prepare('SELECT MAX(id) AS revision FROM preference_audit WHERE setting=?')
          .get(key) as { revision: number | null }
      ).revision || 0
    );
  }
  inspect(botId: string, chatId?: string) {
    const bot = this.store.bot(botId);
    if (chatId && this.store.chat(chatId).botId !== botId)
      throw new Error('Preference chat does not belong to this bot.');
    return {
      timezone: this.store.settings().timezone,
      responsibility: bot.instructions,
      model: { provider: bot.provider, model: bot.model },
      chat_model: chatId ? this.chatModel(chatId) : null,
      supported: ['timezone', 'responsibility', ...(chatId ? ['chat_model'] : []), 'model'],
      options: { models: strongFirst(this.choices()) },
      revisions: {
        timezone: this.revision('timezone'),
        responsibility: this.revision(`responsibility:${botId}`),
        model: this.revision(`model:${botId}`),
      },
      audit: this.history(botId, chatId),
    };
  }
  assertModel(
    value: { provider?: unknown; model?: unknown },
    actor: PreferenceActor,
    account?: string,
    paidByPerson = false,
  ) {
    if (value.provider === 'openrouter') {
      if (actor !== 'human' && actor !== 'undo' && !(actor === 'bot' && paidByPerson === true))
        throw new Error('Only a person can choose a pay-per-use OpenRouter model.');
      if (
        typeof account !== 'string' ||
        typeof value.model !== 'string' ||
        !this.paid.knows(account, value.model)
      )
        throw new Error(
          'Choose an OpenRouter model from your own list. Add your OpenRouter key in Settings → Models first.',
        );
      if (actor !== 'undo') {
        const info = this.modelInfo?.(account, OPENROUTER, value.model);
        assertOrchestratorModel({ provider: OPENROUTER, id: value.model, ...info });
      }
      return;
    }
    if (isCustomProvider(value.provider)) {
      if (actor !== 'human' && actor !== 'undo' && !(actor === 'bot' && paidByPerson === true))
        throw new Error('Only a person can choose a model from an OpenAI-compatible provider.');
      if (
        typeof account !== 'string' ||
        typeof value.model !== 'string' ||
        !this.custom!.knows(account, value.provider as string, value.model)
      )
        throw new Error(
          'Choose a model from one of your own providers. Add it in Settings → Models first.',
        );
      if (actor !== 'undo') {
        assertOrchestratorModel({ provider: value.provider as string, id: value.model });
      }
      return;
    }
    if (
      !this.choices().some(
        (option) => option.provider === value.provider && option.id === value.model,
      )
    )
      throw new Error('Choose a currently entitled subscription model.');
    if (actor !== 'undo') {
      assertOrchestratorModel({
        provider: value.provider as string,
        id: value.model as string,
      });
    }
  }
  validate(
    { botId, chatId, setting, value, expectedRevision }: PreferenceChangeInput,
    { actor = 'bot', account, paidByPerson = false }: PreferenceRequester = {},
  ): ValidatedPreferenceChange {
    const bot = this.store.bot(botId);
    if (chatId && this.store.chat(chatId).botId !== bot.id)
      throw new Error('Preference chat does not belong to this bot.');
    if (
      expectedRevision !== undefined &&
      (!Number.isSafeInteger(expectedRevision) || expectedRevision! < 0)
    )
      throw new Error('Expected revision must be an integer.');
    if (setting === 'responsibility') value = required(value, 'Responsibility');
    else if (setting === 'timezone') {
      value = required(value, 'Timezone', 100);
      if (value !== 'UTC' && !/^[A-Za-z_]+\/[A-Za-z0-9_+/-]+$/.test(value as string))
        throw new Error('Choose an IANA timezone.');
      new Intl.DateTimeFormat('en', { timeZone: value as string }).format();
    } else if (setting === 'chat_model') {
      if (!chatId) throw new Error('Choose a conversation first.');
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision! < 0)
        throw new Error('Conversation model requires its exact revision.');
      if (value !== null) {
        object(value, ['provider', 'model']);
        this.assertModel(value, actor, account, paidByPerson);
      }
    } else if (setting === 'chat_thinking') {
      assertThinkingChange({ chatId, value, expectedRevision }, actor);
    } else if (setting === 'model') {
      object(value, ['provider', 'model']);
      this.assertModel(value, actor, account, paidByPerson);
    } else throw new Error('Unsupported app preference. Read app_status for current options.');
    return {
      botId: bot.id,
      ...(chatId ? { chatId } : {}),
      setting,
      value,
      expectedRevision,
    } as ValidatedPreferenceChange;
  }
  assertBotOwner(botId: string, setting: string, actor: PreferenceActor, account?: string) {
    if (
      actor !== 'bot' ||
      !['responsibility', 'model'].includes(setting) ||
      typeof this.owns !== 'function'
    )
      return;
    if (typeof account !== 'string' || !this.owns(account, botId))
      throw new Error('Only this bot’s owner can change it.');
  }
  change(
    input: PreferenceChangeInput,
    actor: PreferenceActor = 'bot',
    { account, paidByPerson = false }: PreferenceRequester = {},
  ) {
    const { botId, chatId, setting, value, expectedRevision } = this.validate(input, {
      actor,
      account,
      paidByPerson,
    });
    this.assertBotOwner(botId, setting, actor, account);
    this.authorize(botId, MODEL_RULED.has(setting) ? 'model' : setting, actor, chatId);
    if (setting === 'chat_model')
      return this.store.changePreference(
        `chat_model:${chatId}`,
        value,
        () => this.chatModel(chatId).override,
        (next) => {
          if (next === null)
            this.store.db.prepare('DELETE FROM chat_models WHERE chatId=?').run(chatId);
          else
            this.store.db
              .prepare(
                'INSERT INTO chat_models VALUES (?,?,?) ON CONFLICT(chatId) DO UPDATE SET provider=excluded.provider,model=excluded.model',
              )
              .run(chatId, next.provider, next.model);
        },
        { expectedRevision, actor },
      );
    if (setting === 'chat_thinking')
      return changeChatThinking(this.store, { chatId, value, expectedRevision }, actor);
    if (setting === 'timezone') return this.store.setTimezone(value, { expectedRevision, actor });
    const key = `${setting}:${botId}`;
    const read =
      setting === 'responsibility'
        ? () => this.store.bot(botId).instructions
        : () => {
            const bot = this.store.bot(botId);
            return { provider: bot.provider, model: bot.model };
          };
    const write =
      setting === 'responsibility'
        ? (next: string) =>
            this.store.db.prepare('UPDATE bots SET instructions=? WHERE id=?').run(next, botId)
        : (next: ModelRef) =>
            this.store.db
              .prepare('UPDATE bots SET provider=?,model=? WHERE id=?')
              .run(next.provider, next.model, botId);
    const changed = this.store.changePreference<unknown, unknown>(
      key,
      value,
      read,
      write as (next: unknown) => unknown,
      { expectedRevision, actor },
    );
    if (setting === 'responsibility') this.responsibilityChanged?.(botId, changed.revision);
    return changed;
  }
  setFace({ botId, face, expectedRevision }: FaceChangeInput, actor: PreferenceActor = 'human') {
    const bot = this.store.bot(botId),
      key = `face:${bot.id}`;
    const next = face === null ? null : validateFace(face);
    this.authorize(bot.id, 'face', actor);
    const read = () => {
      const stored = this.store.face(bot.id);
      return stored === null ? null : resolveFace(bot.id, stored).face;
    };
    const resolved = () => resolveFace(bot.id, this.store.face(bot.id));
    if (expectedRevision === undefined && JSON.stringify(read()) === JSON.stringify(next)) {
      const revision = this.revision(key);
      return {
        setting: key,
        before: next,
        after: next,
        revision,
        auditId: revision || null,
        ...resolved(),
      };
    }
    const result = this.store.changePreference(
      key,
      next,
      read,
      (value: unknown) => this.store.writeFace(bot.id, value),
      { expectedRevision, actor },
    );
    return { ...result, ...resolved() };
  }
  undo(
    { botId, chatId, id, expectedRevision }: PreferenceUndoInput,
    { account }: { account?: string } = {},
  ) {
    if (chatId && this.store.chat(chatId).botId !== botId)
      throw new Error('Preference chat does not belong to this bot.');
    const row = this.history(botId, chatId).find((row) => row.id === id);
    if (!row) throw new Error('Preference audit entry not found for this bot/chat.');
    const key = row.setting;
    const colon = key.indexOf(':');
    const setting = colon < 0 ? key : key.slice(0, colon);
    const subjectId = colon < 0 ? '' : key.slice(colon + 1);
    const targetBotId = setting === 'responsibility' && subjectId ? subjectId : botId;
    const targetChatId = targetBotId === botId ? chatId : undefined;
    if (targetBotId !== botId && typeof this.owns === 'function') {
      if (typeof account !== 'string' || !this.owns(account, targetBotId))
        throw new Error('Only this bot’s owner can undo changes to it.');
    }
    this.authorize(targetBotId, MODEL_RULED.has(setting) ? 'model' : setting, 'undo', targetChatId);
    if (!undoIsCurrent({ revision: this.revision(key), expectedRevision, id }))
      throw new Error('A newer edit exists; undo cannot overwrite it.');
    const after = JSON.parse(row.afterValue) as AuditedFields;
    const value = JSON.parse(row.beforeValue) as AuditedFields;
    const route = Object.hasOwn(PREFERENCE_UNDO_ROUTES, setting)
      ? PREFERENCE_UNDO_ROUTES[setting]
      : null;
    if (route === null && this.settings?.owns(key, { account: account ?? '', botId }))
      return this.settings.undo(row, { account: account ?? '', botId });
    if (route === null)
      throw new Error('Unsupported app preference. Read app_status for current options.');
    if (route === 'bots') return this.undoBots({ id, expectedRevision }, account ?? '');
    if (route === 'face') return this.setFace({ botId, face: value, expectedRevision }, 'undo');
    if (route === 'names') return this.names!.undo(key, value, expectedRevision);
    if (route === 'schedules') return this.schedules!.undo(key, value, expectedRevision);
    if (route === 'heartbeats') return this.heartbeats!.undo(key, value, expectedRevision);
    if (setting === 'timezone' && value === null)
      return this.store.changePreference(
        key,
        null,
        () => this.store.settings().timezone,
        (next) =>
          this.store.db.prepare('UPDATE workspace_settings SET timezone=? WHERE id=1').run(next),
        { expectedRevision, actor: 'undo' },
      );
    if (setting === 'model') {
      const bot = this.store.bot(botId);
      if (bot.provider !== after.provider || bot.model !== after.model)
        throw new Error('A newer model change exists.');
    }
    return this.change(
      { botId: targetBotId, chatId: targetChatId, setting, value, expectedRevision },
      'undo',
      { account },
    );
  }
  applyBots(input: BotsModelInput, actor: PreferenceActor, requester: BotsModelRequester) {
    return applyBotsModel(this, input, actor, requester);
  }
  undoBots(input: { id: number; expectedRevision?: number }, account: string) {
    return undoBotsModel(this, input, account);
  }
}
