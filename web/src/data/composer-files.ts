import { parseAttachmentReceipt } from '../../../contracts/generated/client.generated.mjs';
import { ApiError, unexplained, unreachable, v1Failure } from './api';
import { assertFileLimits, defaultFileName, resolveMime } from './composer-file-limits';
import type {
  MessageQuote,
  MessageTarget,
} from '../../../contracts/generated/api-types.generated.ts';

export type FileStatus = 'uploading' | 'ready' | 'linked' | 'error' | string;
export type DraftFile = {
  id: string;
  name: string;
  mime: string;
  status: FileStatus;
  problem?: string;
  truncated?: boolean;
  file?: Blob & { name?: string; type: string };
  controller?: AbortController;
};
type Pending = {
  signature: string;
  requestId: string;
  revision: number;
  text: string;
  attachmentIds: string[];
  replyTo?: MessageTarget;
} | null;
type Draft = {
  files: DraftFile[];
  text: string;
  revision?: number;
  pending: Pending;
  replyTo?: MessageQuote;
};
export type FileScope = { chatId: string; botId: string; context: string };
export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};
import { attachmentDeletePath, attachmentUploadPath } from './conversation-api';

export type FileRequest = (
  path: string,
  init: { method: 'POST'; headers?: Record<string, string>; body?: Blob; signal?: AbortSignal },
) => Promise<{ status?: FileStatus; truncated?: boolean }>;
export type MessageInput = {
  chatId: string;
  content: string;
  attachmentIds: string[];
  requestId: string;
  replyTo?: MessageTarget;
};
export type SendFate = 'landed' | 'not_landed' | 'unknown';
type RecoveredSend = { fate: SendFate; text: string; cleared: boolean };
export type SendRecovery = 'checking' | Exclude<SendFate, 'landed'>;

const SENDABLE_FILE_STATUSES: readonly string[] = ['ready', 'linked'];
export type UploadEvent =
  | { type: 'start' }
  | { type: 'missingFile' }
  | { type: 'settled'; status?: FileStatus; truncated?: boolean }
  | { type: 'failed'; message: string; aborted: boolean }
  | { type: 'interrupted' };
type UploadFields = Pick<DraftFile, 'status' | 'problem' | 'truncated'>;
export type UploadOutcome =
  | { disposition: 'applied'; patch: Partial<UploadFields> }
  | { disposition: 'ignored'; reason: 'not_uploading' };
export function reduceUpload(item: UploadFields, event: UploadEvent): UploadOutcome {
  switch (event.type) {
    case 'start':
      return { disposition: 'applied', patch: { status: 'uploading', problem: '' } };
    case 'missingFile':
      return {
        disposition: 'applied',
        patch: { status: 'error', problem: 'Choose the file again to retry after reload.' },
      };
    case 'settled':
      return {
        disposition: 'applied',
        patch: { status: event.status ?? 'error', truncated: !!event.truncated },
      };
    case 'failed':
      return {
        disposition: 'applied',
        patch: { status: 'error', problem: event.aborted ? 'Upload cancelled.' : event.message },
      };
    case 'interrupted':
      return item.status === 'uploading'
        ? {
            disposition: 'applied',
            patch: {
              status: 'error',
              problem: 'Upload interrupted. Choose this file again after reload.',
            },
          }
        : { disposition: 'ignored', reason: 'not_uploading' };
  }
}

export type SendReceiptState = 'unsettled' | SendRecovery;
export type SendReceiptEvent =
  | { type: 'restore' }
  | { type: 'attempt' }
  | { type: 'check' }
  | { type: 'found'; fate: SendFate };
export type SendReceiptOutcome =
  | { disposition: 'applied'; state: SendReceiptState | null }
  | {
      disposition: 'ignored';
      reason: 'not_checking' | 'already_known';
      state: SendReceiptState | null;
    };
export function reduceSendReceipt(
  state: SendReceiptState | null,
  event: SendReceiptEvent,
): SendReceiptOutcome {
  if (event.type === 'attempt') return { disposition: 'applied', state: null };
  if (event.type === 'check') return { disposition: 'applied', state: 'checking' };
  if (event.type === 'restore')
    return state === null
      ? { disposition: 'applied', state: 'unsettled' }
      : { disposition: 'ignored', reason: 'already_known', state };
  if (state !== 'checking') return { disposition: 'ignored', reason: 'not_checking', state };
  return { disposition: 'applied', state: event.fate === 'landed' ? null : event.fate };
}

export const MAX_FILES = 4;
export const STORAGE_KEY = 'botroom-private-drafts';
export const ACCEPT = '*/*';

export class ComposerFiles {
  context: string | null = null;
  private drafts = new Map<string, Draft>();
  private receipts = new Map<string, { state: SendReceiptState }>();
  private checks = new Map<string, Promise<RecoveredSend | null>>();
  private uploadTail: Promise<void> | null = null;
  private readonly storage: StorageLike;
  readonly request: FileRequest;
  private readonly changed: () => void;
  private readonly uuid: () => string;

