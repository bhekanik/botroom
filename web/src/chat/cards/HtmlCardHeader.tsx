import { Code, Copy, Ellipsis, FilePlus2, Maximize2, PanelsTopLeft } from 'lucide-react';
import { cn } from '@/lib';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';

export function HtmlCardHeader({
  title,
  scripts,
  onView,
  onCopy,
  save,
  makePage,
}: {
  title: string;
  scripts: boolean;
  onView: (view: 'full' | 'source') => void;
  onCopy: () => void;
  save: { run: () => void; busy: boolean } | null;
  makePage: (() => void) | null;
}) {
  return (
    <figcaption className="flex min-h-8 items-center gap-1">
      <span
        className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground"
        title={title}
      >
        {title}
      </span>
      {!scripts && (
        <span
          className="shrink-0 px-1 text-xs text-muted-foreground"
          title="This reply read outside content, so the card’s scripts don’t run."
        >
          Scripts off
        </span>
      )}
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label="Open full screen"
              onClick={() => onView('full')}
              variant="ghost"
              size="icon-sm"
              className="aria-busy:opacity-60"
            >
              <Maximize2 aria-hidden className="size-3.5" strokeWidth={1.75} />
            </Button>
          }
        />
        <TooltipContent>Open full screen</TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label="Card actions"
                    variant="ghost"
                    size="icon-sm"
                    className={cn(
                      'aria-busy:opacity-60',
                      'aria-expanded:bg-accent aria-expanded:text-foreground',
                    )}
                  >
                    <Ellipsis aria-hidden className="size-4" strokeWidth={1.75} />
                  </Button>
                }
              />
            }
          />
          <TooltipContent>Card actions</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" side="bottom" sideOffset={4} className="w-52">
          <DropdownMenuItem onClick={() => onView('source')}>
            <Code aria-hidden className="size-4" strokeWidth={1.75} />
            View source
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onCopy}>
            <Copy aria-hidden className="size-4" strokeWidth={1.75} />
            Copy HTML
          </DropdownMenuItem>
          {save && (
            <DropdownMenuItem onClick={save.run} disabled={save.busy}>
              <FilePlus2 aria-hidden className="size-4" strokeWidth={1.75} />
              Save to Library
            </DropdownMenuItem>
          )}
          {makePage && (
            <DropdownMenuItem onClick={makePage}>
              <PanelsTopLeft aria-hidden className="size-4" strokeWidth={1.75} />
              Make a page
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </figcaption>
  );
}
