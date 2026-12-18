import {
  DeskOpen,
  DeskReceipt,
  AttachmentReceipt,
  ConversationRequestDismissed,
  ResourceId,
  TranscriptPage,
  TranscriptView,
  DESK_MAX_UPLOAD_BYTES,
} from '../../contracts/index.ts';
import { OperationId } from '../../contracts/index.ts';
import { RunDetails } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import { defaultViewEntries, messageTargets } from '../conversation/index.ts';

type Access = 'read' | 'send';
export type StoredAttachment = {
  id: string;
  chatId: string;
  name: string;
  mime: string;
  bytes: number;
  status: string;
  expires: number;
};
export type ResourceBytes = { bytes: Uint8Array; mime: string; name: string };

export type ConversationDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  assertChat: (principal: Principal, chatId: unknown, action: Access) => void;
  openDesk: (principal: Principal, botId: string) => Promise<{ id: string; botId: string }>;
  readTranscript: (chatId: string, params: URLSearchParams) => Promise<unknown>;
  uploadAttachment: (input: {
    chatId: string;
    attachmentId: string;
    accountId: string;
    name: string;
    mime: string;
    bytes: Buffer;
  }) => Promise<StoredAttachment & Record<string, unknown>>;
  deleteAttachment: (
    chatId: string,
    attachmentId: string,
  ) => Promise<StoredAttachment & Record<string, unknown>>;
  dismissConversationRequest?: (
    chatId: string,
    account: string,
    requestId: string,
  ) => { id: string; status: string; dismissed: boolean };
  resourceChat: (kind: 'attachment' | 'artifact', id: string) => string | null;
  readResource: (
    kind: 'attachment' | 'artifact',
    id: string,
    chatId: string,
    account: string,
  ) => Promise<ResourceBytes>;
  runChat: (runId: string) => string | null;
  runDetails: (runId: string, account: string) => Promise<unknown>;
};

export class ConversationRefusal extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const CURSORS = ['before', 'after', 'around', 'entry', 'journal'] as const;
const failure = (error: unknown): never => {
  if (error instanceof ApplicationFailure) throw error;
  const status = (error as { status?: number })?.status;
  const message =
    error instanceof Error && error.message ? error.message : 'Botroom could not do that.';
  if (status === 409) throw new ApplicationFailure('stale_cursor', message);
  if (status === 404) throw new ApplicationFailure('not_found', message);
  if (error instanceof ConversationRefusal || status === 400)
    throw new ApplicationFailure('invalid_input', message);
  if (error instanceof Error && error.name === 'Error' && !('code' in error))
    throw new ApplicationFailure('invalid_input', message);
  throw error;
};

const receiptOf = ({ id, ...rest }: StoredAttachment & Record<string, unknown>) =>
  AttachmentReceipt.parse({ ...rest, attachmentId: id, resourceId: `attachment:${id}` });

