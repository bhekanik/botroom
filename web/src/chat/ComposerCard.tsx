import {
  useLayoutEffect,
  type AriaAttributes,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ArrowUp } from 'lucide-react';
import { cn, useMediaQuery } from '@/lib';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { DictationBar, MicButton, VoiceModeBar, VoiceModeButton, type Dictation } from '@/voice';

export type ComposerFieldProps = AriaAttributes;

export function ComposerCard({
  above,
  compact,
  overlay,
  fieldProps,
  notices,
  field,
  id,
  label,
  text,
  onText,
  onKeyDown,
  onPaste,
  placeholder,
  disabled,
  readOnly,
  dictation,
  voiceName,
  tools,
  stop,
  after,
  send,
  dragging,
  onDragOver,
  onDragLeave,
  onDrop,
  onSubmit,
  style,
}: {
  above?: ReactNode;
  compact?: boolean;
  overlay?: ReactNode;
  fieldProps?: ComposerFieldProps;
  notices?: ReactNode;
  field: RefObject<HTMLTextAreaElement | null>;
  id: string;
  label: string;
  text: string;
  onText: (value: string, caret: number) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  placeholder: string;
  disabled?: boolean;
  readOnly?: boolean;
  dictation: Dictation;
  voiceName: string;
  tools?: ReactNode;
  stop?: ReactNode;
  after?: ReactNode;
  send: {
    label: string;
    disabled: boolean;
    busy: boolean;
    ready: boolean;
    tone?: 'bot' | 'primary';
  };
  dragging?: boolean;
  onDragOver?: (event: DragEvent) => void;
  onDragLeave?: () => void;
  onDrop?: (event: DragEvent) => void;
  onSubmit: () => void;
  style?: { paddingBottom: number };
}) {
  const shortPhone = useMediaQuery('(320px <= width < 640px) and (height < 768px)');
  const hint = compact && shortPhone ? 'Message' : placeholder;
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`;
  }, [field, text, hint]);
  const active = send.ready && !dictation.active;
  const voiceSlot = !text.trim() && !send.busy && !disabled && !readOnly;
  return (
    <div
      className="relative mx-auto w-full max-w-[760px] px-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-4"
      style={style}
    >
      {notices}
      {overlay}
      <form
        data-compact-composer={compact}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          'rounded-[20px] border border-input bg-card shadow-card transition-[border-color,box-shadow] duration-[120ms] focus-within:border-ring/60',
          dragging && 'border-bot-bubble ring-2 ring-ring/60',
        )}
      >
        {above}
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <textarea
          id={id}
          ref={field}
          value={text}
          rows={1}
          disabled={disabled}
          readOnly={readOnly}
          onChange={(event) =>
            onText(event.target.value, event.target.selectionStart ?? event.target.value.length)
          }
          onKeyDown={onKeyDown}
          {...fieldProps}
          {...(onPaste ? { onPaste } : {})}
          placeholder={hint}
          className="block max-h-[40vh] min-h-[52px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-body pointer-coarse:text-[16px] text-foreground outline-hidden placeholder:text-muted-foreground disabled:cursor-not-allowed"
        />
        <VoiceModeBar botName={voiceName} />
        <DictationBar dictation={dictation} />
        <div data-composer-actions className="flex h-12 items-center gap-1 px-2 pb-1">
          <div data-composer-tools className="flex min-w-0 flex-1 items-center gap-0.5 sm:gap-1">
            {tools}
            {stop}
          </div>
          <div data-composer-send className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <MicButton dictation={dictation} />
            {voiceSlot ? (
              <VoiceModeButton blocked={dictation.active} />
            ) : (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="submit"
                      disabled={send.disabled || dictation.active}
                      aria-label={send.label}
                      data-accent="send"
                      className={cn(
                        'flex size-9 pointer-coarse:size-11 items-center justify-center rounded-full transition-[background-color,color,opacity] duration-[120ms]',
                        active
                          ? send.tone === 'primary'
                            ? 'bg-primary text-primary-foreground hover:opacity-90'
                            : 'bg-bot-bubble text-bot-bubble-foreground hover:opacity-90'
                          : 'bg-accent text-muted-foreground',
                        'disabled:cursor-default',
                        send.busy && 'opacity-60',
                      )}
                    >
                      <ArrowUp className="size-[18px]" strokeWidth={2} />
                    </button>
                  }
                />
                <TooltipContent>Enter to send · Shift+Enter for a new line</TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>
      </form>
      {after}
    </div>
  );
}
