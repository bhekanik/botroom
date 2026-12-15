import {
  parseLibraryList,
  parseLibrarySaved,
  parseLibraryRemoved,
  parseLibraryDeleted,
} from '../../../contracts/generated/client.generated.mjs';
import type { LibrarySave, LibraryChange } from '../../../contracts/generated/client.generated.mjs';
import { ApiError, getV1, postV1 } from './api';

export function retainLibrarySave(error: unknown): boolean {
  return (
    !(error instanceof ApiError) ||
    error.network ||
    (error.status !== null && error.status >= 200 && error.status < 300)
  );
}

export async function readLibrary(botId: string, signal?: AbortSignal) {
  return parseLibraryList(
    await getV1<unknown>(`/api/v1/bots/${encodeURIComponent(botId)}/library`, signal),
  );
}
export async function saveLibrary(chatId: string, input: LibrarySave) {
  return parseLibrarySaved(
    await postV1<unknown>(
      `/api/v1/chats/${encodeURIComponent(chatId)}/library`,
      input satisfies LibrarySave,
    ),
  );
}
export async function removeLibrary(id: string, input: LibraryChange) {
  return parseLibraryRemoved(
    await postV1<unknown>(
      `/api/v1/library/${encodeURIComponent(id)}/remove`,
      input satisfies LibraryChange,
    ),
  );
}
export async function deleteLibraryRequest(id: string, input: LibraryChange) {
  return parseLibraryDeleted(
    await postV1<unknown>(
      `/api/v1/library/${encodeURIComponent(id)}/delete-request`,
      input satisfies LibraryChange,
    ),
  );
}
