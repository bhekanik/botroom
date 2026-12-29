import {
  lazy,
  Suspense,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useState,
  type ComponentType,
} from 'react';

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void };

export function lazyDialog<P extends DialogProps>(load: () => Promise<ComponentType<P>>) {
  const Dialog = lazy(() => load().then((component) => ({ default: component })));
  function LazyDialog(props: P & React.JSX.IntrinsicAttributes) {
    const [wanted, setWanted] = useState(false);
    const requested = useDeferredValue(props.open, false);
    if (requested && !wanted) setWanted(true);
    const cancel = useEffectEvent(() => props.onOpenChange(false));
    useEffect(() => {
      if (!props.open || wanted) return;
      const onKey = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || event.repeat || event.isComposing || event.keyCode === 229)
          return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      };
      window.addEventListener('keydown', onKey, true);
      return () => window.removeEventListener('keydown', onKey, true);
    }, [props.open, wanted]);
    return <Suspense fallback={null}>{wanted && <Dialog {...props} />}</Suspense>;
  }
  return { Component: LazyDialog, preload: () => load().then(() => undefined) };
}