  constructor({
    storage,
    request,
    changed,
    uuid = () => crypto.randomUUID(),
  }: {
    storage: StorageLike;
    request: FileRequest;
    changed: () => void;
    uuid?: () => string;
  }) {
    this.storage = storage;
    this.request = request;
    this.changed = changed;
    this.uuid = uuid;
  }

  session(context: string | null): boolean {
    if (!context || context === this.context) return false;
    for (const draft of this.drafts.values())
      for (const item of draft.files) item.controller?.abort();
    this.context = context;
    this.drafts.clear();
    this.receipts.clear();
    this.checks.clear();
    try {
      const saved = JSON.parse(this.storage.getItem(STORAGE_KEY) || '{}') as {
        context?: string;
        drafts?: Record<string, Draft>;
      };
      if (saved.context === context) {
        for (const [key, value] of Object.entries(saved.drafts || {})) {
          const pending =
            value.pending &&
            typeof value.pending.text === 'string' &&
            Array.isArray(value.pending.attachmentIds)
              ? value.pending
              : null;
          if (pending) this.receipt(key, { type: 'restore' });
          this.drafts.set(key, {
            ...value,
            pending,
            files: (value.files || []).map((file) => {
              const interrupted = reduceUpload(file, { type: 'interrupted' });
              return interrupted.disposition === 'applied'
                ? { ...file, ...interrupted.patch }
                : file;
            }),
          });
        }
      }
    } catch {}
    return true;
  }

  private receipt(
    chatId: string,
    event: SendReceiptEvent,
  ): { state: SendReceiptState } | undefined {
    const outcome = reduceSendReceipt(this.receipts.get(chatId)?.state ?? null, event);
    if (outcome.disposition === 'applied') {
      if (outcome.state) this.receipts.set(chatId, { state: outcome.state });
      else this.receipts.delete(chatId);
    }
    return this.receipts.get(chatId);
  }

  draft(chatId: string): Draft {
    let draft = this.drafts.get(chatId);
    if (!draft) {
      draft = { files: [], text: '', pending: null };
      this.drafts.set(chatId, draft);
    }
    return draft;
  }

  files(chatId: string | null): readonly DraftFile[] {
    return chatId ? (this.drafts.get(chatId)?.files ?? []) : [];
  }

