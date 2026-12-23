import { Check, Copy } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';

export function CopySourceButton({
  copied,
  onCopy,
  label,
  copiedLabel,
  tooltip,
}: {
  copied: boolean;
  onCopy: () => void;
  label: string;
  copiedLabel: string;
  tooltip: string;
}) {
  const Icon = copied ? Check : Copy;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={copied ? copiedLabel : label}
            onClick={onCopy}
            variant="ghost"
            size="icon-sm"
            className="aria-busy:opacity-60"
          >
            <Icon aria-hidden className="size-3.5" strokeWidth={1.75} />
          </Button>
        }
      />
      <TooltipContent>{copied ? 'Copied' : tooltip}</TooltipContent>
    </Tooltip>
  );
}
