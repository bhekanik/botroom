import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib';

export function DismissButton({
  label,
  onClick,
  className,
}: {
  label: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <Button
      aria-label={label}
      onClick={onClick}
      variant="ghost"
      size="icon-sm"
      className={cn('shrink-0 text-muted-foreground pointer-coarse:size-11', className)}
    >
      <X aria-hidden className="size-3.5" strokeWidth={1.75} />
    </Button>
  );
}
