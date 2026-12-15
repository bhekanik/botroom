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
  SkillsQuery,
  UserSkill,
  UserSkillCreate,
  UserSkillList,
  UserSkillScope,
  UserSkillState,
  UserSkillUpdate,
} from '../../contracts/index.ts';
import type { z } from 'zod';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure, requireBot } from '../access/index.ts';
import { parseInput, runtimeFailure, sessionOnly, wholeAccountRead } from './refusals.ts';

export type SkillDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  seeBot: (principal: Principal, botId: string) => void;
  seeChat: (principal: Principal, chatId: string) => void;
  mayChange: (principal: Principal, botId: string | null) => void;
  seeDraft: (principal: Principal, draftId: string) => void;
  inspect: (principal: Principal, botId: string | null, chatId: string | null) => unknown;
  change: (principal: Principal, change: z.infer<typeof SkillChange>) => unknown;
  listMine: (principal: Principal) => unknown;
  readMine: (principal: Principal, skillId: string) => unknown;
  createMine: (principal: Principal, change: z.infer<typeof UserSkillCreate>) => unknown;
  updateMine: (
    principal: Principal,
    change: z.infer<typeof UserSkillUpdate> & { id: string },
  ) => unknown;
  stateMine: (
    principal: Principal,
    change: z.infer<typeof UserSkillState> & { id: string },
  ) => unknown;
  scopeMine: (
    principal: Principal,
    change: z.infer<typeof UserSkillScope> & { id: string },
  ) => unknown;
  parse: (principal: Principal, files: unknown) => unknown;
  importZip: (principal: Principal, bytes: Buffer) => Promise<unknown>;
  approve: (
    principal: Principal,
    change: z.infer<typeof SkillDraftApprove> & { id: string },
  ) => unknown;
  reject: (
    principal: Principal,
    change: z.infer<typeof SkillDraftReject> & { id: string },
  ) => unknown;
};

const BAD_BODY = {
  change:
    '{botId, id, expectedRevision, expectedGlobalRevision, enabled | version | text | reset | revert}',
  create: '{actionId, name, description, body, files?} or {actionId, importId}',
  update:
    '{expectedRevision, actionId, name, description, body, files} or {expectedRevision, actionId, restoreVersion | importId}',
  state: '{expectedRevision, actionId, action}',
  scope: '{expectedRevision, actionId, all?, bots?}',
  parse: '{files}',
  approve: '{chatId, edit?}',
  reject: '{chatId}',
};

export function createSkillApplication(deps: SkillDependencies) {
  async function mine<T>(
    principal: Principal,
    what: string,
    shape: string,
    schema: Parameters<typeof parseInput<T>>[0],
    input: unknown,
    run: (change: T) => unknown,
    out: { parse: (value: unknown) => unknown },
  ) {
    const change = parseInput(schema, input, shape);
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
    let result: unknown;
    try {
      result = run(change);
    } catch (error) {
      return runtimeFailure(error);
    }
    await deps.assertPrincipal(principal);
    return out.parse(result);
  }
  return {
    async readSkills(principal: Principal, query: Record<string, string>) {
      const parsed = SkillsQuery.safeParse(query);
      if (!parsed.success)
        throw new ApplicationFailure('invalid_input', 'Send ?bot=<bot>&chat=<chat>.');
      const { bot = null, chat = null } = parsed.data;
      await deps.assertPrincipal(principal);
      if (bot === null) wholeAccountRead(principal, 'the workspace skills');
      else requireBot(principal, 'read', bot, 'Bot');
      if (bot !== null) deps.seeBot(principal, bot);
      if (chat !== null) deps.seeChat(principal, chat);
      let result: unknown;
      try {
        result = deps.inspect(principal, bot, chat);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return Skills.parse(result);
    },
    async changeSkill(principal: Principal, input: unknown) {
      const change = parseInput(SkillChange, input, BAD_BODY.change);
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'change which skills a bot uses');
      const botId = change.botId ?? null;
      if (botId !== null) deps.seeBot(principal, botId);
      deps.mayChange(principal, botId);
      let result: unknown;
      try {
        result = deps.change(principal, change);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return SkillChanged.parse(result);
    },
    async listMySkills(principal: Principal) {
      await deps.assertPrincipal(principal);
      wholeAccountRead(principal, 'your skills');
      let result: unknown;
      try {
        result = deps.listMine(principal);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return UserSkillList.parse(result);
    },
    async readMySkill(principal: Principal, skillId: string) {
      await deps.assertPrincipal(principal);
      wholeAccountRead(principal, 'your skills');
      let result: unknown;
      try {
        result = deps.readMine(principal, skillId);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return UserSkill.parse(result);
    },
    createMySkill: (principal: Principal, input: unknown) =>
      mine(
        principal,
        'write a skill',
        BAD_BODY.create,
        UserSkillCreate,
        input,
        (change) => {
          for (const botId of Object.keys(change.scope?.bots ?? {})) deps.seeBot(principal, botId);
          return deps.createMine(principal, change);
        },
        UserSkill,
      ),
    updateMySkill: (principal: Principal, skillId: string, input: unknown) =>
      mine(
        principal,
        'change a skill',
        BAD_BODY.update,
        UserSkillUpdate,
        input,
        (change) => deps.updateMine(principal, { id: skillId, ...change }),
        UserSkill,
      ),
    stateMySkill: (principal: Principal, skillId: string, input: unknown) =>
      mine(
        principal,
        'change a skill',
        BAD_BODY.state,
        UserSkillState,
        input,
        (change) => deps.stateMine(principal, { id: skillId, ...change }),
        UserSkill,
      ),
    scopeMySkill: (principal: Principal, skillId: string, input: unknown) =>
      mine(
        principal,
        'choose which bots use a skill',
        BAD_BODY.scope,
        UserSkillScope,
        input,
        (change) => {
          for (const botId of Object.keys(change.bots ?? {})) deps.seeBot(principal, botId);
          return deps.scopeMine(principal, { id: skillId, ...change });
        },
        UserSkill,
      ),
    parseSkill: (principal: Principal, input: unknown) =>
      mine(
        principal,
        'read skill files',
        BAD_BODY.parse,
        SkillParse,
        input,
        (change) => deps.parse(principal, change.files),
        SkillParsed,
      ),
    async importSkill(principal: Principal, bytes: Buffer) {
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'import a skill');
      let result: unknown;
      try {
        result = await deps.importZip(principal, bytes);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return SkillImportPreview.parse(result);
    },
    approveSkillDraft: (principal: Principal, draftId: string, input: unknown) =>
      mine(
        principal,
        'approve a skill draft',
        BAD_BODY.approve,
        SkillDraftApprove,
        input,
        (change) => {
          deps.seeChat(principal, change.chatId);
          deps.seeDraft(principal, draftId);
          return deps.approve(principal, { id: draftId, ...change });
        },
        SkillDraft,
      ),
    rejectSkillDraft: (principal: Principal, draftId: string, input: unknown) =>
      mine(
        principal,
        'dismiss a skill draft',
        BAD_BODY.reject,
        SkillDraftReject,
        input,
        (change) => {
          deps.seeChat(principal, change.chatId);
          deps.seeDraft(principal, draftId);
          return deps.reject(principal, { id: draftId, ...change });
        },
        SkillDraft,
      ),
  };
}
export type SkillApplication = ReturnType<typeof createSkillApplication>;
