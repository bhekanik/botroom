import { Check, Copy } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export function CopySourceButton({
  copied,
  onCopy,
  label,
  copiedLabel,
  tooltip,
  className,
}: {
  copied: boolean;
  onCopy: () => void;
  label: string;
  copiedLabel: string;
  tooltip: string;
  className: string;
}) {
  const Icon = copied ? Check : Copy;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={copied ? copiedLabel : label}
            onClick={onCopy}
            className={className}
          >
            <Icon aria-hidden className="size-3.5" strokeWidth={1.75} />
          </button>
        }
      />
      <TooltipContent>{copied ? 'Copied' : tooltip}</TooltipContent>
    </Tooltip>
  );
}
