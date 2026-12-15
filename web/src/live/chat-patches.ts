import type { QueryClient } from '@tanstack/react-query';
import {
  ChatSchema,
  type parseChatStatus,
} from '../../../contracts/generated/client.generated.mjs';
import type { WorkspaceState } from '@/data';

export type ChatStatus = NonNullable<ReturnType<typeof parseChatStatus>>;
type Patch = { status: ChatStatus; cursor: number; at: number };

const KEEP_MS = 120_000;
const patches = new Map<string, Patch>();

const readAt = (state: WorkspaceState): number | null => {
  const cursor = state.activityCursor;
  return typeof cursor === 'string' && /^\d{1,16}$/.test(cursor) ? Number(cursor) : null;
};

function patchChat(
  state: WorkspaceState,
  status: ChatStatus,
  cursor: number,
): WorkspaceState | null {
  const readCursor = readAt(state);
  if (readCursor === null) return null;
  if (readCursor >= cursor) return state;
  const index = state.chats.findIndex((row) => row.id === status.id);
  if (index < 0) return null;
  const merged = ChatSchema.safeParse({ ...state.chats[index], ...status });
  if (!merged.success) return null;
  const chats = state.chats.slice();
  chats[index] = merged.data;
  return { ...state, chats };
}

export function applyChatPatch(
  client: QueryClient,
  status: ChatStatus,
  cursor: number,
  at = Date.now(),
): boolean {
  for (const [id, patch] of patches) if (at - patch.at > KEEP_MS) patches.delete(id);
  const known = patches.get(status.id);
  if (!known || known.cursor < cursor) patches.set(status.id, { status, cursor, at });
  let exact = true;
  for (const query of client.getQueryCache().findAll({ queryKey: ['state'] })) {
    const state = client.getQueryData<WorkspaceState>(query.queryKey);
    if (!state || query.state.isInvalidated) continue;
    const next = patchChat(state, status, cursor);
    if (next === null) exact = false;
    else if (next !== state) client.setQueryData(query.queryKey, next);
  }
  return exact;
}

export function withChatPatches(state: WorkspaceState): WorkspaceState {
  let next = state;
  for (const patch of patches.values()) next = patchChat(next, patch.status, patch.cursor) ?? next;
  return next;
}

export function resetChatPatches() {
  patches.clear();
}
