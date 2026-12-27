import type { ControlEvent, ImageRecreatedEvent, SandboxRefusedEvent } from './manager.ts';
import type { Cloud } from './cloud.ts';
import type { BindingRow } from './cloud-bindings.ts';

export function auditHomeDeletion(
  cloud: Cloud,
  hostId: string,
  state: string,
  reason?: string,
): void {
  const name = cloud.hostNames?.().find((host) => host.id === hostId)?.name ?? hostId;
  if (reason === 'home_cleared') {
    cloud.store.log(
      null,
      'computers',
      state === 'removed'
        ? `Cleared a bot’s computer files and website sign-ins from ${name}.`
        : `Waiting for ${name} to confirm removal of the bot’s computer files and website sign-ins.`,
    );
    return;
  }
  cloud.store.log(
    null,
    'computers',
    state === 'removed'
      ? `Removed a deleted bot’s computers and files from ${name}.`
      : `${name} is offline, so a deleted bot’s computers and files there will be removed when it is back.`,
  );
}

export function auditImageRecreated(
  cloud: Cloud,
  { botId, hostId, jobId }: ImageRecreatedEvent,
): void {
  if (!cloud.computerAudit) return;
  const binding =
    typeof jobId === 'string'
      ? (cloud.db.prepare('SELECT chatId FROM cloud_bindings WHERE id=?').get(jobId) as
          | Pick<BindingRow, 'chatId'>
          | undefined)
      : null;
  cloud.computerAudit({
    event: 'computer_image_recreated',
    workerId: hostId,
    workerName: cloud.hostNames?.().find((host) => host.id === hostId)?.name ?? null,
    botId,
    chatId: binding?.chatId ?? null,
    jobId,
    decision: 'image_recreated',
    reason:
      'The host’s bot image changed, so this computer started again from it. Its home was kept.',
  });
}

export function auditControl(
  cloud: Cloud,
  {
    change,
    botId,
    hostId,
    jobId,
    by,
    note = null,
    reason = null,
    durationMs = null,
  }: Omit<ControlEvent, 'reason' | 'durationMs'> & {
    reason?: string | null;
    durationMs?: number | null;
  },
): void {
  if (!cloud.computerAudit)
    throw new Error('Computer audit is not available, so control cannot change.');
  const binding =
    typeof jobId === 'string'
      ? (cloud.db.prepare('SELECT chatId FROM cloud_bindings WHERE id=?').get(jobId) as
          | Pick<BindingRow, 'chatId'>
          | undefined)
      : null;
  const account = by.slice('person:'.length);
  const minutes =
    durationMs === null
      ? ''
      : durationMs < 60_000
        ? ' after less than a minute'
        : ` after ${Math.round(durationMs / 60_000)} min`;
  const words = {
    takeover: note
      ? `Took over from the bot. Note: ${note}`
      : 'Took over from the bot. Bot input is paused.',
    handed_back: note
      ? `Handed back to the bot${minutes}. Note: ${note}`
      : `Handed back to the bot${minutes}.`,
    timed_out: `Control returned to the bot${minutes}: no input from the person for 5 minutes.`,
    lease_ended: `Control ended with the bot’s lease${minutes}${reason ? ` (${reason})` : ''}.`,
  }[change];
  cloud.computerAudit({
    event: 'computer_control',
    workerId: hostId ?? null,
    workerName: hostId
      ? (cloud.hostNames?.().find((host) => host.id === hostId)?.name ?? null)
      : null,
    botId,
    chatId: binding?.chatId ?? null,
    jobId,
    decision: change === 'takeover' ? 'person' : 'bot',
    reason: words,
    actor: account,
  });
  if ((change === 'timed_out' || change === 'lease_ended') && binding?.chatId)
    cloud.onStateChange?.(binding.chatId, botId);
}

export function auditSandboxRefused(
  cloud: Cloud,
  { botId, hostId, jobId, message }: SandboxRefusedEvent,
): void {
  if (!cloud.computerAudit) return;
  const binding =
    typeof jobId === 'string'
      ? (cloud.db.prepare('SELECT chatId FROM cloud_bindings WHERE id=?').get(jobId) as
          | Pick<BindingRow, 'chatId'>
          | undefined)
      : null;
  cloud.computerAudit({
    event: 'computer_sandbox_refused',
    workerId: hostId,
    workerName: cloud.hostNames?.().find((host) => host.id === hostId)?.name ?? null,
    botId,
    chatId: binding?.chatId ?? null,
    jobId,
    decision: 'sandbox_refused',
    reason: message || 'Chrome refused its sandbox.',
  });
}
