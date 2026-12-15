import { ApiError, getV1, postV1, v1Failure } from '@/data/api';
import {
  parseAboutYou,
  parseAboutYouEntry,
  parseAboutYouExport,
  parseKnowledgeNote,
  parseKnowledgeNotes,
  parseKnowledgeExport,
  parseKnowledgeRetired,
  parseKnowledgeShareRequested,
  parseKnowledgeIndexed,
  parseSkills,
  parseSkillChanged,
  parseUserSkillList,
  parseUserSkill,
  parseSkillParsed,
  parseSkillImportResponse,
  parseSkillDraft,
  parseConstraintDecided,
} from '../../../contracts/generated/client.generated.mjs';
import type {
  AboutYouAdd,
  AboutYouRevision,
  AboutYouSetting,
  AboutYouUpdate,
  KnowledgeForget,
  KnowledgeSave,
  KnowledgeShare,
  SkillChange,
  SkillDraftApprove,
  SkillImportPreview,
  SkillParse,
  UserSkillCreate,
  UserSkillScope,
  UserSkillState,
  UserSkillUpdate,
} from '../../../contracts/generated/api-types.generated.ts';

const part = encodeURIComponent;
const chat = (chatId: string) => `/api/v1/chats/${part(chatId)}`;

export type { SkillChange };
export const readAboutYou = async (signal?: AbortSignal) =>
  parseAboutYou(await getV1('/api/v1/about-you', signal));
export const exportAboutYou = async () =>
  parseAboutYouExport(await getV1('/api/v1/about-you/export'));
export const addAboutYou = async (input: AboutYouAdd) =>
  parseAboutYouEntry(await postV1('/api/v1/about-you/entries', input));
export const updateAboutYou = async (entryId: string, input: AboutYouUpdate) =>
  parseAboutYouEntry(await postV1(`/api/v1/about-you/entries/${part(entryId)}/update`, input));
export const removeAboutYou = async (entryId: string, expectedRevision: number) =>
  parseAboutYouEntry(
    await postV1(`/api/v1/about-you/entries/${part(entryId)}/remove`, {
      expectedRevision,
    } satisfies AboutYouRevision),
  );
export const restoreAboutYou = async (entryId: string, expectedRevision: number) =>
  parseAboutYouEntry(
    await postV1(`/api/v1/about-you/entries/${part(entryId)}/restore`, {
      expectedRevision,
    } satisfies AboutYouRevision),
  );
export const forgetAboutYou = async (entryId: string, expectedRevision: number) =>
  parseAboutYouEntry(
    await postV1(`/api/v1/about-you/entries/${part(entryId)}/forget`, {
      expectedRevision,
    } satisfies AboutYouRevision),
  );
export const setAboutYouEnabled = async (enabled: boolean) =>
  parseAboutYou(await postV1('/api/v1/about-you/setting', { enabled } satisfies AboutYouSetting));

export const searchKnowledge = async (chatId: string, q: string, signal?: AbortSignal) =>
  parseKnowledgeNotes(
    await getV1(`${chat(chatId)}/knowledge?${new URLSearchParams({ q })}`, signal),
  );
export const readNote = async (chatId: string, noteId: string, signal?: AbortSignal) =>
  parseKnowledgeNote(await getV1(`${chat(chatId)}/knowledge/notes/${part(noteId)}`, signal));
export const exportKnowledge = async (chatId: string) =>
  parseKnowledgeExport(await getV1(`${chat(chatId)}/knowledge/export`));
export const saveNote = async (chatId: string, input: KnowledgeSave) =>
  parseKnowledgeNote(await postV1(`${chat(chatId)}/knowledge/notes`, input));
export const forgetNote = async (chatId: string, noteId: string, input: KnowledgeForget) =>
  parseKnowledgeRetired(
    await postV1(`${chat(chatId)}/knowledge/notes/${part(noteId)}/forget`, input),
  );
export const shareNote = async (chatId: string, noteId: string, input: KnowledgeShare) =>
  parseKnowledgeShareRequested(
    await postV1(`${chat(chatId)}/knowledge/notes/${part(noteId)}/share`, input),
  );
export const restoreKnowledge = async (chatId: string, bundle: unknown) =>
  parseKnowledgeIndexed(await postV1(`${chat(chatId)}/knowledge/restore`, { bundle }));
export const rebuildKnowledge = async (chatId: string) =>
  parseKnowledgeIndexed(await postV1(`${chat(chatId)}/knowledge/rebuild`, {}));

export const readSkills = async (
  botId: string | null,
  chatId: string | null,
  signal?: AbortSignal,
) => {
  const query = new URLSearchParams([
    ...(botId ? [['bot', botId]] : []),
    ...(botId && chatId ? [['chat', chatId]] : []),
  ]).toString();
  return parseSkills(await getV1(`/api/v1/skills${query ? `?${query}` : ''}`, signal));
};
export const changeSkill = async (change: SkillChange) =>
  parseSkillChanged(await postV1('/api/v1/skills/change', change));
export const listMySkills = async (signal?: AbortSignal) =>
  parseUserSkillList(await getV1('/api/v1/skills/mine', signal));
export const readMySkill = async (skillId: string, signal?: AbortSignal) =>
  parseUserSkill(await getV1(`/api/v1/skills/mine/${part(skillId)}`, signal));
export const createMySkill = async (input: UserSkillCreate) =>
  parseUserSkill(await postV1('/api/v1/skills/mine', input));
export const updateMySkill = async (skillId: string, input: UserSkillUpdate) =>
  parseUserSkill(await postV1(`/api/v1/skills/mine/${part(skillId)}/update`, input));
export const setMySkillState = async (skillId: string, input: UserSkillState) =>
  parseUserSkill(await postV1(`/api/v1/skills/mine/${part(skillId)}/state`, input));
export const setMySkillScope = async (skillId: string, input: UserSkillScope) =>
  parseUserSkill(await postV1(`/api/v1/skills/mine/${part(skillId)}/scope`, input));
export const parseSkillFiles = async (input: SkillParse) =>
  parseSkillParsed(await postV1('/api/v1/skills/mine/parse', input));
export const approveSkillDraft = async (draftId: string, input: SkillDraftApprove) =>
  parseSkillDraft(await postV1(`/api/v1/skill-drafts/${part(draftId)}/approve`, input));
export const rejectSkillDraft = async (draftId: string, chatId: string) =>
  parseSkillDraft(await postV1(`/api/v1/skill-drafts/${part(draftId)}/reject`, { chatId }));
export const decideConstraintProposal = async (proposalId: string, chatId: string, keep: boolean) =>
  parseConstraintDecided(
    await postV1(`/api/v1/constraint-proposals/${part(proposalId)}/decision`, { chatId, keep }),
  );
export async function importSkillZip(zip: Blob): Promise<SkillImportPreview> {
  let response: Response;
  try {
    response = await fetch('/api/v1/skills/mine/import', {
      method: 'POST',
      headers: { 'content-type': 'application/zip' },
      body: zip,
    });
  } catch {
    throw new ApiError('Cannot connect to Botroom.', { network: true });
  }
  if (!response.ok) throw v1Failure(response.status, await response.json().catch(() => undefined));
  const data: unknown = await response.json().catch(() => undefined);
  return parseSkillImportResponse(data);
}
