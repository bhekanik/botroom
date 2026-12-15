import type { Cloud } from './cloud.ts';
import type { BindingRow } from './cloud-bindings.ts';

function cleanReason(reason: unknown): string {
  const text = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim() : '';
  if (!text) return 'This site needs you in the browser.';
  return text.slice(0, 200);
}

export function requestTakeover(
  cloud: Cloud,
  { jobId, chatId, reason }: { jobId: string; chatId: string; reason?: string },
) {
  cloud.authorize(jobId, chatId, false);
  const lease = cloud.lease(jobId, chatId);
  const computer = cloud.manager.checkLease(lease);
  const text = cleanReason(reason);
  const host = computer.needsHuman?.host ?? null;
  computer.needsHuman = {
    at: cloud.manager.now(),
    host,
    reason: text,
    requested: true,
  };
  cloud.manager.save();
  cloud.onStateChange?.(chatId, computer.botId ?? null);
  return {
    ok: true,
    status: 'waiting_for_person',
    jobId,
    host,
    reason: text,
    notice:
      'Botroom is now showing the person a Take control bar in this conversation. Keep the computer open (do not call cloud_release), tell the person in one short sentence what to complete and to tap Hand back when done, and end your turn.',
  };
}

export function dismissTakeover(
  cloud: Cloud,
  { jobId, chatId, account = 'owner' }: { jobId: string; chatId: string; account?: string },
) {
  const lease = cloud.controlledLease({ jobId, chatId, account, verb: 'dismiss' });
  const computer = cloud.manager.data.computers.find((c) => c.id === lease.computerId);
  if (!computer) return { ok: true as const, dismissed: false };
  const hadNeeds = Boolean(computer.needsHuman);
  if (hadNeeds) {
    computer.needsHuman = null;
    cloud.manager.save();
    cloud.onStateChange?.(chatId, computer.botId ?? null);
  }
  return { ok: true as const, dismissed: hadNeeds };
}

export function clearNeedsHumanForChat(cloud: Cloud, chatId: string): boolean {
  const bindings = cloud.db
    .prepare(
      'SELECT id, lease FROM cloud_bindings WHERE chatId=? AND owner=0 AND lease IS NOT NULL',
    )
    .all(chatId) as Pick<BindingRow, 'id' | 'lease'>[];
  let cleared = false;
  let botId: string | null = null;
  for (const row of bindings) {
    if (!row.lease) continue;
    let computerId: string | null = null;
    try {
      computerId = (JSON.parse(row.lease) as { computerId?: string }).computerId ?? null;
    } catch {
      continue;
    }
    if (!computerId) continue;
    const computer = cloud.manager.data.computers.find((c) => c.id === computerId);
    if (computer?.needsHuman) {
      computer.needsHuman = null;
      botId = computer.botId ?? botId;
      cleared = true;
    }
  }
  if (cleared) {
    cloud.manager.save();
    cloud.onStateChange?.(chatId, botId);
  }
  return cleared;
}
