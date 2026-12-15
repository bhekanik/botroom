export function firstUnreadEntry(
  unread: { messageKey: string }[],
): { messageKey: string; entryId: string } | null {
  for (const event of unread) {
    try {
      const parsed: unknown = JSON.parse(event.messageKey);
      if (Array.isArray(parsed) && (typeof parsed[0] === 'string' || typeof parsed[0] === 'number'))
        return { messageKey: event.messageKey, entryId: String(parsed[0]) };
    } catch {}
  }
  return null;
}

export function unreadLanding(
  unread: { messageKey: string }[],
  loaded: ReadonlySet<string>,
): {
  anchor: ReturnType<typeof firstUnreadEntry>;
  oldest: ReturnType<typeof firstUnreadEntry>;
  earlier: boolean;
} {
  const oldest = firstUnreadEntry(unread);
  if (!oldest || loaded.has(oldest.entryId)) return { anchor: oldest, oldest, earlier: false };
  const inWindow = unread.filter((event) => {
    const entry = firstUnreadEntry([event]);
    return !!entry && loaded.has(entry.entryId);
  });
  return { anchor: firstUnreadEntry(inWindow), oldest, earlier: true };
}
