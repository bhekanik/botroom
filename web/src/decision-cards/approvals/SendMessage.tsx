import { FromMark } from '../FromMark';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Info, Paperclip } from 'lucide-react';
import type { ProvenanceSource } from '@/data';
import { keyed } from '@/lib';
import {
  analyse,
  legend,
  messageParts,
  segments,
  size,
  words,
  type MessageAddress,
  type MessageAttachment,
  type OutgoingMessage,
  type Parts,
} from './message-view';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { cn } from '@/lib';

const CHIP = 'inline-flex items-center rounded-[4px] border px-1 font-mono leading-none';

export function Marked({ text }: { text: string }) {
  return (
    <>
      {keyed(segments(text), (part) => (part.kind === 'mark' ? part.code : part.kind)).map(
        ({ key, item: part }) => {
          if (part.kind === 'text') return <Fragment key={key}>{part.text}</Fragment>;
          if (part.kind === 'mark') {
            return (
              <span
                key={key}
                role="img"
                data-mark={part.short}
                aria-label={`hidden character: ${part.name}`}
                title={`U+${part.code} ${part.name}`}
                className={`${CHIP} mx-0.5 h-[18px] border-primary bg-primary/10 text-[11px] text-foreground`}
              >
                {part.short}
              </span>
            );
          }
          return (
            <span key={key} data-host={part.ascii}>
              {[...part.text].map((char, at) =>
                char.charCodeAt(0) > 127 ? (
                  <span
                    key={at}
                    className="underline decoration-primary decoration-2 underline-offset-2"
                  >
                    {char}
                  </span>
                ) : (
                  char
                ),
              )}
              <span
                title="What mail servers see"
                className={`${CHIP} ml-1 h-[18px] border-border bg-accent text-[12px] text-foreground/90`}
              >
                {part.ascii}
              </span>
            </span>
          );
        },
      )}
    </>
  );
}

export function Address({ item }: { item: MessageAddress }) {
  return (
    <span className="min-w-0 break-words" data-address>
      {item.name ? (
        <>
          <Marked text={item.name} /> <span className="text-muted-foreground">&lt;</span>
        </>
      ) : null}
      <span className="font-mono text-[13px]">
        <Marked text={item.address} />
      </span>
      {item.name ? <span className="text-muted-foreground">&gt;</span> : null}
    </span>
  );
}

export function Addresses({ list }: { list: readonly MessageAddress[] | undefined }) {
  return keyed(list ?? [], (item) => `${item.name ?? ''}<${item.address}>`).map(({ key, item }) => (
    <Address key={key} item={item} />
  ));
}

function Row({ label, field, children }: { label: string; field: string; children: ReactNode }) {
  return (
    <div data-message-field={field} className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}

function People({
  label,
  field,
  list,
}: {
  label: string;
  field: string;
  list: MessageAddress[] | undefined;
}) {
  if (!list?.length) return null;
  return (
    <Row label={label} field={field}>
      <span className="flex flex-col gap-0.5">
        <Addresses list={list} />
      </span>
    </Row>
  );
}

function Scroller({ count, children }: { count: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ overflow: boolean; end: boolean }>({
    overflow: false,
    end: true,
  });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () =>
      setState({
        overflow: el.scrollHeight > el.clientHeight + 1,
        end: el.scrollTop + el.clientHeight >= el.scrollHeight - 2,
      });
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer?.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, []);
  return (
    <>
      <div
        ref={box}
        role="region"
        tabIndex={0}
        aria-label="Message text"
        data-message-text
        dir="ltr"
        className="scroll-quiet max-h-[min(18rem,45dvh)] overflow-y-auto overscroll-contain border-t border-border px-3 py-2.5 outline-none [unicode-bidi:isolate] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground/70"
      >
        {children}
      </div>
      <p
        data-scroll-cue
        aria-live="off"
        className="flex items-center justify-between gap-3 border-t border-border px-3 py-1.5 text-xs text-muted-foreground"
      >
        <span className="tabular">
          {count === 1 ? '1 word' : `${count.toLocaleString()} words`}
        </span>
        {state.overflow && (
          <span>{state.end ? 'End of the message' : 'Scroll to read the rest'}</span>
        )}
      </p>
    </>
  );
}

export const PLAIN_TEXT = 'whitespace-pre-wrap break-words text-base text-foreground';
export const HTML_TEXT =
  'whitespace-pre-wrap break-words font-mono text-[13px] leading-5 text-foreground';

function Headers({ message }: { message: OutgoingMessage }) {
  return (
    <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 px-3 py-2.5 text-sm">
      <Row label="From" field="from">
        <span className="font-mono text-[13px]">
          <Marked text={message.from.account} />
        </span>
        {message.from.app && <span className="text-muted-foreground"> · {message.from.app}</span>}
      </Row>
      <People label="To" field="to" list={message.to} />
      <People label="Cc" field="cc" list={message.cc} />
      <People label="Bcc" field="bcc" list={message.bcc} />
      <People label="Reply-To" field="reply-to" list={message.replyTo} />
      <Row label="Subject" field="subject">
        <span className="font-medium">
          <Marked text={message.subject} />
        </span>
      </Row>
    </dl>
  );
}

