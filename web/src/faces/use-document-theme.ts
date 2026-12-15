import { useSyncExternalStore } from 'react';

import { documentHasClass, subscribeDocumentClass } from './document-class';
import type { FaceTheme } from './face-spec';

const read = (): FaceTheme => (documentHasClass('dark') ? 'dark' : 'light');

export function useDocumentTheme(): FaceTheme {
  return useSyncExternalStore(subscribeDocumentClass, read, () => 'dark');
}
