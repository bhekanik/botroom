import { parseAttachmentReceipt } from '../../../contracts/generated/client.generated.mjs';
import { unreachable, v1Failure } from './api';
import type { FileRequest } from './composer-files';

export const fileRequest: FileRequest = async (path, init) => {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw unreachable();
  }
  if (!response.ok) {
    const failure: unknown = await response.json().catch(() => undefined);
    throw v1Failure(response.status, failure);
  }
  const value: unknown = await response.json().catch(() => undefined);
  const data = value && typeof value === 'object' && 'data' in value ? value.data : undefined;
  const receipt = parseAttachmentReceipt(data);
  const url = new URL(path, 'https://botroom.invalid');
  const route = /^\/api\/v1\/chats\/([^/]+)\/attachments(?:\/([^/]+)\/delete)?$/.exec(url.pathname);
  const attachmentId = route?.[2]
    ? decodeURIComponent(route[2])
    : url.searchParams.get('operationId');
  if (
    !route ||
    receipt.chatId !== decodeURIComponent(route[1]!) ||
    receipt.attachmentId !== attachmentId
  )
    throw new Error('Could not confirm this file. Try again before sending.');
  return receipt;
};
