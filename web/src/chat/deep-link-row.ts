import type { WorkspaceState } from '@/data';
import { firstUnreadEntry, type Row } from '@/transcript';

export type DeepLink = { key?: string; run?: string; entry?: string };
export function deepLinkRow(
  card: string,
  rows: Row[],
  attention: WorkspaceState['attention'],
  receipts: { id: number; messageKey: string }[],
): DeepLink {
  if (card.startsWith('message-')) {
    const entry = card.slice('message-'.length);
    const row = rows.find((r) => r.kind === 'bot' && String(r.entryId) === entry);
    return row ? { key: row.key } : { entry };
  }
  if (card.startsWith('cost-')) {
    const run = card.slice('cost-'.length);
    const row = rows.find((r) => r.kind === 'work' && r.detail.runIds.includes(run));
    return row ? { key: row.key } : { run };
  }
  if (card.startsWith('received-')) {
    const id = Number(card.slice('received-'.length));
    const row = rows.find((r) => (r.kind === 'bot' || r.kind === 'failure') && r.receivedId === id);
    if (row) return { key: row.key };
    const event = [...(attention?.unread ?? []), ...(attention?.received ?? []), ...receipts].find(
      (e) => e.id === id,
    );
    const entry = event ? firstUnreadEntry([event])?.entryId : undefined;
    return entry ? { entry } : {};
  }
  const row = rows.find((r) => r.kind === 'card' && r.key === card);
  return row ? { key: row.key } : {};
}
