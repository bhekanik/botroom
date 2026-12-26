import { useEffect, useRef } from 'react';
import {
  ApiError,
  groupActions,
  isNetworkFailure,
  mentioned,
  newRequestId,
  sendFailure,
  type Group,
} from '@/data';
import { composerBridge } from '@/voice';
import { boxText, reduceGroupDraft, type SavedGroupDraft } from './group-draft-recovery';
import type { GroupSendEvent } from './SentInGroup';
import type { GroupDraftState } from './use-group-draft';
import { useLatest } from './use-latest';

type GroupPost = NonNullable<SavedGroupDraft['pending']>;
type Begun = { draft: SavedGroupDraft; post: GroupPost };

const refusedByServer = (error: unknown) =>
  error instanceof ApiError &&
  !error.network &&
  (error.status ?? 0) >= 400 &&
  (error.status ?? 0) < 500;

function groupSendProblem(error: unknown): string {
  if (isNetworkFailure(error))
    return 'Can’t reach Botroom. Your message is still here. Send it again when you’re back.';
  return sendFailure(error).text;
}

function beginPost(draft: SavedGroupDraft, mentions: string[]): Begun | null {
  const begun = reduceGroupDraft(draft, { type: 'begin', operationId: newRequestId(), mentions });
  if (begun.disposition === 'refused') return null;
  const post = begun.disposition === 'replayed' ? begun.post : begun.draft.pending!;
  return { draft: begun.draft, post };
}

export function useGroupSend({
  group,
  bots,
  draft,
  disabled,
  dictating,
  show,
  onSend,
  onSent,
}: {
  group: Group;
  bots: { id: string; name: string }[];
  draft: GroupDraftState;
  disabled: string | undefined;
  dictating: boolean;
  show: (value: string) => void;
  onSend: ((event: GroupSendEvent) => void) | undefined;
  onSent: () => void;
}) {
  const sendingNow = useRef(false);
  const unsendable = (content: string, typed: boolean) =>
    !content ||
    sendingNow.current ||
    !!disabled ||
    draft.blocked ||
    (typed ? dictating : !!draft.pending);

  const deliver = async ({ draft: begun, post }: Begun, spoken: boolean) => {
    const { operationId } = post;
    onSend?.({ type: 'sending', operationId, text: post.content });
    if (!spoken) {
      draft.setInFlight(true);
      show(draft.typedNext.current);
    }
    const result = await groupActions.send(
      group.id,
      post.content,
      post.addressed ?? [],
      operationId,
      post.replyTo,
    );
    onSend?.({ type: 'accepted', operationId, itemId: `m${result.id}` });
    const left = draft.settle(begun, result.addressed, spoken ? draft.text : null);
    if (!spoken) show(left);
    onSent();
  };

  const fail = (error: unknown, operationId: string | null, unsent: string | null) => {
    if (operationId) {
      onSend?.({ type: 'failed', operationId });
      if (unsent !== null) show(boxText({ text: unsent, next: draft.typedNext.current }));
    }
    draft.setRefused(refusedByServer(error));
    draft.setProblem(groupSendProblem(error));
  };

  const send = async (words?: string): Promise<boolean> => {
    const spoken = words !== undefined;
    const said = words ?? draft.text;
    const content = said.trim();
    if (unsendable(content, !spoken)) return false;
    sendingNow.current = true;
    draft.setSending(true);
    draft.setProblem('');
    let operationId: string | null = null;
    try {
      const begun = beginPost({ ...draft.heldWithNext, text: said }, mentioned(content, bots));
      if (!begun) return false;
      draft.hold(begun.draft, begun.post);
      operationId = begun.post.operationId;
      await deliver(begun, spoken);
      return true;
    } catch (error) {
      fail(error, operationId, spoken ? null : said);
      return false;
    } finally {
      sendingNow.current = false;
      draft.setSending(false);
      draft.setInFlight(false);
    }
  };

  const latest = useLatest(send);
  useEffect(() => composerBridge.register({ send: (words) => latest.current(words) }), [latest]);
  return send;
}
