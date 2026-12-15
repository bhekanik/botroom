const WAITING_NOTICE =
  'Waiting for the owner’s approval card in this chat. This is not completed work. ' +
  'Do not resend, rephrase or split the command, and do not reply just to say you are waiting. ' +
  'Continue independent eligible work, or end the turn; the settled result arrives automatically.';

export function withWaitingNotice<Result extends { status?: unknown } | null | undefined>(
  result: Result,
): Result | (Result & { notice: string }) {
  return result?.status === 'waiting_approval' ? { ...result, notice: WAITING_NOTICE } : result;
}
