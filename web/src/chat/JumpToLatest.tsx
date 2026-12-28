import { ArrowDown } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function JumpToLatest({
  controls,
  visible,
  onJump,
}: {
  controls: string;
  visible: boolean;
  onJump: () => void;
}) {
  return (
    <div className="relative z-10 h-0 shrink-0">
      <Button
        aria-label="Jump to latest"
        aria-controls={controls}
        inert={!visible}
        onClick={onJump}
        className="jump-to-latest absolute bottom-3 left-1/2 size-11 -translate-x-1/2 rounded-full bg-card shadow-card"
        variant="outline"
        size="icon-lg"
      >
        <ArrowDown aria-hidden className="size-5" />
      </Button>
    </div>
  );
}
