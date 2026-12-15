import { envelope } from '../../contracts/index.ts';

import {
  AboutYou,
  AboutYouAdd,
  AboutYouEntry,
  AboutYouExport,
  AboutYouRevision,
  AboutYouSetting,
  AboutYouUpdate,
} from '../../contracts/index.ts';
import {
  KnowledgeExport,
  KnowledgeForget,
  KnowledgeNote,
  KnowledgeNotes,
  KnowledgeRetired,
  KnowledgeShareRequested,
  KnowledgeIndexed,
  KnowledgeRestore,
  KnowledgeSave,
  KnowledgeShare,
} from '../../contracts/index.ts';
import {
  SkillChange,
  SkillChanged,
  SkillDraft,
  SkillDraftApprove,
  SkillDraftReject,
  SkillImportPreview,
  SkillParse,
  SkillParsed,
  Skills,
  UserSkill,
  UserSkillCreate,
  UserSkillList,
  UserSkillScope,
  UserSkillState,
  UserSkillUpdate,
} from '../../contracts/index.ts';

import { ConstraintDecided, ConstraintDecision } from '../../contracts/index.ts';

import { pathParameter, queryParameter, operationBuilder } from './openapi-operation.ts';
const aboutYouIdParameter = pathParameter('entryId');
export const MEMORY_OUTPUTS = {
  AboutYou,
  AboutYouEntry,
  AboutYouExport,
  KnowledgeNote,
  KnowledgeNotes,
  KnowledgeExport,
  KnowledgeRetired,
  KnowledgeShareRequested,
  KnowledgeIndexed,
  Skills,
  SkillChanged,
  UserSkill,
  UserSkillList,
  SkillParsed,
  SkillImportPreview,
  SkillDraft,
  ConstraintDecided,
};
export const MEMORY_INPUTS = {
  AboutYouAdd,
  AboutYouUpdate,
  AboutYouRevision,
  AboutYouSetting,
  KnowledgeSave,
  KnowledgeForget,
  KnowledgeShare,
  KnowledgeRestore,
  SkillChange,
  UserSkillCreate,
  UserSkillUpdate,
  UserSkillState,
  UserSkillScope,
  SkillParse,
  SkillDraftApprove,
  SkillDraftReject,
  ConstraintDecision,
};
export const MEMORY_ENVELOPES = Object.fromEntries(
  Object.entries(MEMORY_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);
export function memoryPaths(json: (name: string) => unknown) {
  const operation = operationBuilder(json);
  const chatId = pathParameter('chatId'),
    botId = pathParameter('botId'),
    noteId = pathParameter('noteId'),
    skillId = pathParameter('skillId');
  return {
    '/api/v1/about-you': {
      get: operation(
        'about_you.read',
        "The signed-in account's own About you, with its categories and limits",
        'AboutYou',
      ),
    },
    '/api/v1/about-you/export': {
      get: operation('about_you.export', 'About you as Markdown, to keep a copy', 'AboutYouExport'),
    },
    '/api/v1/about-you/entries': {
      post: operation(
        'about_you.add',
        'One more thing about the person. Saying it again confirms it instead of making a copy',
        'AboutYouEntry',
        { body: 'AboutYouAdd', status: '201' },
      ),
    },
    '/api/v1/about-you/entries/{entryId}/update': {
      post: operation(
        'about_you.update',
        'Words, category or pin changed; a stale revision refuses',
        'AboutYouEntry',
        { parameters: [aboutYouIdParameter], body: 'AboutYouUpdate' },
      ),
    },
    '/api/v1/about-you/entries/{entryId}/remove': {
      post: operation('about_you.remove', 'Removed, with Undo through restore', 'AboutYouEntry', {
        parameters: [aboutYouIdParameter],
        body: 'AboutYouRevision',
      }),
    },
    '/api/v1/about-you/entries/{entryId}/restore': {
      post: operation('about_you.restore', 'A removed entry back', 'AboutYouEntry', {
        parameters: [aboutYouIdParameter],
        body: 'AboutYouRevision',
      }),
    },
    '/api/v1/about-you/entries/{entryId}/forget': {
      post: operation(
        'about_you.forget',
        'Forgotten for good: the words, the quote and earlier wordings go, and bots cannot save it again',
        'AboutYouEntry',
        { parameters: [aboutYouIdParameter], body: 'AboutYouRevision' },
      ),
    },
    '/api/v1/about-you/setting': {
      post: operation('about_you.setting', 'Whether bots read About you at all', 'AboutYou', {
        body: 'AboutYouSetting',
      }),
    },
    '/api/v1/chats/{chatId}/knowledge': {
      get: operation(
        'knowledge.search',
        "The notes of this conversation's bot that match, from what the caller may see",
        'KnowledgeNotes',
        { parameters: [chatId, queryParameter('q')] },
      ),
    },
    '/api/v1/chats/{chatId}/knowledge/notes/{noteId}': {
      get: operation('knowledge.read', 'One note, whole', 'KnowledgeNote', {
        parameters: [chatId, noteId],
      }),
    },
    '/api/v1/chats/{chatId}/knowledge/export': {
      get: operation(
        'knowledge.export',
        'Every note of the bot as a bundle, to keep or restore',
        'KnowledgeExport',
        { parameters: [chatId] },
      ),
    },
    '/api/v1/chats/{chatId}/knowledge/notes': {
      post: operation(
        'knowledge.save',
        "A new note, or a new revision of one; a message's note follows who may see the message",
        'KnowledgeNote',
        { parameters: [chatId], body: 'KnowledgeSave' },
      ),
    },
    '/api/v1/chats/{chatId}/knowledge/notes/{noteId}/forget': {
      post: operation(
        'knowledge.forget',
        'The note retired, with a replacement if the person gives one',
        'KnowledgeRetired',
        { parameters: [chatId, noteId], body: 'KnowledgeForget' },
      ),
    },
    '/api/v1/chats/{chatId}/knowledge/notes/{noteId}/share': {
      post: operation(
        'knowledge.share',
        'A request to share the note with the household; the person approves it with a card',
        'KnowledgeShareRequested',
        { parameters: [chatId, noteId], body: 'KnowledgeShare' },
      ),
    },
    '/api/v1/chats/{chatId}/knowledge/restore': {
      post: operation('knowledge.restore', 'Notes back from an export bundle', 'KnowledgeIndexed', {
        parameters: [chatId],
        body: 'KnowledgeRestore',
      }),
    },
    '/api/v1/chats/{chatId}/knowledge/rebuild': {
      post: operation(
        'knowledge.rebuild',
        'The search index made again from the notes',
        'KnowledgeIndexed',
        { parameters: [chatId] },
      ),
    },
    '/api/v1/skills': {
      get: operation(
        'skills.read',
        'The skills Botroom ships, as one bot or the workspace uses them, with the app guide',
        'Skills',
        { parameters: [queryParameter('bot'), queryParameter('chat')] },
      ),
    },
    '/api/v1/skills/change': {
      post: operation(
        'skills.change',
        'A shipped skill turned on or off, pinned to a version, edited or put back',
        'SkillChanged',
        { body: 'SkillChange' },
      ),
    },
    '/api/v1/skills/mine': {
      get: operation(
        'user_skill.list',
        'The skills this account wrote or imported',
        'UserSkillList',
      ),
      post: operation(
        'user_skill.create',
        'A skill made from typed fields or from the preview of a zip',
        'UserSkill',
        { body: 'UserSkillCreate', status: '201' },
      ),
    },
    '/api/v1/skills/mine/parse': {
      post: operation(
        'user_skill.parse',
        'Files read as a skill, to show before anything is saved',
        'SkillParsed',
        { body: 'SkillParse' },
      ),
    },
    '/api/v1/skills/mine/import': {
      post: {
        operationId: 'user_skill.upload',
        requestBody: {
          required: true,
          content: { 'application/zip': { schema: { type: 'string', format: 'binary' } } },
        },
        responses: {
          '200': {
            description: 'A skill zip read and kept for an hour, with what was skipped',
            content: json('SkillImportPreviewEnvelope'),
          },
        },
      },
    },
    '/api/v1/skills/mine/{skillId}': {
      get: operation(
        'user_skill.read',
        "One of the account's own skills, with its files, versions and audit",
        'UserSkill',
        { parameters: [skillId] },
      ),
    },
    '/api/v1/skills/mine/{skillId}/update': {
      post: operation(
        'user_skill.update',
        "The skill's words and files changed, an older version put back, or a new zip taken",
        'UserSkill',
        { parameters: [skillId], body: 'UserSkillUpdate' },
      ),
    },
    '/api/v1/skills/mine/{skillId}/state': {
      post: operation(
        'user_skill.state',
        'The skill enabled, disabled, archived or restored',
        'UserSkill',
        { parameters: [skillId], body: 'UserSkillState' },
      ),
    },
    '/api/v1/skills/mine/{skillId}/scope': {
      post: operation('user_skill.scope', 'Which bots use the skill', 'UserSkill', {
        parameters: [skillId],
        body: 'UserSkillScope',
      }),
    },
    '/api/v1/skill-drafts/{draftId}/approve': {
      post: operation(
        'skill_draft.approve',
        "A skill a bot drafted, saved as the person's own, edited first if they chose",
        'SkillDraft',
        { parameters: [pathParameter('draftId')], body: 'SkillDraftApprove' },
      ),
    },
    '/api/v1/skill-drafts/{draftId}/reject': {
      post: operation('skill_draft.reject', 'A skill draft dismissed', 'SkillDraft', {
        parameters: [pathParameter('draftId')],
        body: 'SkillDraftReject',
      }),
    },
    '/api/v1/constraint-proposals/{proposalId}/decision': {
      post: operation(
        'constraint_proposal.decide',
        'A rule the overnight memory review proposed, kept or dropped by the person',
        'ConstraintDecided',
        { parameters: [pathParameter('proposalId')], body: 'ConstraintDecision' },
      ),
    },
  };
}
