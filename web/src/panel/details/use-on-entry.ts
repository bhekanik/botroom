import { useState } from 'react';

export function useOnEntry(entry: string | null, enter: () => void) {
  const [seen, setSeen] = useState<string | null>(null);
  if (seen === entry) return;
  setSeen(entry);
  if (entry !== null) enter();
}
