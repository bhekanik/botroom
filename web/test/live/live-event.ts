const RESOURCES = new Set(['chatId', 'botId', 'groupId', 'jobId', 'runId', 'entryId', 'cardId']);
export function liveEvent(type: string, fields: Record<string, unknown> = {}): string {
  const resources: Record<string, unknown> = {},
    data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (RESOURCES.has(key) && (typeof value === 'string' || typeof value === 'number'))
      resources[key] = value;
    else if (key === 'activity' || (key === 'tool' && typeof value === 'string')) data[key] = value;
  }
  return JSON.stringify({
    type,
    epoch: '00000000-0000-4000-8000-000000000000',
    cursor: '1',
    resources,
    ...(Object.keys(data).length ? { data } : {}),
  });
}
