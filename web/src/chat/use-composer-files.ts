import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { ComposerFiles, fileRequest } from '@/data';

const listeners = new Set<() => void>();
let version = 0;
let instance: ComposerFiles | null = null;

function storage() {
  try {
    return sessionStorage;
  } catch {
    return { getItem: () => null, setItem: () => {} };
  }
}
export function composerFiles(): ComposerFiles {
  instance ??= new ComposerFiles({
    storage: storage(),
    request: fileRequest,
    changed: () => {
      version++;
      for (const l of listeners) l();
    },
  });
  return instance;
}

export function useComposerFiles(context: string | null) {
  const files = useMemo(composerFiles, []);
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => version,
  );
  useEffect(() => {
    if (context && files.session(context)) {
      version++;
      for (const l of listeners) l();
    }
  }, [context, files]);
  return files;
}