export function MessageNotes({ lines, differs }: { lines: string[]; differs?: boolean }) {
  if (!lines.length && !differs) return null;
  return (
    <div
      data-message-notes
      className="flex gap-2 border-t border-border px-3 py-2 text-sm text-foreground/90"
    >
      <Info
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        strokeWidth={1.75}
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        {differs && (
          <p data-parts-differ className="font-medium text-foreground">
            The plain text and the HTML say different things. Both are sent, so both are shown.
          </p>
        )}
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    </div>
  );
}

function Body({ parts }: { parts: Parts }) {
  return (
    <div className="flex flex-col gap-4">
      {parts.plain !== null && (
        <div data-part="plain">
          {(parts.kind === 'differs' || parts.kind === 'same') && (
            <p className="mb-1 text-xs font-medium text-muted-foreground">Plain text</p>
          )}
          <p className={PLAIN_TEXT}>
            <Marked text={parts.plain} />
          </p>
        </div>
      )}
      {parts.html !== null && parts.kind !== 'same' && (
        <div data-part="html">
          <p className="mb-1 text-xs font-medium text-muted-foreground">
            HTML, shown as text. It is never displayed as a page.
          </p>
          <p className={HTML_TEXT}>
            <Marked text={parts.html} />
          </p>
        </div>
      )}
      {parts.kind === 'same' && (
        <p data-parts-same className="text-xs text-muted-foreground">
          The HTML part says the same, link addresses included.
        </p>
      )}
    </div>
  );
}

export function AttachmentFacts({ file }: { file: MessageAttachment }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block [overflow-wrap:anywhere] text-foreground">
        <Marked text={file.name} />
      </span>
      <span className="tabular block text-xs text-muted-foreground">
        <span className="break-all font-mono">{file.type}</span>{' '}
        <span className="whitespace-nowrap">· {size(file.size)}</span>
      </span>
    </span>
  );
}

function Attachments({ files }: { files: MessageAttachment[] }) {
  if (!files.length) return null;
  return (
    <div data-message-attachments className="border-t border-border px-3 py-2.5">
      <p className="mb-1 text-xs font-medium text-muted-foreground">
        {files.length === 1 ? '1 attachment' : `${files.length} attachments`}
      </p>
      <ul className="flex flex-col gap-1.5 text-sm">
        {keyed(files, (file) => `${file.name}|${file.type}|${file.size}`).map(
          ({ key, item: file }) => (
            <li key={key} data-attachment className="flex min-w-0 items-start gap-2">
              <Paperclip
                aria-hidden
                className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
              />
              <AttachmentFacts file={file} />
            </li>
          ),
        )}
      </ul>
      <p className="mt-1.5 text-xs text-muted-foreground">
        Only the name, type and size are shown here. The files are sent as they are.
      </p>
    </div>
  );
}

const wordTotal = (parts: Parts) =>
  words(parts.plain ?? '') +
  (parts.kind === 'differs' || parts.kind === 'html' ? words(parts.html ?? '') : 0);

export function SendMessage({
  message,
  sources,
  onOpenSources,
  edited,
}: {
  message: OutgoingMessage;
  sources?: readonly ProvenanceSource[];
  onOpenSources?: () => void;
  edited?: boolean;
}) {
  const parts = messageParts(message);
  return (
    <>
      <section
        aria-label="The message"
        data-send-message
        className="overflow-hidden rounded-[10px] border border-border bg-background text-base"
      >
        <Headers message={message} />
        <MessageNotes lines={legend(analyse(message))} differs={parts.kind === 'differs'} />
        <Scroller count={wordTotal(parts)}>
          <Body parts={parts} />
        </Scroller>
        <Attachments files={message.attachments ?? []} />
        {sources && sources.length > 0 && (
          <div data-message-outside className="border-t border-border px-2">
            <FromMark sources={sources} onOpen={onOpenSources ?? (() => {})} />
            <span className="sr-only"> This message may have been written from that content.</span>
          </div>
        )}
      </section>
      {edited && <EditedLine />}
    </>
  );
}

export function EditedLine() {
  return (
    <p data-edited-line className="text-sm">
      You edited this. It sends exactly as shown.
    </p>
  );
}

export function AskedByRule({
  rule,
  onOpen,
  href,
}: {
  rule: string;
  onOpen?: () => void;
  href?: string;
}) {
  return (
    <p data-asked-by-rule className="text-sm">
      Your Always-ask rule for {rule} asked for this.{' '}
      {href ? (
        <a
          href={href}
          className={cn(buttonVariants({ variant: 'link', size: 'none' }), 'font-normal')}
        >
          See the rule
        </a>
      ) : (
        <Button onClick={onOpen} variant="link" className="font-normal text-foreground">
          See the rule
        </Button>
      )}
    </p>
  );
}
