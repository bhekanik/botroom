import { postV1 } from '@/data/api';
import {
  parseConversationRequestDismissed,
  parseDeskReceipt,
} from '../../../contracts/generated/client.generated.mjs';
import type {
  ConversationRequestDismissedEnvelope,
  DeskEnvelope,
} from '../../../contracts/generated/api-types.generated.ts';

const part = encodeURIComponent;

export async function deskOpen(botId: string): Promise<DeskEnvelope['data']> {
  const receipt = parseDeskReceipt(await postV1('/api/v1/desks', { botId }));
  if (receipt.botId !== botId) throw new Error('Could not open this conversation. Try again.');
  return receipt;
}

export async function dismissConversationRequest(
  chatId: string,
  requestId: string,
): Promise<ConversationRequestDismissedEnvelope['data']> {
  return parseConversationRequestDismissed(
    await postV1(
      `/api/v1/chats/${part(chatId)}/conversation-requests/${part(requestId)}/dismiss`,
      {},
    ),
  );
}

export const transcriptPath = (chatId: string, query: Record<string, string>) => {
  const params = new URLSearchParams(query).toString();
  return `/api/v1/chats/${part(chatId)}/transcript${params ? `?${params}` : ''}`;
};

export const attachmentUploadPath = (chatId: string, attachmentId: string, name: string) =>
  `/api/v1/chats/${part(chatId)}/attachments?operationId=${part(attachmentId)}&name=${part(name)}`;
export const attachmentDeletePath = (chatId: string, attachmentId: string) =>
  `/api/v1/chats/${part(chatId)}/attachments/${part(attachmentId)}/delete`;

export const resourcePath = (kind: 'attachment' | 'artifact', id: string) =>
  `/api/v1/resources/${part(`${kind}:${id}`)}/content`;
