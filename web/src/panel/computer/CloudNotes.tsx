import { ShieldOff } from 'lucide-react';
import { browserSandboxRefused, type Cloud } from '@/data';
import { Disclosure, Problem } from '@/forms';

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
        <Disclosure summary="How cloud computers work" className="px-0">
          <p className="text-xs leading-relaxed text-muted-foreground">
            A cloud computer pauses with its files kept when you’re done. {cloud.notice}
          </p>
        </Disclosure>
      )}
    </>
  );
}