  private save() {
    const drafts: Record<string, unknown> = {};
    for (const [key, draft] of this.drafts) {
      drafts[key] = {
        text: draft.text,
        revision: draft.revision || 0,
        pending: draft.pending,
        replyTo: draft.replyTo,
        files: draft.files.map(({ id, name, mime, status, problem, truncated }) => ({
          id,
          name,
          mime,
          status,
          problem,
          truncated,
        })),
      };
    }
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify({ context: this.context, drafts }));
    } catch {}
    this.changed();
  }

  text(chatId: string, value: string) {
    const draft = this.draft(chatId);
    draft.text = value;
    draft.revision = (draft.revision || 0) + 1;
    this.save();
  }

  quote(chatId: string, value: MessageQuote | null) {
    const draft = this.draft(chatId);
    draft.replyTo = value ?? undefined;
    draft.revision = (draft.revision || 0) + 1;
    this.save();
  }

  async add(scope: FileScope, files: (Blob & { name?: string; type: string })[]) {
    if (scope.context !== this.context) throw new Error('Account session changed.');
    const draft = this.draft(scope.chatId);
    if (draft.files.length + files.length > MAX_FILES)
      throw new Error('At most four files per message.');
    const prepared = files.map((file) => {
      const mime = resolveMime(file);
      assertFileLimits(file, mime);
      return {
        id: this.uuid(),
        name: file.name || defaultFileName(mime),
        mime,
        status: 'uploading' as FileStatus,
        file,
      };
    });
    draft.files.push(...prepared);
    this.save();
    await Promise.all(prepared.map((item) => this.enqueueUpload(scope, item)));
  }

  private enqueueUpload(scope: FileScope, item: DraftFile): Promise<void> {
    const prev = this.uploadTail;
    const run = prev ? prev.then(() => this.runUpload(scope, item)) : this.runUpload(scope, item);
    const settled = run
      .catch(() => {})
      .finally(() => {
        if (this.uploadTail === settled) this.uploadTail = null;
      });
    this.uploadTail = settled;
    return run;
  }

  async upload(scope: FileScope, item: DraftFile) {
    if (scope.context !== this.context || !this.draft(scope.chatId).files.includes(item)) return;
    if (!item.file) {
      this.apply(item, { type: 'missingFile' });
      this.save();
      return;
    }
    this.apply(item, { type: 'start' });
    this.save();
    await this.enqueueUpload(scope, item);
  }

  private async runUpload(scope: FileScope, item: DraftFile) {
    if (scope.context !== this.context || !this.draft(scope.chatId).files.includes(item)) return;
    if (!item.file) {
      this.apply(item, { type: 'missingFile' });
      this.save();
      return;
    }
    item.controller = new AbortController();
    this.apply(item, { type: 'start' });
    this.save();
    try {
      const result = await this.request(attachmentUploadPath(scope.chatId, item.id, item.name), {
        method: 'POST',
        headers: { 'content-type': item.mime },
        body: item.file,
        signal: item.controller.signal,
      });
      if (scope.context !== this.context || !this.draft(scope.chatId).files.includes(item)) return;
      this.apply(item, { type: 'settled', status: result.status, truncated: result.truncated });
    } catch (error) {
      if (scope.context === this.context && this.draft(scope.chatId).files.includes(item)) {
        this.apply(item, {
          type: 'failed',
          aborted: (error as Error).name === 'AbortError',
          message:
            error instanceof ApiError &&
            (error.network || error.status === 429 || unexplained(error))
              ? 'Didn’t upload.'
              : (error as Error).message,
        });
      }
    } finally {
      if (scope.context === this.context) this.save();
    }
  }

  private apply(item: DraftFile, event: UploadEvent) {
    const outcome = reduceUpload(item, event);
    if (outcome.disposition === 'applied') Object.assign(item, outcome.patch);
  }

  async remove(scope: FileScope, item: DraftFile) {
    item.controller?.abort();
    await this.request(attachmentDeletePath(scope.chatId, item.id), { method: 'POST' });
    if (scope.context !== this.context) return;
    const draft = this.draft(scope.chatId);
    draft.files = draft.files.filter((file) => file !== item);
    this.save();
  }

  prepare(scope: FileScope, text: string): MessageInput {
    if (scope.context !== this.context) throw new Error('Account session changed.');
    const draft = this.draft(scope.chatId);
    if (draft.files.some((file) => !SENDABLE_FILE_STATUSES.includes(file.status)))
      throw new Error('Wait for processing, retry or remove failed attachments.');
    const attachmentIds = draft.files.map((file) => file.id);
    const replyTo = draft.replyTo?.target;
    const signature = JSON.stringify([
      text,
      attachmentIds,
      ...(replyTo ? [replyTo.entryId, replyTo.messageIndex] : []),
    ]);
    if (draft.pending?.signature !== signature)
      draft.pending = {
        signature,
        requestId: this.uuid(),
        revision: draft.revision || 0,
        text,
        attachmentIds,
        ...(replyTo ? { replyTo } : {}),
      };
    this.receipt(scope.chatId, { type: 'attempt' });
    draft.text = text;
    this.save();
    return {
      chatId: scope.chatId,
      content: text,
      attachmentIds,
      requestId: draft.pending.requestId,
      ...(replyTo ? { replyTo } : {}),
    };
  }

  sent(scope: FileScope, input: MessageInput) {
    if (scope.context !== this.context) return;
    const draft = this.draft(scope.chatId);
    const sent = new Set(input.attachmentIds);
    draft.files = draft.files.filter((file) => !sent.has(file.id));
    if (draft.pending?.requestId === input.requestId) {
      if (draft.text === input.content && (draft.revision || 0) === draft.pending.revision) {
        draft.text = '';
        draft.replyTo = undefined;
      }
      draft.pending = null;
    }
    this.save();
  }

  unsettledSend(chatId: string): boolean {
    return this.receipts.get(chatId)?.state === 'unsettled';
  }
  recovery(chatId: string | null): SendRecovery | null {
    const state = chatId ? this.receipts.get(chatId)?.state : undefined;
    return state && state !== 'unsettled' ? state : null;
  }

  recover(
    scope: FileScope,
    check: (operationId: string) => Promise<SendFate>,
  ): Promise<RecoveredSend | null> {
    const operation = this.draft(scope.chatId).pending?.requestId;
    if (!operation || scope.context !== this.context) return this.checkSend(scope, check);
    const running = this.checks.get(operation);
    if (running) return running;
    const next = this.checkSend(scope, check).finally(() => this.checks.delete(operation));
    this.checks.set(operation, next);
    return next;
  }

  private async checkSend(
    scope: FileScope,
    check: (operationId: string) => Promise<SendFate>,
  ): Promise<RecoveredSend | null> {
    if (scope.context !== this.context) return null;
    const draft = this.draft(scope.chatId);
    const pending = draft.pending;
    if (!pending) {
      this.receipt(scope.chatId, { type: 'attempt' });
      this.changed();
      return null;
    }
    const token = this.receipt(scope.chatId, { type: 'check' });
    this.changed();
    const fate = await check(pending.requestId);
    if (
      scope.context !== this.context ||
      this.receipts.get(scope.chatId) !== token ||
      this.draft(scope.chatId).pending?.requestId !== pending.requestId
    )
      return null;
    this.receipt(scope.chatId, { type: 'found', fate });
    if (fate !== 'landed') {
      this.changed();
      return { fate, text: pending.text, cleared: false };
    }
    const cleared = draft.text === pending.text && (draft.revision || 0) === pending.revision;
    this.sent(scope, {
      chatId: scope.chatId,
      content: pending.text,
      attachmentIds: pending.attachmentIds,
      requestId: pending.requestId,
      ...(pending.replyTo ? { replyTo: pending.replyTo } : {}),
    });
    return { fate, text: pending.text, cleared };
  }
}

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
