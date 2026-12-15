const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

export function subscribeDocumentClass(onChange: () => void): () => void {
  listeners.add(onChange);
  if (!observer && typeof MutationObserver === 'function' && typeof document !== 'undefined') {
    observer = new MutationObserver(() => listeners.forEach((listener) => listener()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
    }
  };
}

export const documentHasClass = (name: string): boolean =>
  typeof document !== 'undefined' && document.documentElement.classList.contains(name);