export function createConversationApplication(deps: ConversationDependencies) {
  async function openDesk(principal: Principal, input: unknown) {
    const parsed = DeskOpen.safeParse(input);
    if (!parsed.success)
      throw new ApplicationFailure(
        'invalid_input',
        'Send {botId} and, if you keep one, an operationId.',
      );
    await deps.assertPrincipal(principal);
    let desk: { id: string; botId: string };
    try {
      desk = await deps.openDesk(principal, parsed.data.botId);
    } catch (error) {
      return failure(error);
    }
    await deps.assertPrincipal(principal);
    return DeskReceipt.parse({ chatId: desk.id, botId: desk.botId });
  }

  async function readTranscript(
    principal: Principal,
    chatId: string,
    query: Record<string, string>,
  ) {
    const view = TranscriptView.safeParse(query.view ?? 'all');
    if (!view.success) throw new ApplicationFailure('invalid_input', 'view is default or all.');
    const cursors = CURSORS.filter((key) => key in query);
    if (cursors.length > 1)
      throw new ApplicationFailure(
        'invalid_input',
        'Use one of before, after, around, entry or journal.',
      );
    await deps.assertPrincipal(principal);
    deps.assertChat(principal, chatId, 'read');
    const params = new URLSearchParams({ chat: chatId });
    for (const key of [...CURSORS, 'limit'] as const)
      if (key in query) params.set(key, query[key]!);
    if (params.has('journal') && params.size !== 2)
      throw new ApplicationFailure('invalid_input', 'Use journal with nothing else.');
    let page: unknown;
    try {
      page = await deps.readTranscript(chatId, params);
    } catch (error) {
      return failure(error);
    }
    await deps.assertPrincipal(principal);
    deps.assertChat(principal, chatId, 'read');
    const parsed = TranscriptPage.parse(page);
    const entries = messageTargets(parsed.entries);
    return { ...parsed, entries: view.data === 'default' ? defaultViewEntries(entries) : entries };
  }

  async function uploadAttachment(
    principal: Principal,
    chatId: string,
    input: { operationId: unknown; name: unknown; mime: unknown; bytes: Buffer },
  ) {
    const attachmentId = OperationId.safeParse(input.operationId);
    if (!attachmentId.success)
      throw new ApplicationFailure(
        'invalid_input',
        'Send an operationId (a UUID) to name this upload.',
      );
    if (typeof input.name !== 'string' || !input.name.trim())
      throw new ApplicationFailure('invalid_input', 'Send the file name as ?name=.');
    if (
      typeof input.mime !== 'string' ||
      !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(input.mime)
    )
      throw new ApplicationFailure('invalid_input', 'Send a valid file content type.');
    if (input.bytes.length === 0)
      throw new ApplicationFailure('invalid_input', 'The file is empty.');
    if (input.bytes.length > DESK_MAX_UPLOAD_BYTES)
      throw new ApplicationFailure('invalid_input', 'Attachment exceeds its byte limit.');
    await deps.assertPrincipal(principal);
    deps.assertChat(principal, chatId, 'send');
    try {
      return receiptOf(
        await deps.uploadAttachment({
          chatId,
          attachmentId: attachmentId.data,
          accountId: principal.accountId,
          name: input.name,
          mime: input.mime,
          bytes: input.bytes,
        }),
      );
    } catch (error) {
      return failure(error);
    }
  }

  async function deleteAttachment(principal: Principal, chatId: string, attachmentId: string) {
    const id = OperationId.safeParse(attachmentId);
    if (!id.success) throw new ApplicationFailure('invalid_input', 'Use a valid attachment id.');
    await deps.assertPrincipal(principal);
    deps.assertChat(principal, chatId, 'send');
    return receiptOf(await deps.deleteAttachment(chatId, id.data).catch(failure));
  }

  async function dismissConversationRequest(
    principal: Principal,
    chatId: string,
    requestId: string,
  ) {
    const id = requestId.trim();
    if (!id || id.length > 200)
      throw new ApplicationFailure('invalid_input', 'Use a valid request id.');
    if (!deps.dismissConversationRequest)
      throw new ApplicationFailure('unavailable', 'Request dismissal is unavailable.');
    await deps.assertPrincipal(principal);
    deps.assertChat(principal, chatId, 'send');
    try {
      return ConversationRequestDismissed.parse(
        deps.dismissConversationRequest(chatId, principal.account, id),
      );
    } catch (error) {
      return failure(error);
    }
  }

  async function readResource(principal: Principal, resourceId: string): Promise<ResourceBytes> {
    const parsed = ResourceId.safeParse(resourceId);
    const missing = () => new ApplicationFailure('not_found', 'Resource not found.');
    if (!parsed.success) throw missing();
    const [kind, id] = parsed.data.split(':') as ['attachment' | 'artifact', string];
    const concealed = async <T>(step: () => T | Promise<T>) => {
      try {
        return await step();
      } catch {
        throw missing();
      }
    };
    await deps.assertPrincipal(principal);
    const chatId = deps.resourceChat(kind, id);
    if (!chatId) throw missing();
    await concealed(() => deps.assertChat(principal, chatId, 'read'));
    const resource = await concealed(() => deps.readResource(kind, id, chatId, principal.account));
    await deps.assertPrincipal(principal);
    await concealed(() => deps.assertChat(principal, chatId, 'read'));
    return resource;
  }

  async function readRunDetails(principal: Principal, runId: string) {
    const missing = () => new ApplicationFailure('not_found', 'Run not found.');
    const concealed = (chatId: string) => {
      try {
        deps.assertChat(principal, chatId, 'read');
      } catch {
        throw missing();
      }
    };
    await deps.assertPrincipal(principal);
    const chatId = deps.runChat(runId);
    if (!chatId) throw missing();
    concealed(chatId);
    let details: unknown;
    try {
      details = await deps.runDetails(runId, principal.account);
    } catch (error) {
      return failure(error);
    }
    await deps.assertPrincipal(principal);
    concealed(chatId);
    return RunDetails.parse(details);
  }

  return {
    openDesk,
    readTranscript,
    uploadAttachment,
    deleteAttachment,
    dismissConversationRequest,
    readResource,
    readRunDetails,
  };
}
export type ConversationApplication = ReturnType<typeof createConversationApplication>;
