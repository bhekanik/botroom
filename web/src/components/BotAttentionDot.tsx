import { useEffect, useId, useState } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { BOT_ATTENTION_LABELS, type BotAttentionKind } from './bot-attention';

export type { BotAttentionKind } from './bot-attention';

export function BotAttentionDot({
  kind,
  focused = false,
  named = false,
}: {
  kind: BotAttentionKind | null;
  focused?: boolean;
  named?: boolean;
}) {
  const [open, setOpen] = useState(focused);
  const triggerId = useId();
  useEffect(() => {
    setOpen(focused);
  }, [focused, kind]);
  if (!kind) return null;
  const label = BOT_ATTENTION_LABELS[kind];
  return (
    <Tooltip open={open} onOpenChange={setOpen} triggerId={triggerId}>
      <TooltipTrigger
        id={triggerId}
        tabIndex={-1}
        render={
          <span
            {...(named ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
            data-kind={kind}
            className="bot-attention-dot absolute left-1.5 top-1/2 size-1.5 -translate-y-1/2 rounded-full"
          />
        }
      />
      <TooltipContent role="tooltip" side="right">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
