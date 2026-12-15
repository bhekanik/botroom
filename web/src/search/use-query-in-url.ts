import { useEffect, useEffectEvent, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useDebounced } from './use-search';

export function useQueryInUrl(inUrl: string) {
  const navigate = useNavigate();
  const [held, setHeld] = useState({ typed: inUrl, seen: inUrl, written: inUrl });
  if (held.seen !== inUrl)
    setHeld(
      inUrl === held.written
        ? { ...held, seen: inUrl }
        : { typed: inUrl, seen: inUrl, written: inUrl },
    );
  const write = (query: string) => {
    setHeld((current) => ({ ...current, written: query }));
    void navigate({
      to: '/search',
      search: (prev) => ({ ...prev, q: query || undefined }),
      replace: true,
    });
  };
  const settled = useDebounced(held.typed, 350);
  const writeSettled = useEffectEvent((typed: string) => {
    const query = typed.trim();
    if (query !== held.written) write(query);
  });
  useEffect(() => writeSettled(settled), [settled]);
  const type = (typed: string) => setHeld((current) => ({ ...current, typed }));
  return {
    typed: held.typed,
    type,
    clear: () => {
      type('');
      write('');
    },
  };
}
