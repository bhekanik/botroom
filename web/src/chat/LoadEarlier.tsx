import { useState } from 'react';
import { Button } from '@/components/ui/button';

export function LoadEarlier({ onLoad }: { onLoad: () => Promise<void> }) {
  const [phase, setPhase] = useState<'idle' | 'loading' | 'failed'>('idle');
  const load = async () => {
    if (phase === 'loading') return;
    setPhase('loading');
    try {
      await onLoad();
      setPhase('idle');
    } catch {
      setPhase('failed');
    }
  };
  return (
    <div className="flex flex-col items-center gap-1 pb-2">
      <Button
        data-load-earlier
        onClick={() => void load()}
        aria-disabled={phase === 'loading'}
        variant="ghost"
        className="rounded-full aria-disabled:opacity-60"
      >
        {phase === 'loading' ? 'Loading earlier messages…' : 'Load earlier messages'}
      </Button>
      {phase === 'failed' && (
        <p role="alert" className="text-sm text-muted-foreground">
          Couldn’t load earlier messages. Try again.
        </p>
      )}
    </div>
  );
}
