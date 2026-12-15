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
  KnowledgeSearchQuery,
  KnowledgeShare,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure, requireBot } from '../access/index.ts';
import { parseInput, runtimeFailure, sessionOnly } from './refusals.ts';

export type KnowledgeDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  chatBot: (principal: Principal, chatId: string) => string;
  ownBot: (principal: Principal, botId: string) => void;
  search: (principal: Principal, chatId: string, query: string) => unknown;
  read: (principal: Principal, chatId: string, noteId: string) => unknown;
  exportCopy: (principal: Principal, chatId: string) => unknown;
  save: (
    principal: Principal,
    chatId: string,
    change: {
      id?: string;
      expectedRevision?: number;
      note: Record<string, unknown>;
      source?: { entryId: string | number };
    },
  ) => Promise<unknown>;
  forget: (
    principal: Principal,
    chatId: string,
    noteId: string,
    change: { expectedRevision: number; replacement?: string },
  ) => unknown;
  share: (
    principal: Principal,
    chatId: string,
    noteId: string,
    change: { expectedRevision: number; requestId: string },
  ) => unknown;
  restore: (principal: Principal, chatId: string, bundle: unknown) => unknown;
  rebuild: (principal: Principal, chatId: string) => unknown;
};

const BAD_BODY = {
  save: '{note, id?, expectedRevision?, source?}',
  forget: '{expectedRevision, replacement?}',
  share: '{expectedRevision, requestId}',
  restore: '{bundle}',
};

export function createKnowledgeApplication(deps: KnowledgeDependencies) {
  async function read(principal: Principal, chatId: string) {
    await deps.assertPrincipal(principal);
    requireBot(principal, 'read', deps.chatBot(principal, chatId), 'Chat');
  }
  async function own(principal: Principal, chatId: string, what: string) {
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
    deps.ownBot(principal, deps.chatBot(principal, chatId));
  }
  async function change(
    principal: Principal,
    chatId: string,
    what: string,
    run: () => unknown | Promise<unknown>,
  ) {
    await own(principal, chatId, what);
    let result: unknown;
    try {
      result = await run();
    } catch (error) {
      return runtimeFailure(error);
    }
    await deps.assertPrincipal(principal);
    return result;
  }
  return {
    async searchKnowledge(principal: Principal, chatId: string, query: Record<string, string>) {
      const parsed = KnowledgeSearchQuery.safeParse(query);
      if (!parsed.success)
        throw new ApplicationFailure('invalid_input', 'Send ?q=<words to find>.');
      await read(principal, chatId);
      let notes: unknown;
      try {
        notes = deps.search(principal, chatId, parsed.data.q ?? '');
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return KnowledgeNotes.parse({ notes });
    },
    async readNote(principal: Principal, chatId: string, noteId: string) {
      await read(principal, chatId);
      let note: unknown;
      try {
        note = deps.read(principal, chatId, noteId);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return KnowledgeNote.parse(note);
    },
    async exportKnowledge(principal: Principal, chatId: string) {
      await own(principal, chatId, 'download a copy of what a bot knows');
      let copy: unknown;
      try {
        copy = deps.exportCopy(principal, chatId);
      } catch (error) {
        return runtimeFailure(error);
      }
      return KnowledgeExport.parse(copy);
    },
    async saveNote(principal: Principal, chatId: string, input: unknown) {
      const save = parseInput(KnowledgeSave, input, BAD_BODY.save);
      return KnowledgeNote.parse(
        await change(principal, chatId, 'save a note', () => deps.save(principal, chatId, save)),
      );
    },
    async forgetNote(principal: Principal, chatId: string, noteId: string, input: unknown) {
      const forget = parseInput(KnowledgeForget, input, BAD_BODY.forget);
      return KnowledgeRetired.parse(
        await change(principal, chatId, 'forget a note', () =>
          deps.forget(principal, chatId, noteId, forget),
        ),
      );
    },
    async shareNote(principal: Principal, chatId: string, noteId: string, input: unknown) {
      const share = parseInput(KnowledgeShare, input, BAD_BODY.share);
      return KnowledgeShareRequested.parse(
        await change(principal, chatId, 'share a note', () =>
          deps.share(principal, chatId, noteId, share),
        ),
      );
    },
    async restoreKnowledge(principal: Principal, chatId: string, input: unknown) {
      const restore = parseInput(KnowledgeRestore, input, BAD_BODY.restore);
      return KnowledgeIndexed.parse(
        await change(principal, chatId, 'restore notes', () =>
          deps.restore(principal, chatId, restore.bundle),
        ),
      );
    },
    async rebuildKnowledge(principal: Principal, chatId: string) {
      return KnowledgeIndexed.parse(
        await change(principal, chatId, 'rebuild the index', () => deps.rebuild(principal, chatId)),
      );
    },
  };
}
export type KnowledgeApplication = ReturnType<typeof createKnowledgeApplication>;
