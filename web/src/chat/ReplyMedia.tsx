import { useState, type ReactNode } from 'react';
import { Download, ExternalLink, FilePlus2, ImageIcon, ImageOff, Maximize2 } from 'lucide-react';
import { cn } from '@/lib';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  providerName,
  type ImageSlot,
  type MediaSlot,
  type VideoSlot,
  type EntryId,
} from '@/transcript';
import { useMessageActions } from './use-message-actions';
import { Button } from '@/components/ui/button';

const ACTION =
  'flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground aria-busy:opacity-60';

export function MediaCard({ slot, entryId }: { slot: MediaSlot; entryId: EntryId | null }) {
  return slot.kind === 'image' ? (
    <ImageCard slot={slot} entryId={entryId} />
  ) : (
    <VideoLink slot={slot} />
  );
}

function Action({
  label,
  children,
  ...rest
}: { label: string; children: ReactNode } & (
  | { href: string; download?: boolean }
  | { onClick: () => void; busy?: boolean }
)) {
  const icon =
    'href' in rest ? (
      <a
        href={rest.href}
        aria-label={label}
        className={cn(ACTION, 'media-action')}
        {...(rest.download ? { download: '' } : { target: '_blank', rel: 'noopener noreferrer' })}
      >
        {children}
      </a>
    ) : (
      <Button
        aria-label={label}
        aria-busy={rest.busy || undefined}
        onClick={rest.onClick}
        variant="ghost"
        size="icon-sm"
        className="aria-busy:opacity-60"
      >
        {children}
      </Button>
    );
  return (
    <Tooltip>
      <TooltipTrigger render={icon} />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function ImageActions({
  url,
  slot,
  entryId,
  onExpand,
  className,
}: {
  url: string;
  slot: ImageSlot;
  entryId: EntryId | null;
  onExpand?: () => void;
  className?: string;
}) {
  const api = useMessageActions();
  const signature = slot.signature;
  const canSave = entryId !== null && api.canWrite && signature !== null;
  return (
    <div
      role="group"
      aria-label="Picture actions"
      className={cn('flex items-center gap-0.5', className)}
    >
      {onExpand && (
        <Action label="View larger" onClick={onExpand}>
          <Maximize2 aria-hidden className="size-3.5" strokeWidth={1.75} />
        </Action>
      )}
      <Action label="Open original" href={url}>
        <ExternalLink aria-hidden className="size-3.5" strokeWidth={1.75} />
      </Action>
      {slot.download && (
        <Action label="Download picture" href={slot.download} download>
          <Download aria-hidden className="size-3.5" strokeWidth={1.75} />
        </Action>
      )}
      {canSave && (
        <Action
          label="Save picture to Library"
          busy={api.pending.library}
          onClick={() => {
            if (!api.pending.library) void api.saveImageToLibrary(entryId, url, signature);
          }}
        >
          <FilePlus2 aria-hidden className="size-3.5" strokeWidth={1.75} />
        </Action>
      )}
    </div>
  );
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

function ImageCard({ slot, entryId }: { slot: ImageSlot; entryId: EntryId | null }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'broken'>('loading');
  const [open, setOpen] = useState(false);
  const label = slot.alt || 'Picture';
  const url = slot.url;
  if (!url)
    return (
      <span
        data-media="image-text"
        className="inline-flex items-center gap-1.5 align-middle text-muted-foreground"
      >
        <ImageIcon aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
        {label}
      </span>
    );
  if (!slot.src) {
    const host = hostOf(url);
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        data-media="image-link"
        className="inline-flex items-center gap-1.5 align-middle"
      >
        <ImageIcon aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
        {label}
        {host && (
          <span data-media-host="" className="text-muted-foreground">
            ({host})
          </span>
        )}
      </a>
    );
  }
  if (status === 'broken') {
    return (
      <span
        data-media="image-broken"
        className="my-1 flex w-fit max-w-full items-center gap-2 rounded-[10px] border border-dashed border-border px-3 py-2 text-xs text-muted-foreground"
      >
        <ImageOff aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
        <span className="min-w-0 truncate">
          Couldn’t load this picture{slot.alt ? `: ${slot.alt}` : ''}
        </span>
        <a href={url} target="_blank" rel="noopener noreferrer" className="shrink-0">
          Open original
        </a>
      </span>
    );
  }
  return (
    <figure data-media="image" className="group/media relative my-1 block w-fit max-w-full">
      <Button
        onClick={() => setOpen(true)}
        aria-label={`View larger: ${label}`}
        disabled={status !== 'ready'}
        variant="bare"
        className={cn(
          'block max-w-full overflow-hidden rounded-[12px] border border-border bg-muted focus-visible:outline-offset-2',
          status === 'loading' && 'min-h-40 min-w-56 animate-pulse',
        )}
      >
        <img
          src={slot.src}
          alt={slot.alt}
          loading="lazy"
          decoding="async"
          onLoad={() => setStatus('ready')}
          onError={() => setStatus('broken')}
          className={cn(
            'block max-h-[360px] max-w-full object-contain',
            status === 'loading' && 'opacity-0',
          )}
        />
      </Button>
      {slot.caption && (
        <figcaption className="mt-1.5 text-xs text-muted-foreground">{slot.caption}</figcaption>
      )}
      {status === 'ready' && (
        <ImageActions
          url={url}
          slot={slot}
          entryId={entryId}
          onExpand={() => setOpen(true)}
          className={cn(
            'absolute top-1.5 right-1.5 rounded-[8px] border border-border bg-card/95 p-0.5 opacity-0 transition-opacity duration-[120ms]',
            'group-hover/media:opacity-100 group-focus-within/media:opacity-100 pointer-coarse:opacity-100',
          )}
        />
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[calc(100%-1rem)] gap-3 p-3 sm:max-w-[min(92vw,1200px)]">
          <DialogTitle className="sr-only">{label}</DialogTitle>
          <img
            src={slot.src}
            alt={slot.alt}
            className="mx-auto block max-h-[78vh] max-w-full rounded-[10px] object-contain"
          />
          <div className="flex min-w-0 items-center gap-3 pr-1">
            <DialogDescription className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {slot.caption ?? slot.alt}
            </DialogDescription>
            <ImageActions url={url} slot={slot} entryId={entryId} />
          </div>
        </DialogContent>
      </Dialog>
    </figure>
  );
}

function VideoLink({ slot }: { slot: VideoSlot }) {
  const [posterBroken, setPosterBroken] = useState(false);
  const provider = providerName(slot.video);
  const title = slot.title ?? `${provider} video`;
  return (
    <figure
      data-media="video"
      data-provider={slot.video.provider}
      className="my-1 block w-full max-w-[480px]"
    >
      <a
        href={slot.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Watch ${title} on ${provider}`}
        className="group/video relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-[12px] border border-border bg-muted focus-visible:outline-offset-[-2px]"
      >
        {slot.poster && !posterBroken && (
          <img
            src={slot.poster}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setPosterBroken(true)}
            className="absolute inset-0 size-full object-cover"
          />
        )}
        <span
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/70 to-transparent"
        />
        <span className="relative flex size-12 items-center justify-center rounded-full bg-[var(--scrim-heavy)] text-[var(--on-scrim)] transition-transform duration-[120ms] group-hover/video:scale-105">
          <ExternalLink aria-hidden className="size-5" strokeWidth={1.75} />
        </span>
        <span className="absolute inset-x-3 bottom-2.5 truncate text-left text-sm font-medium text-[var(--on-scrim)]">
          {title}
        </span>
      </a>
      <figcaption className="mt-1.5 text-xs text-muted-foreground">Opens on {provider}</figcaption>
    </figure>
  );
}
