import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { composeBotInstructions, findBotTemplate, inferBotProfile } from '../../contracts/index.ts';
import { required, WORKSPACE_OWNER } from '../access/index.ts';
import { deletePiConversations, piBusy } from '../store/index.ts';
import { assertOrchestratorModel, OWN_SIGN_IN, OPENROUTER, type Tier } from '../models/index.ts';
import { isCustomProvider } from '../vault/index.ts';
import { validateFace } from './faces.ts';
import { StarterBotState } from './starter-state.ts';
import {
  deleteBot as deleteBotRows,
  checkBotDeletion,
  botChatIds,
  BotDeletionError,
} from './bot-deletion.ts';
import { botExportMarkdown, exportFilename, messagesOfEntries } from './bot-export.ts';
import type { ExportEntry, ExportMessage, ExportNote } from './bot-export.ts';
import type { FaceInput } from './faces.ts';
import type { BotRow, Store } from '../store/index.ts';

type ModelChoice = { provider: string; id: string };
type ForgottenComputers = { removed: number; pending: number; hosts: { hostId: string }[] };
type KnowledgeNote = ExportNote & { botId: string; status: string };
type PiDatabase = Parameters<typeof piBusy>[0];
type ByChat = { delete(chatId: string): void };
export type DeleteBotInput = { botId: string; confirmName?: unknown; account?: string };
export type ExportBotInput = { botId: string; account?: string };
export type CreateBotInput = {
  name?: unknown;
  instructions?: unknown;
  provider?: unknown;
  model?: unknown;
  face?: FaceInput | null;
  templateId?: unknown;
  focusOptions?: unknown;
  greet?: unknown;
  firstRun?: unknown;
};
export type SetBotModelInput = { botId: string; provider: unknown; model: unknown };
export type BotAdminDeps<Note extends KnowledgeNote = KnowledgeNote> = {
  store: Store;
  privacy: {
    ownsBot(account: string, botId: string): boolean;
    canSeeBot(account: string, botId: string): boolean;
    canSeeChat(account: string, chatId: string): boolean;
    isGroupChat(chatId: string): boolean;
    recordBot(botId: string, account: string): void;
  };
  subscriptions: { choicesOf(account: string): ModelChoice[] };
  readonly choices: ModelChoice[];
  readonly histories: ByChat;
  deletingBots: Set<string>;
  stopTree: (chatId: string, options?: { scripts?: boolean }) => Promise<unknown>;
  piStorage: { db: PiDatabase };
  cloud: {
    forgetBot(botId: string): Promise<ForgottenComputers>;
    hostNames?: () => { id: string; name: string }[];
  };
  pages: { removeBot(botId: string): Promise<unknown> };
  policy: { revokeBotRules(botId: string): void };
  dream: { prune(): void };
  views: Map<string, { dispose(): void }>;
  stopEpochs: ByChat;
  activeRuns: ByChat;
  knowledgeQueries: ByChat;
  knowledge: {
    removeBot(botId: string): void;
    records(): Note[];
    permits?: (note: Note, viewer: { account: string }) => boolean;
  };
  attachments: { directory: string };
  live: { touch(): void };
  monitor: (chatId: string) => Promise<{ entries: ExportEntry[] }>;
  defaultModel: (account: string) => (ModelChoice & { viaSameModel?: boolean }) | null | undefined;
  modelSettings: { job(name: string): unknown };
  models: { getModel(provider: string, model: string): unknown };
  customProviders: { piModel(provider: unknown, model: unknown, account: string): unknown };
  interactions: {
    initialize(
      bot: BotRow,
      description: string,
      options?: { status?: 'active' | 'available' },
    ): void;
  };
  openrouter: {
    catalog(account: string): Promise<unknown>;
    resolverModel?(id: string | null | undefined, account?: string): unknown;
    choices?(
      account: string,
    ): Array<{ id: string; tier?: Tier | null; intelligence?: number | null }>;
  };
  preferences: {
    change(
      input: { botId: string; setting: string; value: unknown },
      actor: string,
      requester: { account: string },
    ): void;
  };
};

