import { replaceEqualDeep, type QueryClient } from '@tanstack/react-query';
import type { WorkspaceState } from '@/data';
import {
  WORKSPACE_ACCOUNT_FIELDS,
  WORKSPACE_CHAT_ATTENTION_FIELDS,
} from '../../../contracts/generated/client.generated.mjs';
import { isRestored } from './state-cache';

export function accountBaseRecord(
  client: QueryClient,
): { at: number; data: WorkspaceState } | undefined {
  let latest: { at: number; data: WorkspaceState } | undefined;
  for (const query of client.getQueryCache().findAll({ queryKey: ['state'] })) {
    const chatId = query.queryKey[1];
    if (query.state.status !== 'success' || query.state.isInvalidated) continue;
    if (chatId !== null && typeof chatId !== 'string') continue;
    if (isRestored(chatId)) continue;
    const data = query.state.data as WorkspaceState | undefined;
    if (data?.attention?.context && (!latest || query.state.dataUpdatedAt > latest.at))
      latest = { at: query.state.dataUpdatedAt, data };
  }
  return latest;
}

export function accountBase(client: QueryClient): WorkspaceState | undefined {
  return accountBaseRecord(client)?.data;
}

export function withAccount(chat: WorkspaceState, base: WorkspaceState): WorkspaceState | null {
  if (!chat.attention || chat.attention.context !== base.attention?.context) return null;
  const merged: WorkspaceState = { ...chat };
  for (const field of WORKSPACE_ACCOUNT_FIELDS)
    if (field in base) merged[field] = base[field];
    else delete merged[field];
  merged.attention = { ...base.attention };
  for (const field of WORKSPACE_CHAT_ATTENTION_FIELDS)
    merged.attention[field] = chat.attention[field];
  return replaceEqualDeep(chat, merged);
}
