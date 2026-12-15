import { useState } from 'react';
import type { Bot } from '@/data';
import { facesKey, resolvedFaces } from '@/panel';

export function useResolvedFaces(bots: readonly Bot[]) {
  const key = facesKey(bots);
  const [resolved, setResolved] = useState(() => ({ key, faces: resolvedFaces(bots) }));
  if (resolved.key === key) return resolved.faces;
  const next = { key, faces: resolvedFaces(bots) };
  setResolved(next);
  return next.faces;
}
