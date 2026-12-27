import type { QueryClient } from '@tanstack/react-query';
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
  const merged: Record<string, unknown> = { ...chat };
  const account = base as Record<string, unknown>;
  for (const field of WORKSPACE_ACCOUNT_FIELDS)
    if (field in account) merged[field] = account[field];
    else delete merged[field];
  const attention: Record<string, unknown> = { ...base.attention };
  for (const field of WORKSPACE_CHAT_ATTENTION_FIELDS)
    attention[field] = (chat.attention as Record<string, unknown>)[field];
  merged.attention = attention;
  return merged as WorkspaceState;
}
