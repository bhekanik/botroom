type StopRetry = { operationId: string };

export const stopRetryKey = (operationId: string) => `stop.${operationId}`;

export const isStopRetryOpen = (retry: StopRetry, dismissed: ReadonlySet<string>): boolean =>
  !dismissed.has(stopRetryKey(retry.operationId));
