import { useState } from 'react';

export function useOnChange<T>(value: T, onChange: () => void) {
  const [seen, setSeen] = useState(value);
  if (Object.is(seen, value)) return;
  setSeen(value);
  onChange();
}