export function createBotAdmin<Note extends KnowledgeNote>(deps: BotAdminDeps<Note>) {
  const {
    store,
    privacy,
    subscriptions,
    deletingBots,
    stopTree,
    piStorage,
    cloud,
    pages,
    policy,
    views,
    stopEpochs,
    activeRuns,
    knowledgeQueries,
    knowledge,
    attachments,
    live,
    monitor,
    defaultModel,
    modelSettings,
    models,
    customProviders,
    interactions,
    openrouter,
    preferences,
  } = deps;
  const starterState = new StarterBotState(store.db);
  const starterBotSeeded = (account: string = WORKSPACE_OWNER) =>
    starterState.isSeeded(account) || store.bots().some((bot) => privacy.ownsBot(account, bot.id));
  function validateModel(provider: unknown, model: unknown, account: string) {
    if (subscriptions.choicesOf(account).some((m) => m.provider === provider && m.id === model))
      return;
    if (deps.choices.some((m) => m.provider === provider && m.id === model))
      throw new Error(`That model is included with ChatGPT. ${OWN_SIGN_IN}`);
    throw new Error(
      'Choose a subscription-backed model, or add an OpenRouter key or custom provider in Settings › Models if the list is empty.',
    );
  }
  async function deleteBot(
    { botId, confirmName, account = WORKSPACE_OWNER }: DeleteBotInput = {} as DeleteBotInput,
  ) {
    const owns = (id: string) => privacy.ownsBot(account, id);
    checkBotDeletion(store, { botId, confirmName, owns });
    if (deletingBots.has(botId)) throw new BotDeletionError('still_stopping');
    deletingBots.add(botId);
    try {
      const chatIds = botChatIds(store.db, botId);
      for (const id of chatIds) await stopTree(id, { scripts: true });
      if (await piBusy(piStorage.db, chatIds)) throw new BotDeletionError('still_stopping');
      let forgotten: ForgottenComputers;
      try {
        forgotten = await cloud.forgetBot(botId);
      } catch {
        throw new BotDeletionError('computers_not_removed');
      }
      await deletePiConversations(piStorage.db, chatIds);
      await pages.removeBot(botId);
      policy.revokeBotRules(botId);
      for (const id of chatIds) {
        views.get(id)?.dispose();
        views.delete(id);
        deps.histories.delete(id);
        stopEpochs.delete(id);
        activeRuns.delete(id);
        knowledgeQueries.delete(id);
      }
      const result = deleteBotRows(store, {
        botId,
        confirmName,
        owns,
        beforeDelete: () => knowledge.removeBot(botId),
        log: (id, removed) =>
          store.log(null, 'bot', `Deleted a bot and ${removed.chats ?? 0} of its conversations.`),
      });
      starterState.markSeeded(account);
      deps.dream.prune();
      const { attachmentIds, ...removed } = result;
      for (const id of attachmentIds)
        await unlink(join(attachments.directory, id)).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
        });
      const names = new Map(
        cloud.hostNames?.().map((host): [string, string] => [host.id, host.name]),
      );
      live.touch();
      return {
        ...removed,
        computers: {
          removed: forgotten.removed,
          queued: forgotten.pending,
          hosts: forgotten.hosts.map((host) => ({
            ...host,
            name: names.get(host.hostId) ?? host.hostId,
          })),
        },
      };
    } finally {
      deletingBots.delete(botId);
    }
  }

  async function exportBot(
    { botId, account = WORKSPACE_OWNER }: ExportBotInput = {} as ExportBotInput,
  ) {
    const bot = store.db
      .prepare('SELECT id, name, instructions FROM bots WHERE id=?')
      .get(typeof botId === 'string' ? botId : '') as
      | Pick<BotRow, 'id' | 'name' | 'instructions'>
      | undefined;
    if (!bot) throw new BotDeletionError('bot_not_found');
    if (!privacy.ownsBot(account, botId)) throw new BotDeletionError('bot_not_owned');
    const messages: ExportMessage[] = [];
    for (const chat of store
      .chats()
      .filter(
        (c) => c.botId === botId && privacy.canSeeChat(account, c.id) && !privacy.isGroupChat(c.id),
      )) {
      messages.push(...messagesOfEntries((await monitor(chat.id)).entries));
    }
    const notes = knowledge
      .records()
      .filter(
        (note) =>
          note.botId === botId &&
          note.status === 'active' &&
          typeof knowledge.permits === 'function' &&
          knowledge.permits(note, { account }),
      );
    return {
      filename: exportFilename(bot.name),
      markdown: botExportMarkdown({
        name: bot.name,
        responsibility: bot.instructions,
        messages,
        notes,
      }),
    };
  }

  function createBot(input: CreateBotInput, account: string = WORKSPACE_OWNER) {
    const preferred = defaultModel(account);
    if (!input.provider && !input.model && !preferred && modelSettings.job('new_bot'))
      throw new Error(
        "The default model for new bots isn't available, choose another in Settings → Models.",
      );
    const provider = input.provider || preferred?.provider;
    const model = input.model || preferred?.id;
    if (provider === OPENROUTER) {
      if (
        typeof model !== 'string' ||
        (!models.getModel(OPENROUTER, model) && !openrouter.resolverModel?.(model, account))
      )
        throw new Error('Choose an OpenRouter model Botroom knows.');
    } else if (isCustomProvider(provider)) {
      if (!customProviders.piModel(provider, model, account))
        throw new Error('Choose a model from one of your own providers.');
    } else if (!(
      preferred?.viaSameModel &&
      preferred.provider === provider &&
      preferred.id === model
    )) {
      validateModel(provider, model, account);
    }
    if (
      (input.provider || input.model) &&
      typeof provider === 'string' &&
      typeof model === 'string'
    ) {
      const info =
        provider === OPENROUTER
          ? openrouter.choices?.(account).find((choice) => choice.id === model)
          : null;
      assertOrchestratorModel({
        provider,
        id: model,
        ...(info ? { tier: info.tier, intelligence: info.intelligence } : {}),
      });
    }
    const name = required(input.name, 'Name', 80);
    const taken = store.bots().find((bot) => bot.name.toLowerCase() === name.toLowerCase());
    if (taken) {
      if (!privacy.canSeeBot(account, taken.id))
        throw new Error('That name is taken in this workspace. Choose another name.');
      throw new Error(
        `A bot named "${name}" already exists. Open it from your bot list or choose another name.`,
      );
    }
    const description =
      input.instructions == null || input.instructions === ''
        ? ''
        : required(input.instructions, 'Instructions');
    const templateId =
      typeof input.templateId === 'string' && input.templateId.trim()
        ? input.templateId.trim()
        : null;
    const focusOptions = Array.isArray(input.focusOptions)
      ? input.focusOptions
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim())
          .slice(0, 8)
      : [];
    const existingNames = store
      .bots()
      .filter((bot) => privacy.canSeeBot(account, bot.id))
      .map((bot) => bot.name);
    const inferred = inferBotProfile(name, existingNames);
    const explicitTemplate = templateId ? findBotTemplate(templateId) : null;
    const matchedTemplate =
      explicitTemplate ?? (inferred.templateId ? findBotTemplate(inferred.templateId) : null);
    const face = input.face === undefined || input.face === null ? null : validateFace(input.face);
    const shouldSynthesize =
      Boolean(templateId) ||
      focusOptions.length > 0 ||
      input.greet === true ||
      input.firstRun === true;
    const instructions = shouldSynthesize
      ? composeBotInstructions({
          name,
          template: matchedTemplate,
          customInstructions: description,
          selectedFocuses: focusOptions,
          existingBotNames: existingNames,
        })
      : description ||
        `Help the user as ${name}. Take full ownership of whatever they ask and figure out how to get it done using your tools, your own computer, and authorized access rather than giving up when there is no single built-in tool. Infer your likely specialty from your name, clarify briefly only if genuinely unclear, and let the user refine your responsibilities in chat. Save agreed responsibilities through the audited responsibility preference; use remember for lasting facts. Optional guided setup never blocks authorized work.`;
    store.db.exec('BEGIN IMMEDIATE');
    try {
      const bot = store.createBot({ ...input, name, instructions, provider, model }, face);
      privacy.recordBot(bot.id, account);
      starterState.markSeeded(account);
      interactions.initialize(bot, description, { status: 'available' });
      store.log(null, 'bot', `Created ${bot.name}`);
      store.db.exec('COMMIT');
      return bot;
    } catch (error) {
      store.db.exec('ROLLBACK');
      throw error;
    }
  }
  async function setBotModel(input: SetBotModelInput, account: string = WORKSPACE_OWNER) {
    const bot = store.bot(input.botId);
    if (input.provider === OPENROUTER) await openrouter.catalog(account);
    else if (!isCustomProvider(input.provider)) validateModel(input.provider, input.model, account);
    preferences.change(
      { botId: bot.id, setting: 'model', value: { provider: input.provider, model: input.model } },
      'human',
      { account },
    );
    store.log(null, 'model', `${bot.name} now uses ${input.provider} / ${input.model}.`);
    return store.bot(bot.id);
  }
  return { validateModel, deleteBot, exportBot, createBot, setBotModel, starterBotSeeded };
}
