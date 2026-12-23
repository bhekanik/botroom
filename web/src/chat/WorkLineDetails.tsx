import { BookOpen, Check, ShieldCheck, X } from 'lucide-react';
import { cn, keyed } from '@/lib';
import type { Row } from '@/transcript';
import { useWorkspace } from '@/workspace-context';
import { usePanelRoute, useSettingsNavigation } from '@/routes';
import { StepRow, Thumbnail } from './StepRow';
import { Button } from '@/components/ui/button';

const LINE = 'flex min-h-7 items-start gap-2 py-1 text-sm';
const ICON = 'mt-0.5 size-3.5 shrink-0 text-muted-foreground';

export function WorkLineDetails({ detail }: { detail: Extract<Row, { kind: 'work' }>['detail'] }) {
  const { openChat, bot } = useWorkspace();
  const settings = useSettingsNavigation();
  const openChild = (chatId: string) => {
    if (bot) openChat(bot.id, chatId);
  };
  const panel = usePanelRoute();
  const images = detail.steps.flatMap((step) => step.images);
  const moved = detail.models.length > 1;
  return (
    <div className="mt-1 ml-[7px] border-l border-border pl-4">
      {detail.token && (
        <p className={LINE}>
          <Check aria-hidden className={ICON} strokeWidth={2} />
          Sent with {detail.token}
        </p>
      )}
      {detail.allowed.length > 0 && (
        <ul className="flex flex-col">
          {detail.allowed.map((item) => (
            <li key={item.id} className={LINE}>
              {item.done ? (
                <Check aria-hidden className={ICON} strokeWidth={2} />
              ) : (
                <X aria-hidden className={ICON} strokeWidth={2} />
              )}
              <span className="min-w-0 flex-1">
                {item.what ? `${item.verb}: ${item.what}` : item.verb}
                {item.detail && (
                  <span className="block text-xs text-muted-foreground">{item.detail}</span>
                )}
              </span>
              <span className="tabular shrink-0 text-xs text-muted-foreground">{item.time}</span>
            </li>
          ))}
        </ul>
      )}
      {detail.steps.length > 0 && (
        <ol>
          {detail.steps.map((step) => (
            <StepRow key={step.id} step={step} onOpenChat={openChild} onOpenNote={panel.openNote} />
          ))}
        </ol>
      )}
      {images.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {keyed(images, (image) => image.data).map(({ key, item: image }) => (
            <Thumbnail key={key} image={image} />
          ))}
        </div>
      )}
      {detail.read.length > 0 && (
        <ul aria-label="Sources" className="flex flex-col">
          <li className={LINE}>
            <BookOpen aria-hidden className={ICON} strokeWidth={1.75} />
            <span className="min-w-0 flex-1">
              This reply read{' '}
              {detail.read.length === 1 ? '1 source' : `${detail.read.length} sources`}
            </span>
          </li>
          {detail.read.map((source) => (
            <li
              key={source.id}
              className="flex min-h-7 items-baseline gap-2 py-0.5 pl-6 text-sm text-muted-foreground"
            >
              {source.url ? (
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={source.url}
                  className="min-w-0 truncate underline-offset-4 hover:text-foreground hover:underline"
                >
                  {source.title}
                </a>
              ) : (
                <span className="min-w-0 truncate">{source.title}</span>
              )}
              {source.host && <span className="shrink-0 font-mono text-xs">{source.host}</span>}
            </li>
          ))}
        </ul>
      )}
      {detail.cost && (
        <p className={cn(LINE, 'tabular')}>
          <Check aria-hidden className={ICON} strokeWidth={2} />
          {detail.cost}
        </p>
      )}
      {moved && (
        <p className={LINE}>
          <Check aria-hidden className={ICON} strokeWidth={2} />
          Answered by {detail.models.join(', then ')}
        </p>
      )}
      {detail.grants > 0 && (
        <p className={LINE}>
          <ShieldCheck aria-hidden className={ICON} strokeWidth={1.75} />
          <span>
            {detail.grants === 1 ? '1 grant added' : `${detail.grants} grants added`} ·{' '}
            <Button
              onClick={() => settings.open('safety')}
              variant="link"
              className="text-foreground hover:text-foreground/80 font-normal"
            >
              Settings → Safety
            </Button>
          </span>
        </p>
      )}
    </div>
  );
}
