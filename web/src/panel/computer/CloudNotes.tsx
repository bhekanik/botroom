import { ChevronRight, ShieldOff } from 'lucide-react';
import { browserSandboxRefused, type Cloud } from '@/data';
import { Problem } from '@/forms';

export function CloudNotes({
  botId,
  cloud,
  note,
  problem,
}: {
  botId: string;
  cloud: Cloud;
  note: string;
  problem: string;
}) {
  return (
    <>
      {browserSandboxRefused(cloud, botId) && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" data-sandbox-line>
          <ShieldOff aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
          Browser sandbox unavailable on this computer
        </p>
      )}
      {note && (
        <p className="text-sm text-muted-foreground" role="status">
          {note}
        </p>
      )}
      <Problem>{problem}</Problem>
      {cloud.notice && (
        <details className="group text-xs text-muted-foreground">
          <summary className="flex h-6 w-fit cursor-default list-none items-center gap-1 hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight
              aria-hidden
              className="size-3 transition-transform group-open:rotate-90"
              strokeWidth={1.75}
            />
            How cloud computers work
          </summary>
          <p className="pt-1 leading-relaxed">
            A cloud computer pauses with its files kept when you’re done. {cloud.notice}
          </p>
        </details>
      )}
    </>
  );
}
