import { parseGroupDraft } from '../../../contracts/generated/client.generated.mjs';
import type { GroupDraft } from '../../../contracts/generated/api-types.generated.ts';

export type SavedGroupDraft = GroupDraft;
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

export type GroupDraftPhase = 'editing' | 'pending';
const groupDraftPhase = (draft: SavedGroupDraft): GroupDraftPhase =>
  draft.pending ? 'pending' : 'editing';

const withoutNext = ({ next: _next, ...draft }: SavedGroupDraft): SavedGroupDraft => draft;
export const boxText = (draft: Pick<SavedGroupDraft, 'text' | 'next'>): string =>
  draft.next ? `${draft.text}\n${draft.next}` : draft.text;

type GroupPost = NonNullable<SavedGroupDraft['pending']>;
export type GroupDraftEvent =
  | { type: 'edit'; change: Partial<Pick<SavedGroupDraft, 'text' | 'to' | 'quote'>> }
  | { type: 'type-ahead'; text: string }
  | { type: 'begin'; operationId: string; mentions: string[] }
  | { type: 'settle'; addressed: string[] }
  | { type: 'release' };
export type GroupDraftOutcome =
  | { disposition: 'applied'; draft: SavedGroupDraft }
  | { disposition: 'replayed'; draft: SavedGroupDraft; post: GroupPost }
  | { disposition: 'refused'; reason: 'pending' | 'empty'; draft: SavedGroupDraft }
  | { disposition: 'ignored'; reason: 'not_pending'; draft: SavedGroupDraft };

export const pendingMatchesDraft = (draft: SavedGroupDraft): boolean =>
  !draft.pending ||
  (draft.pending.content === draft.text.trim() &&
    JSON.stringify(draft.pending.replyTo ?? null) === JSON.stringify(draft.quote?.target ?? null));

export function reduceGroupDraft(
  draft: SavedGroupDraft,
  event: GroupDraftEvent,
): GroupDraftOutcome {
  const phase = groupDraftPhase(draft);
  if (event.type === 'edit')
    return phase === 'pending'
      ? { disposition: 'refused', reason: 'pending', draft }
      : { disposition: 'applied', draft: { ...draft, ...event.change } };
  if (event.type === 'type-ahead')
    return phase === 'pending'
      ? { disposition: 'applied', draft: { ...draft, next: event.text } }
      : { disposition: 'ignored', reason: 'not_pending', draft };
  if (event.type === 'begin') {
    if (draft.pending) return { disposition: 'replayed', draft, post: draft.pending };
    const content = draft.text.trim();
    if (!content) return { disposition: 'refused', reason: 'empty', draft };
    const post: GroupPost = {
      operationId: event.operationId,
      content,
      addressed: [...new Set([...draft.to, ...event.mentions])],
      ...(draft.quote ? { replyTo: draft.quote.target } : {}),
    };
    return { disposition: 'applied', draft: { ...draft, pending: post } };
  }
  if (phase === 'editing') return { disposition: 'ignored', reason: 'not_pending', draft };
  if (event.type === 'settle')
    return {
      disposition: 'applied',
      draft: {
        ...withoutNext(draft),
        text: draft.next ?? '',
        to: event.addressed,
        quote: null,
        pending: null,
      },
    };
  return {
    disposition: 'applied',
    draft: { ...withoutNext(draft), text: boxText(draft), pending: null },
  };
}

export class GroupDraftRecovery {
  constructor(private storage: Storage) {}
  read(context: string, groupId: string): SavedGroupDraft | null {
    const raw = this.storage.getItem(this.key(context, groupId));
    if (raw === null) return null;
    const saved = parseGroupDraft(JSON.parse(raw));
    if (saved.context !== context || saved.groupId !== groupId || !pendingMatchesDraft(saved)) {
      throw new Error('The saved group message could not be read. It was not replaced.');
    }
    return saved;
  }
  save(saved: SavedGroupDraft) {
    if (!pendingMatchesDraft(saved))
      throw new Error('The pending group message does not match its words.');
    this.storage.setItem(
      this.key(saved.context, saved.groupId),
      JSON.stringify(parseGroupDraft(saved)),
    );
  }
  private key(context: string, groupId: string) {
    return `botroom-group-draft:${JSON.stringify([context, groupId])}`;
  }
}
