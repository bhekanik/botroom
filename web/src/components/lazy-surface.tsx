import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';

export function lazySurface<P extends object>(
  load: () => Promise<ComponentType<P>>,
  { loading, failed }: { loading: ReactNode; failed: string },
) {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const fetchSurface = () =>
    (pending ??= load().then(
      (component) => {
        loaded = component;
        return component;
      },
      (error: unknown) => {
        pending = null;
        throw error;
      },
    ));

  function LazySurface(props: P) {
    const [Surface, setSurface] = useState<ComponentType<P> | null>(() => loaded);
    const [attempt, setAttempt] = useState(0);
    const [failures, setFailures] = useState(0);
    useEffect(() => {
      if (Surface) return;
      let live = true;
      fetchSurface().then(
        (component) => {
          if (live) setSurface(() => component);
        },
        () => {
          if (live) setFailures((count) => count + 1);
        },
      );
      return () => {
        live = false;
      };
    }, [Surface, attempt]);

    if (Surface) return <Surface {...props} />;
    if (failures <= attempt) return <>{loading}</>;
    const reload = failures > 1;
    return (
      <Alert className="flex min-h-10 items-center gap-2 rounded-xl py-1.5 pr-1.5 pl-3">
        <span className="min-w-0 flex-1 text-foreground">{failed}</span>
        <Button
          onClick={() => {
            if (reload) location.reload();
            else setAttempt(failures);
          }}
          variant="ghost"
          size="sm"
          className="text-foreground"
        >
          {reload ? 'Reload page' : 'Try again'}
        </Button>
      </Alert>
    );
  }
  return {
    Component: LazySurface,
    preload: () =>
      fetchSurface().then(
        () => undefined,
        () => undefined,
      ),
  };
}
