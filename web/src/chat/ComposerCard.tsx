import {
  useLayoutEffect,
  useRef,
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
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { TriggerMenuInput } from '@/components/ui/trigger-menu';
import { MentionMenu } from './MentionMenu';
import type { MentionBot } from './mention-menu';

type FieldProps = {
  field: RefObject<HTMLTextAreaElement | null>;
  id: string;
  text: string;
  onText: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  placeholder: string;
  compact?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  mentions: { bots: readonly MentionBot[]; label: string };
};

function ComposerField({
  field,
  id,
  text,
  onText,
  onKeyDown,
  onPaste,
  placeholder,
  compact,
  disabled,
  readOnly,
  mentions,
}: FieldProps) {
  const shortPhone = useMediaQuery('(320px <= width < 640px) and (height < 768px)');
  const mentioning = useRef(false);
  const hint = compact && shortPhone ? 'Message' : placeholder;
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`;
  }, [field, text, hint]);
  return (
    <MentionMenu
      bots={disabled || readOnly ? [] : mentions.bots}
      label={mentions.label}
      onOpenChange={(open) => {
        mentioning.current = open;
      }}
    >
      <TriggerMenuInput
        render={<Textarea />}
        id={id}
        ref={field}
        value={text}
        rows={1}
        disabled={disabled}
        readOnly={readOnly}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => {
          if (!mentioning.current) onKeyDown(event);
        }}
        onPaste={onPaste}
        placeholder={hint}
        className="max-h-[40vh] min-h-[52px] rounded-none border-0 bg-transparent px-4 pt-3.5 pb-1 text-[15px] leading-6 focus-visible:ring-0 disabled:opacity-100"
      />
    </MentionMenu>
  );
}

export function ComposerCard({
  above,
  compact,
  mentions,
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
}: FieldProps & {
  above?: ReactNode;
  notices?: ReactNode;
  label: string;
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
  const active = send.ready && !dictation.active;
  const voiceSlot = !text.trim() && !send.busy && !disabled && !readOnly;
  return (
    <div
      className="relative mx-auto w-full max-w-[760px] px-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-4"
      style={style}
    >
      {notices}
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
        <Label htmlFor={id} className="sr-only">
          {label}
        </Label>
        <ComposerField
          field={field}
          id={id}
          text={text}
          onText={onText}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={placeholder}
          compact={compact}
          disabled={disabled}
          readOnly={readOnly}
          mentions={mentions}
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
                    <Button
                      type="submit"
                      disabled={send.disabled || dictation.active}
                      aria-label={send.label}
                      data-accent="send"
                      variant={active ? 'default' : 'secondary'}
                      size="icon-lg"
                      className={cn(
                        'rounded-full pointer-coarse:size-11',
                        active
                          ? send.tone !== 'primary' &&
                              'bg-bot-bubble text-bot-bubble-foreground hover:bg-bot-bubble hover:opacity-90'
                          : 'text-muted-foreground disabled:opacity-100',
                        send.busy && 'opacity-60 disabled:opacity-60',
                      )}
                    >
                      <ArrowUp className="size-[18px]" strokeWidth={2} />
                    </Button>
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
