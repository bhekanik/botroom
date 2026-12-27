import type { Cloud } from './cloud.ts';
import type { ComputerFault, LeaseGrant } from './manager.ts';

function cleanNote(raw: unknown, maxBytes = 500): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  if (Buffer.byteLength(cleaned, 'utf8') <= maxBytes) return cleaned;
  let out = '';
  let bytes = 0;
  for (const ch of cleaned) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (bytes + chBytes > maxBytes) break;
    out += ch;
    bytes += chBytes;
  }
  return out.trim() || null;
}

const TAKEOVER_REFUSALS: Record<string, [reason: string, message: string]> = {
  contain_update_required: [
    'takeover_update_required',
    'This computer’s host needs an update before you can take over here. Nothing changed.',
  ],
  containment_baseline_missing: [
    'takeover_restart_required',
    'This computer started before taking over could be made safe. Stop it and start it again, then take over. Nothing changed.',
  ],
  containment_survivors: ['takeover_not_contained', ''],
  containment_reload_failed: ['takeover_not_contained', ''],
  containment_failed: ['takeover_not_contained', ''],
};
const NOT_CONTAINED =
  'Botroom could not stop everything the bot left running, so you did not take over. Try again in a moment.';

export function controlError(_cloud: Cloud, error: unknown): unknown {
  const refusal = TAKEOVER_REFUSALS[(error as ComputerFault)?.code ?? ''];
  if (refusal)
    return Object.assign(new Error(refusal[1] || NOT_CONTAINED), {
      status: 403,
      apiCode: refusal[0],
    });
  if ((error as ComputerFault)?.code === 'invalid_note')
    return Object.assign(new Error('The handoff note must be under 500 bytes of plain text.'), {
      status: 400,
      apiCode: 'invalid_note',
    });
  if ((error as ComputerFault)?.code === 'controller_is_bot')
    return new Error('Take over first: the bot has control of this computer.');
  if ((error as ComputerFault)?.code === 'controller_is_person')
    return new Error('Someone else has control of this computer.');
  if (
    (error as ComputerFault)?.code === 'not_leased' ||
    (error as ComputerFault)?.code === 'computer_not_running' ||
    (error as ComputerFault)?.code === 'stale_lease'
  )
    return new Error('The bot is not using this computer now, so there is nothing to take over.');
  return error;
}

export async function takeover(
  cloud: Cloud,
  {
    jobId,
    chatId,
    account = 'owner',
    note = null,
  }: { jobId: string; chatId: string; account?: string; note?: unknown },
) {
  const lease = cloud.controlledLease({ jobId, chatId, account, verb: 'take over' });
  try {
    const control = await cloud.manager.takeover(lease, {
      person: `person:${account}`,
      note: cleanNote(note),
    });
    cloud.onStateChange?.(chatId, cloud.store.chat(chatId).botId);
    return control;
  } catch (error) {
    throw cloud.controlError(error);
  }
}

export async function handback(
  cloud: Cloud,
  {
    jobId,
    chatId,
    note,
    resume = true,
    account = 'owner',
  }: {
    jobId: string;
    chatId: string;
    note?: string;
    resume?: boolean;
    account?: string;
  },
) {
  const lease = cloud.controlledLease({ jobId, chatId, account, verb: 'hand back' });
  const cleanedNote = cleanNote(note);
  try {
    const result = await cloud.manager.handback(lease, {
      person: `person:${account}`,
      note: cleanedNote,
    });
    const lastLine = cloud.stills.describe(lease.computerId)?.line ?? null;
    if (result.changed || result.hadNeedsHuman)
      cloud.onStateChange?.(chatId, cloud.store.chat(chatId).botId);
    if (resume !== false && (result.changed || result.hadNeedsHuman)) {
      cloud.onHandBack?.({
        chatId,
        account,
        jobId,
        revision: result.revision,
        needsHuman: result.hadNeedsHuman,
        note: cleanedNote,
        lastHost: result.lastHost,
        lastLine,
      });
    }
    return { controller: result.controller, revision: result.revision };
  } catch (error) {
    throw cloud.controlError(error);
  }
}

export function controlledLease(
  cloud: Cloud,
  {
    jobId,
    chatId,
    account,
    verb,
  }: { jobId: string; chatId: string; account: string; verb: string },
): LeaseGrant {
  cloud.requireHosts(account);
  const binding = cloud.binding(jobId, chatId);
  if (binding.owner)
    throw new Error(`This is your own session on the computer. There is no bot to ${verb} from.`);
  if ((cloud.ownerOf(binding.botId) ?? 'owner') !== account)
    throw new Error(`Only this bot’s owner can ${verb} its computer.`);
  if (!binding.lease)
    throw new Error('The bot is not using this computer now, so there is nothing to take over.');
  return JSON.parse(binding.lease) as LeaseGrant;
}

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
  const computer = cloud.manager.data.computers.find(
    (c) => c.id === lease.computerId && c.lease?.jobId === jobId,
  );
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
  let cleared = false;
  let botId: string | null = null;
  const check = cloud.db.prepare(
    'SELECT 1 FROM cloud_bindings WHERE id=? AND chatId=? AND owner=0',
  );
  for (const computer of cloud.manager.data.computers) {
    if (!computer.needsHuman || !computer.lease?.jobId) continue;
    if (!check.get(computer.lease.jobId, chatId)) continue;
    computer.needsHuman = null;
    botId = computer.botId ?? botId;
    cleared = true;
  }
  if (cleared) {
    cloud.manager.save();
    cloud.onStateChange?.(chatId, botId);
  }
  return cleared;
}
