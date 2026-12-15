import { useImperativeHandle, useRef, type KeyboardEvent, type Ref } from 'react';
import { useWorkspace } from '@/workspace-context';
import { composerKey, type Group } from '@/data';
import { ComposerCard, MentionMenu, useMentionMenu } from '@/chat';
import { useKeyboardInset } from '@/lib';
import { useDictation } from '@/voice';
import { GroupRecipients, GroupReplyQuote, GroupSendProblem } from './GroupComposerNotes';
import type { GroupSendEvent } from './SentInGroup';
import { useDraftMirror } from './use-draft-mirror';
import { useGroupDraft, type GroupDraftState } from './use-group-draft';
import { useGroupSend } from './use-group-send';
import type { GroupMessageQuote } from '../../../contracts/generated/api-types.generated.ts';

export type GroupComposerHandle = { reply: (quote: GroupMessageQuote) => void };

const dictated = (current: string, said: string) =>
  current && !/\s$/.test(current) ? `${current} ${said}` : current + said;

function sendButton(draft: GroupDraftState, disabled: boolean, singleBot: boolean) {
  const hasText = !!draft.box.trim();
  const tooLong = !draft.pending && draft.box.trim().length > 4000;
  return {
    label: draft.pending && !draft.inFlight ? 'Send again' : 'Send',
    disabled: !hasText || draft.sending || disabled || draft.blocked || tooLong,
    busy: draft.inFlight,
    ready: hasText,
    tone: singleBot && draft.to.length ? ('bot' as const) : ('primary' as const),
  };
}

const sends = (event: KeyboardEvent<HTMLTextAreaElement>) =>
  event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing;

const dropsRecipient = (event: KeyboardEvent<HTMLTextAreaElement>, draft: GroupDraftState) =>
  draft.editable && event.key === 'Backspace' && !draft.box && !!draft.to.length;

export function GroupComposer({
  group,
  bots,
  placeholder,
  onSent,
  onSend,
  disabled,
  ref,
}: {
  group: Group;
  bots: { id: string; name: string }[];
  placeholder: string;
  onSent: () => void;
  onSend?: (event: GroupSendEvent) => void;
  disabled?: string;
  ref?: Ref<GroupComposerHandle>;
}) {
  const { state, narrow } = useWorkspace();
  const keyboard = useKeyboardInset(narrow);
  const context = state.attention?.context ?? '';
  const field = useRef<HTMLTextAreaElement>(null);
  const draft = useGroupDraft({ group, context, disabled, field });
  useImperativeHandle(ref, () => ({ reply: draft.reply }));
  const draftKey = composerKey(`group:${group.id}`);
  const mirror = useDraftMirror({
    draftKey,
    box: draft.box,
    typable: draft.typable,
    write: draft.write,
  });
  const dictation = useDictation({
    draftKey,
    chatId: null,
    context: context || null,
    insert: (_target, said) => {
      mirror.offer((current) => dictated(current, said));
    },
  });
  const mentions = useMentionMenu({
    bots,
    onInsert: (value, caret) => {
      if (!mirror.offer(() => value)) return;
      requestAnimationFrame(() => {
        field.current?.focus();
        field.current?.setSelectionRange(caret, caret);
      });
    },
  });
  const send = useGroupSend({
    group,
    bots,
    draft,
    disabled,
    dictating: dictation.active,
    show: mirror.show,
    onSend,
    onSent,
  });
  const onChange = (value: string, caret: number) => {
    if (!draft.typable) return;
    mirror.edit(value);
    mentions.track(value, caret);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (draft.typable && mentions.onKeyDown(event)) return;
    if (sends(event)) {
      event.preventDefault();
      void send();
    } else if (dropsRecipient(event, draft)) {
      event.preventDefault();
      draft.remember(draft.to.slice(0, -1));
    }
  };
  const groupName = group.name || 'the group';

  return (
    <ComposerCard
      style={keyboard ? { paddingBottom: keyboard } : undefined}
      field={field}
      id="group-composer"
      label={`Message ${groupName}`}
      fieldProps={mentions.fieldProps}
      overlay={<MentionMenu menu={mentions} text={draft.box} label="Bots in this group" />}
      text={draft.box}
      onText={onChange}
      onKeyDown={onKeyDown}
      placeholder={disabled ?? placeholder}
      disabled={!!disabled}
      readOnly={!draft.typable && !disabled}
      dictation={dictation}
      voiceName={groupName}
      onSubmit={() => void send()}
      send={sendButton(draft, !!disabled, group.bots.length === 1)}
      notices={
        <>
          {!draft.pending && draft.box.trim().length > 4000 && (
            <p role="status" className="px-3 pb-1 text-xs text-muted-foreground">
              Messages in groups can be up to 4,000 characters (
              {draft.box.trim().length.toLocaleString()} / 4,000). Shorten this message to send it.
            </p>
          )}
          <GroupSendProblem problem={draft.problem} onEdit={draft.refused ? draft.release : null} />
        </>
      }
      above={
        <>
          {draft.quote && !draft.inFlight && (
            <GroupReplyQuote
              quote={draft.quote}
              disabled={!draft.editable}
              onCancel={() => draft.changeQuote(null)}
            />
          )}
          <GroupRecipients
            to={draft.to}
            bots={bots}
            disabled={!draft.editable}
            onRemove={(id) => draft.remember(draft.to.filter((other) => other !== id))}
          />
        </>
      }
    />
  );
}
