import { lazy, Suspense, useState, type ComponentType } from 'react';

export function lazyDialog<P extends { open: boolean }>(load: () => Promise<ComponentType<P>>) {
  const Dialog = lazy(() => load().then((component) => ({ default: component })));
  function LazyDialog(props: P) {
    const [wanted, setWanted] = useState(props.open);
    if (props.open && !wanted) setWanted(true);
    return wanted ? (
      <Suspense fallback={null}>
        <Dialog {...(props as P & React.JSX.IntrinsicAttributes)} />
      </Suspense>
    ) : null;
  }
  return { Component: LazyDialog, preload: () => load() };
}
