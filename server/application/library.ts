import {
  LibraryChange,
  LibraryDeleted,
  LibraryList,
  LibraryRemoved,
  LibrarySave,
  LibrarySaved,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure, requireBot } from '../access/index.ts';
import { sameSession, sessionOperations } from './session-operations.ts';

export type LibraryDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  list: (principal: Principal, botId: string) => unknown;
  canSeeBot: (principal: Principal, botId: string) => boolean;
  save: (
    principal: Principal,
    chatId: string,
    change: { entryId: string | number; operationId: string } & (
      | { text: string; name?: string | undefined }
      | { image: { url: string; signature: string } }
    ),
  ) => Promise<unknown>;
  remove: (principal: Principal, id: string) => unknown;
  deleteRequest: (principal: Principal, id: string) => Promise<{ deleted: number; failed: number }>;
};

export function createLibraryApplication(deps: LibraryDependencies) {
  const { write, run } = sessionOperations(deps.assertPrincipal);
  return {
    async readLibrary(principal: Principal, botId: string) {
      await deps.assertPrincipal(principal);
      requireBot(principal, 'read', botId, 'Bot');
      if (!deps.canSeeBot(principal, botId))
        throw new ApplicationFailure('not_found', 'Bot not found.');
      return run(principal, LibraryList, () => deps.list(principal, botId));
    },
    saveToLibrary: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'save to the Library',
        '{entryId, text or image, operationId}',
        LibrarySave,
        input,
        LibrarySaved,
        (change) => deps.save(principal, chatId, change),
      ),
    removeFromLibrary: (principal: Principal, id: string, input: unknown) =>
      write(
        principal,
        'remove a file',
        '{context}',
        LibraryChange,
        input,
        LibraryRemoved,
        ({ context }) => {
          sameSession(principal, context, 'removing a file');
          return deps.remove(principal, id);
        },
      ),
    deleteLibraryRequest: (principal: Principal, id: string, input: unknown) =>
      write(
        principal,
        'delete what a request made',
        '{context}',
        LibraryChange,
        input,
        LibraryDeleted,
        async ({ context }) => {
          sameSession(principal, context, 'deleting');
          return deps.deleteRequest(principal, id);
        },
      ),
  };
}
export type LibraryApplication = ReturnType<typeof createLibraryApplication>;
