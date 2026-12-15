import type { TSchema, Type as TypeBuilder } from '@earendil-works/pi-ai';
import { WORKSPACE_OWNER, assertPersonAskedHere } from '../access/index.ts';
import { modelTier } from './model-tier.ts';
import type { Store } from '../store/index.ts';
import type { ModelFallback } from './model-fallback.ts';
import type { ModelChoiceRef, ModelRef } from './model-ref.ts';
import type { UsableModel } from './routing.ts';

type ToolChat = { id: string; parentId: string | null };
type ToolBot = { id: string; name: string };
type ToolCapture = { run?: { id: string } | null };
type ToolFactory<Tool> = <Args, Result>(
  name: string,
  description: string,
  parameters: TSchema,
  run: (
    args: Args,
    api: unknown,
    ctx: unknown,
    chat: ToolChat,
    bot: ToolBot,
    capture: ToolCapture,
  ) => Promise<Result>,
  listed: boolean,
) => Tool;
type SetModelArgs = ModelChoiceRef & { scope?: 'chat' | 'bot' };
type BotsScope = 'all_bots' | 'new_bots';
type SetBotsModelArgs = ModelChoiceRef & { scope?: BotsScope };
type BotsApplied = {
  auditId: number;
  changedBots: number;
  newBots: boolean;
  chatsKeepingModel: number;
};
type RequestableModel = ModelChoiceRef & { name: string; payPerUse: boolean };
type ModelChange = {
  botId: string;
  chatId?: string;
  setting: 'model' | 'chat_model';
  value: ModelRef;
  expectedRevision?: number;
};
type ModelToolDeps<Tool> = {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  store: Pick<Store, 'log' | 'db'>;
  privacy: { ownsBot(account: string, botId: string): boolean };
  preferences: {
    change(
      change: ModelChange,
      actor: string,
      options: { account: string; paidByPerson: boolean },
    ): { auditId: number };
    chatModel(chatId: string): { revision: number };
    applyBots(
      input: { model: ModelRef; scope: BotsScope },
      actor: string,
      requester: { account: string; paidByPerson: boolean; newBots: boolean },
    ): BotsApplied;
  };
  accountOf: (chat: ToolChat) => string;
  usableModelsNow: (account: string) => Promise<UsableModel[]>;
  modelFallback: Pick<ModelFallback, 'sameModel' | 'chain'>;
  currentModel: (chat: ToolChat) => { name: string };
  modelName: (account: string, ref: ModelRef) => string;
  SAME_MODEL_SETTING: string;
  requestableModel: (
    chat: ToolChat,
    model: ModelChoiceRef,
    options: { paid: boolean },
  ) => Promise<RequestableModel>;
  humanTurn: (chat: ToolChat) => boolean;
};

