import { FromMark } from '../FromMark';
import { useId, type ReactNode } from 'react';
import { Paperclip } from 'lucide-react';
import { cn } from '@/lib';
import { inputClass, textareaClass } from '@/forms';
import type { ProvenanceSource } from '@/data';
import { Addresses, AttachmentFacts, HTML_TEXT, Marked, MessageNotes } from './SendMessage';
import {
  analyse,
  htmlAsText,
  legend,
  segments,
  words,
  type Draft,
  type DraftCheck,
  type MessageAttachment,
  type OutgoingMessage,
} from './message-view';

const hasMarks = (text: string) => segments(text).some((part) => part.kind !== 'text');

function Field({
  label,
  id,
  error,
  children,
}: {
  label: string;
  id: string;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="contents" data-draft-field={label}>
      <label htmlFor={id} className="pt-2 text-sm text-muted-foreground">
        {label}
      </label>
      <div className="flex min-w-0 flex-col gap-1">
        {children}
        {error && (
          <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

function ReadBack({ children }: { children: ReactNode }) {
  return (
    <p
      data-read-back
      className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-foreground/90"
    >
      <span className="text-xs text-muted-foreground">As sent</span>
      {children}
    </p>
  );
}

function RecipientField({
  field,
  label,
  placeholder,
  idPrefix,
  draft,
  check,
  set,
}: {
  field: 'to' | 'cc' | 'bcc';
  label: string;
  placeholder: string;
  idPrefix: string;
  draft: Draft;
  check: DraftCheck;
  set: (patch: Partial<Draft>) => void;
}) {
  const id = `${idPrefix}-${field}`;
  const error = check.errors[field];
  const marked =
    !error &&
    (hasMarks(draft[field]) || check.message[field]?.some((item) => hasMarks(item.address)));
  return (
    <Field label={label} id={id} error={error}>
      <input
        id={id}
        value={draft[field]}
        onChange={(event) => set({ [field]: event.target.value })}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={cn(inputClass, 'font-mono text-[13px] text-foreground')}
      />
      {marked && (
        <ReadBack>
          <Addresses list={check.message[field]} />
        </ReadBack>
      )}
    </Field>
  );
}

function PlainTextEditor({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const count = words(value);
  return (
    <div className="flex flex-col gap-2 border-t border-border px-3 py-3">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        Plain text
      </label>
      <textarea
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={9}
        spellCheck
        dir="ltr"
        className={cn(
          textareaClass,
          'scroll-quiet text-foreground max-h-[min(18rem,45dvh)] min-h-32 resize-y overflow-y-auto overscroll-contain',
        )}
      />
      {hasMarks(value) && (
        <div data-read-back>
          <p className="mb-1 text-xs text-muted-foreground">
            As sent, with hidden characters marked
          </p>
          <p
            dir="ltr"
            className="scroll-quiet max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm [unicode-bidi:isolate]"
          >
            <Marked text={value} />
          </p>
        </div>
      )}
      <p className="tabular text-xs text-muted-foreground">
        {count === 1 ? '1 word' : `${count.toLocaleString()} words`}
      </p>
    </div>
  );
}

function HtmlPart({ html, dropped }: { html: string; dropped: boolean }) {
  return (
    <div
      data-part="html"
      data-html-dropped={dropped}
      className="flex flex-col gap-1 border-t border-border px-3 py-3"
    >
      <p className="text-xs font-medium text-muted-foreground">
        {dropped ? 'HTML part, not sent' : 'HTML part, shown as text. You can’t edit it.'}
      </p>
      <p
        className={cn(
          HTML_TEXT,
          'scroll-quiet max-h-32 overflow-y-auto',
          dropped && 'text-muted-foreground line-through decoration-muted-foreground/60',
        )}
      >
        <Marked text={htmlAsText(html)} />
      </p>
      <p data-html-rule className="text-sm text-foreground/90">
        {dropped
          ? 'You changed the plain text, so this HTML part is removed. The email goes as plain text only.'
          : 'It is sent as it is. If you change the plain text, it is removed and the email goes as plain text only.'}
      </p>
    </div>
  );
}

function DraftAttachments({
  botName,
  files,
  removed,
  onRemove,
  onKeep,
}: {
  botName: string;
  files: MessageAttachment[];
  removed: number[];
  onRemove: (index: number) => void;
  onKeep: (index: number) => void;
}) {
  if (!files.length) return null;
  const gone = new Set(removed);
  const keptCount = files.length - gone.size;
  return (
    <div data-message-attachments className="border-t border-border px-3 py-3">
      <p className="mb-1 text-xs font-medium text-muted-foreground">
        {keptCount === 1 ? '1 attachment' : `${keptCount} attachments`}
        {gone.size > 0 && ` · ${gone.size} removed`}
      </p>
      <ul className="flex flex-col gap-1.5 text-sm">
        {files.map((file, index) => {
          const isRemoved = gone.has(index);
          return (
            <li
              key={`${file.name}:${file.size}:${file.type}`}
              data-attachment
              data-removed={isRemoved ? 'true' : undefined}
              className="flex min-w-0 items-start gap-2"
            >
              <Paperclip
                aria-hidden
                className="mt-1 size-3.5 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
              />
              <div
                className={cn(
                  'min-w-0 flex-1',
                  isRemoved && 'text-muted-foreground line-through opacity-70',
                )}
              >
                <AttachmentFacts file={file} />
              </div>
              {isRemoved ? (
                <button
                  type="button"
                  onClick={() => onKeep(index)}
                  aria-label={`Keep ${file.name}`}
                  className="h-7 shrink-0 rounded-[6px] px-2 text-sm text-foreground underline underline-offset-2 hover:bg-accent focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:outline-none"
                >
                  Keep
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onRemove(index)}
                  aria-label={`Remove ${file.name}`}
                  className="h-7 shrink-0 rounded-[6px] px-2 text-sm text-muted-foreground underline underline-offset-2 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:outline-none"
                >
                  Remove
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-xs text-muted-foreground">
        You can remove an attachment here, not add one. Ask {botName} to add a file.
      </p>
    </div>
  );
}

export function SendMessageEditor({
  botName = 'this bot',
  base,
  draft,
  check,
  onChange,
  sources,
  onOpenSources,
}: {
  botName?: string;
  base: OutgoingMessage;
  draft: Draft;
  check: DraftCheck;
  onChange: (draft: Draft) => void;
  sources?: readonly ProvenanceSource[];
  onOpenSources?: () => void;
}) {
  const id = useId();
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const recipients = { idPrefix: id, draft, check, set };
  return (
    <section
      aria-label="Edit the message"
      data-send-editor
      className="overflow-hidden rounded-[10px] border border-border bg-background text-base"
    >
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 px-3 py-3">
        <div className="contents" data-message-field="from">
          <span className="text-sm text-muted-foreground">From</span>
          <span className="min-w-0 break-words text-sm">
            <span className="font-mono text-[13px]">
              <Marked text={base.from.account} />
            </span>
            {base.from.app && <span className="text-muted-foreground"> · {base.from.app}</span>}
          </span>
        </div>
        <RecipientField {...recipients} field="to" label="To" placeholder="name@example.com" />
        <RecipientField {...recipients} field="cc" label="Cc" placeholder="Optional" />
        <RecipientField {...recipients} field="bcc" label="Bcc" placeholder="Optional" />
        {base.replyTo && (
          <div className="contents" data-message-field="reply-to">
            <span className="text-sm text-muted-foreground">Reply-To</span>
            <span className="min-w-0 break-words font-mono text-[13px]">
              <Addresses list={base.replyTo} />
            </span>
          </div>
        )}
        <Field label="Subject" id={`${id}-subject`}>
          <input
            id={`${id}-subject`}
            value={draft.subject}
            onChange={(event) => set({ subject: event.target.value })}
            autoComplete="off"
            className={cn(inputClass, 'font-medium text-foreground')}
          />
          {hasMarks(draft.subject) && (
            <ReadBack>
              <span className="font-medium">
                <Marked text={draft.subject} />
              </span>
            </ReadBack>
          )}
        </Field>
      </div>
      <MessageNotes lines={legend(analyse(check.message))} />
      <PlainTextEditor
        id={`${id}-plain`}
        value={draft.plain}
        onChange={(plain) => set({ plain })}
      />
      {base.html !== undefined && <HtmlPart html={base.html} dropped={check.htmlDropped} />}
      <DraftAttachments
        botName={botName}
        files={base.attachments ?? []}
        removed={draft.removed}
        onRemove={(index) => set({ removed: [...draft.removed, index] })}
        onKeep={(index) => set({ removed: draft.removed.filter((item) => item !== index) })}
      />
      {sources && sources.length > 0 && (
        <div data-message-outside className="border-t border-border px-2">
          <FromMark sources={sources} onOpen={onOpenSources ?? (() => {})} />
        </div>
      )}
    </section>
  );
}
