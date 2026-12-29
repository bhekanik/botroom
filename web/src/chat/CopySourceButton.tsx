import { Check, Copy } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';

export function CopyIcon({ copied, className }: { copied: boolean; className: string }) {
  return (
    <span className="action-glyph" aria-hidden data-alternate={copied}>
      <Copy className={className} strokeWidth={1.8} />
      <Check className={className} strokeWidth={2} />
    </span>
  );
}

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
            <CopyIcon copied={copied} className="size-3.5" />
          </Button>
        }
      />
      <TooltipContent>{copied ? 'Copied' : tooltip}</TooltipContent>
    </Tooltip>
  );
}
