import type { Apns, ApnsInput } from './apns.ts';
import type { Calls } from './calls.ts';

export async function finishWithCall(
  apns: Apns | null,
  calls: Calls | null,
  {
    account,
    botId,
    botName,
    chatId,
    rootRunId,
    apnsInput,
  }: {
    account: string;
    botId: string;
    botName: string;
    chatId: string;
    rootRunId: string;
    apnsInput: ApnsInput & { botId: string };
  },
): Promise<boolean> {
  const armed = calls?.queuedRequestCall(account, 'request_done', rootRunId);
  const ringed = armed
    ? await calls!.ringCall({
        account,
        botId,
        botName,
        chatId,
        trigger: 'request_done',
        target: rootRunId,
        existingCallId: armed.id,
        reason:
          apnsInput.body ?? armed.reason ?? 'The work you asked me to call about is complete.',
        fallbackPush: apnsInput,
      })
    : null;
  const excludeDeviceIds = ringed?.ringed ? new Set(ringed.ringedDeviceIds) : undefined;
  const pushed = (await apns?.announce(account, apnsInput, { excludeDeviceIds })) ?? false;
  return pushed || Boolean(ringed?.ringed);
}
