import {
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ComposerControls } from '@/components';
import { ComposerAction, type SendState } from './ComposerAction';
import { cn, useMediaQuery } from '@/lib';
import { DictationBar, MicButton, VoiceModeBar, type Dictation } from '@/voice';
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
  const measure = useEffectEvent(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    if (shortPhone && compact) {
      el.removeAttribute('data-wraps');
      if (el.scrollHeight > el.clientHeight) el.setAttribute('data-wraps', '');
    }
    el.style.height = Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4)) + 'px';
  });
  useLayoutEffect(() => {
    measure();
  }, [text, hint, shortPhone, compact]);
  useLayoutEffect(() => {
    const form = field.current?.form;
    if (!form || !globalThis.ResizeObserver) return;
    let width = form.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (form.offsetWidth === width) return;
      width = form.offsetWidth;
      measure();
    });
    observer.observe(form);
    return () => observer.disconnect();
  }, [field]);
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
  send: SendState;
  dragging?: boolean;
  onDragOver?: (event: DragEvent) => void;
  onDragLeave?: () => void;
  onDrop?: (event: DragEvent) => void;
  onSubmit: () => void;
  style?: { paddingBottom: number };
}) {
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
          'group/composer relative isolate rounded-[20px] border border-transparent',
          dragging && 'border-bot-bubble ring-2 ring-ring/60',
        )}
      >
        <div
          data-composer-surface
          aria-hidden
          className="pointer-events-none absolute -inset-px -z-10 origin-bottom rounded-[20px] border border-input bg-card shadow-card transition-[border-color,box-shadow] duration-[120ms] group-focus-within/composer:border-ring/60"
        />
        {above}
        <VoiceModeBar botName={voiceName} />
        <DictationBar dictation={dictation} />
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
        <div data-composer-actions className="flex h-12 items-center gap-1 px-2 pb-1">
          <div data-composer-tools className="flex min-w-0 flex-1 items-center gap-0.5 sm:gap-1">
            {tools}
            <ComposerControls>{stop}</ComposerControls>
          </div>
          <div data-composer-send className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <MicButton dictation={dictation} />
            <ComposerAction voice={voiceSlot} dictating={dictation.active} send={send} />
          </div>
        </div>
      </form>
      {after}
    </div>
  );
}
