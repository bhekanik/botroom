import type { RunRow, Store } from '../../store/index.ts';

export type RequestEndBlocker =
  | 'run_not_settled'
  | 'not_owner'
  | 'not_a_request'
  | 'open_continuation'
  | 'input_pending';
export type RequestEndFacts = {
  runStatus: string | undefined;
  origin: () => unknown;
  isRequestChat: () => boolean;
  openContinuation: () => boolean;
  pendingInput: () => boolean;
};
type EndedRun = Pick<RunRow, 'id' | 'rootRunId' | 'requestId'>;
export type RequestEndDeps = {
  store: Pick<Store, 'db' | 'chat' | 'thread'>;
  push: {
    finished(end: {
      chatId: string;
      rootRunId: string;
      account: string;
      target: string | null;
      body?: string;
      entryId?: string | null;
      imageUrl?: string | null;
    }): unknown;
  };
  requesters: { root(rootRunId: string): string };
  origin: (runId: string) => unknown;
  pending: () => Array<{ chatId?: unknown; kind?: unknown }>;
  openContinuations: (rootRunId: string, chatId: string) => unknown;
  resultOwed?: (chatId: string, rootRunId: string) => Promise<boolean> | boolean;
  describeResult?: (
    chatId: string,
    rootRunId: string,
  ) =>
    | Promise<{ body?: string; entryId?: string; imageUrl?: string }>
    | { body?: string; entryId?: string; imageUrl?: string };
  askForResult?: (chatId: string, run: EndedRun) => unknown;
};

export const RESULT_SUFFIX = '-result';

export function requestEndBlocker({
  runStatus,
  origin,
  isRequestChat,
  openContinuation,
  pendingInput,
}: RequestEndFacts): RequestEndBlocker | null {
  if (!['completed', 'failed'].includes(runStatus as string)) return 'run_not_settled';
  if (origin() !== 'owner') return 'not_owner';
  if (!isRequestChat()) return 'not_a_request';
  if (openContinuation()) return 'open_continuation';
  return pendingInput() ? 'input_pending' : null;
}

export class RequestEnd {
  declare store: RequestEndDeps['store'];
  declare push: RequestEndDeps['push'];
  declare requesters: RequestEndDeps['requesters'];
  declare origin: RequestEndDeps['origin'];
  declare pending: RequestEndDeps['pending'];
  declare openContinuations: RequestEndDeps['openContinuations'];
  declare resultOwed: NonNullable<RequestEndDeps['resultOwed']>;
  declare describeResult: NonNullable<RequestEndDeps['describeResult']>;
  declare askForResult: NonNullable<RequestEndDeps['askForResult']>;
  constructor({
    store,
    push,
    requesters,
    origin,
    pending,
    openContinuations,
    resultOwed = async () => false,
    describeResult = async () => ({}),
    askForResult = () => {},
  }: RequestEndDeps) {
    Object.assign(this, {
      store,
      push,
      requesters,
      origin,
      pending,
      openContinuations,
      resultOwed,
      describeResult,
      askForResult,
    });
  }

  async ended(
    chatId: string,
    run: EndedRun,
    { resultRecorded = false }: { resultRecorded?: boolean } = {},
  ) {
    try {
      const status = (
        this.store.db.prepare('SELECT status FROM runs WHERE id=?').get(run.id) as
          | Pick<RunRow, 'status'>
          | undefined
      )?.status;
      const blocker = requestEndBlocker({
        runStatus: status,
        origin: () => this.origin(run.rootRunId),
        isRequestChat: () =>
          !this.store.chat(chatId).parentId && this.store.thread(chatId)?.kind !== 'helper',
        openContinuation: () => !!this.openContinuations(run.rootRunId, chatId),
        pendingInput: () =>
          this.pending().some((item) => item.chatId === chatId && item.kind === 'input'),
      });
      if (blocker) return false;
      if (
        !resultRecorded &&
        !String(run.requestId).endsWith(RESULT_SUFFIX) &&
        (await this.resultOwed(chatId, run.rootRunId))
      ) {
        await this.askForResult(chatId, run);
        return false;
      }
      const target = status === 'failed' ? 'work-status' : null;
      const described =
        status === 'failed'
          ? { body: 'That request did not finish.' }
          : await this.describeResult(chatId, run.rootRunId);
      return await this.push.finished({
        chatId,
        rootRunId: run.rootRunId,
        account: this.requesters.root(run.rootRunId),
        target,
        ...(described.body ? { body: described.body } : {}),
        ...(described.entryId ? { entryId: described.entryId } : {}),
        ...(described.imageUrl ? { imageUrl: described.imageUrl } : {}),
      });
    } catch {
      return false;
    }
  }
}
