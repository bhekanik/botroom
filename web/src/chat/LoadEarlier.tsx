import { useState } from 'react';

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
      <button
        type="button"
        data-load-earlier
        onClick={() => void load()}
        aria-disabled={phase === 'loading'}
        className="h-8 rounded-full px-3 text-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground aria-disabled:opacity-60"
      >
        {phase === 'loading' ? 'Loading earlier messages…' : 'Load earlier messages'}
      </button>
      {phase === 'failed' && (
        <p role="alert" className="text-sm text-muted-foreground">
          Couldn’t load earlier messages. Try again.
        </p>
      )}
    </div>
  );
}
