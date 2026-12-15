import { useRef, type ReactNode } from 'react';
import { Maximize } from 'lucide-react';
import { IconTip } from '@/components';
import { Button } from '@/components/ui/button';
import { useViewFrame } from './use-view-frame';
import type { ViewMode } from './view-socket';

export function LiveScreen({
  chatId,
  jobId,
  mode,
  botName,
  label,
  lead,
  action,
}: {
  chatId: string;
  jobId: string;
  mode: ViewMode;
  botName: string;
  label: string;
  lead: ReactNode;
  action?: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const view = useViewFrame(chatId, jobId, mode);
  return (
    <>
      <div className="flex items-center gap-2">
        {lead}
        <p className="min-w-0 flex-1 truncate text-sm font-medium">{label}</p>
        <IconTip label="Full screen" side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Full screen"
            onClick={() => void frame.current?.requestFullscreen?.().catch(() => {})}
          >
            <Maximize className="size-3.5" strokeWidth={1.75} />
          </Button>
        </IconTip>
        {action}
      </div>
      <div
        ref={frame}
        className="overflow-hidden rounded-[10px] bg-background [&:fullscreen]:rounded-none"
      >
        <iframe
          ref={view.frame}
          src={view.src}
          sandbox="allow-scripts"
          title={`${botName}’s cloud computer`}
          allow="fullscreen"
          className="block aspect-[16/10] w-full border-0 [:fullscreen>&]:aspect-auto [:fullscreen>&]:h-full"
        />
      </div>
    </>
  );
}
