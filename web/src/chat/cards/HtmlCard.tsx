import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Maximize2 } from 'lucide-react';
import { composerKey, drafts, errorMessage } from '@/data';
import type { EntryId } from '@/transcript';
import { useWorkspace } from '@/workspace-context';
import { useComposerFiles } from '../use-composer-files';
import { useMessageActions } from '../use-message-actions';
import { usePages, usePageActions, CardPageRow, PageRowView } from '@/bot-pages';
import { CardFrame } from './CardFrame';
import { CardSource, FullScreenCard } from './HtmlCardDialogs';
import { HtmlCardHeader } from './HtmlCardHeader';
import {
  cardFileName,
  cardUrl,
  clampHeight,
  estimateCardHeight,
  savedCardDocument,
} from './html-card-frame';
import { useFrameMessages } from './use-frame-messages';

function subscribeTheme(listener: () => void) {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}
const darkNow = () => document.documentElement.classList.contains('dark');
function useCardSrc(
  anchor: React.RefObject<HTMLElement | null>,
  chatId: string,
  callId: string,
): string | null {
  const dark = useSyncExternalStore(subscribeTheme, darkNow, () => true);
  const [src, setSrc] = useState<string | null>(null);
  useLayoutEffect(() => {
    const accent = anchor.current
      ? getComputedStyle(anchor.current).getPropertyValue('--bot').trim()
      : '';
    setSrc(cardUrl(chatId, callId, dark ? 'dark' : 'light', accent || null));
  }, [anchor, chatId, callId, dark]);
  return src;
}

function useComposerPrefill(chatId: string, chat: { groupId?: string | null } | undefined) {
  const { state } = useWorkspace();
  const files = useComposerFiles(state.attention?.context ?? null);
  return (prompt: string) => {
    const key = composerKey(chat?.groupId ? `group:${chat.groupId}` : chatId);
    drafts.set(key, prompt);
    if (!chat?.groupId && files.context) files.text(chatId, prompt);
    requestAnimationFrame(() => {
      const field = document.getElementById('composer-message') as HTMLTextAreaElement | null;
      field?.focus();
      field?.setSelectionRange(prompt.length, prompt.length);
    });
  };
}

function useCardPage(botId: string | null, chatId: string, callId: string, canWrite: boolean) {
  const pages = usePages(botId);
  const actions = usePageActions();
  const [problem, setProblem] = useState('');
  const made =
    pages.data?.pages.some((p) => p.fromCall === callId && p.status !== 'deleted') ?? false;
  const make = () => {
    if (actions.makingFromCard) return;
    setProblem('');
    actions.makeFromCard(chatId, callId).catch((error: unknown) => setProblem(errorMessage(error)));
  };
  return { make: canWrite && !made ? make : null, making: actions.makingFromCard, problem };
}

export function HtmlCard({
  chatId,
  callId,
  entryId,
  title,
  html,
  height: hint,
  scripts,
}: {
  chatId: string;
  callId: string;
  entryId: EntryId;
  title: string;
  html: string;
  height: number | null;
  scripts: boolean;
}) {
  const api = useMessageActions();
  const { state } = useWorkspace();
  const root = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const src = useCardSrc(root, chatId, callId);
  const [reported, setReported] = useState<{ src: string; height: number } | null>(null);
  const [view, setView] = useState<'card' | 'full' | 'source'>('card');

  const chat = state.chats.find((c) => c.id === chatId);
  const botId = chat?.botId ?? null;
  const prefill = useComposerPrefill(chatId, chat);
  const prefillComposer = (prompt: string) => {
    if (!scripts || !api.canWrite) return;
    prefill(prompt);
    setView('card');
  };

  useFrameMessages(frame, !!src, (message) => {
    if (message.kind === 'height' && src) setReported({ src, height: message.height });
    else if (message.kind === 'prompt') prefillComposer(message.prompt);
  });

  const contentHeight = reported && reported.src === src ? reported.height : null;
  const estimated = useMemo(() => estimateCardHeight(html), [html]);
  const desired = contentHeight ?? hint ?? estimated;
  const height = clampHeight(desired, 20000);
  const cut = desired > height;
  const page = useCardPage(botId, chatId, callId, api.canWrite);
  const copy = () => void api.copy(html, 'HTML copied');
  const save = () => {
    if (!api.pending.library)
      void api.saveToLibrary(entryId, savedCardDocument(html, { scripts }), cardFileName(title));
  };
  const toggle = (target: 'full' | 'source') => (open: boolean) => setView(open ? target : 'card');

  return (
    <div
      ref={root}
      className="flex gap-3 pt-2"
      data-html-card={callId}
      data-scripts={scripts ? undefined : 'off'}
    >
      <div className="w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <figure className="m-0 min-w-0" aria-label={title}>
          <HtmlCardHeader
            title={title}
            scripts={scripts}
            onView={setView}
            onCopy={copy}
            save={api.canWrite ? { run: save, busy: api.pending.library } : null}
            makePage={page.make}
          />
          {src ? (
            <CardFrame src={src} title={title} frameRef={frame} height={height} />
          ) : (
            <div style={{ height }} />
          )}
          {cut && (
            <button
              type="button"
              onClick={() => setView('full')}
              className="flex h-9 w-full items-center justify-center gap-1.5 border-t border-border text-[13px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground"
            >
              <Maximize2 aria-hidden className="size-3.5" strokeWidth={1.75} />
              See all of it
            </button>
          )}
        </figure>
        {page.making ? (
          <PageRowView title={title} page={null} gone="making it…" />
        ) : (
          <CardPageRow botId={botId ?? ''} callId={callId} />
        )}
        {page.problem && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            Couldn’t make a page. {page.problem}
          </p>
        )}
      </div>

      <FullScreenCard
        open={view === 'full'}
        onOpenChange={toggle('full')}
        src={src}
        title={title}
        onMessage={(message) => {
          if (message.kind === 'escape') setView('card');
          else if (message.kind === 'prompt') prefillComposer(message.prompt);
        }}
      />
      <CardSource
        open={view === 'source'}
        onOpenChange={toggle('source')}
        title={title}
        html={html}
        onCopy={copy}
      />
    </div>
  );
}
