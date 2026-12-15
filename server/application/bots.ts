import {
  AliasRelease,
  AliasReleased,
  BotCreate,
  BotDelete,
  BotDeleted,
  BotDetail,
  BotList,
  BotRename,
  BotRenamed,
  BotShare,
  BotShared,
  BotSuggest,
  BotSuggestion,
  ConversationClear,
  ConversationCleared,
  FaceReceipt,
  FaceSet,
  MentionsApplied,
  MentionsApply,
  MentionsQuery,
  Mentions,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure, requireBot } from '../access/index.ts';

export type BotRecord = {
  id: string;
  name: string;
  face: unknown;
  faceCustom: boolean;
  provider: string;
  model: string;
  created: string;
  activity?: unknown;
  instructions?: string;
};

export type BotDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  visibleBots: (principal: Principal) => Promise<BotRecord[]>;
  canSee: (principal: Principal, botId: string) => boolean;
  owns: (principal: Principal, botId: string) => boolean;
  formerNames: (botId: string) => string[];
  suggest?: (principal: Principal, input: { name: string }) => Promise<unknown>;
  create: (principal: Principal, input: unknown) => Promise<BotRecord>;
  rename: (
    principal: Principal,
    botId: string,
    change: { name: string; expectedRevision?: number },
  ) => unknown;
  release: (
    principal: Principal,
    botId: string,
    change: { name: string; expectedRevision?: number },
  ) => unknown;
  mentions: (principal: Principal, botId: string, formerName: string) => unknown;
  applyMentions: (
    principal: Principal,
    botId: string,
    change: { formerName: string; items: { kind: string; id: string; before: string }[] },
  ) => unknown;
  setFace: (principal: Principal, botId: string, face: unknown) => unknown;
  remove: (principal: Principal, botId: string, confirmName: string) => Promise<unknown>;
  exportCopy: (
    principal: Principal,
    botId: string,
  ) => Promise<{ filename: string; markdown: string }>;
  clearConversation: (principal: Principal, botId: string, operationId: string) => Promise<unknown>;
  share: (
    principal: Principal,
    botId: string,
    change: { person: string; shared: boolean; operationId: string },
  ) => Promise<unknown>;
};

const gone = () => new ApplicationFailure('not_found', 'Bot not found.');
const notOwner = (what: string) =>
  new ApplicationFailure('operation_denied', `Only this bot’s owner can ${what}.`);
const BAD_BODY: Record<string, string> = {
  rename: 'Send {name, expectedRevision?}.',
  release: 'Send {name, expectedRevision?}.',
  apply: 'Send {formerName, items}.',
  face: 'Send {face}.',
  delete: 'Send {confirmName}.',
  share: 'Send {person, shared, operationId}.',
  clear: 'Send {operationId}.',
  suggest: 'Send {name}.',
  create: 'Send {name, instructions?, provider?, model?, face?}.',
};

function failure(error: unknown): never {
  if (error instanceof ApplicationFailure) throw error;
  const code = (error as { code?: unknown })?.code;
  if ((error as { name?: string })?.name === 'BotDeletionError') {
    if (code === 'bot_not_found' || code === 'invalid_bot') throw gone();
    if (code === 'bot_not_owned') throw notOwner('delete it');
    if (code === 'confirm_name_mismatch')
      throw new ApplicationFailure('invalid_input', 'Type the bot’s exact name to delete it.');
    if (code === 'still_stopping')
      throw new ApplicationFailure(
        'unavailable',
        'Its work is still stopping. Nothing was deleted. Try again in a moment.',
      );
    if (code === 'computers_not_removed')
      throw new ApplicationFailure(
        'unavailable',
        'Couldn’t remove its computers, so nothing was deleted. Try again in a moment.',
      );
  }
  if ((error as { name?: string })?.name === 'ConversationClearError') {
    if (code === 'bot_not_found' || code === 'invalid_bot' || code === 'conversation_not_found')
      throw gone();
    if (code === 'bot_not_owned') throw notOwner('clear its conversation');
    if (code === 'still_stopping')
      throw new ApplicationFailure(
        'unavailable',
        'Its work is still stopping. Nothing was cleared. Try again in a moment.',
      );
  }
  if (code === 'idempotency_conflict')
    throw new ApplicationFailure(
      'idempotency_conflict',
      error instanceof Error
        ? error.message
        : 'This operation identity already belongs to different input.',
    );
  const status = (error as { status?: number })?.status;
  const message =
    error instanceof Error && error.message ? error.message : 'Botroom could not do that.';
  if (status === 404) throw new ApplicationFailure('not_found', message);
  if (status === 403) throw new ApplicationFailure('operation_denied', message);
  if (status === 409) throw new ApplicationFailure('idempotency_conflict', message);
  if (status === 400) throw new ApplicationFailure('invalid_input', message);
  if (error instanceof Error && error.name === 'Error' && code === undefined)
    throw new ApplicationFailure('invalid_input', message);
  throw error;
}

