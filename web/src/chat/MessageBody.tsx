import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { WrapText } from 'lucide-react';
import { cn } from '@/lib';
import { splitSegments, type EntryId } from '@/transcript';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMessageActions } from './use-message-actions';
import { MediaCard } from './ReplyMedia';
import { useHighlightedCode } from './highlight';
import { MermaidBlock } from './MermaidBlock';
import { CopySourceButton } from './CopySourceButton';
import { SaveCodeButton } from './SaveCodeButton';
import type { ReplyRender } from './markdown';

const BUTTON =
  'flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground aria-busy:opacity-60';

export const MessageBody = memo(function MessageBody({
  html,
  entryId,
  actions,
  live = false,
  media = null,
}: {
  html: string;
  entryId: EntryId | null;
  actions: boolean;
  live?: boolean;
  media?: Omit<ReplyRender, 'html'> | null;
}) {
  const segments = useMemo(() => splitSegments(html), [html]);
  const targets = useSlotTargets(media?.slots.length ? media.nonce : null, 'data-media-slot', html);
  const faviconTargets = useSlotTargets(
    media?.favicons.length ? media.nonce : null,
    'data-favicon-slot',
    html,
  );
  const content =
    segments.length === 1 && segments[0]!.kind === 'html' ? (
      <div className="chunk" dangerouslySetInnerHTML={{ __html: segments[0]!.html }} />
    ) : (
      keyedSegments(segments).map(({ key, segment }) => {
        if (segment.kind === 'html') {
          return (
            <div key={key} className="chunk" dangerouslySetInnerHTML={{ __html: segment.html }} />
          );
        }
        if (segment.language?.toLowerCase() === 'mermaid') {
          return (
            <MermaidBlock
              key={key}
              code={segment.code}
              entryId={entryId}
              actions={actions}
              live={live}
            />
          );
        }
        return (
          <CodeBlock
            key={key}
            code={segment.code}
            language={segment.language}
            entryId={entryId}
            actions={actions}
          />
        );
      })
    );
  if (!media) return content;
  return (
    <>
      {content}
      {targets.map(([index, element]) => {
        const slot = media.slots[index];
        return slot
          ? createPortal(
              <MediaCard slot={slot} entryId={entryId} />,
              element,
              `${media.nonce}-${index}`,
            )
          : null;
      })}
      {faviconTargets.map(([index, element]) => {
        const slot = media.favicons[index];
        return slot
          ? createPortal(<FaviconImg src={slot.src} />, element, `fav-${media.nonce}-${index}`)
          : null;
      })}
      {media.trailing.length > 0 && (
        <div className="flex flex-col gap-3" data-media-trailing>
          {media.trailing.map((slot) => (
            <MediaCard
              key={`${slot.video.provider}:${slot.video.id}`}
              slot={slot}
              entryId={entryId}
            />
          ))}
        </div>
      )}
    </>
  );
});

function keyedSegments(segments: ReturnType<typeof splitSegments>) {
  const seen = { html: 0, code: 0 };
  return segments.map((segment) => ({ key: `${segment.kind}-${seen[segment.kind]++}`, segment }));
}

function FaviconImg({ src }: { src: string }) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      width={14}
      height={14}
      loading="lazy"
      decoding="async"
      className="link-favicon"
      onError={() => setHidden(true)}
    />
  );
}

const NO_TARGETS: [number, Element][] = [];

function useSlotTargets(nonce: string | null, attr: string, html: string): [number, Element][] {
  const [targets, setTargets] = useState(NO_TARGETS);
  useLayoutEffect(() => {
    if (!nonce) return;
    const found: [number, Element][] = [];
    for (const element of document.querySelectorAll(`[${attr}^="${nonce}-"]`)) {
      const index = Number(element.getAttribute(attr)!.slice(nonce.length + 1));
      if (Number.isSafeInteger(index)) found.push([index, element]);
    }
    setTargets(found);
    return () => setTargets(NO_TARGETS);
  }, [nonce, attr, html]);
  return targets;
}

function CodeBlock({
  code,
  language,
  entryId,
  actions,
}: {
  code: string;
  language: string | null;
  entryId: EntryId | null;
  actions: boolean;
}) {
  const api = useMessageActions();
  const [copied, setCopied] = useState(false);
  const [wrapped, setWrapped] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const highlighted = useHighlightedCode(code, language);

  useEffect(
    () => () => {
      clearTimeout(copyTimer.current);
    },
    [],
  );

  const copy = () => {
    void api.copy(code, 'Code copied').then((ok) => {
      if (!ok) return;
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1500);
    });
  };

  const canSave = actions && entryId !== null && api.canWrite;
  const label = language?.trim() || 'code';

  return (
    <div className="code-block">
      <div className="code-block-header">
        <span className="code-block-lang">{label}</span>
        <div role="group" aria-label="Code block actions" className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={wrapped ? 'Unwrap lines' : 'Wrap lines'}
                  aria-pressed={wrapped}
                  onClick={() => setWrapped((prev) => !prev)}
                  className={cn(BUTTON, wrapped && 'bg-accent text-foreground')}
                >
                  <WrapText aria-hidden className="size-3.5" strokeWidth={1.75} />
                </button>
              }
            />
            <TooltipContent>{wrapped ? 'Disable wrap' : 'Wrap lines'}</TooltipContent>
          </Tooltip>
          {actions && (
            <CopySourceButton
              copied={copied}
              onCopy={copy}
              label="Copy code"
              copiedLabel="Code copied"
              tooltip="Copy code"
              className={BUTTON}
            />
          )}
          {canSave && (
            <SaveCodeButton
              code={code}
              language={language}
              entryId={entryId}
              label="Save code to Library"
              className={BUTTON}
            />
          )}
        </div>
      </div>
      <pre className={cn('code-block-pre', wrapped && 'code-wrap')}>
        <code className={language ? `language-${language}` : undefined}>
          {highlighted ? <HighlightedLines lines={highlighted} /> : code}
        </code>
      </pre>
    </div>
  );
}

function HighlightedLines({
  lines,
}: {
  lines: NonNullable<ReturnType<typeof useHighlightedCode>>;
}) {
  return lines.map((line, lineIndex) => (
    <Fragment key={lineIndex}>
      {lineIndex > 0 ? '\n' : null}
      {line.map((token, tokenIndex) =>
        token.className ? (
          <span key={tokenIndex} className={token.className}>
            {token.content}
          </span>
        ) : (
          <Fragment key={tokenIndex}>{token.content}</Fragment>
        ),
      )}
    </Fragment>
  ));
}
