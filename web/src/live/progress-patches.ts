import type { QueryClient } from '@tanstack/react-query';
import { patchState, stateKey, type WorkspaceState } from '@/data';

const KEEP_MS = 120_000;
type ProgressPatch = {
  progress: WorkspaceState['progress'];
  cursor: number | null;
  at: number;
};
const patches = new Map<string, ProgressPatch>();

const readAt = (state: WorkspaceState): number | null => {
  const cursor = state.activityCursor;
  return typeof cursor === 'string' && /^\d{1,16}$/.test(cursor) ? Number(cursor) : null;
};

function patchProgress(state: WorkspaceState, patch: ProgressPatch): WorkspaceState {
  const readCursor = readAt(state);
  if (patch.cursor !== null && readCursor !== null && readCursor >= patch.cursor) return state;
  return { ...state, progress: patch.progress };
}

export function applyProgressPatch(
  client: QueryClient,
  chatId: string,
  progress: WorkspaceState['progress'],
  cursor: number | null,
  at = Date.now(),
): void {
  for (const [id, patch] of patches) if (at - patch.at > KEEP_MS) patches.delete(id);
  const known = patches.get(chatId);
  if (known && known.cursor !== null && cursor !== null && cursor < known.cursor) return;
  const next: ProgressPatch = { progress, cursor, at };
  patches.set(chatId, next);
  const query = client.getQueryCache().find({ queryKey: stateKey(chatId), exact: true });
  if (query) patchState(client, query, (state) => patchProgress(state, next));
}

export function withProgressPatches(
  state: WorkspaceState,
  chatId: string | null,
  requestStarted?: number,
  useCursor = true,
): WorkspaceState {
  if (!chatId) return state;
  const patch = patches.get(chatId);
  if (!patch) return state;
  const readCursor = useCursor ? readAt(state) : null;
  if (patch.cursor !== null && readCursor !== null) {
    return readCursor >= patch.cursor ? state : { ...state, progress: patch.progress };
  }
  if (requestStarted !== undefined && patch.at < requestStarted) return state;
  return { ...state, progress: patch.progress };
}

export function resetProgressPatches() {
  patches.clear();
}
