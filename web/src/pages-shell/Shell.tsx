import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Ellipsis, ExternalLink, X } from 'lucide-react';
import { BotFace, seededFace } from '@/faces';
import { expiryText, PageConfirm, PageMenu, type Visibility, type PageAsk } from '@/bot-pages';
import { age } from '@/data';
import { copyText } from '@/transcript';
import { SourceDialog, type Source } from './SourceDialog';
import { usePageFrame, usePageBarVisibility, usePagePulse, type Notice } from './shell-effects';
import {
  fetchSource,
  navigation,
  readShellData,
  shellAction,
  ShellError,
  type ShellData,
} from './shell-api';

const BUTTON =
  'flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none aria-expanded:bg-accent aria-expanded:text-foreground';
const reload = () => navigation.reload();

export function Shell() {
  const [read] = useState(readShellData);
  if (!read) return <Quiet role="alert">Couldn’t open this page. Reload to try again.</Quiet>;
  return <Bar initial={read} />;
}

function Bar({ initial }: { initial: ShellData }) {
  const [data, setData] = useState(initial);
  const { prefix } = data;
  const { hidden, setBar } = usePageBarVisibility();
  const [ask, setAsk] = useState<PageAsk | null>(null);
  const [source, setSource] = useState<Source>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    document.title = data.title;
  }, [data.title]);

  usePagePulse(data);
  usePageFrame(data.scriptsOff, setNotice);
  useEffect(() => {
    if (notice?.kind !== 'info') return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const expiry = expiryText({ keep: data.keep, expiresAt: data.expiresAt, status: 'live' });
  const expiryLabel =
    data.expiresAt === null && !data.keep && data.expiresText
      ? `Expires ${data.expiresText}`
      : expiry;
  const newest = data.versions.reduce((m, v) => Math.max(m, v.version), data.version);
  const botName = data.botName || 'The bot';
  const fail = (what: string) => (error: unknown) =>
    setNotice({
      kind: 'error',
      text: `Couldn’t ${what}. ${error instanceof ShellError ? error.message : ''}`.trim(),
    });

  const setVisibility = (visibility: Visibility) => {
    setNotice(null);
    shellAction(prefix, 'visibility', { visibility }).then(
      reload,
      fail('change who can open this page'),
    );
  };
  const setKeep = (keep: boolean) => {
    setNotice(null);
    const before = data;
    setData({ ...data, keep });
    shellAction(prefix, 'keep', { keep }).then(reload, (error) => {
      setData(before);
      fail(keep ? 'keep this page' : 'let this page expire')(error);
    });
  };
  const viewSource = () => {
    setSource('loading');
    fetchSource(prefix, data.version).then(
      (text) => setSource({ text }),
      (error) =>
        setSource({
          problem: error instanceof ShellError ? error.message : 'Couldn’t load the source.',
        }),
    );
  };
  const goToVersion = (n: number) => navigation.go(`${prefix}/${n === newest ? '' : `?v=${n}`}`);
  const chips = [
    `v${data.version}`,
    data.scriptsOff ? 'Scripts off' : data.marked ? 'Scripts on' : null,
    expiryLabel,
  ].filter((c): c is string => c !== null);
  const phoneChip = data.scriptsOff ? 'Scripts off' : null;

  return (
    <div className="bg-background text-foreground">
      {hidden ? (
        <button
          type="button"
          id="page-bar-show"
          aria-label="Show the page bar"
          onClick={() => setBar(false)}
          className="absolute top-0 right-3 z-20 flex h-6 items-center rounded-b-md border border-t-0 border-border bg-card px-2.5 text-muted-foreground shadow-card transition-colors duration-[120ms] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
        >
          <ChevronDown aria-hidden className="size-3.5" strokeWidth={1.75} />
        </button>
      ) : (
        <header className="relative z-20 flex h-9 shrink-0 items-center gap-2 border-b border-border bg-card pr-1 pl-2.5 text-[13px]">
          <span className="inline-flex shrink-0">
            <BotFace
              face={data.botFace ?? seededFace(botName)}
              state="idle"
              size={22}
              label={botName}
            />
          </span>
          <span className="hidden shrink-0 font-medium sm:inline">{botName}</span>
          <span aria-hidden className="hidden text-muted-foreground/60 sm:inline">
            ·
          </span>
          <h1 className="min-w-0 flex-1 truncate text-[13px] font-normal" title={data.title}>
            {data.title}
          </h1>
          <span className="tabular hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground sm:flex">
            {chips.map((chip, i) => (
              <span key={chip} className="flex items-center gap-1.5">
                {i > 0 && (
                  <span aria-hidden className="text-muted-foreground/60">
                    ·
                  </span>
                )}
                {chip}
              </span>
            ))}
          </span>
          {phoneChip && (
            <span className="shrink-0 text-xs text-muted-foreground sm:hidden">{phoneChip}</span>
          )}
          <PageMenu
            where="bar"
            canManage={data.canManage}
            visibility={data.visibility}
            networkAllowed={data.networkAllowed}
            keep={data.keep}
            {...(data.manageUrl ? { manageHref: data.manageUrl } : {})}
            summary={`Version ${data.version} of ${newest} · ${expiryLabel}`}
            versions={data.versions.map((v) => ({
              n: v.version,
              label:
                v.version === newest ? 'newest' : v.created === null ? '' : `${age(v.created)} ago`,
            }))}
            version={data.version}
            scriptsOff={data.scriptsOff}
            trigger={
              <button type="button" id="page-bar-menu" aria-label="Page actions" className={BUTTON}>
                <Ellipsis aria-hidden className="size-4" strokeWidth={1.75} />
              </button>
            }
            onCopy={() =>
              void copyText(`${location.origin}${prefix}/`).then((ok) =>
                setNotice({
                  kind: ok ? 'info' : 'error',
                  text: ok
                    ? 'Link copied'
                    : 'Couldn’t copy. Select the address and copy it yourself.',
                }),
              )
            }
            onVersion={goToVersion}
            {...(data.canManage
              ? {
                  onViewSource: viewSource,
                  downloadHref: `${prefix}/_a/download?v=${data.version}`,
                }
              : {})}
            onVisibility={setVisibility}
            onAskScripts={() => setAsk('scripts')}
            onKeep={setKeep}
            onAskDelete={() => setAsk('delete')}
          />
          <button
            type="button"
            id="page-bar-hide"
            aria-label="Hide the page bar"
            onClick={() => setBar(true)}
            className={BUTTON}
          >
            <ChevronUp aria-hidden className="size-4" strokeWidth={1.75} />
          </button>
        </header>
      )}
      {notice && !hidden && <NoticeStrip notice={notice} onDismiss={() => setNotice(null)} />}
      <PageConfirm
        ask={ask}
        botName={botName}
        version={data.version}
        onClose={() => setAsk(null)}
        onScripts={async () => {
          await shellAction(prefix, 'scripts', { version: data.version, on: true });
          reload();
        }}
        onDelete={async () => {
          await shellAction(prefix, 'delete', {});
          reload();
        }}
      />
      <SourceDialog source={source} title={data.title} onClose={() => setSource(null)} />
    </div>
  );
}

function NoticeStrip({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }) {
  return (
    <div
      role={notice.kind === 'error' ? 'alert' : 'status'}
      className="relative z-10 flex min-h-9 shrink-0 items-center gap-2 border-b border-border bg-card px-3 py-1.5 text-[13px]"
    >
      {notice.kind === 'link' ? (
        <>
          <span className="shrink-0 text-muted-foreground">This page links to</span>
          <span className="min-w-0 flex-1 font-mono text-xs [overflow-wrap:anywhere]">
            {notice.href}
          </span>
          <a
            href={notice.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onDismiss}
            className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-input px-2.5 text-foreground transition-colors duration-[120ms] hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
          >
            Open
            <ExternalLink aria-hidden className="size-3.5" strokeWidth={1.75} />
          </a>
        </>
      ) : (
        <span
          className={
            notice.kind === 'error'
              ? 'min-w-0 flex-1 text-destructive'
              : 'min-w-0 flex-1 text-muted-foreground'
          }
        >
          {notice.text}
        </span>
      )}
      <button type="button" aria-label="Dismiss" onClick={onDismiss} className={BUTTON}>
        <X aria-hidden className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
}

function Quiet({ children, role = 'status' }: { children: string; role?: 'status' | 'alert' }) {
  return (
    <div className="flex h-dvh items-center justify-center bg-background p-6 text-center text-base text-muted-foreground">
      <p role={role}>{children}</p>
    </div>
  );
}
