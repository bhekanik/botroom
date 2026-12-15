import { getV1, postV1 } from '@/data/api';
import {
  parseBotDetail,
  parseBotSuggestion,
  parseFaceReceipt,
  parseBotDeleted,
  parseConversationCleared,
  parseBotShared,
  parseBotRenamed,
  parseAliasReleased,
  parseMentions,
  parseMentionsApplied,
} from '../../../contracts/generated/client.generated.mjs';
import type {
  AliasRelease,
  BotCreate,
  BotDelete,
  BotRename,
  BotShare,
  BotSuggest,
  BotSuggestion,
  ConversationClear,
  FaceSet,
  MentionsApply,
} from '../../../contracts/generated/api-types.generated.ts';

const part = encodeURIComponent;
const bot = (botId: string) => `/api/v1/bots/${part(botId)}`;

export type FaceBody = NonNullable<FaceSet['face']>;

export const createBot = async (input: BotCreate) =>
  parseBotDetail(await postV1('/api/v1/bots', input));

export const suggestBot = async (name: string, signal?: AbortSignal): Promise<BotSuggestion> =>
  parseBotSuggestion(await postV1('/api/v1/bots/suggest', { name } satisfies BotSuggest, signal));

export const renameBot = async (botId: string, name: string, expectedRevision?: number) =>
  parseBotRenamed(
    await postV1(`${bot(botId)}/rename`, {
      name,
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    } satisfies BotRename),
  );

export const releaseName = async (botId: string, name: string, expectedRevision?: number) =>
  parseAliasReleased(
    await postV1(`${bot(botId)}/names/release`, {
      name,
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    } satisfies AliasRelease),
  );

export const findMentions = async (botId: string, formerName: string, signal?: AbortSignal) =>
  parseMentions(
    await getV1(`${bot(botId)}/mentions?${new URLSearchParams({ name: formerName })}`, signal),
  );

export const applyMentions = async (
  botId: string,
  formerName: string,
  items: MentionsApply['items'],
) =>
  parseMentionsApplied(
    await postV1(`${bot(botId)}/mentions/apply`, { formerName, items } satisfies MentionsApply),
  );

export const setFace = async (botId: string, face: FaceBody | null) =>
  parseFaceReceipt(await postV1(`${bot(botId)}/face`, { face } satisfies FaceSet));

export const deleteBot = async (botId: string, confirmName: string) =>
  parseBotDeleted(await postV1(`${bot(botId)}/delete`, { confirmName } satisfies BotDelete));

export const clearConversation = async (botId: string, operationId: string) =>
  parseConversationCleared(
    await postV1(`${bot(botId)}/conversation/clear`, { operationId } satisfies ConversationClear),
  );

export const shareBot = async (
  botId: string,
  person: string,
  shared: boolean,
  operationId: string,
) =>
  parseBotShared(
    await postV1(`${bot(botId)}/share`, { person, shared, operationId } satisfies BotShare),
  );

export const botCopyUrl = (botId: string) => `${bot(botId)}/export`;
