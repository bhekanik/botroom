import { useState } from 'react';
import type { WorkspaceValue } from '@/workspace-context';

export function useRetryStatus(refresh: WorkspaceValue['refresh']) {
  const [retryingStatus, setRetryingStatus] = useState(false);
  const retryStatus = async () => {
    if (retryingStatus) return;
    setRetryingStatus(true);
    try {
      await refresh();
    } finally {
      setRetryingStatus(false);
    }
  };
  return { retryingStatus, retryStatus };
}