export function createBotApplication(deps: BotDependencies) {
  async function visible(principal: Principal, botId: string) {
    await deps.assertPrincipal(principal);
    if (principal.token)
      throw new ApplicationFailure(
        'operation_denied',
        'A token cannot change a bot. Do it in the app.',
      );
    if (!deps.canSee(principal, botId)) throw gone();
  }
  async function seen(principal: Principal, botId: string): Promise<BotRecord> {
    await deps.assertPrincipal(principal);
    requireBot(principal, 'read', botId, 'Bot');
    const bot = (await deps.visibleBots(principal)).find((candidate) => candidate.id === botId);
    if (!bot) throw gone();
    return bot;
  }
  const detail = (principal: Principal, bot: BotRecord) => {
    const owned = deps.owns(principal, bot.id);
    return {
      ...summary(principal, bot),
      instructions: owned && typeof bot.instructions === 'string' ? bot.instructions : null,
      formerNames: owned ? deps.formerNames(bot.id) : [],
    };
  };
  const summary = (principal: Principal, bot: BotRecord) => ({
    id: bot.id,
    name: bot.name,
    face: bot.face,
    faceCustom: bot.faceCustom,
    owned: deps.owns(principal, bot.id),
    provider: bot.provider,
    model: bot.model,
    created: bot.created,
    ...(bot.activity ? { activity: bot.activity } : {}),
  });
  async function owned(principal: Principal, botId: string, what: string) {
    await visible(principal, botId);
    if (!deps.owns(principal, botId)) throw notOwner(what);
  }
  const parse = <T>(
    schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } },
    input: unknown,
    key: string,
  ): T => {
    const result = schema.safeParse(input);
    if (!result.success)
      throw new ApplicationFailure('invalid_input', BAD_BODY[key] ?? 'Unsupported request.');
    return result.data;
  };

  return {
    async listBots(principal: Principal) {
      await deps.assertPrincipal(principal);
      const bots = await deps.visibleBots(principal);
      await deps.assertPrincipal(principal);
      return BotList.parse({ bots: bots.map((bot) => summary(principal, bot)) });
    },
    async readBot(principal: Principal, botId: string) {
      const bot = await seen(principal, botId);
      await deps.assertPrincipal(principal);
      return BotDetail.parse(detail(principal, bot));
    },
    async suggestBot(principal: Principal, input: unknown) {
      const query = parse(BotSuggest, input, 'suggest');
      await deps.assertPrincipal(principal);
      if (principal.token)
        throw new ApplicationFailure(
          'operation_denied',
          'A token cannot suggest a bot. Do it in the app.',
        );
      if (!deps.suggest)
        throw new ApplicationFailure('unavailable', 'Bot suggestions are unavailable.');
      let suggestion: unknown;
      try {
        suggestion = await deps.suggest(principal, query);
      } catch (error) {
        return failure(error);
      }
      await deps.assertPrincipal(principal);
      return BotSuggestion.parse(suggestion);
    },
    async createBot(principal: Principal, input: unknown) {
      const change = parse(BotCreate, input, 'create');
      await deps.assertPrincipal(principal);
      if (principal.token)
        throw new ApplicationFailure(
          'operation_denied',
          'A token cannot make a bot. Do it in the app.',
        );
      let bot: BotRecord;
      try {
        bot = await deps.create(principal, change);
      } catch (error) {
        return failure(error);
      }
      await deps.assertPrincipal(principal);
      return BotDetail.parse(detail(principal, bot));
    },
    async renameBot(principal: Principal, botId: string, input: unknown) {
      const change = parse(BotRename, input, 'rename');
      await owned(principal, botId, 'change it');
      let result: unknown;
      try {
        result = deps.rename(principal, botId, change);
      } catch (error) {
        return failure(error);
      }
      return BotRenamed.parse(result);
    },
    async releaseName(principal: Principal, botId: string, input: unknown) {
      const change = parse(AliasRelease, input, 'release');
      await owned(principal, botId, 'change it');
      let result: unknown;
      try {
        result = deps.release(principal, botId, change);
      } catch (error) {
        return failure(error);
      }
      return AliasReleased.parse(result);
    },
    async readMentions(principal: Principal, botId: string, query: Record<string, string>) {
      const parsed = MentionsQuery.safeParse(query);
      if (!parsed.success)
        throw new ApplicationFailure('invalid_input', 'Send ?name=<a former name>.');
      await visible(principal, botId);
      let result: unknown;
      try {
        result = deps.mentions(principal, botId, parsed.data.name);
      } catch (error) {
        return failure(error);
      }
      await deps.assertPrincipal(principal);
      return Mentions.parse(result);
    },
    async applyMentions(principal: Principal, botId: string, input: unknown) {
      const change = parse(MentionsApply, input, 'apply');
      await owned(principal, botId, 'change it');
      let result: unknown;
      try {
        result = deps.applyMentions(principal, botId, change);
      } catch (error) {
        return failure(error);
      }
      return MentionsApplied.parse(result);
    },
    async setFace(principal: Principal, botId: string, input: unknown) {
      const change = parse(FaceSet, input, 'face');
      await owned(principal, botId, 'change it');
      let result: unknown;
      try {
        result = deps.setFace(principal, botId, change.face);
      } catch (error) {
        return failure(error);
      }
      return FaceReceipt.parse(result);
    },
    async deleteBot(principal: Principal, botId: string, input: unknown) {
      const change = parse(BotDelete, input, 'delete');
      await owned(principal, botId, 'delete it');
      let result: unknown;
      try {
        result = await deps.remove(principal, botId, change.confirmName);
      } catch (error) {
        return failure(error);
      }
      return BotDeleted.parse(result);
    },
    async clearConversation(principal: Principal, botId: string, input: unknown) {
      const change = parse(ConversationClear, input, 'clear');
      await owned(principal, botId, 'clear its conversation');
      let result: unknown;
      try {
        result = await deps.clearConversation(principal, botId, change.operationId);
      } catch (error) {
        return failure(error);
      }
      await deps.assertPrincipal(principal);
      return ConversationCleared.parse(result);
    },
    async exportBot(principal: Principal, botId: string) {
      await owned(principal, botId, 'download a copy of it');
      try {
        return await deps.exportCopy(principal, botId);
      } catch (error) {
        return failure(error);
      }
    },
    async shareBot(principal: Principal, botId: string, input: unknown) {
      const change = parse(BotShare, input, 'share');
      await owned(principal, botId, 'share it');
      let result: unknown;
      try {
        result = await deps.share(principal, botId, change);
      } catch (error) {
        return failure(error);
      }
      await deps.assertPrincipal(principal);
      return BotShared.parse(result);
    },
  };
}
export type BotApplication = ReturnType<typeof createBotApplication>;
