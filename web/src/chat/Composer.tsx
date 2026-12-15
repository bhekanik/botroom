import { MAX_FILES, type Chat, type WorkspaceState } from '@/data';
import { canStopChat } from '@/transcript';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { ComposerDialogs, type ComposerFlow } from './ComposerDialogs';
import { ComposerQuote } from './ComposerQuote';
import { useComposerSend } from './use-composer-send';
import { retryableSend } from './composer-send';
import { useWorkspace, type Sending } from '@/workspace-context';
import { LAYER_SELECTOR, useShortcut } from '@/shortcuts';
import { useComposerDraft } from './use-composer-draft';
import { useKeyboardInset } from '@/lib';
import { ComposerCard } from './ComposerCard';
import { composerNotices } from './ComposerNotices';
import { composerBlocked } from './ComposerBlocked';
import { ComposerAttachmentList } from './ComposerAttachmentList';
import { composerTools } from './ComposerTools';
import { MentionMenu, useMentionMenu } from './MentionMenu';
import { useComposerHistory } from './composer-history';
import { StopRunButton } from './StopRunButton';
import { useComposerAttachments } from './use-composer-attachments';

function compactComposer(options: {
  chat: Chat | null;
  text: string;
  attachments: number;
  replying: boolean;
  sending: boolean;
  canStop: boolean;
  retryingStop: boolean;
}) {
  return (
    !options.text &&
    !options.attachments &&
    !options.replying &&
    !options.sending &&
    !options.canStop &&
    !options.retryingStop &&
    !options.chat?.conversationModel?.override
  );
}

function sendButtonState(hasText: boolean, isSending: boolean, uploadingAttachments: boolean) {
  return {
    label: 'Send',
    disabled: !hasText || isSending || uploadingAttachments,
    busy: isSending,
    ready: hasText && !uploadingAttachments,
  };
}

function isSubmitKey(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
  return (
    event.key === 'Enter' &&
    !event.shiftKey &&
    !event.nativeEvent.isComposing &&
    event.keyCode !== 229
  );
}

function stopRetryOf(chat: Chat | null) {
  return chat?.stopRetry?.runId === chat?.lastRunId ? chat?.stopRetry : null;
}