export function modelTools<Tool>({
  tool,
  Type,
  store,
  privacy,
  preferences,
  accountOf,
  usableModelsNow,
  modelFallback,
  currentModel,
  modelName,
  SAME_MODEL_SETTING,
  requestableModel,
  humanTurn,
}: ModelToolDeps<Tool>): Tool[] {
  return [
    tool(
      'list_models',
      'List the models this request can use, each with its tier (fast, strongest, or null when Botroom does not know it): subscription models, the requesting account’s own pay-per-use OpenRouter models and the models of its own OpenAI-compatible providers, local Ollama included, plus the model you are running on now, whether the same model is tried through the account’s other providers first (sameModelFirst), and the account’s fallback list. Use the exact provider and id with helper_run model, message_bot model or set_model.',
      Type.Object({}, { additionalProperties: false }),
      async (_args, _api, _ctx, chat) => {
        const account = accountOf(chat);
        const models = (await usableModelsNow(account)).map(({ input: _input, ...m }) => ({
          ...m,
          tier: modelTier(m),
        }));
        const sameModelFirst = modelFallback.sameModel(account);
        return {
          current: currentModel(chat),
          models,
          sameModelFirst,
          fallback: modelFallback.chain(account).map((ref) => ({
            provider: ref.provider,
            id: ref.model,
            name: modelName(account, ref),
          })),
          notice: `Pay-per-use models spend from the requesting person’s own OpenRouter key, under their monthly limit. Choose one only when a person asked in this request. ${
            sameModelFirst
              ? 'When a model fails, Botroom first tries the same model through the person’s other providers (subscription first, then their own OpenRouter key), then the fallback list.'
              : `When a model fails, Botroom goes straight to the fallback list: the person turned off ${SAME_MODEL_SETTING}.`
          }`,
        };
      },
      true,
    ),
    tool(
      'set_model',
      'Switch the model you run on when the user asks in natural language ("use Grok 4.7"). scope "chat" (default) changes this conversation only; use "bot" only when the user explicitly asks to change your default for new conversations. Use list_models for exact ids. Applies from your NEXT reply; this reply finishes on the current model, so tell the user that. Pay-per-use models only when the user asked in their own message. Audited with Undo in the chat.',
      Type.Object(
        {
          provider: Type.String({ minLength: 1, maxLength: 100 }),
          id: Type.String({ minLength: 1, maxLength: 200 }),
          scope: Type.Optional(Type.Union([Type.Literal('chat'), Type.Literal('bot')])),
        },
        { additionalProperties: false },
      ),
      async (args: SetModelArgs, _api, _ctx, chat, bot) => {
        const account = accountOf(chat);
        const found = await requestableModel(chat, args, { paid: humanTurn(chat) });
        const scope = args.scope ?? 'chat',
          value = { provider: found.provider, model: found.id };
        const options = { account, paidByPerson: found.payPerUse };
        if (scope === 'bot' && !privacy.ownsBot(account, bot.id))
          throw new Error(
            'Only this bot’s owner can change its default model. Offer to switch this chat instead.',
          );
        const result =
          scope === 'bot'
            ? preferences.change({ botId: bot.id, setting: 'model', value }, 'bot', options)
            : preferences.change(
                {
                  botId: bot.id,
                  chatId: chat.id,
                  setting: 'chat_model',
                  value,
                  expectedRevision: preferences.chatModel(chat.id).revision,
                },
                'bot',
                options,
              );
        store.log(
          chat.id,
          'model',
          `${bot.name} switched ${scope === 'bot' ? 'its default' : 'this chat'} to ${found.provider} / ${found.id} at the user’s request.`,
        );
        return {
          status: 'changed',
          scope,
          model: {
            provider: found.provider,
            id: found.id,
            name: found.name,
            payPerUse: found.payPerUse,
          },
          appliesFrom: 'next_reply',
          auditId: result.auditId,
          notice: `This reply finishes on ${currentModel(chat).name}. From your next reply ${scope === 'bot' ? 'your default for later conversations is' : 'this chat uses'} ${found.name}. Say so to the user; they can Undo it in the chat.`,
        };
      },
      true,
    ),
    tool(
      'set_bots_model',
      'Set one model for every bot the person owns and for the bots they make next ("put all my bots on GPT-6.1 Sol"), or with scope "new_bots" only the model new bots start with. Only when the person asks in their own message to you in this conversation; never on delegated, scheduled or other bots’ requests. Chats that chose their own model keep it. Use list_models for exact ids. Pay-per-use models only when the person asked for one. Applies from each bot’s next reply. Audited with one Undo in the chat that puts every bot back.',
      Type.Object(
        {
          provider: Type.String({ minLength: 1, maxLength: 100 }),
          id: Type.String({ minLength: 1, maxLength: 200 }),
          scope: Type.Optional(Type.Union([Type.Literal('all_bots'), Type.Literal('new_bots')])),
        },
        { additionalProperties: false },
      ),
      async (args: SetBotsModelArgs, _api, _ctx, chat, bot, capture) => {
        assertPersonAskedHere(
          store.db,
          chat,
          capture.run,
          'Only the person can ask you to change the model of their bots, in a message to you in this conversation.',
        );
        const account = accountOf(chat);
        if (!privacy.ownsBot(account, bot.id))
          throw new Error('Only this bot’s owner can ask it to change the model of every bot.');
        const scope = args.scope ?? 'all_bots';
        const found = await requestableModel(chat, args, { paid: true });
        const result = preferences.applyBots(
          { model: { provider: found.provider, model: found.id }, scope },
          'bot',
          { account, paidByPerson: found.payPerUse, newBots: account === WORKSPACE_OWNER },
        );
        const changed = [
          result.changedBots
            ? `${result.changedBots} ${result.changedBots === 1 ? 'bot' : 'bots'}`
            : null,
          result.newBots ? 'new bots' : null,
        ]
          .filter(Boolean)
          .join(' and ');
        store.log(
          chat.id,
          'model',
          `${bot.name} switched ${changed} to ${found.provider} / ${found.id} at the user’s request.`,
        );
        return {
          status: 'changed',
          scope,
          model: {
            provider: found.provider,
            id: found.id,
            name: found.name,
            payPerUse: found.payPerUse,
          },
          changedBots: result.changedBots,
          newBots: result.newBots,
          chatsKeepingModel: result.chatsKeepingModel,
          appliesFrom: 'next_reply',
          auditId: result.auditId,
          notice: `${changed[0]!.toUpperCase()}${changed.slice(1)} now use ${found.name}, from each bot’s next reply; this reply finishes on ${currentModel(chat).name}.${result.chatsKeepingModel ? ` ${result.chatsKeepingModel} ${result.chatsKeepingModel === 1 ? 'chat keeps its' : 'chats keep their'} own model.` : ''} Say so to the user; one Undo in the chat puts every bot back.`,
        };
      },
      true,
    ),
  ];
}