export function Composer({ history = [] }: { history?: readonly string[] }) {
  const { state, bot, chat, chatId, loadingChat, settled, sending, refresh, openGroup, narrow } =
    useWorkspace();
  const opening = loadingChat || (!chatId && !settled);
  const { files, key, text, replyTo, edits, setText, dictation, ensureScope } = useComposerDraft();
  const keyboard = useKeyboardInset(narrow);
  const [filesOpen, setFilesOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [flow, setFlow] = useState<ComposerFlow>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const previousQuote = useRef(replyTo);
  useEffect(() => {
    if (replyTo && previousQuote.current !== replyTo) field.current?.focus();
    previousQuote.current = replyTo;
  }, [replyTo]);

  useLayoutEffect(() => {
    if (caret.current !== null) {
      field.current?.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [text]);
  useEffect(() => {
    if (!opening && !narrow && !document.querySelector(LAYER_SELECTOR))
      field.current?.focus({ preventScroll: true });
  }, [chatId, bot?.id, narrow, opening]);
  useShortcut('composer', () => field.current?.focus());

  const teammates = state.bots.filter((other) => other.id !== bot?.id);
  const mentions = useMentionMenu({
    bots: teammates,
    onInsert: (value, at) => {
      caret.current = at;
      setText(value);
      recall.edited();
    },
  });
  const recall = useComposerHistory({
    sent: history,
    resetKey: key,
    apply: (value) => {
      caret.current = value.length;
      setText(value);
      mentions.close();
    },
  });

  const isSending = !!sending;
  const canStop = canStopChat(chat, state);
  const stopRetry = stopRetryOf(chat);
  const attachmentsBusyRef = useRef<() => boolean>(() => false);

  const { send, failed, problem, setProblem, recovery, recoverSend } = useComposerSend({
    draftKey: key,
    text,
    opening,
    dictating: dictation.active,
    files,
    edits,
    ensureScope,
    attachmentsBusy: () => attachmentsBusyRef.current(),
  });

  const {
    attached,
    uploading: uploadingAttachments,
    isBusy,
    addFiles,
    onPaste,
  } = useComposerAttachments({
    context: state.attention?.context,
    botId: bot?.id,
    chatId,
    files,
    ensureScope,
    setProblem,
    setText,
    caret,
  });
  useEffect(() => {
    attachmentsBusyRef.current = isBusy;
  });

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentions.onKeyDown(event) || recall.onKeyDown(event)) return;
    if (isSubmitKey(event)) {
      event.preventDefault();
      void send();
    }
  };

  const drag = useAttachmentDrop(addFiles);

  if (opening)
    return (
      <p
        role="status"
        className="mx-auto w-full max-w-[760px] px-4 pb-4 text-sm text-muted-foreground"
      >
        Opening conversation…
      </p>
    );
  const blocked = composerBlocked({ state, chat, bot, openGroup, refresh });
  if (blocked) return blocked;
  const hasText = !!text.trim();
  const { elsewhere, elsewhereName } = sendElsewhere(sending, bot?.id, chatId, state.bots);
  const retryable = retryableSend(failed, chatId, text);
  return (
    <ComposerCard
      style={keyboard ? { paddingBottom: keyboard } : undefined}
      field={field}
      id="composer-message"
      compact={compactComposer({
        chat,
        text,
        attachments: attached.length,
        replying: !!replyTo,
        sending: isSending,
        canStop,
        retryingStop: !!stopRetry,
      })}
      label={`Message ${bot!.name}`}
      text={text}
      onText={(value, at) => {
        setText(value);
        recall.edited();
        mentions.track(value, at);
      }}
      fieldProps={mentions.fieldProps}
      overlay={<MentionMenu menu={mentions} text={text} label="Bots to ask" />}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      placeholder={canStop ? 'Send another instruction while I work' : `Message ${bot!.name}`}
      dictation={dictation}
      voiceName={bot!.name}
      dragging={drag.active}
      onSubmit={() => void send()}
      onDragOver={drag.onDragOver}
      onDragLeave={drag.onDragLeave}
      onDrop={drag.onDrop}
      send={sendButtonState(hasText, isSending, uploadingAttachments)}
      notices={composerNotices({
        problem,
        retryable,
        isSending,
        send,
        elsewhere,
        hasText,
        elsewhereName,
        recovery,
        recoverSend,
      })}
      above={
        <>
          <ComposerAttachmentList files={files} setProblem={setProblem} />
          {replyTo && chatId && (
            <ComposerQuote
              replyTo={replyTo}
              botName={bot!.name}
              onCancel={() => {
                files.quote(chatId, null);
                field.current?.focus();
              }}
            />
          )}
        </>
      }
      tools={composerTools({
        picker,
        attached,
        isSending,
        addFiles,
        setFilesOpen,
        setPicking,
        setFlow,
        state,
        picking,
        ensureScope,
        setProblem,
      })}
      stop={
        (canStop || stopRetry) &&
        chat?.lastRunId && (
          <StopRunButton
            key={chat.lastRunId}
            runId={chat.lastRunId}
            retry={stopRetry}
            refresh={refresh}
          />
        )
      }
      after={
        <ComposerDialogs
          bot={bot!}
          filesOpen={filesOpen}
          setFilesOpen={setFilesOpen}
          flow={flow}
          setFlow={setFlow}
          picker={picker}
          canAdd={attached.length < MAX_FILES && !isSending}
        />
      }
    />
  );
}

function useAttachmentDrop(addFiles: (list: File[]) => Promise<void>) {
  const [active, setDragging] = useState(false);
  const onDragOver = (event: DragEvent) => {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
      setDragging(true);
    }
  };
  const onDrop = (event: DragEvent) => {
    setDragging(false);
    if (event.dataTransfer?.files.length) {
      event.preventDefault();
      void addFiles(Array.from(event.dataTransfer.files));
    }
  };

  return { active, onDragOver, onDragLeave: () => setDragging(false), onDrop };
}

function sendElsewhere(
  sending: Sending | null,
  botId: string | undefined,
  chatId: string | null,
  bots: WorkspaceState['bots'],
) {
  const elsewhere =
    sending && (sending.chatId !== chatId || sending.botId !== botId) ? sending : null;
  const elsewhereName = elsewhere
    ? `your conversation with ${bots.find((b) => b.id === elsewhere.botId)?.name ?? 'another bot'}`
    : '';
  return { elsewhere, elsewhereName };
}
